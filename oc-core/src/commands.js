// Every change to an owners corporation goes through applyCommand().
//
// - Pure: (oc, command, ctx) -> { oc, result }. The same code runs in the
//   browser (demo mode) and in the Pages Function (live mode).
// - Every write is validated, versioned and appended to the audit log.
// - Human gates: money-affecting and legal steps require explicit inputs
//   (who approved, which resolution) — the portal records the decision, it
//   never makes it.

import { STATUTORY, CERT_FEES, feeCapCents } from './law.js';
import { clone, newId, toCents, assert, OcError, todayIso, financialYear, addDays, sum, allocate } from './util.js';
import { lotById, tierOf, lotLabel } from './model.js';
import { planLevyRun, materialiseLevyRun, outstandingCents, levyStatus } from './levies.js';
import { tally, quorum } from './voting.js';

// Commands any member (lot owner) may run; everything else needs 'admin'.
const OWNER_COMMANDS = new Set(['castVote', 'reportMaintenance', 'raiseDispute', 'addTask', 'toggleTask']);

const str = (v, max = 2000) => String(v ?? '').trim().slice(0, max);
const date = (v, label) => {
  const s = str(v, 10);
  assert(/^\d{4}-\d{2}-\d{2}$/.test(s), `${label || 'Date'} must be a date (YYYY-MM-DD)`);
  return s;
};
const optDate = (v, label) => (v ? date(v, label) : '');
const find = (arr, id, what) => {
  const x = arr.find((i) => i.id === id);
  if (!x) throw new OcError(`${what} not found`, 'not_found', 404);
  return x;
};

function owner(o = {}) {
  return {
    name: str(o.name, 120),
    email: str(o.email, 200).toLowerCase(),
    phone: str(o.phone, 40),
    postalAddress: str(o.postalAddress, 300),
  };
}

