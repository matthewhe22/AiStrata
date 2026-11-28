// Fees (levies), payments, arrears and the s 31 / s 32 notice ladder.
//
// Allocation follows EasiStrata's BillingCal: the annual budget (ex GST) is
// grossed up for GST when the OC is registered, split across lots by lot
// liability (s 28), then split across the instalments of the year. Unlike the
// EasiStrata version, every split uses largest-remainder rounding so the levy
// run reconciles to the budget to the cent.

import { STATUTORY } from './law.js';
import { allocate, addMonths, addDays, daysBetween, sum, todayIso, financialYear, OcError, newId } from './util.js';
import { budgetTotals } from './model.js';

export const FREQUENCIES = {
  annual: 1,
  'half-yearly': 2,
  quarterly: 4,
  monthly: 12,
};

/** Instalment periods for a financial year. */
export function periodsFor(fy, frequency) {
  const n = FREQUENCIES[frequency];
  if (!n) throw new OcError(`Unknown fee frequency: ${frequency}`);
  const months = 12 / n;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const from = addMonths(fy.start, i * months);
    const to = addDays(addMonths(fy.start, (i + 1) * months), -1);
    out.push({ index: i + 1, of: n, from, to });
  }
  return out;
}

/**
 * Build (but do not save) the levy run for an approved budget.
 * Returns { lines, annualByLot, check } — `check` proves the to-the-cent reconciliation.
 */
export function planLevyRun(oc, budget, { frequency = oc.settings.feeFrequency } = {}) {
  if (!budget) throw new OcError('No budget for this financial year', 'no_budget');
  if (!oc.lots.length) throw new OcError('Add the lots before raising fees', 'no_lots');
  const fy = { start: budget.fyStart, end: budget.fyEnd, label: budget.fy };
  const periods = periodsFor(fy, frequency);
  const gst = oc.profile.gstRegistered;
  const weights = oc.lots.map((l) => Number(l.liability) || 0);
  const bt = budgetTotals(budget);
  const lines = [];
  const annualByLot = {};
  const funds = [
    ['admin', bt.admin],
    ['maintenance', bt.maintenance],
  ].filter(([, amt]) => amt > 0);

  for (const [fund, exGst] of funds) {
    const gross = gst ? Math.round(exGst * 1.1) : exGst;
    const perLot = allocate(gross, weights);
    oc.lots.forEach((lot, li) => {
      annualByLot[lot.id] = (annualByLot[lot.id] || 0) + perLot[li];
      const perPeriod = allocate(perLot[li], periods.map(() => 1));
      periods.forEach((p, pi) => {
        const dueDate = p.from;
        lines.push({
          lotId: lot.id,
          fund,
          period: { from: p.from, to: p.to, index: p.index, of: p.of },
          amountCents: perPeriod[pi],
          gstCents: gst ? Math.round((perPeriod[pi] * 1) / 11) : 0,
          dueDate,
          issueDate: addDays(dueDate, -STATUTORY.feeNoticePayDays),
          description: `${fund === 'maintenance' ? 'Maintenance fund' : 'Administrative fund'} fees ${p.index}/${p.of} — FY ${fy.label}`,
        });
      });
    });
  }

  const expected = sum(funds, ([, exGst]) => (gst ? Math.round(exGst * 1.1) : exGst));
  const actual = sum(lines, (l) => l.amountCents);
  return {
    fy,
    frequency,
    periods,
    lines,
    annualByLot,
    check: { expectedCents: expected, actualCents: actual, reconciles: expected === actual },
  };
}

// ------------------------------------------------------------------ balances

export const paidCents = (levy) => sum(levy.payments || [], (p) => p.amountCents);
export const outstandingCents = (levy) => Math.max(0, levy.amountCents - paidCents(levy));

/** Interest accrued on one levy at `today`, simple daily, only if enabled by resolution (s 29). */
export function interestCents(oc, levy, today = todayIso()) {
  const pi = oc.settings.penaltyInterest || {};
  if (!pi.enabled) return 0;
  if (levy.interestWaiver?.decision === 'waive') return 0; // s 29(3)
  // Interest must be stated on the fee notice (s 31(2)(b)); none accrues without one.
  if (!(levy.notices || []).some((n) => n.type === 'fee')) return 0;
  const rate = Math.min(Number(pi.rate) || 0, STATUTORY.penaltyInterestMaxRate);
  const owing = outstandingCents(levy);
  if (owing <= 0 || today <= levy.dueDate) return 0;
  const days = daysBetween(levy.dueDate, today);
  return Math.round((owing * rate * days) / 36500);
}

/**
 * Arrears stage per the statutory ladder:
 *   paid → not_due → due → overdue (fee notice served, > 28 days unpaid → final notice available)
 *   → final_notice (served) → vcat_eligible (28 days after final notice)
 */
