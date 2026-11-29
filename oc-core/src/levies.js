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

/** The fee notice first given for this levy (s 31), if any. */
export const feeNoticeOf = (levy) => (levy.notices || []).find((n) => n.type === 'fee') || null;

/**
 * s 31(1)-(2): a fee is payable by the date stated on the fee notice, which must be at
 * least 28 days after the notice is given. The effective due date is therefore the later
 * of the scheduled date and (date notice given + 28 days). With no fee notice the fee is
 * not yet legally overdue (returns null).
 */
export function effectiveDueDate(levy) {
  if (levy.interest) return levy.dueDate; // an interest charge is payable when posted
  const n = feeNoticeOf(levy);
  if (!n) return null;
  if (n.dueDate) return n.dueDate;
  const earliest = addDays(n.date, STATUTORY.feeNoticePayDays);
  return levy.dueDate > earliest ? levy.dueDate : earliest;
}

/**
 * Interest accrued on one levy at `today` (s 29): simple daily interest, only if enabled by
 * resolution and stated on the fee notice, from the effective due date, on the balance that
 * was actually outstanding on each day (payments reduce it from the day they are received).
 * Interest already accrued is kept after the fee is paid. Interest charges do not accrue
 * interest. Returns the total accrued (see uncharged interest below).
 */
export function accruedInterestCents(oc, levy, today = todayIso()) {
  const pi = oc.settings.penaltyInterest || {};
  if (!pi.enabled || levy.interest) return 0;
  if (levy.interestWaiver?.decision === 'waive') return 0; // s 29(3)
  const due = effectiveDueDate(levy);
  if (!due || today <= due) return 0;
  const rate = Math.min(Number(pi.rate) || 0, STATUTORY.penaltyInterestMaxRate);
  if (!rate) return 0;
  // Interest runs from the day after the due date.
  const pays = (levy.payments || []).filter((p) => p.date <= today).map((p) => ({ date: p.date, cents: p.amountCents }));
  let balance = levy.amountCents - sum(pays.filter((p) => p.date <= due), (p) => p.cents);
  let from = due;
  let acc = 0;
  for (const p of pays.filter((x) => x.date > due).sort((a, b) => (a.date < b.date ? -1 : 1))) {
    if (balance > 0) acc += (balance * rate * daysBetween(from, p.date)) / 36500;
    balance -= p.cents;
    from = p.date;
  }
  if (balance > 0 && today > from) acc += (balance * rate * daysBetween(from, today)) / 36500;
  return Math.max(0, Math.round(acc));
}

/** Interest accrued but not yet posted as a charge (what is currently owed as interest). */
export function interestCents(oc, levy, today = todayIso()) {
  return Math.max(0, accruedInterestCents(oc, levy, today) - (levy.interestChargedCents || 0));
}

/**
 * Arrears stage per the statutory ladder:
 *   paid → scheduled → due (fee notice not yet given, or not yet due) → overdue (unpaid
 *   after the fee notice's due date; final notice available 28 days after the fee notice)
 *   → final_notice (served) → vcat_eligible (28 days after final notice)
 */
export function levyStatus(oc, levy, today = todayIso()) {
  const owing = outstandingCents(levy);
  const interest = interestCents(oc, levy, today);
  if (owing === 0) return { stage: 'paid', label: 'Paid', owingCents: 0, interestCents: interest };
  if (levy.interest) {
    return { stage: 'overdue', label: 'Interest charged', owingCents: owing, interestCents: 0, effectiveDue: levy.dueDate, finalNoticeAvailable: false };
  }
  const finalNotice = (levy.notices || []).filter((n) => n.type === 'final').pop();
  const due = effectiveDueDate(levy);
  if (finalNotice) {
    const vcatFrom = addDays(finalNotice.date, STATUTORY.vcatAfterFinalDays);
    if (today > vcatFrom) {
      return { stage: 'vcat_eligible', label: 'VCAT application available', owingCents: owing, interestCents: interest, since: vcatFrom, effectiveDue: due };
    }
    return { stage: 'final_notice', label: 'Final notice served', owingCents: owing, interestCents: interest, nextActionDate: addDays(vcatFrom, 1), effectiveDue: due };
  }
  if (today < levy.issueDate) return { stage: 'scheduled', label: 'Scheduled', owingCents: owing, interestCents: 0 };
  // s 31/32: the 28-day clocks run from the date a fee notice was actually given. Without a
  // notice the fee is not legally overdue: no interest, no final notice, no loss of vote.
  const feeNotice = feeNoticeOf(levy);
  if (!feeNotice) {
    return {
      stage: 'due',
      label: today > levy.dueDate ? 'Fee notice not yet given (scheduled date passed)' : 'Fee notice not yet given',
      owingCents: owing,
      interestCents: 0,
      needsFeeNotice: true,
      finalNoticeAvailable: false,
    };
  }
  if (today <= due) return { stage: 'due', label: `Due ${due}`, owingCents: owing, interestCents: interest, effectiveDue: due };
  const finalFrom = addDays(feeNotice.date, STATUTORY.finalNoticeAfterDays);
  return {
    stage: 'overdue',
    label: today > finalFrom ? 'Overdue — final notice available' : 'Overdue',
    owingCents: owing,
    interestCents: interest,
    finalNoticeAvailable: today > finalFrom,
    nextActionDate: addDays(finalFrom > due ? finalFrom : due, 1),
    effectiveDue: due,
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

/**
 * Friendly payment reminders for owners (not a statutory notice): fees whose fee-notice due
 * date is 1–7 days away ("upcoming"), or passed 3+ days ago before any final notice
 * ("overdue"). Each reminder is sent once (keys recorded in oc.ownerReminders).
 */
export function ownerPaymentReminders(oc, today = todayIso()) {
  if (!oc.settings.ownerPaymentReminders) return [];
  const sent = new Set((oc.ownerReminders || []).map((r) => r.key));
  const byLot = new Map();
  for (const l of oc.levies) {
    if (l.voided || l.interest || outstandingCents(l) <= 0) continue;
    const due = effectiveDueDate(l);
    if (!due || (l.notices || []).some((n) => n.type === 'final')) continue;
    const days = daysBetween(today, due);
    const kind = days >= 1 && days <= 7 ? 'upcoming' : days <= -3 && days >= -60 ? 'overdue' : null;
    if (!kind || sent.has(`pay-${l.id}-${kind}`)) continue;
    const r = byLot.get(l.lotId) || { lotId: l.lotId, kind, levies: [], cents: 0, due };
    if (kind === 'overdue') r.kind = 'overdue';
    r.levies.push(l);
    r.cents += outstandingCents(l);
    if (due < r.due) r.due = due;
    byLot.set(l.lotId, r);
  }
  return [...byLot.values()].map((r) => ({ ...r, keys: r.levies.map((l) => `pay-${l.id}-${daysBetween(today, effectiveDueDate(l)) > 0 ? 'upcoming' : 'overdue'}`) }));
}