const handlers = {
  // ------------------------------------------------------------ profile & settings
  updateProfile(oc, p) {
    const pr = oc.profile;
    for (const k of ['name', 'planNumber', 'ocNumber', 'abn', 'contactEmail', 'rules']) if (k in p) pr[k] = str(p[k], 200);
    if ('planNumber' in p) pr.planNumber = pr.planNumber.toUpperCase().replace(/\s+/g, '');
    for (const k of ['gstRegistered', 'servicesOnly', 'hasCommonPropertyBuildings', 'multiLevel']) if (k in p) pr[k] = Boolean(p[k]);
    if ('registeredDate' in p) pr.registeredDate = optDate(p.registeredDate, 'Registration date');
    if ('rulesRecordedDate' in p) pr.rulesRecordedDate = optDate(p.rulesRecordedDate, 'Rules recorded date');
    if (p.address) pr.address = { ...pr.address, ...Object.fromEntries(Object.entries(p.address).map(([k, v]) => [k, str(v, 200)])) };
    if (p.bank) pr.bank = { ...pr.bank, ...Object.fromEntries(Object.entries(p.bank).map(([k, v]) => [k, str(v, 80)])) };
    assert(['model', 'registered'].includes(pr.rules), 'Rules must be "model" or "registered"');
    return { summary: 'Updated OC details' };
  },

  updateSettings(oc, p) {
    const s = oc.settings;
    if ('fyEnd' in p) { assert(/^\d{2}-\d{2}$/.test(p.fyEnd), 'FY end must be MM-DD'); s.fyEnd = p.fyEnd; }
    if ('feeFrequency' in p) { assert(['annual', 'half-yearly', 'quarterly', 'monthly'].includes(p.feeFrequency), 'Unknown frequency'); s.feeFrequency = p.feeFrequency; }
    if ('insuranceReminderDays' in p) s.insuranceReminderDays = Math.max(7, Math.min(120, Number(p.insuranceReminderDays) || 45));
    for (const k of ['auditOptIn', 'maintenancePlanOptIn']) if (k in p) s[k] = Boolean(p[k]);
    if (p.penaltyInterest) {
      const pi = { ...s.penaltyInterest, ...p.penaltyInterest };
      pi.rate = Number(pi.rate) || 0;
      assert(pi.rate >= 0 && pi.rate <= STATUTORY.penaltyInterestMaxRate, `Penalty interest cannot exceed the Penalty Interest Rates Act rate (${STATUTORY.penaltyInterestMaxRate}% p.a.) — s 29`);
      if (pi.enabled) assert(pi.resolutionId && oc.motions.some((m) => m.id === pi.resolutionId && m.status === 'passed'), 'Charging interest needs a passed OC resolution (s 29). Link the resolution first.');
      s.penaltyInterest = pi;
    }
    if (p.openingBalance) {
      s.openingBalance = {
        date: optDate(p.openingBalance.date, 'Opening balance date'),
        adminCents: toCents(p.openingBalance.admin),
        maintenanceCents: toCents(p.openingBalance.maintenance),
      };
    }
    if (p.feeUnit) s.feeUnit = { value: Number(p.feeUnit.value) || s.feeUnit.value, year: str(p.feeUnit.year, 10) || s.feeUnit.year };
    return { summary: 'Updated settings' };
  },

  // ------------------------------------------------------------ lots & register
  upsertLot(oc, p) {
    const number = str(p.number, 20);
    assert(number, 'Lot number is required');
    const entitlement = Number(p.entitlement);
    const liability = Number(p.liability);
    assert(entitlement > 0 && liability > 0, 'Lot entitlement and lot liability must both be positive numbers (from the plan of subdivision)');
    assert(!oc.lots.some((l) => l.number === number && l.id !== p.id), `Lot ${number} already exists`);
    const data = {
      number,
      unit: str(p.unit, 40),
      entitlement,
      liability,
      owners: (p.owners || []).map(owner).filter((o) => o.name || o.email),
      agent: p.agent ? { name: str(p.agent.name, 120), email: str(p.agent.email, 200).toLowerCase(), phone: str(p.agent.phone, 40) } : null,
      noticeDelivery: ['owner', 'agent'].includes(p.noticeDelivery) ? p.noticeDelivery : 'owner',
      occupancy: ['owner', 'tenant', 'vacant'].includes(p.occupancy) ? p.occupancy : 'owner',
      notes: str(p.notes, 1000),
    };
    if (p.id) {
      const lot = find(oc.lots, p.id, 'Lot');
      const prev = clone(lot);
      Object.assign(lot, data);
      const changedOwner = JSON.stringify(prev.owners) !== JSON.stringify(lot.owners);
      if (changedOwner && p.ownershipChange) {
        lot.ownerHistory = [...(lot.ownerHistory || []), { owners: prev.owners, until: date(p.ownershipChange.settlementDate, 'Settlement date'), noticeOfAcquisition: true }];
      }
      return { summary: `Updated Lot ${number}${changedOwner ? ' (owner details changed)' : ''}`, id: lot.id };
    }
    const lot = { id: newId('lot'), ...data, ownerHistory: [] };
    oc.lots.push(lot);
    oc.lots.sort((a, b) => String(a.number).localeCompare(String(b.number), 'en', { numeric: true }));
    return { summary: `Added Lot ${number}`, id: lot.id };
  },

  removeLot(oc, p) {
    const lot = find(oc.lots, p.id, 'Lot');
    assert(!oc.levies.some((l) => l.lotId === lot.id && !l.voided), 'This lot has fee records. Lots on a registered plan are not deleted — edit the owner details instead.');
    oc.lots = oc.lots.filter((l) => l.id !== lot.id);
    return { summary: `Removed Lot ${lot.number}` };
  },

  setOfficeHolders(oc, p) {
    const check = (id) => { if (id) find(oc.lots, id, 'Lot'); return id || null; };
    oc.officeHolders = {
      chairpersonLotId: check(p.chairpersonLotId),
      secretaryLotId: check(p.secretaryLotId),
      treasurerLotId: check(p.treasurerLotId),
      committeeLotIds: (p.committeeLotIds || []).map(check).filter(Boolean),
      electedAt: optDate(p.electedAt, 'Election date'),
      resolutionId: p.resolutionId || null,
    };
    return { summary: 'Recorded office holders' };
  },

  // ------------------------------------------------------------ budget & fees
  saveBudget(oc, p, ctx) {
    const fy = financialYear(date(p.fyStart || ctx.today, 'FY start'), oc.settings.fyEnd);
    let b = oc.budgets.find((x) => x.fy === fy.label);
    if (b && b.status === 'approved') throw new OcError('This budget is approved. Changes need a new resolution — record an amended budget as a new motion.', 'locked');
    const lines = (p.lines || []).map((l) => ({
      id: l.id || newId('bl'),
      fund: l.fund === 'maintenance' ? 'maintenance' : 'admin',
      category: str(l.category, 80) || 'Other',
      description: str(l.description, 200),
      amountCents: toCents(l.amount ?? (l.amountCents / 100)),
    })).filter((l) => l.amountCents !== 0 || l.description);
    assert(lines.every((l) => l.amountCents >= 0), 'Budget amounts must be positive (enter expenses as positive amounts, ex GST)');
    if (!b) { b = { id: newId('bud'), fy: fy.label, fyStart: fy.start, fyEnd: fy.end, status: 'draft' }; oc.budgets.push(b); }
    b.lines = lines;
    b.notes = str(p.notes, 2000);
    b.updatedAt = ctx.today;
    return { summary: `Saved draft budget FY ${fy.label} (${lines.length} lines)`, id: b.id };
  },

  approveBudget(oc, p, ctx) {
    const b = find(oc.budgets, p.id, 'Budget');
    assert(b.lines?.length, 'Budget has no lines');
    if (tierOf(oc) !== 5) {
      const m = oc.motions.find((x) => x.id === p.resolutionId);
      assert(m && m.status === 'passed', 'Approving the budget and fees needs a passed OC resolution (AGM or ballot). Select it, or create the motion first.');
    }
    b.status = 'approved';
    b.approvedAt = optDate(p.approvedAt, 'Approval date') || ctx.today;
    b.resolutionId = p.resolutionId || null;
    return { summary: `Approved budget FY ${b.fy}` };
  },

  raiseFees(oc, p, ctx) {
    const b = find(oc.budgets, p.budgetId, 'Budget');
    assert(b.status === 'approved', 'Fees can only be raised from an approved budget (s 23)');
    const plan = planLevyRun(oc, b, { frequency: p.frequency || oc.settings.feeFrequency });
    assert(plan.check.reconciles, 'Fee run does not reconcile to the budget — aborting');
    const created = materialiseLevyRun(oc, plan, { now: ctx.today });
    assert(created.length, 'Fees for this year have already been raised');
    oc.levies.push(...created);
    return { summary: `Raised ${created.length} fee instalments for FY ${b.fy} (${(sum(created, (l) => l.amountCents) / 100).toFixed(2)} total)`, count: created.length };
  },

  raiseSpecialLevy(oc, p, ctx) {
    const total = toCents(p.amount);
    assert(total > 0, 'Amount must be positive');
    const m = oc.motions.find((x) => x.id === p.resolutionId);
    if (tierOf(oc) !== 5) assert(m && m.status === 'passed', 'A special levy (s 24) needs a passed resolution. Link it first.');
    const dueDate = date(p.dueDate, 'Due date');
    assert(dueDate >= addDays(ctx.today, STATUTORY.feeNoticePayDays), 'Due date must be at least 28 days after the notice (s 31)');
    const weights = oc.lots.map((l) => Number(l.liability) || 0);
    const parts = allocate(total, weights);
    const batchId = newId('run');
    oc.lots.forEach((lot, i) => {
      oc.levies.push({
        id: newId('lev'), batchId, fy: financialYear(ctx.today, oc.settings.fyEnd).label, lotId: lot.id,
        fund: p.fund === 'maintenance' ? 'maintenance' : 'admin', special: true,
        period: { from: ctx.today, to: dueDate, index: 1, of: 1 },
        amountCents: parts[i], gstCents: oc.profile.gstRegistered ? Math.round(parts[i] / 11) : 0,
        issueDate: ctx.today, dueDate, description: `Special levy — ${str(p.purpose, 160)}`,
        payments: [], notices: [], createdAt: ctx.today, resolutionId: p.resolutionId || null,
      });
    });
    return { summary: `Raised special levy of ${(total / 100).toFixed(2)} across ${oc.lots.length} lots` };
  },

  recordPayment(oc, p, ctx) {
    const levy = find(oc.levies, p.levyId, 'Fee');
    const amountCents = toCents(p.amount);
    assert(amountCents > 0, 'Payment amount must be positive');
    assert(amountCents <= outstandingCents(levy), `Payment exceeds the amount owing on this fee (${(outstandingCents(levy) / 100).toFixed(2)}). Record the balance against the next fee.`);
    const payment = { id: newId('pay'), date: optDate(p.date, 'Payment date') || ctx.today, amountCents, method: str(p.method, 40) || 'bank transfer', ref: str(p.ref, 80) };
    levy.payments.push(payment);
    // mirror into the cash book so statements reconcile
    oc.transactions.push({
      id: newId('tx'), date: payment.date, type: 'income', fund: levy.fund, category: levy.special ? 'Special levy' : 'Levies (fees)',
      payee: lotLabel(oc, levy.lotId), description: levy.description, amountCents, gstCents: oc.profile.gstRegistered ? Math.round(amountCents / 11) : 0,
      ref: payment.ref, levyId: levy.id, paymentId: payment.id,
    });
    return { summary: `Recorded payment of ${(amountCents / 100).toFixed(2)} from ${lotLabel(oc, levy.lotId)}` };
  },

  recordNotice(oc, p, ctx) {
    const type = p.type;
    assert(['fee', 'reminder', 'final'].includes(type), 'Unknown notice type');
    const ids = p.levyIds || [];
    assert(ids.length, 'Select at least one fee');
    for (const id of ids) {
      const levy = find(oc.levies, id, 'Fee');
      if (type === 'final') {
        const st = levyStatus(oc, levy, ctx.today);
        assert(st.stage === 'overdue' && st.finalNoticeAvailable, `${lotLabel(oc, levy.lotId)}: a final notice can only be given once the fee is unpaid 28 days after the fee notice (s 32)`);
      }
      levy.notices.push({ type, date: optDate(p.date, 'Notice date') || ctx.today, method: str(p.method, 40) || 'email' });
    }
    return { summary: `Recorded ${type} notice for ${ids.length} fee(s)` };
  },

  voidLevy(oc, p, ctx) {
    const levy = find(oc.levies, p.id, 'Fee');
    assert(!levy.payments.length, 'Fee has payments recorded — it cannot be voided');
    assert(str(p.reason), 'A reason is required');
    levy.voided = { at: ctx.today, reason: str(p.reason, 300) };
    return { summary: `Voided fee ${levy.description} for ${lotLabel(oc, levy.lotId)}` };
  },

  // ------------------------------------------------------------ cash book
  addTransaction(oc, p) {
    const type = p.type === 'income' ? 'income' : 'expense';
    const amountCents = toCents(p.amount);
    assert(amountCents > 0, 'Amount must be positive');
    const tx = {
      id: newId('tx'), date: date(p.date, 'Date'), type, fund: p.fund === 'maintenance' ? 'maintenance' : 'admin',
      category: str(p.category, 80) || (type === 'income' ? 'Other income' : 'Other expense'), payee: str(p.payee, 120),
      description: str(p.description, 300), amountCents, gstCents: toCents(p.gst), ref: str(p.ref, 80),
      invoiceNo: str(p.invoiceNo, 60), approval: str(p.approval, 200), resolutionId: p.resolutionId || null, documentId: p.documentId || null,
    };
    assert(tx.gstCents <= amountCents, 'GST cannot exceed the amount');
    if (type === 'expense' && tx.invoiceNo) {
      const dup = oc.transactions.find((t) => t.type === 'expense' && t.payee === tx.payee && t.invoiceNo === tx.invoiceNo);
      assert(!dup, `Invoice ${tx.invoiceNo} from ${tx.payee} is already recorded (${dup?.date})`);
    }
    if (type === 'expense') assert(tx.approval || tx.resolutionId, 'Record who approved this payment (or link the resolution) — an individual owner, including the chairperson, has no authority to spend OC money alone.');
    oc.transactions.push(tx);
    return { summary: `Recorded ${type} ${(amountCents / 100).toFixed(2)} — ${tx.category}`, id: tx.id };
  },

  deleteTransaction(oc, p) {
    const tx = find(oc.transactions, p.id, 'Transaction');
    assert(!tx.levyId, 'This entry came from a levy payment — reverse the payment instead');
    oc.transactions = oc.transactions.filter((t) => t.id !== tx.id);
    return { summary: `Deleted ${tx.type} ${(tx.amountCents / 100).toFixed(2)} (${tx.date})` };
  },

  reversePayment(oc, p) {
    const levy = find(oc.levies, p.levyId, 'Fee');
    const pay = find(levy.payments, p.paymentId, 'Payment');
    levy.payments = levy.payments.filter((x) => x.id !== pay.id);
    oc.transactions = oc.transactions.filter((t) => t.paymentId !== pay.id);
    return { summary: `Reversed payment ${(pay.amountCents / 100).toFixed(2)} for ${lotLabel(oc, levy.lotId)}` };
  },

  // ------------------------------------------------------------ meetings & votes
  createMeeting(oc, p, ctx) {
    const type = ['AGM', 'SGM', 'Committee'].includes(p.type) ? p.type : 'AGM';
    const m = {
      id: newId('mtg'), type, date: date(p.date, 'Meeting date'), time: str(p.time, 10) || '18:30',
      location: str(p.location, 200) || 'Online (video call)', status: 'draft', agenda: [], attendance: [], minutes: '', createdAt: ctx.today,
    };
    if (type === 'AGM') {
      m.agenda = standardAgmAgenda(oc).map((title) => ({ id: newId('ag'), title, kind: 'standard' }));
    }
    oc.meetings.push(m);
    const warn = type !== 'Committee' && m.date < addDays(ctx.today, STATUTORY.agmNoticeDays)
      ? ` Warning: less than ${STATUTORY.agmNoticeDays} days away — notice must be given at least 14 days before (s 72/76).` : '';
    return { summary: `Scheduled ${type} for ${m.date}.${warn}`, id: m.id };
  },

  updateMeeting(oc, p) {
    const m = find(oc.meetings, p.id, 'Meeting');
    if ('date' in p) m.date = date(p.date, 'Meeting date');
    for (const k of ['time', 'location']) if (k in p) m[k] = str(p[k], 200);
    if ('minutes' in p) m.minutes = str(p.minutes, 20000);
    if (p.agenda) m.agenda = p.agenda.map((a) => ({ id: a.id || newId('ag'), title: str(a.title, 300), kind: a.kind || 'custom', motionId: a.motionId || null }));
    return { summary: `Updated ${m.type} ${m.date}` };
  },

  sendMeetingNotice(oc, p, ctx) {
    const m = find(oc.meetings, p.id, 'Meeting');
    const sent = optDate(p.date, 'Notice date') || ctx.today;
    const gap = Math.round((Date.parse(m.date) - Date.parse(sent)) / 86400000);
    if (m.type !== 'Committee' && tierOf(oc) !== 5) {
      assert(gap >= STATUTORY.agmNoticeDays, `Notice must be given at least ${STATUTORY.agmNoticeDays} days before the meeting (s 72/76). Move the meeting to ${addDays(sent, STATUTORY.agmNoticeDays)} or later.`);
    }
    m.status = 'notice_sent';
    m.noticeSentAt = sent;
    m.noticeMethod = str(p.method, 40) || 'email';
    return { summary: `Recorded ${m.type} notice sent ${sent}` };
  },

  recordMeetingHeld(oc, p, ctx) {
    const m = find(oc.meetings, p.id, 'Meeting');
    const attendance = (p.attendance || []).filter((a) => a.mode && a.mode !== 'absent').map((a) => {
      find(oc.lots, a.lotId, 'Lot');
      return { lotId: a.lotId, mode: a.mode === 'proxy' ? 'proxy' : 'person', proxyName: str(a.proxyName, 120) };
    });
    const q = quorum(oc, attendance.map((a) => a.lotId));
    m.attendance = attendance;
    m.quorumMet = q.met;
    m.status = 'held';
    m.heldAt = m.date <= ctx.today ? m.date : ctx.today;
    m.chairLotId = p.chairLotId || null;
    // Decide every open motion attached to this meeting.
    const presentIds = new Set(attendance.map((a) => a.lotId));
    for (const mo of oc.motions.filter((x) => x.meetingId === m.id && x.status === 'open')) {
      // Only lots present in person or by proxy can vote at a meeting.
      mo.votes = mo.votes.filter((v) => presentIds.has(v.lotId));
      mo.decidedAt = m.heldAt;
      const r = tally(oc, mo, { present: attendance.map((a) => a.lotId), today: m.heldAt });
      mo.status = r.result;
      mo.rule = r.rule;
      mo.tally = { for: r.forCount, against: r.againstCount, abstain: r.abstain };
      mo.effectiveFrom = r.effectiveFrom || null;
      mo.warnings = r.warnings;
    }
    return { summary: `${m.type} held — quorum ${q.met ? 'met' : 'NOT met (resolutions are interim, s 78)'}` };
  },

  recordMinutes(oc, p, ctx) {
    const m = find(oc.meetings, p.id, 'Meeting');
    assert(m.status === 'held' || m.status === 'minuted', 'Record the meeting as held first');
    m.minutes = str(p.minutes, 20000);
    m.status = 'minuted';
    m.minutesDistributedAt = optDate(p.distributedAt, 'Distribution date') || ctx.today;
    return { summary: `Minutes recorded for ${m.type} ${m.date}` };
  },

  createMotion(oc, p, ctx) {
    const type = ['ordinary', 'special', 'unanimous'].includes(p.type) ? p.type : 'ordinary';
    const via = p.via === 'ballot' ? 'ballot' : 'meeting';
    const mo = {
      id: newId('mot'), title: str(p.title, 200), text: str(p.text, 5000), type, via,
      category: str(p.category, 40) || 'general', amountCents: p.amount ? toCents(p.amount) : 0,
      votes: [], status: 'open', createdAt: ctx.today, proposedBy: str(p.proposedBy, 120),
    };
    assert(mo.title, 'Motion title is required');
    if (via === 'meeting') {
      const m = find(oc.meetings, p.meetingId, 'Meeting');
      assert(m.status === 'draft' || (m.status === 'notice_sent' && type === 'ordinary'), 'Special and unanimous resolutions must be in the meeting notice (s 72(2)(c)) — add them before the notice is sent.');
      mo.meetingId = m.id;
      m.agenda.push({ id: newId('ag'), title: `${type[0].toUpperCase()}${type.slice(1)} resolution: ${mo.title}`, kind: 'motion', motionId: mo.id });
    } else {
      const noticeDate = optDate(p.noticeDate, 'Notice date') || ctx.today;
      const closing = date(p.closingDate || addDays(noticeDate, STATUTORY.ballotNoticeDays), 'Closing date');
      if (!p.urgent && tierOf(oc) !== 5) assert(closing >= addDays(noticeDate, STATUTORY.ballotNoticeDays), 'Ballot closing date must be at least 14 days after the notice (s 85) unless the matter is urgent');
      mo.ballot = { noticeDate, closingDate: closing, urgent: Boolean(p.urgent) };
    }
    oc.motions.push(mo);
    return { summary: `Created ${type} resolution “${mo.title}” (${via})`, id: mo.id };
  },

  castVote(oc, p, ctx) {
    const mo = find(oc.motions, p.motionId, 'Motion');
    assert(mo.status === 'open', 'Voting on this motion has closed');
    const lot = find(oc.lots, p.lotId, 'Lot');
    if (ctx.role !== 'admin') assert(ctx.lotId === lot.id, 'You can only vote for your own lot');
    if (mo.via === 'ballot') assert(ctx.today <= mo.ballot.closingDate, 'The ballot has closed');
    assert(['for', 'against', 'abstain'].includes(p.vote), 'Vote must be for, against or abstain');
    mo.votes = mo.votes.filter((v) => v.lotId !== lot.id);
    mo.votes.push({ lotId: lot.id, vote: p.vote, by: ctx.actor?.email || 'admin', proxy: str(p.proxy, 120), at: ctx.today });
    return { summary: `Vote recorded for Lot ${lot.number} on “${mo.title}”` };
  },

  closeBallot(oc, p, ctx) {
    const mo = find(oc.motions, p.motionId, 'Motion');
    assert(mo.via === 'ballot' && mo.status === 'open', 'Not an open ballot');
    const allVoted = mo.votes.length === oc.lots.length;
    assert(allVoted || ctx.today >= mo.ballot.closingDate || p.force, `The ballot closes on ${mo.ballot.closingDate}; every lot has not voted yet`);
    mo.decidedAt = ctx.today;
    const r = tally(oc, mo, { today: ctx.today });
    mo.status = r.result === 'interim_special' ? 'failed' : r.result;
    mo.rule = r.rule;
    mo.tally = { for: r.forCount, against: r.againstCount, abstain: r.abstain };
    mo.warnings = r.warnings;
    return { summary: `Ballot “${mo.title}”: ${mo.status}` };
  },

  withdrawMotion(oc, p) {
    const mo = find(oc.motions, p.motionId, 'Motion');
    assert(mo.status === 'open', 'Only open motions can be withdrawn');
    mo.status = 'withdrawn';
    for (const m of oc.meetings) m.agenda = m.agenda.filter((a) => a.motionId !== mo.id);
    return { summary: `Withdrew “${mo.title}”` };
  },

  // ------------------------------------------------------------ insurance
  upsertInsurance(oc, p) {
    const data = {
      kind: ['building', 'public_liability', 'office_bearers', 'fidelity', 'other'].includes(p.kind) ? p.kind : 'building',
      insurer: str(p.insurer, 120), policyNo: str(p.policyNo, 60), broker: str(p.broker, 120),
      from: date(p.from, 'Start date'), to: date(p.to, 'End date'),
      sumInsuredCents: toCents(p.sumInsured), premiumCents: toCents(p.premium),
      premiumDue: optDate(p.premiumDue, 'Premium due'), premiumPaidDate: optDate(p.premiumPaidDate, 'Premium paid'),
      excessCents: toCents(p.excess), certificateDocId: p.certificateDocId || null, notes: str(p.notes, 500),
    };
    assert(data.to > data.from, 'Policy end must be after its start');
    if (data.kind === 'public_liability') assert(data.sumInsuredCents >= STATUTORY.publicLiabilityMinCents || p.acknowledgeBelowMinimum, 'Public liability cover must be at least $20,000,000 (Regulations). Tick to acknowledge if recording a non-compliant policy.');
    if (p.id) { Object.assign(find(oc.insurance, p.id, 'Policy'), data); return { summary: `Updated ${data.kind} policy ${data.policyNo}` }; }
    const pol = { id: newId('ins'), ...data };
    oc.insurance.push(pol);
    return { summary: `Recorded ${data.kind.replace('_', ' ')} policy ${data.policyNo} (${data.from} → ${data.to})`, id: pol.id };
  },

  addValuation(oc, p) {
    const v = { id: newId('val'), date: date(p.date, 'Valuation date'), valuer: str(p.valuer, 120), amountCents: toCents(p.amount), documentId: p.documentId || null };
    assert(v.amountCents > 0, 'Valuation amount is required');
    oc.valuations.push(v);
    return { summary: `Recorded valuation ${v.date}` };
  },

  // ------------------------------------------------------------ maintenance
  reportMaintenance(oc, p, ctx) {
    const w = {
      id: newId('wo'), title: str(p.title, 160), description: str(p.description, 3000), location: str(p.location, 120),
      priority: ['urgent', 'high', 'normal', 'low'].includes(p.priority) ? p.priority : 'normal', status: 'reported',
      reportedAt: ctx.today, reportedBy: ctx.actor?.email || '', reportedLotId: p.lotId || ctx.lotId || null, quotes: [], log: [{ at: ctx.today, note: 'Reported' }],
    };
    assert(w.title, 'Describe the problem');
    oc.maintenance.push(w);
    return { summary: `Repair request: ${w.title}`, id: w.id };
  },

  updateMaintenance(oc, p, ctx) {
    const w = find(oc.maintenance, p.id, 'Repair');
    if (p.quote) {
      w.quotes.push({ id: newId('q'), supplier: str(p.quote.supplier, 120), amountCents: toCents(p.quote.amount), documentId: p.quote.documentId || null, at: ctx.today });
      if (w.status === 'reported') w.status = 'quoting';
    }
    if (p.status) {
      assert(['reported', 'quoting', 'approved', 'in_progress', 'done', 'cancelled'].includes(p.status), 'Unknown status');
      if (p.status === 'approved') {
        assert(p.approval || p.resolutionId, 'Record who approved the work (OC resolution or committee decision)');
        w.approval = str(p.approval, 200);
        w.resolutionId = p.resolutionId || null;
        w.approvedQuoteId = p.quoteId || null;
      }
      if (p.status === 'done') w.completedAt = ctx.today;
      w.status = p.status;
    }
    if (p.note) w.log.push({ at: ctx.today, note: str(p.note, 500) });
    else if (p.status) w.log.push({ at: ctx.today, note: `Status → ${p.status}` });
    return { summary: `Updated repair “${w.title}”` };
  },

  // ------------------------------------------------------------ certificates
  addCertificateRequest(oc, p, ctx) {
    const turnaround = CERT_FEES[p.turnaround] ? p.turnaround : 'standard';
    const cap = feeCapCents(CERT_FEES[turnaround].units, oc.settings.feeUnit.value);
    const fee = p.fee === undefined || p.fee === '' ? cap : toCents(p.fee);
    assert(fee <= cap, `The fee cannot exceed the statutory maximum of $${(cap / 100).toFixed(2)} for ${CERT_FEES[turnaround].label} (Regs 2018)`);
    const lot = find(oc.lots, p.lotId, 'Lot');
    const c = {
      id: newId('cert'), lotId: lot.id, applicant: str(p.applicant, 160), applicantEmail: str(p.applicantEmail, 200),
      requestedAt: optDate(p.requestedAt, 'Request date') || ctx.today, turnaround, feeCents: fee,
      feePaidAt: optDate(p.feePaidAt, 'Fee paid date'), issuedAt: '',
    };
    assert(c.applicant, 'Applicant name is required');
    oc.certificates.push(c);
    return { summary: `Certificate request for Lot ${lot.number} from ${c.applicant}`, id: c.id };
  },

  updateCertificate(oc, p, ctx) {
    const c = find(oc.certificates, p.id, 'Certificate');
    if (p.feePaidAt !== undefined) c.feePaidAt = optDate(p.feePaidAt, 'Fee paid date');
    if (p.issue) {
      assert(c.feePaidAt, 'Record the fee as paid before issuing (the 10-business-day clock starts on payment)');
      c.issuedAt = optDate(p.issuedAt, 'Issue date') || ctx.today;
      if (c.feeCents > 0) {
        oc.transactions.push({
          id: newId('tx'), date: c.feePaidAt, type: 'income', fund: 'admin', category: 'Certificate fees',
          payee: c.applicant, description: `OC certificate ${lotLabel(oc, c.lotId)}`, amountCents: c.feeCents, gstCents: 0, ref: c.id,
        });
      }
    }
    return { summary: `Certificate ${c.issuedAt ? 'issued' : 'updated'} for ${lotLabel(oc, c.lotId)}` };
  },

  // ------------------------------------------------------------ disputes (Pt 10, model rule 6)
  raiseDispute(oc, p, ctx) {
    const d = {
      id: newId('dsp'), subject: str(p.subject, 160), description: str(p.description, 3000),
      raisedByLotId: p.raisedByLotId || ctx.lotId || null, againstLotId: p.againstLotId || null,
      kind: ['rules', 'fees', 'common_property', 'other'].includes(p.kind) ? p.kind : 'rules',
      stage: 'complaint', raisedAt: ctx.today, nextStepDue: addDays(ctx.today, 14),
      events: [{ at: ctx.today, stage: 'complaint', note: 'Complaint lodged with the OC' }],
    };
    assert(d.subject, 'Subject is required');
    oc.disputes.push(d);
    return { summary: `Dispute raised: ${d.subject}`, id: d.id };
  },

  advanceDispute(oc, p, ctx) {
    const d = find(oc.disputes, p.id, 'Dispute');
    const stages = {
      meeting: 14, // model rule 6: parties meet within 14 days
      notice_to_rectify: 28, // s 155: at least 28 days to rectify
      final_notice: 28, // s 157
      cav: 30,
      vcat: 60,
      resolved: null,
      withdrawn: null,
    };
    assert(p.stage in stages, 'Unknown stage');
    d.stage = p.stage;
    d.nextStepDue = stages[p.stage] ? addDays(ctx.today, stages[p.stage]) : null;
    d.events.push({ at: ctx.today, stage: p.stage, note: str(p.note, 1000) });
    return { summary: `Dispute “${d.subject}” → ${p.stage.replace(/_/g, ' ')}` };
  },

  // ------------------------------------------------------------ register extras
  addContract(oc, p) {
    const c = { id: newId('con'), supplier: str(p.supplier, 120), service: str(p.service, 200), start: optDate(p.start), end: optDate(p.end), amountCents: toCents(p.amount), documentId: p.documentId || null };
    assert(c.supplier, 'Supplier is required');
    oc.contracts.push(c);
    return { summary: `Recorded contract with ${c.supplier}` };
  },

  addOrderNotice(oc, p) {
    const n = { id: newId('ord'), date: date(p.date), issuer: str(p.issuer, 120), description: str(p.description, 1000), status: str(p.status, 40) || 'open' };
    oc.ordersNotices.push(n);
    return { summary: `Recorded notice/order from ${n.issuer}` };
  },

  // ------------------------------------------------------------ documents
  addDocument(oc, p, ctx) {
    const d = {
      id: p.id || newId('doc'), title: str(p.title, 200), category: str(p.category, 60) || 'Other', date: optDate(p.date) || ctx.today,
      fileId: p.fileId || null, fileName: str(p.fileName, 200), size: Number(p.size) || 0, mime: str(p.mime, 100), url: str(p.url, 500),
      uploadedBy: ctx.actor?.email || '', uploadedAt: ctx.today,
    };
    assert(d.title, 'Document title is required');
    oc.documents.push(d);
    return { summary: `Added document “${d.title}”`, id: d.id };
  },

  removeDocument(oc, p) {
    const d = find(oc.documents, p.id, 'Document');
    assert(p.confirm === true, 'Deleting a record needs explicit confirmation (records must be kept 7 years, s 145)');
    oc.documents = oc.documents.filter((x) => x.id !== d.id);
    return { summary: `Removed document “${d.title}”`, fileId: d.fileId };
  },

  // ------------------------------------------------------------ obligations & tasks
  completeObligation(oc, p, ctx) {
    assert(str(p.key), 'Obligation key required');
    assert(str(p.note), 'Add a short note of what was done (evidence for the record)');
    oc.completions[p.key] = { at: ctx.today, by: ctx.actor?.email || '', note: str(p.note, 500), documentId: p.documentId || null };
    return { summary: `Marked done: ${p.title || p.key}` };
  },

  reopenObligation(oc, p) {
    delete oc.completions[p.key];
    return { summary: `Reopened: ${p.key}` };
  },

  addTask(oc, p, ctx) {
    const t = { id: newId('task'), title: str(p.title, 200), due: optDate(p.due), note: str(p.note, 500), done: false, createdBy: ctx.actor?.email || '' };
    assert(t.title, 'Task title is required');
    oc.tasks.push(t);
    return { summary: `Task: ${t.title}` };
  },

  toggleTask(oc, p) {
    const t = find(oc.tasks, p.id, 'Task');
    t.done = !t.done;
    return { summary: `${t.done ? 'Completed' : 'Reopened'} task: ${t.title}` };
  },

  // ------------------------------------------------------------ members (portal access)
  setMember(oc, p, ctx) {
    const email = str(p.email, 200).toLowerCase();
    assert(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), 'A valid email is required');
    const role = p.role === 'admin' ? 'admin' : 'owner';
    if (p.lotId) find(oc.lots, p.lotId, 'Lot');
    const existing = oc.members.find((m) => m.email === email);
    if (existing) {
      if (existing.role === 'admin' && role !== 'admin') assert(oc.members.filter((m) => m.role === 'admin').length > 1, 'The OC must keep at least one administrator');
      Object.assign(existing, { role, lotId: p.lotId || null });
      return { summary: `Updated access for ${email}` };
    }
    oc.members.push({ email, role, lotId: p.lotId || null, userId: null, invitedAt: ctx.today, joinedAt: '' });
    return { summary: `Invited ${email} as ${role}`, invited: email };
  },

  removeMember(oc, p) {
    const email = str(p.email).toLowerCase();
    const m = oc.members.find((x) => x.email === email);
    assert(m, 'Member not found');
    if (m.role === 'admin') assert(oc.members.filter((x) => x.role === 'admin').length > 1, 'The OC must keep at least one administrator');
    oc.members = oc.members.filter((x) => x !== m);
    return { summary: `Removed access for ${email}`, removed: m };
  },
};