export function levyStatus(oc, levy, today = todayIso()) {
  const owing = outstandingCents(levy);
  if (owing === 0) return { stage: 'paid', label: 'Paid', owingCents: 0, interestCents: 0 };
  const interest = interestCents(oc, levy, today);
  const finalNotice = (levy.notices || []).filter((n) => n.type === 'final').pop();
  if (finalNotice) {
    const vcatFrom = addDays(finalNotice.date, STATUTORY.vcatAfterFinalDays);
    if (today > vcatFrom) {
      return { stage: 'vcat_eligible', label: 'VCAT application available', owingCents: owing, interestCents: interest, since: vcatFrom };
    }
    return { stage: 'final_notice', label: 'Final notice served', owingCents: owing, interestCents: interest, nextActionDate: addDays(vcatFrom, 1) };
  }
  if (today < levy.issueDate) return { stage: 'scheduled', label: 'Scheduled', owingCents: owing, interestCents: 0 };
  // s 31/32: the 28-day clocks run from the date a fee notice was actually given.
  const feeNotice = (levy.notices || []).find((n) => n.type === 'fee');
  if (!feeNotice) {
    return {
      stage: today <= levy.dueDate ? 'due' : 'overdue',
      label: 'Fee notice not yet given',
      owingCents: owing,
      interestCents: today > levy.dueDate ? interest : 0,
      needsFeeNotice: true,
      finalNoticeAvailable: false,
    };
  }
  if (today <= levy.dueDate) return { stage: 'due', label: 'Due', owingCents: owing, interestCents: 0 };
  const finalFrom = addDays(feeNotice.date, STATUTORY.finalNoticeAfterDays);
  return {
    stage: 'overdue',
    label: today > finalFrom ? 'Overdue — final notice available' : 'Overdue',
    owingCents: owing,
    interestCents: interest,
    finalNoticeAvailable: today > finalFrom,
    nextActionDate: addDays(finalFrom, 1),
  };
}

export function lotBalance(oc, lotId, today = todayIso()) {
  const levies = oc.levies.filter((l) => l.lotId === lotId && !l.voided);
  const issued = levies.filter((l) => l.issueDate <= today);
  const charged = sum(issued, (l) => l.amountCents);
  const paid = sum(levies, paidCents);
  const overdue = levies.filter((l) => ['overdue', 'final_notice', 'vcat_eligible'].includes(levyStatus(oc, l, today).stage));
  return {
    chargedCents: charged,
    paidCents: paid,
    balanceCents: charged - paid, // negative = in credit (prepaid)
    overdueCents: sum(overdue, outstandingCents),
    interestCents: sum(levies, (l) => interestCents(oc, l, today)),
    overdueCount: overdue.length,
    creditCents: lotCreditCents(oc, lotId),
  };
}

/** Unapplied credit (fees paid in advance) held for a lot. */
export function creditLeftCents(c) {
  return c.amountCents - sum(c.applied || [], (a) => a.amountCents) - sum(c.refunded || [], (r) => r.amountCents);
}
export function lotCreditCents(oc, lotId) {
  return sum((oc.credits || []).filter((c) => c.lotId === lotId), creditLeftCents);
}

/**
 * Reg 16(b): the date up to which the fees for the lot have been paid — the end of
 * the last fee period for which every instalment (all funds) has been paid, taking
 * periods in order. Special levies are reported separately (reg 16(d)).
 * Returns null when no period has been paid in full.
 */
export function feesPaidUpTo(oc, lotId) {
  const byPeriod = new Map();
  for (const l of oc.levies.filter((x) => x.lotId === lotId && !x.voided && !x.special && x.period)) {
    const k = l.period.to;
    if (!byPeriod.has(k)) byPeriod.set(k, []);
    byPeriod.get(k).push(l);
  }
  let paidTo = null;
  for (const k of [...byPeriod.keys()].sort()) {
    if (byPeriod.get(k).every((l) => outstandingCents(l) === 0)) paidTo = k;
    else break;
  }
  return paidTo;
}

export function inArrears(oc, lotId, today = todayIso()) {
  return lotBalance(oc, lotId, today).overdueCents > 0;
}

/** Turn a plan into stored levy records (idempotent per lot/fund/period). */
export function materialiseLevyRun(oc, plan, { batchId = newId('run'), now = todayIso() } = {}) {
  const exists = new Set(oc.levies.filter((l) => !l.voided).map((l) => `${l.lotId}|${l.fund}|${l.period.from}`));
  const created = [];
  for (const line of plan.lines) {
    const key = `${line.lotId}|${line.fund}|${line.period.from}`;
    if (exists.has(key)) continue;
    created.push({
      id: newId('lev'),
      batchId,
      fy: plan.fy.label,
      ...line,
      issueDate: line.issueDate < now ? now : line.issueDate,
      dueDate: line.issueDate < now ? (line.dueDate < addDays(now, STATUTORY.feeNoticePayDays) ? addDays(now, STATUTORY.feeNoticePayDays) : line.dueDate) : line.dueDate,
      payments: [],
      notices: [],
      createdAt: now,
    });
  }
  return created;
}

export { financialYear };