export function standardAgmAgenda(oc) {
  const items = [
    'Confirm quorum and appoint the chair of the meeting',
    'Confirm the minutes of the previous AGM (s 71(2)(i))',
    'Receive the financial statements for the last financial year (s 71(2)(e))',
    'Report on insurance held by the owners corporation (s 71(2)(c))',
    'Report on fees fixed during the year (s 71(2)(d))',
    'Consider and approve the proposed annual budget and fees (s 71(2)(f))',
    'Elect the chairperson and secretary (s 98, s 99)',
  ];
  if (tierOf(oc) <= 3) items.push('Elect the committee (s 71(2)(a))');
  else items.push('Decide whether to elect a committee (optional for tier 4)');
  items.push('Any delegations to the committee or office holders (s 71(2)(g))');
  if (oc.valuations.length) items.push('Table the valuer’s report, if received since the last general meeting (s 65(3))');
  if (oc.disputes.length) items.push('Report on disputes dealt with under Part 10 (s 159)');
  items.push('General business');
  return items;
}

export const COMMANDS = Object.keys(handlers);

/**
 * Apply a command. ctx = { actor: {userId,email,name}, role: 'admin'|'owner', lotId, today, now }.
 * Returns { oc, result } with oc.version incremented and an audit entry appended.
 */
export function applyCommand(ocIn, command, ctx = {}) {
  const h = handlers[command?.type];
  if (!h) throw new OcError(`Unknown action: ${command?.type}`, 'unknown_command');
  const role = ctx.role || 'admin';
  if (role !== 'admin' && !OWNER_COMMANDS.has(command.type)) {
    throw new OcError('Only the OC administrators (office holders) can do this. Ask your secretary or chairperson.', 'forbidden', 403);
  }
  const today = ctx.today || todayIso();
  const now = ctx.now || new Date().toISOString();
  const oc = clone(ocIn);
  const result = h(oc, command.payload || {}, { ...ctx, role, today, now }) || {};
  oc.version = (oc.version || 0) + 1;
  oc.updatedAt = now;
  oc.audit.push({ at: now, by: ctx.actor?.email || 'system', type: command.type, summary: result.summary || command.type });
  if (oc.audit.length > 1000) oc.audit = oc.audit.slice(-1000);
  return { oc, result };
}

export { lotById };
