import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as oc from '../src/index.js';

const TODAY = '2026-11-26';
const admin = (today = TODAY) => ({ actor: { email: 'sec@example.com' }, role: 'admin', today });

function threeLotOc({ ents = [40, 30, 30], gst = false } = {}) {
  let o = oc.emptyOc({ id: 't' });
  o.members.push({ id: 'mem_admin', label: 'Secretary', userId: 'u-admin', role: 'admin', lotId: null });
  const run = (type, payload, ctx = admin()) => { const r = oc.applyCommand(o, { type, payload }, ctx); o = r.oc; return r.result; };
  run('updateProfile', { name: 'Test OC', planNumber: 'ps 1 2 3', gstRegistered: gst, bank: { name: 'OC1', bsb: '000-000', account: '1' } });
  const ids = ents.map((e, i) => run('upsertLot', { number: String(i + 1), entitlement: e, liability: e, owners: [{ name: `Owner ${i + 1}`, postalAddress: 'x' }] }).id);
  return { get: () => o, run, ids };
}

/** Pass a motion through a properly noticed meeting (or a ballot for tier 5). */
function passMotion(t, { title = 'Motion', category = 'general', type = 'ordinary', meetingDate = '2026-06-20', votes } = {}) {
  const noticeDay = oc.addDays(meetingDate, -20);
  const mtg = t.run('createMeeting', { type: 'SGM', date: meetingDate }, admin(oc.addDays(noticeDay, -5))).id;
  const mo = t.run('createMotion', { meetingId: mtg, type, title, category }, admin(oc.addDays(noticeDay, -5))).id;
  t.run('sendMeetingNotice', { id: mtg, date: noticeDay }, admin(noticeDay));
  t.ids.forEach((id, i) => t.run('castVote', { motionId: mo, lotId: id, vote: votes ? votes[i] : 'for' }, admin(meetingDate)));
  t.run('recordMeetingHeld', { id: mtg, attendance: t.ids.map((lotId) => ({ lotId, mode: 'person' })) }, admin(meetingDate));
  return mo;
}

// ------------------------------------------------------------ util
test('allocate splits to the cent and favours earlier lots on ties', () => {
  assert.deepEqual(oc.allocate(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(oc.allocate(1000001, [40, 30, 30]), [400001, 300000, 300000]);
  for (const total of [1, 99, 12345, 987654]) {
    assert.equal(oc.sum(oc.allocate(total, [37, 29, 34])), total);
  }
  assert.throws(() => oc.allocate(100, [0, 0]), /liability is zero/);
});

test('financial year, months and business days', () => {
  assert.deepEqual(oc.financialYear('2026-11-26'), { start: '2026-07-01', end: '2027-06-30', label: '2026-27' });
  assert.deepEqual(oc.financialYear('2026-06-30'), { start: '2025-07-01', end: '2026-06-30', label: '2025-26' });
  assert.deepEqual(oc.financialYear('2026-03-01', '12-31'), { start: '2026-01-01', end: '2026-12-31', label: '2026' });
  assert.equal(oc.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(oc.addMonths('2025-10-01', 15), '2027-01-01');
  assert.equal(oc.addBusinessDays('2026-11-27', 10), '2026-12-11'); // Fri + 10 business days
});

// ------------------------------------------------------------ tiers
test('tier engine follows s 7', () => {
  assert.equal(oc.computeTier({ lotCount: 2 }), 5);
  assert.equal(oc.computeTier({ lotCount: 3 }), 4);
  assert.equal(oc.computeTier({ lotCount: 9 }), 4);
  assert.equal(oc.computeTier({ lotCount: 10 }), 3);
  assert.equal(oc.computeTier({ lotCount: 3, servicesOnly: true }), 5);
  const r5 = oc.requirements(5);
  assert.equal(r5.agm, 'exempt');
  assert.equal(r5.insurance, 'exempt');
  const r4 = oc.requirements(4);
  assert.equal(r4.agm, 'required');
  assert.equal(r4.committee, 'optional');
  assert.equal(r4.financialStatements, 'required_if_fees');
});

// ------------------------------------------------------------ levies
function approvedBudget(t, amount = '10000.01', fyStart = '2026-07-01') {
  const mo = passMotion(t, { title: 'Budget', category: 'budget' });
  const b = t.run('saveBudget', { fyStart, lines: [{ fund: 'admin', category: 'Insurance', amount }, { fund: 'maintenance', category: 'Fund', amount: '999.99' }] }, admin('2026-06-01')).id;
  t.run('approveBudget', { id: b, resolutionId: mo }, admin('2026-06-20'));
  return b;
}

test('levy run reconciles to the budget to the cent, with and without GST', () => {
  for (const gst of [false, true]) {
    const t = threeLotOc({ ents: [37, 29, 34], gst });
    const b = approvedBudget(t);
    const plan = oc.planLevyRun(t.get(), t.get().budgets.find((x) => x.id === b));
    assert.ok(plan.check.reconciles, JSON.stringify(plan.check));
    const expected = gst ? Math.round(1000001 * 1.1) + Math.round(99999 * 1.1) : 1000001 + 99999;
    assert.equal(plan.check.actualCents, expected);
    assert.equal(plan.lines.length, 3 * 4 * 2); // lots x quarters x funds
    t.run('raiseFees', { budgetId: b }, admin('2026-06-25'));
    assert.deepEqual(oc.checkInvariants(t.get()), []);
    assert.throws(() => t.run('raiseFees', { budgetId: b }, admin('2026-06-26')), /already been raised/);
  }
});

test('fees cannot be raised or approved without a resolution of the right purpose', () => {
  const t = threeLotOc();
  const b = t.run('saveBudget', { fyStart: '2026-07-01', lines: [{ category: 'X', amount: '100' }] }).id;
  assert.throws(() => t.run('approveBudget', { id: b }), /needs an OC resolution/);
  assert.throws(() => t.run('raiseFees', { budgetId: b }), /approved budget/);
  const repairs = passMotion(t, { title: 'Fix the fence', category: 'expenditure' });
  assert.throws(() => t.run('approveBudget', { id: b, resolutionId: repairs }), /was not a resolution about/);
});

test('a resolution can only be used once', () => {
  const t = threeLotOc();
  const mo = passMotion(t, { title: 'Budget', category: 'budget' });
  const b1 = t.run('saveBudget', { fyStart: '2026-07-01', lines: [{ category: 'X', amount: '100' }] }).id;
  const b2 = t.run('saveBudget', { fyStart: '2027-07-01', lines: [{ category: 'X', amount: '100' }] }).id;
  t.run('approveBudget', { id: b1, resolutionId: mo });
  assert.throws(() => t.run('approveBudget', { id: b2, resolutionId: mo }), /already been used/);
});

test('arrears ladder needs a recorded fee notice: fee notice → final notice (s 32) → VCAT (s 163)', () => {
  const t = threeLotOc();
  const b = approvedBudget(t);
  t.run('raiseFees', { budgetId: b }, admin('2026-06-01'));
  let o = t.get();
  const q1 = o.levies.find((l) => l.lotId === t.ids[2] && l.fund === 'admin' && l.period.index === 1);
  assert.equal(q1.issueDate, '2026-06-03');
  assert.equal(q1.dueDate, '2026-07-01');
  assert.equal(oc.levyStatus(o, q1, '2026-06-02').stage, 'scheduled');
  // No fee notice recorded: not legally overdue — no final notice and no interest (s 31).
  const noNotice = oc.levyStatus(o, q1, '2026-08-01');
  assert.equal(noNotice.stage, 'due');
  assert.equal(noNotice.finalNoticeAvailable, false);
  assert.equal(noNotice.needsFeeNotice, true);
  assert.throws(() => t.run('recordNotice', { type: 'final', levyIds: [q1.id] }, admin('2026-08-01')), /s 32/);
  assert.ok(oc.buildObligations(o, '2026-06-10').some((x) => x.title.startsWith('Send') && x.title.includes('fee notice')));
  // Fee notice given on 3 June.
  assert.throws(() => t.run('recordNotice', { type: 'fee', levyIds: [q1.id], date: '2026-06-01' }, admin('2026-06-05')), /not due to be given/);
  t.run('recordNotice', { type: 'fee', levyIds: [q1.id], date: '2026-06-03' }, admin('2026-06-05'));
  o = t.get();
  const lev1 = o.levies.find((l) => l.id === q1.id);
  assert.equal(oc.levyStatus(o, lev1, '2026-06-20').stage, 'due');
  const od = oc.levyStatus(o, lev1, '2026-07-02');
  assert.equal(od.stage, 'overdue');
  assert.equal(od.finalNoticeAvailable, true);
  t.run('recordNotice', { type: 'final', levyIds: [q1.id], date: '2026-07-05' }, admin('2026-07-05'));
  const lev = t.get().levies.find((l) => l.id === q1.id);
  assert.equal(oc.levyStatus(t.get(), lev, '2026-08-02').stage, 'final_notice');
  assert.equal(oc.levyStatus(t.get(), lev, '2026-08-03').stage, 'vcat_eligible');
  const vcat = oc.buildObligations(t.get(), '2026-08-10').find((x) => x.title.startsWith('VCAT recovery available'));
  assert.ok(vcat);
  assert.match(vcat.how, /ordinary resolution/); // s 18(2): claim ≤ 2× annual fees
});

test('payments mirror into the cash book, cannot exceed the amount owing, and not on voided fees', () => {
  const t = threeLotOc();
  const b = approvedBudget(t);
  t.run('raiseFees', { budgetId: b }, admin('2026-06-01'));
  const lev = t.get().levies[0];
  assert.throws(() => t.run('recordPayment', { levyId: lev.id, amount: (lev.amountCents / 100 + 1).toFixed(2) }), /exceeds/);
  t.run('recordPayment', { levyId: lev.id, amount: (lev.amountCents / 100).toFixed(2), date: '2026-06-10' });
  assert.equal(oc.levyStatus(t.get(), t.get().levies[0], TODAY).stage, 'paid');
  assert.equal(t.get().transactions.filter((x) => x.levyId === lev.id).length, 1);
  assert.deepEqual(oc.checkInvariants(t.get()), []);
  const other = t.get().levies[1];
  t.run('voidLevy', { id: other.id, reason: 'duplicate' });
  assert.throws(() => t.run('recordPayment', { levyId: other.id, amount: '1' }), /voided/);
});

test('penalty interest: general-meeting resolution about interest, capped (s 29); waivers recorded', () => {
  const t = threeLotOc();
  assert.throws(() => t.run('updateSettings', { penaltyInterest: { enabled: true, rate: 12 } }), /cannot exceed/);
  assert.throws(() => t.run('updateSettings', { penaltyInterest: { enabled: true, rate: 10 } }), /needs an OC resolution/);
  const ballot = t.run('createMotion', { via: 'ballot', title: 'Interest', category: 'interest', noticeDate: '2026-10-01', closingDate: '2026-10-20' }, admin('2026-10-01')).id;
  t.ids.forEach((id) => t.run('castVote', { motionId: ballot, lotId: id, vote: 'for' }, { role: 'owner', lotId: id, actor: {}, today: '2026-10-05' }));
  t.run('closeBallot', { motionId: ballot }, admin('2026-10-05'));
  assert.throws(() => t.run('updateSettings', { penaltyInterest: { enabled: true, rate: 10, resolutionId: ballot } }), /general meeting/);
  const mtg = passMotion(t, { title: 'Interest', category: 'interest', meetingDate: '2026-11-01' });
  t.run('updateSettings', { penaltyInterest: { enabled: true, rate: 10, resolutionId: mtg } });
  assert.equal(t.get().settings.penaltyInterest.enabled, true);
});

// ------------------------------------------------------------ voting
test('3-lot thresholds: quorum 2, special resolution needs all 3 at a meeting; s 97 interim special', () => {
  const t = threeLotOc();
  const o = t.get();
  assert.deepEqual(oc.thresholds(o), { quorumLots: 2, specialLots: 3, interimSpecialForLots: 2, interimSpecialMaxAgainst: 0, unanimousLots: 3, specialMeansUnanimous: false });
  assert.equal(oc.quorum(o, [t.ids[0]]).met, false);
  assert.equal(oc.quorum(o, [t.ids[0], t.ids[1]]).met, true);
  const special = { type: 'special', via: 'meeting', votes: [{ lotId: t.ids[0], vote: 'for' }, { lotId: t.ids[1], vote: 'for' }, { lotId: t.ids[2], vote: 'against' }] };
  assert.equal(oc.tally(o, special).result, 'failed');
  const interim = { ...special, decidedAt: '2026-11-01', votes: special.votes.slice(0, 2) };
  const r = oc.tally(o, interim);
  assert.equal(r.result, 'interim_special');
  assert.equal(r.effectiveFrom, '2026-11-30');
  // By ballot, s 96(a) uses entitlement (70% fails) but s 97(1) also applies to ballots.
  const b = oc.tally(o, { type: 'special', via: 'ballot', decidedAt: '2026-11-01', votes: special.votes.slice(0, 2) });
  assert.equal(b.result, 'interim_special');
  // s 97(1A): meeting with quorum and no votes against, even with 1 vote for.
  const oneFor = oc.tally(o, { type: 'special', via: 'meeting', decidedAt: '2026-11-01', votes: [{ lotId: t.ids[0], vote: 'for' }, { lotId: t.ids[1], vote: 'abstain' }] }, { present: [t.ids[0], t.ids[1]] });
  assert.equal(oneFor.result, 'interim_special');
  assert.match(oneFor.rule, /97\(1A\)/);
});

test('s 97(5): a petition by owners with more than 25% of the votes stops an interim special resolution', () => {
  const t = threeLotOc();
  const mo = t.run('createMotion', { via: 'ballot', type: 'special', title: 'New pet rule', category: 'rules', noticeDate: '2026-10-01', closingDate: '2026-10-20' }, admin('2026-10-01')).id;
  [0, 1].forEach((i) => t.run('castVote', { motionId: mo, lotId: t.ids[i], vote: 'for' }, { role: 'owner', lotId: t.ids[i], actor: {}, today: '2026-10-05' }));
  t.run('closeBallot', { motionId: mo }, admin('2026-10-21'));
  let m = t.get().motions[0];
  assert.equal(m.status, 'interim_special');
  assert.ok(oc.buildObligations(t.get(), '2026-10-22').some((x) => x.key === `isr-notice-${mo}`));
  t.run('recordPetition', { motionId: mo, lotIds: [t.ids[2]], receivedAt: '2026-11-01' }, admin('2026-11-01'));
  m = t.get().motions[0];
  assert.equal(m.status, 'lapsed'); // 1 of 3 lots = 33% > 25%
  assert.equal(oc.inForce(m, '2026-12-01'), false);
});

test('tier 5 (two lots): a special resolution means unanimous (s 7A(2))', () => {
  const t = threeLotOc({ ents: [80, 20] });
  const o = t.get();
  assert.equal(oc.tierOf(o), 5);
  assert.equal(oc.thresholds(o).specialLots, 2);
  const r = oc.tally(o, { type: 'special', via: 'ballot', votes: [{ lotId: t.ids[0], vote: 'for' }] });
  assert.equal(r.result, 'failed'); // 80% entitlement would pass s 96(a), but s 7A(2) requires both lots
  assert.equal(oc.tally(o, { type: 'special', via: 'ballot', votes: t.ids.map((id) => ({ lotId: id, vote: 'for' })) }).result, 'passed');
});

test('s 89B: owners in arrears cannot vote on ordinary resolutions; payments count 4 business days before', () => {
  const t = threeLotOc();
  const b = approvedBudget(t);
  t.run('raiseFees', { budgetId: b }, admin('2026-06-01'));
  const lot3 = t.get().levies.filter((l) => l.lotId === t.ids[2] && l.period.index === 1);
  // Without a fee notice the fees are not due and payable, so no loss of vote.
  assert.equal(oc.inArrearsForVote(t.get(), t.ids[2], '2026-08-03'), false);
  t.run('recordNotice', { type: 'fee', levyIds: lot3.map((l) => l.id), date: '2026-06-03' }, admin('2026-06-03'));
  // Vote on Monday 3 Aug 2026; payment on Wed 29 Jul is only 3 business days before.
  for (const l of lot3) t.run('recordPayment', { levyId: l.id, amount: (l.amountCents / 100).toFixed(2), date: '2026-07-29' }, admin('2026-07-29'));
  assert.equal(oc.inArrearsForVote(t.get(), t.ids[2], '2026-08-03'), true);
  assert.equal(oc.inArrearsForVote(t.get(), t.ids[2], '2026-08-04'), false);
});

test('quorum can be met on entitlement when lots are not (s 77)', () => {
  const t = threeLotOc({ ents: [60, 20, 20] });
  const q = oc.quorum(t.get(), [t.ids[0]]);
  assert.equal(q.met, true);
  assert.equal(q.basis, 'entitlement');
});

test('ordinary resolution without quorum is interim for 29 days (s 78) and can be challenged', () => {
  const t = threeLotOc({ ents: [30, 30, 40] });
  const mtg = t.run('createMeeting', { type: 'SGM', date: '2026-12-20' }).id;
  const mo = t.run('createMotion', { meetingId: mtg, type: 'ordinary', title: 'Paint fence', category: 'expenditure' }).id;
  t.run('sendMeetingNotice', { id: mtg, date: '2026-11-26' });
  assert.throws(() => t.run('castVote', { motionId: mo, lotId: t.ids[0], vote: 'for' }, admin('2026-12-01')), /at or after the meeting/);
  t.run('castVote', { motionId: mo, lotId: t.ids[0], vote: 'for' }, admin('2026-12-20'));
  t.run('recordMeetingHeld', { id: mtg, attendance: [{ lotId: t.ids[0], mode: 'person' }] }, admin('2026-12-20'));
  const m = t.get().motions.find((x) => x.id === mo);
  assert.equal(m.status, 'interim');
  assert.equal(m.effectiveFrom, '2027-01-18');
  assert.equal(oc.inForce(m, '2027-01-17'), false);
  assert.equal(oc.inForce(m, '2027-01-18'), true);
  t.run('recordInterimChallenge', { motionId: mo, noticeAt: '2027-01-05' }, admin('2027-01-05'));
  assert.equal(oc.inForce(t.get().motions.find((x) => x.id === mo), '2027-02-01'), false);
});

test('meetings cannot be recorded as held without notice, early, or in the future', () => {
  const t = threeLotOc();
  const m = t.run('createMeeting', { type: 'AGM', date: '2026-12-17' }).id;
  t.run('saveBudget', { fyStart: '2026-07-01', lines: [{ category: 'X', amount: '100' }] });
  assert.throws(() => t.run('recordMeetingHeld', { id: m, attendance: [] }), /notice as sent/);
  t.run('sendMeetingNotice', { id: m, date: TODAY });
  assert.throws(() => t.run('recordMeetingHeld', { id: m, attendance: [] }), /before the day it happens/);
  assert.throws(() => t.run('recordMeetingHeld', { id: m, heldDate: TODAY, attendance: [] }), /at least 14 days after the notice/);
  t.run('recordMeetingHeld', { id: m, heldDate: '2026-12-18', attendance: t.ids.map((lotId) => ({ lotId, mode: 'person' })) }, admin('2026-12-18'));
  assert.equal(t.get().meetings[0].date, '2026-12-18'); // the date it was actually held
});

test('ballot: 14 days notice (s 85), quorum of returns (s 86), no early close, blanks rejected', () => {
  const t = threeLotOc();
  assert.throws(() => t.run('createMotion', { via: 'ballot', title: 'X', noticeDate: '2026-11-26', closingDate: '2026-12-01' }), /14 days/);
  assert.throws(() => t.run('createMotion', { via: 'ballot', title: 'Spend $____ on ____' }), /Fill in the blanks/);
  const mo = t.run('createMotion', { via: 'ballot', title: 'X', noticeDate: '2026-11-26' }).id;
  t.run('castVote', { motionId: mo, lotId: t.ids[0], vote: 'for' }, { role: 'owner', lotId: t.ids[0], actor: {}, today: TODAY });
  assert.throws(() => t.run('closeBallot', { motionId: mo, force: true }, admin('2026-12-01')), /counted early/);
  t.run('closeBallot', { motionId: mo }, admin('2026-12-11'));
  assert.equal(t.get().motions[0].status, 'failed');
});

test('admins cannot cast ballot votes for other lots without evidence or a ballot proxy', () => {
  const t = threeLotOc();
  const mo = t.run('createMotion', { via: 'ballot', title: 'X' }).id;
  assert.throws(() => t.run('castVote', { motionId: mo, lotId: t.ids[2], vote: 'against' }), /needs evidence/);
  t.run('castVote', { motionId: mo, lotId: t.ids[2], vote: 'against', evidence: 'Signed ballot paper received 27 Nov' });
  assert.equal(t.get().motions[0].votes[0].evidence, 'Signed ballot paper received 27 Nov');
});

test('owners can vote only for their own lot; admin-only actions are guarded; owners act as their own lot', () => {
  const t = threeLotOc();
  const mo = t.run('createMotion', { via: 'ballot', title: 'X' }).id;
  const ownerCtx = { actor: { userId: 'u2' }, role: 'owner', lotId: t.ids[1], today: TODAY };
  assert.throws(() => t.run('castVote', { motionId: mo, lotId: t.ids[0], vote: 'for' }, ownerCtx), /own lot/);
  t.run('castVote', { motionId: mo, lotId: t.ids[1], vote: 'for' }, ownerCtx);
  assert.throws(() => t.run('addTransaction', { type: 'expense', date: TODAY, amount: '5', approval: 'x' }, ownerCtx), /administrators/);
  assert.throws(() => t.run('addTask', { title: 'x' }, ownerCtx), /administrators/);
  t.run('raiseDispute', { subject: 'Noise', raisedByLotId: t.ids[0], againstLotId: t.ids[2] }, ownerCtx);
  assert.equal(t.get().disputes[0].raisedByLotId, t.ids[1]); // forced to the owner's own lot
  t.run('reportMaintenance', { title: 'Leak', lotId: t.ids[0] }, ownerCtx);
  assert.equal(t.get().maintenance[0].reportedLotId, t.ids[1]);
  assert.throws(() => oc.applyCommand(t.get(), { type: 'constructor' }, admin()), /Unknown action/);
  assert.throws(() => oc.applyCommand(t.get(), { type: '__proto__' }, admin()), /Unknown action/);
});

test('proxy register: individual only, effective from the next meeting, one lot per proxy holder (s 89C, s 89D)', () => {
  const t = threeLotOc();
  assert.throws(() => t.run('registerProxy', { lotId: t.ids[2], proxyName: 'Eastside Property Management', formConfirmed: true }), /individual/);
  const p3 = t.run('registerProxy', { lotId: t.ids[2], proxyName: 'Mia Chen', givenAt: '2026-11-20', deliveredAt: '2026-11-26', formConfirmed: true }).id;
  const p2 = t.run('registerProxy', { lotId: t.ids[1], proxyName: 'Mia Chen', givenAt: '2026-11-20', deliveredAt: '2026-11-26', formConfirmed: true }).id;
  const px = t.get().proxies.find((x) => x.id === p3);
  assert.equal(px.expiresAt, '2027-11-20');
  assert.equal(oc.proxyValidAt(px, '2026-11-26'), false); // delivered that day: not effective until the next meeting
  assert.equal(oc.proxyValidAt(px, '2026-12-20'), true);
  assert.equal(oc.proxyValidAt(px, '2027-11-21'), false);
  const m = t.run('createMeeting', { type: 'SGM', date: '2026-12-20' }).id;
  t.run('sendMeetingNotice', { id: m, date: TODAY });
  assert.throws(() => t.run('recordMeetingHeld', { id: m, attendance: [{ lotId: t.ids[0], mode: 'person' }, { lotId: t.ids[1], mode: 'proxy', proxyId: p2 }, { lotId: t.ids[2], mode: 'proxy', proxyId: p3 }] }, admin('2026-12-20')), /s 89D/);
});

// ------------------------------------------------------------ guards
test('expenses need an approval record; duplicate invoices and negative GST are rejected', () => {
  const t = threeLotOc();
  assert.throws(() => t.run('addTransaction', { type: 'expense', date: TODAY, amount: '50', payee: 'A', invoiceNo: '1' }), /approved/);
  assert.throws(() => t.run('addTransaction', { type: 'expense', date: TODAY, amount: '50', gst: '-5', payee: 'A', approval: 'x' }), /GST/);
  t.run('addTransaction', { type: 'expense', date: TODAY, amount: '50', payee: 'A', invoiceNo: '1', approval: 'Committee 1/11' });
  assert.throws(() => t.run('addTransaction', { type: 'expense', date: TODAY, amount: '50', payee: 'A', invoiceNo: '1', approval: 'x' }), /already recorded/);
  assert.equal(oc.toCents('1.005'), 101);
});

test('special levy: s 24(4) special resolution above twice the annual fees; s 24(2A) benefit basis', () => {
  const t = threeLotOc();
  approvedBudget(t, '1000'); // annual fees $1,999.99
  const ord = passMotion(t, { title: 'Reseal driveway', category: 'levy', meetingDate: '2026-08-01' });
  assert.throws(() => t.run('raiseSpecialLevy', { amount: '5000', purpose: 'Reseal', dueDate: '2027-01-15', resolutionId: ord }), /special resolution/);
  t.run('raiseSpecialLevy', { amount: '3000', purpose: 'Reseal', dueDate: '2027-01-15', resolutionId: ord });
  const sp = passMotion(t, { title: 'Garage door for Lot 3', category: 'levy', type: 'special', meetingDate: '2026-09-01' });
  t.run('raiseSpecialLevy', { amount: '6000', purpose: 'Garage door', dueDate: '2027-01-15', resolutionId: sp, basis: 'benefit', benefitReason: 'Only lot 3 uses it', shares: { [t.ids[2]]: 1 } });
  const levies = t.get().levies.filter((l) => l.description === 'Special levy — Garage door');
  assert.equal(levies.length, 1);
  assert.equal(levies[0].lotId, t.ids[2]);
  assert.equal(levies[0].amountCents, 600000);
});

test('documents: no client-supplied ids; only http(s) links; certificate issued once', () => {
  const t = threeLotOc();
  assert.throws(() => t.run('addDocument', { title: 'x', url: 'javascript:alert(1)' }), /https/);
  t.run('addDocument', { id: 'doc_fixed', title: 'a' });
  assert.notEqual(t.get().documents[0].id, 'doc_fixed');
  const c = t.run('addCertificateRequest', { lotId: t.ids[0], applicant: 'Conv', feePaidAt: '2026-11-20' }).id;
  t.run('updateCertificate', { id: c, issue: true });
  assert.throws(() => t.run('updateCertificate', { id: c, issue: true }), /already issued/);
  assert.equal(t.get().transactions.filter((x) => x.certificateId === c).length, 1);
  assert.throws(() => t.run('completeObligation', { key: '__proto__', note: 'x' }), /Invalid/);
});

test('invites grant access only through a single-use token; audit has no email addresses', () => {
  const t = threeLotOc();
  const r = t.run('setMember', { email: 'raj@example.com', role: 'admin', lotId: t.ids[2] });
  assert.match(r.inviteToken, /^[0-9a-f]{48}$/);
  assert.doesNotMatch(JSON.stringify(t.get().audit), /raj@example\.com/);
  const m = t.get().members.find((x) => x.id === r.memberId);
  assert.equal(m.userId, null);
});

test('insurance requirements follow s 59–63 and s 7A', () => {
  const t = threeLotOc();
  let req = oc.insuranceRequirements(t.get());
  assert.equal(req.building, true);
  assert.equal(req.publicLiability, true);
  t.run('updateProfile', { hasCommonPropertyBuildings: false });
  req = oc.insuranceRequirements(t.get());
  assert.equal(req.building, false);
  assert.equal(req.publicLiability, true); // common property still needs PL (s 60)
  t.run('updateProfile', { multiLevel: true });
  assert.equal(oc.insuranceRequirements(t.get()).building, true); // s 61
  const two = threeLotOc({ ents: [50, 50] });
  assert.equal(oc.insuranceRequirements(two.get()).publicLiability, false);
});

test('statements start at a mid-year opening balance and reconcile to the cash book', () => {
  const t = threeLotOc();
  t.run('addTransaction', { type: 'expense', date: '2026-08-01', amount: '500', approval: 'x' });
  t.run('updateSettings', { openingBalance: { date: '2026-09-01', admin: '1000' } });
  t.run('addTransaction', { type: 'expense', date: '2026-10-01', amount: '100', approval: 'x' });
  const fs = oc.financialStatement(t.get(), '2026-11-01');
  assert.equal(fs.funds[0].openingCents, 100000);
  assert.equal(fs.funds[0].closingCents, 90000);
  assert.equal(oc.fundBalances(t.get(), fs.fy.end).admin, 90000);
  assert.ok(fs.reconciles);
});

test('certificate fee cannot exceed the statutory cap; due 10 business days after payment', () => {
  const t = threeLotOc();
  assert.throws(() => t.run('addCertificateRequest', { lotId: t.ids[0], applicant: 'Conv', turnaround: 'standard', fee: '200' }), /statutory maximum/);
  t.run('addCertificateRequest', { lotId: t.ids[0], applicant: 'Conv', turnaround: 'standard', feePaidAt: '2026-11-27' });
  const c = t.get().certificates[0];
  assert.equal(c.feeCents, 16648); // 9.64 fee units at $17.27
  const ob = oc.buildObligations(t.get(), TODAY).find((x) => x.key === `cert-${c.id}`);
  assert.equal(ob.due, '2026-12-11');
  t.run('addCertificateRequest', { lotId: t.ids[0], applicant: 'Conv', additional: true });
  assert.equal(t.get().certificates[1].feeCents, oc.feeCapCents(5.30, 17.27));
});

test('AGM notice: at least 14 days before (s 72) and must include a proposed budget', () => {
  const t = threeLotOc();
  const m = t.run('createMeeting', { type: 'AGM', date: '2026-12-05' }).id;
  assert.throws(() => t.run('sendMeetingNotice', { id: m, date: '2026-11-26' }), /at least 14 days/);
  t.run('updateMeeting', { id: m, date: '2026-12-10' });
  assert.throws(() => t.run('sendMeetingNotice', { id: m, date: '2026-11-26' }), /proposed annual budget/);
  t.run('saveBudget', { fyStart: '2026-07-01', lines: [{ category: 'X', amount: '100' }] });
  t.run('sendMeetingNotice', { id: m, date: '2026-11-26' });
  const agenda = t.get().meetings[0].agenda.map((a) => a.title).join('\n');
  assert.match(agenda, /financial statements/);
  assert.match(agenda, /budget/);
  assert.match(agenda, /insurance/);
});

test('special resolutions must be in the notice (s 72(2)(c))', () => {
  const t = threeLotOc();
  t.run('saveBudget', { fyStart: '2026-07-01', lines: [{ category: 'X', amount: '100' }] });
  const m = t.run('createMeeting', { type: 'AGM', date: '2026-12-20' }).id;
  t.run('sendMeetingNotice', { id: m, date: '2026-11-26' });
  assert.throws(() => t.run('createMotion', { meetingId: m, type: 'special', title: 'New rules' }), /must be in the meeting notice/);
});

test('public liability below $20m is flagged', () => {
  const t = threeLotOc();
  assert.throws(() => t.run('upsertInsurance', { kind: 'public_liability', insurer: 'X', policyNo: '1', from: '2026-01-01', to: '2027-01-01', sumInsured: '10000000' }), /20,000,000/);
});

// ------------------------------------------------------------ compliance
test('compliance calendar: AGM due 15 months after last, tier 5 exemptions', () => {
  const demo = oc.buildDemoOc(TODAY);
  const obs = oc.buildObligations(demo, TODAY);
  const agm = obs.find((x) => x.title === 'Hold the annual general meeting');
  assert.equal(agm.due, oc.addMonths(oc.lastAgm(demo).date, 15));
  assert.ok(obs.some((x) => x.title.startsWith('Final notice available — Lot 3')));
  assert.ok(obs.some((x) => x.category === 'Insurance' && x.status === 'due_soon'));

  const t = threeLotOc({ ents: [50, 50] });
  const t5 = oc.buildObligations(t.get(), TODAY);
  assert.ok(t5.some((x) => x.key === 'agm-tier5' && x.required === false));
  assert.ok(!t5.some((x) => x.title.includes('Building (reinstatement') && x.required));
});

test('demo OC satisfies every invariant and its statements reconcile', () => {
  const demo = oc.buildDemoOc(TODAY);
  assert.deepEqual(oc.checkInvariants(demo), []);
  const fs = oc.financialStatement(demo, '2026-03-01');
  assert.ok(fs.reconciles);
  assert.equal(fs.totals.closingCents, fs.totals.openingCents + fs.totals.incomeCents - fs.totals.expenseCents);
});

test('demo stays valid whatever today is', () => {
  for (const d of ['2026-07-02', '2026-09-15', '2027-01-10', '2027-05-30', '2027-06-30']) {
    const demo = oc.buildDemoOc(d);
    assert.deepEqual(oc.checkInvariants(demo), [], d);
    oc.buildObligations(demo, d);
  }
});

// ------------------------------------------------------------ documents
test('documents carry the statutory content', () => {
  const demo = oc.buildDemoOc(TODAY);
  const lot3 = demo.lots[2];
  const owing = demo.levies.filter((l) => l.lotId === lot3.id && oc.outstandingCents(l) > 0 && l.issueDate <= TODAY).map((l) => l.id);
  const fee = oc.docs.feeNotice(demo, lot3.id, owing);
  assert.match(fee, /within 28 days after the date of this notice/);
  assert.match(fee, /<h1>Owners corporation fee notice<\/h1>/);
  assert.match(fee, /Annual interest rate<\/th><td>10 %/);
  assert.match(fee, /National Debt Helpline on 1800 007 007/);
  assert.match(fee, /internal dispute resolution process/i);
  assert.doesNotMatch(fee, /StrataFlow/, 'approved forms carry no extra information');
  const fin = oc.docs.finalNotice(demo, lot3.id, owing);
  assert.match(fin, /<h1>Owners corporation final fee notice<\/h1>/);
  assert.match(fin, /You must pay the overdue fees, charges and interest immediately/);
  assert.match(fin, /Part 11/);
  assert.match(fin, /per day/);
  const agm = demo.meetings[0];
  assert.match(oc.docs.meetingNotice(demo, agm.id), /right to appoint a proxy/);
  assert.match(oc.docs.minutesDoc(demo, agm.id), /Attendance/);
  assert.match(oc.docs.registerDoc(demo), /s 148/);
  const cert = oc.docs.certificateDoc(demo, demo.certificates[0].id, { today: TODAY });
  assert.match(cert, /section 151/);
  assert.match(cert, /Statement of advice/);
  assert.match(oc.docs.financialStatementDoc(demo, '2026-03-01'), /Statement of position/);
  assert.doesNotMatch(fee, /<script/i);
});

test('documents escape user content', () => {
  const t = threeLotOc();
  t.run('updateProfile', { name: '<img src=x onerror=alert(1)>' });
  assert.doesNotMatch(oc.docs.registerDoc(t.get()), /<img src=x/);
});

// ------------------------------------------------------------ assistant
test('offline assistant answers with OC-specific numbers and citations, and refuses to guess', () => {
  const demo = oc.buildDemoOc(TODAY);
  const q = oc.answerOffline(demo, 'what is the quorum for our meeting?', TODAY);
  assert.match(q.answer, /2 lots/);
  assert.ok(q.citations.some((c) => c.ref === 's 77'));
  const s = oc.answerOffline(demo, 'Can we change the rules about pets?', TODAY);
  assert.match(s.answer, /3 lots in favour/);
  const none = oc.answerOffline(demo, 'what is the weather', TODAY);
  assert.equal(none.unmatched, true);
  const snap = oc.ocSnapshot(demo, TODAY);
  assert.doesNotMatch(JSON.stringify(snap), /@example\.com|063-000/); // no emails or bank details sent to the model
});

// ------------------------------------------------------------ Part 10 disputes
test('Part 10: grievance first, reasons for no action, 28-day notices, final decision', () => {
  const t = threeLotOc();
  const [l1, l2] = t.ids;
  const id = t.run('raiseDispute', { subject: 'Dog barking', raisedByLotId: l1, againstLotId: l2, respondentKind: 'occupier', respondentName: 'T. Tenant' }, admin('2026-01-05')).id;
  // cannot act before the grievance meeting fails
  assert.throws(() => t.run('advanceDispute', { id, stage: 'decision', decision: 'act', grounds: 'Recorded noise' }, admin('2026-01-06')), /s 153\(3\)/);
  t.run('advanceDispute', { id, stage: 'meeting', outcome: 'not_resolved' }, admin('2026-01-10'));
  assert.throws(() => t.run('advanceDispute', { id, stage: 'decision', decision: 'act' }, admin('2026-01-11')), /reasonable grounds/);
  t.run('advanceDispute', { id, stage: 'decision', decision: 'act', grounds: 'Three logged complaints' }, admin('2026-01-11'));
  assert.throws(() => t.run('advanceDispute', { id, stage: 'notice_to_rectify' }, admin('2026-01-12')), /s 155\(2\)/);
  assert.throws(() => t.run('advanceDispute', { id, stage: 'notice_to_rectify', breach: 'Noise' }, admin('2026-01-12')), /rectify the breach/);
  t.run('advanceDispute', { id, stage: 'notice_to_rectify', breach: 'Car parked across the common driveway', breachRef: 'Model rule 2.2', breachDate: '2026-01-04', action: 'Stop parking on the common driveway' }, admin('2026-01-12'));
  let d = t.get().disputes.find((x) => x.id === id);
  const ntr = d.events.at(-1);
  assert.equal(ntr.rectifyBy, '2026-02-09');
  assert.equal(ntr.copyToOwner, true);
  assert.throws(() => t.run('advanceDispute', { id, stage: 'final_notice' }, admin('2026-02-09')), /28 days/);
  t.run('advanceDispute', { id, stage: 'final_notice' }, admin('2026-02-10'));
  assert.throws(() => t.run('advanceDispute', { id, stage: 'final_decision', decision: 'vcat' }, admin('2026-03-01')), /final notice period/);
  t.run('advanceDispute', { id, stage: 'final_decision', decision: 'vcat' }, admin('2026-03-11'));
  d = t.get().disputes.find((x) => x.id === id);
  assert.deepEqual(d.events.at(-1).notify, ['respondent', 'complainant']);
  // s 18: starting the VCAT proceeding needs a resolution.
  assert.throws(() => t.run('advanceDispute', { id, stage: 'vcat' }, admin('2026-03-12')), /needs an OC resolution/);
  const legal = passMotion(t, { title: 'Apply to VCAT about the breach', category: 'legal', meetingDate: '2026-03-11' });
  t.run('advanceDispute', { id, stage: 'vcat', resolutionId: legal }, admin('2026-03-12'));
  assert.equal(t.get().disputes.find((x) => x.id === id).events.at(-1).resolutionId, legal);

  const notice = oc.docs.disputeNotice(t.get(), id, 'notice_to_rectify', { date: '2026-01-12' });
  assert.match(notice, /<h1>Notice to rectify breach – owners corporations<\/h1>/);
  assert.match(notice, /T\. Tenant/);
  assert.match(notice, /Model rule 2\.2/);
  assert.match(notice, /Stop parking on the common driveway/);
  assert.match(notice, /copy of this notice to the lot owner/);
  assert.doesNotMatch(notice, /StrataFlow/, 'approved form carries no extra information');
  const fn = oc.docs.disputeNotice(t.get(), id, 'final_notice');
  assert.match(fn, /have not been rectified/);
  assert.match(fn, /may apply to the Victorian Civil and Administrative Tribunal/);

  // no-action path needs reasons (s 154)
  const id2 = t.run('raiseDispute', { subject: 'Bins', raisedByLotId: l1 }, admin('2026-04-01')).id;
  t.run('advanceDispute', { id: id2, stage: 'decision', decision: 'no_action' }, admin('2026-04-02'));
  assert.throws(() => t.run('advanceDispute', { id: id2, stage: 'no_action' }, admin('2026-04-03')), /reasons/);
  t.run('advanceDispute', { id: id2, stage: 'no_action', note: 'Not a breach of the rules' }, admin('2026-04-03'));
  assert.match(oc.docs.disputeNotice(t.get(), id2, 'no_action'), /Not a breach of the rules/);

  const obligations = oc.buildObligations(t.get(), '2026-04-03');
  assert.ok(!obligations.some((o) => o.key.startsWith(`dispute-${id}`)), 'VCAT matters are out of the to-do list');
});

// ------------------------------------------------------------ rules s 138, s 142
test('rules change: special resolution, certified consolidated copy, lodged, recorded', () => {
  const t = threeLotOc();
  const r = t.run('proposeRules', { title: 'Pets rule', change: 'Add rule 4.1', consolidated: '1. Health and safety\n4.1 Pets allowed with consent' }, admin('2026-05-01')).id;
  const ordinary = passMotion(t, { title: 'Pets', category: 'rules', type: 'ordinary', meetingDate: '2026-06-01' });
  assert.throws(() => t.run('passRules', { id: r, resolutionId: ordinary }, admin('2026-06-02')), /special/i);
  const special = passMotion(t, { title: 'Pets rule', category: 'rules', type: 'special', meetingDate: '2026-06-20' });
  t.run('passRules', { id: r, resolutionId: special }, admin('2026-06-21'));
  let obl = oc.buildObligations(t.get(), '2026-06-22');
  assert.ok(obl.some((o) => o.key === `rules-lodge-${r}`));
  const doc = oc.docs.certifiedRulesDoc(t.get(), r);
  assert.match(doc, /I certify that this is a true copy/);
  assert.match(doc, /Pets allowed with consent/);
  assert.throws(() => t.run('recordRulesRecorded', { id: r, date: '2026-07-01' }, admin('2026-07-01')), /Lodge/);
  t.run('lodgeRules', { id: r, date: '2026-06-25' }, admin('2026-06-25'));
  t.run('recordRulesRecorded', { id: r, date: '2026-07-20' }, admin('2026-07-21'));
  assert.equal(t.get().profile.rules, 'registered');
  obl = oc.buildObligations(t.get(), '2026-07-21');
  assert.ok(!obl.some((o) => o.key.startsWith('rules-')));
});

// ------------------------------------------------------------ essential safety measures
test('ESM: class 2 needs an annual report before the anniversary; houses do not', () => {
  const t = threeLotOc();
  assert.throws(() => t.run('setEsm', { buildingClass: '2' }), /anniversary/);
  t.run('setEsm', { buildingClass: '2', anniversary: '03-15' });
  const item = t.run('upsertEsmItem', { name: 'Emergency lighting', frequencyMonths: 6 });
  const itemId = t.get().esm.items[0].id;
  t.run('recordEsmService', { itemId, date: '2026-01-10' }, admin('2026-01-10'));
  let s = oc.esmStatus(t.get(), '2026-06-15');
  assert.equal(s.nextAnniversary, '2027-03-15');
  assert.ok(s.overdueItems.some((i) => i.due === '2026-07-10'));
  let obl = oc.buildObligations(t.get(), '2026-06-15');
  assert.ok(obl.some((o) => o.key === 'aesmr-2027-03-15' && !o.done));
  t.run('recordAesmr', { date: '2026-05-01', by: 'Fire Co' }, admin('2026-05-01'));
  s = oc.esmStatus(t.get(), '2026-06-01');
  assert.ok(!s.reportDoneForCycle, 'a report before the last anniversary does not count for the next one');
  t.run('recordAesmr', { date: '2027-02-01', by: 'Fire Co' }, admin('2027-02-01'));
  assert.ok(oc.esmStatus(t.get(), '2027-02-02').reportDoneForCycle);
  t.run('setEsm', { buildingClass: '1a' });
  assert.equal(oc.esmStatus(t.get(), '2027-02-02').applies, false);
  assert.ok(item);
});

test('owners can add photos only to repairs they reported', () => {
  const t = threeLotOc();
  t.get().members.push({ id: 'm1', userId: 'u1', role: 'owner', lotId: t.ids[0] }, { id: 'm2', userId: 'u2', role: 'owner', lotId: t.ids[1] });
  const owner = (userId, lotId) => ({ actor: { userId }, role: 'owner', lotId, today: TODAY });
  const id = t.run('reportMaintenance', { title: 'Leaking gutter', description: 'Front' }, owner('u1', t.ids[0])).id;
  t.run('addRepairPhoto', { id, fileId: 'file_abc', caption: 'Leak' }, owner('u1', t.ids[0]));
  assert.throws(() => t.run('addRepairPhoto', { id, fileId: 'file_def' }, owner('u2', t.ids[1])), /repairs you reported/);
  assert.throws(() => t.run('addRepairPhoto', { id, fileId: '../etc' }, owner('u1', t.ids[0])), /Upload/);
  assert.equal(t.get().maintenance[0].photos.length, 1);
});

// ------------------------------------------------------------ Victorian public holidays
test('business days skip Victorian public holidays, including additional days', () => {
  const h = oc.vicPublicHolidays(2026).map((x) => x.date);
  for (const d of ['2026-01-01', '2026-01-26', '2026-03-09', '2026-04-03', '2026-04-06', '2026-06-08', '2026-09-25', '2026-11-03', '2026-12-25', '2026-12-28']) assert.ok(h.includes(d), d);
  assert.ok(oc.vicPublicHolidays(2027).some((x) => x.date === '2027-12-27' && /Christmas/.test(x.name)), 'Christmas on a Saturday → Monday 27th');
  assert.equal(oc.vicPublicHolidays(2027).find((x) => /Grand Final/.test(x.name)).estimated, true);
  assert.equal(oc.addBusinessDays('2026-12-22', 5), '2026-12-31'); // skips 25, 28 Dec
  assert.equal(oc.addBusinessDays('2026-11-02', 1), '2026-11-04'); // Melbourne Cup
  assert.equal(oc.subBusinessDays('2026-04-07', 1), '2026-04-02'); // Easter
  assert.equal(oc.isBusinessDay('2026-04-25'), false);
});

// ------------------------------------------------------------ bank import
test('bank CSV: reads CBA and headed formats, matches by reference then amount, flags duplicates', () => {
  const t = threeLotOc();
  approvedBudget(t);
  t.run('raiseFees', { budgetId: t.get().budgets[0].id }, admin('2026-06-25'));
  const o = t.get();
  const lot = (n) => o.lots.find((l) => l.number === n);
  const firstDue = (lotId) => o.levies.filter((l) => l.lotId === lotId).sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1))[0].dueDate;
  const nextAmount = (lotId) => o.levies.filter((l) => l.lotId === lotId && l.dueDate === firstDue(lotId)).reduce((n, l) => n + l.amountCents, 0);

  const cba = `05/08/2026,"+${(nextAmount(lot('1').id) / 100).toFixed(2)}","Transfer from A OWNER LOT1",+12000.00\n06/08/2026,"-55.00","Insurance",+11945.00\n`;
  const r1 = oc.readBankCsv(cba);
  assert.equal(r1.rows.length, 2);
  assert.equal(r1.rows[0].date, '2026-08-05');
  const m1 = oc.matchDeposits(o, r1.rows);
  assert.equal(m1.length, 1, 'debits are ignored');
  assert.equal(m1[0].status, 'matched');
  assert.equal(m1[0].lotId, lot('1').id);
  assert.equal(m1[0].allocations.reduce((n, a) => n + a.amountCents, 0), nextAmount(lot('1').id));

  // headed export, credit column, amount-only match; lots 2 and 3 owe the same → ambiguous
  const same = (nextAmount(lot('2').id) / 100).toFixed(2);
  const nab = `Date,Amount,Transaction Details,Balance\n07 Aug 2026,${same},DIRECT CREDIT SMITH,1\n08-Aug-26,999.99,UNKNOWN,1\n`;
  const m2 = oc.matchDeposits(o, oc.readBankCsv(nab).rows);
  assert.equal(m2[0].status, 'unmatched');
  assert.match(m2[0].why, /more than one lot/);
  assert.equal(m2[1].status, 'unmatched');

  const credit = 'Date,Description,Debit,Credit\n2026-08-09,Unit 3 levy,,"1,000,000.00"\n';
  const m3 = oc.matchDeposits(o, oc.readBankCsv(credit).rows);
  assert.equal(m3[0].status, 'partial', 'overpayment leaves an unallocated remainder');
  assert.ok(m3[0].leftoverCents > 0);

  // record the matched one, then the same line is a duplicate
  t.run('recordPayments', { entries: m1[0].allocations.map((a) => ({ levyId: a.levyId, amount: (a.amountCents / 100).toFixed(2), date: '2026-08-05', ref: 'bank' })) }, admin('2026-08-10'));
  assert.equal(oc.matchDeposits(t.get(), r1.rows)[0].status, 'duplicate');
  // all or nothing
  const before = t.get().version;
  assert.throws(() => t.run('recordPayments', { entries: [{ levyId: m3[0].allocations[0].levyId, amount: '1.00', date: '2026-08-09' }, { levyId: 'nope', amount: '1', date: '2026-08-09' }] }, admin('2026-08-10')), /Line 2/);
  assert.equal(t.get().version, before);
  assert.ok(oc.readBankCsv('hello,world\n').error);
});

// ------------------------------------------------------------ owner credits
test('overpayments are held as credit, applied to later fees and reconcile', () => {
  const t = threeLotOc();
  approvedBudget(t);
  t.run('raiseFees', { budgetId: t.get().budgets[0].id }, admin('2026-06-25'));
  const lot = t.ids[0];
  t.run('recordCredit', { lotId: lot, amount: '5000.00', date: '2026-06-26', ref: 'Prepaid' }, admin('2026-06-26'));
  let o = t.get();
  assert.equal(oc.lotBalance(o, lot, '2026-06-26').creditCents, 500000);
  assert.ok(oc.buildObligations(o, '2026-07-02').some((x) => x.key.startsWith(`credit-${lot}`)));
  t.run('applyCredit', { lotId: lot, date: '2026-07-02' }, admin('2026-07-02'));
  o = t.get();
  const q1 = o.levies.filter((l) => l.lotId === lot && l.issueDate <= '2026-07-02');
  assert.ok(q1.every((l) => oc.outstandingCents(l) === 0), 'issued fees paid from the credit');
  const left = oc.lotBalance(o, lot, '2026-07-02').creditCents;
  assert.equal(left, 500000 - q1.reduce((n, l) => n + l.amountCents, 0));
  assert.deepEqual(oc.checkInvariants(o).filter((i) => i.severity === 'error'), []);
  // cash: only the original receipt; per-fund income moved into the fees' funds
  const fb = oc.fundBalances(o, '2026-07-02');
  assert.equal(fb.admin + fb.maintenance, 500000);
  // reversing an applied payment returns the credit
  const l1 = q1[0];
  t.run('reversePayment', { levyId: l1.id, paymentId: l1.payments[0].id }, admin('2026-07-03'));
  assert.equal(oc.lotBalance(t.get(), lot, '2026-07-03').creditCents, left + l1.amountCents);
  // refund the rest
  const cr = t.get().credits[0];
  t.run('refundCredit', { creditId: cr.id }, admin('2026-07-04'));
  assert.equal(oc.lotBalance(t.get(), lot, '2026-07-04').creditCents, 0);
  assert.throws(() => t.run('refundCredit', { creditId: cr.id, amount: '1' }, admin('2026-07-04')), /Up to/);
  assert.throws(() => t.run('deleteTransaction', { id: t.get().transactions.find((x) => x.creditId).id }), /credit/);
  assert.deepEqual(oc.checkInvariants(t.get()).filter((i) => i.severity === 'error'), []);
});

// ------------------------------------------------------------ OC certificate (s 151, reg 16) and fee notice (approved form)
test('OC certificate carries every reg 16 item and the s 151(4)(b) attachments', () => {
  const today = '2026-11-28';
  const demo = oc.buildDemoOc(today);
  const cert = demo.certificates[0];
  const html = oc.docs.certificateDoc(demo, cert.id, { today });
  for (const k of 'abcdefghijklmnop') assert.ok(html.includes(`<h2>(${k}) `), `reg 16(${k}) heading`);
  assert.match(html, /date up to which|paid up to|No fee period/i);
  assert.match(html, /Total funds held/);
  assert.match(html, /Further information on prescribed matters can be obtained by inspection of the owners corporation register/);
  // Schedule 3 statement, verbatim
  assert.match(html, /What is an owners corporation\?/);
  assert.match(html, /IF YOU ARE UNCERTAIN ABOUT ANY ASPECT OF THE OWNERS CORPORATION/);
  // Rules attached: model rules when none recorded, including rule 7's 28 days
  assert.match(html, /Attachment A — Rules of the owners corporation/);
  assert.match(html, /within 28 calendar days after the dispute comes to the attention of all the parties/);
  assert.match(html, /THE COMMON SEAL/);
  assert.match(html, /s 21\(2A\)/);
  assert.equal(oc.MODEL_RULES.filter(([k]) => k === 'h').length, 7);
});

test('fees paid up to: end of the last fully paid period, in order', () => {
  const t = threeLotOc();
  approvedBudget(t);
  t.run('raiseFees', { budgetId: t.get().budgets[0].id }, admin('2026-06-25'));
  const lot = t.ids[0];
  assert.equal(oc.feesPaidUpTo(t.get(), lot), null);
  const q = t.get().levies.filter((l) => l.lotId === lot).sort((a, b) => (a.period.to < b.period.to ? -1 : a.period.to > b.period.to ? 1 : 0));
  const q1 = q.filter((l) => l.period.to === q[0].period.to);
  for (const l of q1) t.run('recordPayment', { levyId: l.id, amount: (l.amountCents / 100).toFixed(2), date: '2026-07-05' }, admin('2026-07-05'));
  assert.equal(oc.feesPaidUpTo(t.get(), lot), q1[0].period.to);
});

test('fee notice: arrears and interest in the table, first due date at least 28 days out', () => {
  const today = '2026-11-28';
  const demo = oc.buildDemoOc(today);
  const lot3 = demo.lots[2];
  const future = demo.levies.filter((l) => l.lotId === lot3.id && oc.outstandingCents(l) > 0 && l.dueDate > today);
  const ids = (future.length ? future : demo.levies.filter((l) => l.lotId === lot3.id)).slice(0, 1).map((l) => l.id);
  const html = oc.docs.feeNotice(demo, lot3.id, ids, { date: today });
  assert.match(html, /Arrears — /, 'earlier unpaid fees are shown as arrears');
  const dues = [...html.matchAll(/<tr><td>(\d{1,2} \w{3} \d{4})<\/td><td>(?!Arrears|Interest)/g)].map((m) => new Date(`${m[1]} UTC`).toISOString().slice(0, 10));
  for (const d of dues) assert.ok(d >= oc.addDays(today, 28), `due ${d} must be >= 28 days after the notice`);
});

// ------------------------------------------------------------ pain-point features: assignments, approvals, insurance health, deadlock
test('to-dos can be assigned to an owner, who can then mark them done', () => {
  const t = threeLotOc();
  const [l1, l2] = t.ids;
  t.get().members.push({ id: 'm2', userId: 'u2', role: 'owner', lotId: l2 });
  const owner = { actor: { userId: 'u2' }, role: 'owner', lotId: l2, today: TODAY };
  assert.throws(() => t.run('completeObligation', { key: 'bank-account', note: 'done' }, owner), /assigned/);
  t.run('assignObligation', { key: 'bank-account', lotId: l2, title: 'Open bank account' });
  assert.equal(oc.buildObligations(t.get(), TODAY).find((o) => o.key === 'bank-account')?.assignedLotId, l2);
  t.run('completeObligation', { key: 'bank-account', note: 'Opened at the bank' }, owner);
  assert.ok(t.get().completions['bank-account']);
  t.run('assignObligation', { key: 'bank-account', lotId: null });
  assert.equal(t.get().assignments['bank-account'], undefined);
  assert.ok(l1);
});

test('approval requests: owners ask, the OC decides in writing, refusals need reasons', () => {
  const t = threeLotOc();
  const l2 = t.ids[1];
  t.get().members.push({ id: 'm2', userId: 'u2', role: 'owner', lotId: l2 });
  const owner = { actor: { userId: 'u2' }, role: 'owner', lotId: l2, today: TODAY };
  const id = t.run('requestApproval', { kind: 'external_change', description: 'Install solar panels on the roof of my lot', lotId: t.ids[0] }, owner).id;
  const a = t.get().approvals.find((x) => x.id === id);
  assert.equal(a.lotId, l2, 'owners always request for their own lot');
  assert.ok(oc.buildObligations(t.get(), TODAY).some((o) => o.key === `approval-${id}`));
  assert.throws(() => t.run('decideApproval', { id, decision: 'refused' }, owner), /administrators|office holders/i);
  assert.throws(() => t.run('decideApproval', { id, decision: 'refused' }), /reasons/);
  t.run('decideApproval', { id, decision: 'approved', conditions: 'Panels must sit flat; installer to provide a certificate' });
  const doc = oc.docs.approvalDecisionDoc(t.get(), id);
  assert.match(doc, /approves the request, subject to these conditions/);
  assert.match(doc, /model rule 5\.2/);
  assert.ok(!oc.buildObligations(t.get(), TODAY).some((o) => o.key === `approval-${id}`));
});

test('insurance health check flags missing cover and owners’ own policies for two-lot OCs', () => {
  const t = threeLotOc();
  const checks = oc.insuranceHealth(t.get(), TODAY);
  assert.ok(checks.some((c) => /Building insurance/.test(c.label) && c.ok === false));
  assert.ok(checks.some((c) => /\$20 million/.test(c.label) && c.ok === false));
  const two = threeLotOc({ ents: [50, 50] });
  const id = two.ids[0];
  let h = oc.insuranceHealth(two.get(), TODAY);
  assert.equal(h.filter((c) => /own building policy/.test(c.label)).length, 2);
  const lot = two.get().lots.find((l) => l.id === id);
  two.run('upsertLot', { ...lot, id, ownPolicy: { insurer: 'Insurer A', to: '2027-06-30', coversShared: true } });
  h = oc.insuranceHealth(two.get(), TODAY);
  assert.ok(h.some((c) => c.label.startsWith(lotLabel(two, id)) && c.ok === true));
  assert.ok(oc.buildObligations(two.get(), TODAY).some((o) => o.key === 'deadlock-guide'), 'two-lot OCs get deadlock guidance');
});
function lotLabel(t, id) { return oc.lotLabel(t.get(), id); }

// ------------------------------------------------------------ batch 1: fee due dates & interest
test('s 31: a late fee notice moves the due date to 28 days after it is given', () => {
  const t = threeLotOc();
  const b = approvedBudget(t);
  t.run('raiseFees', { budgetId: b }, admin('2026-06-01'));
  const q1 = t.get().levies.find((l) => l.lotId === t.ids[0] && l.fund === 'admin' && l.period.index === 1);
  t.run('recordNotice', { type: 'fee', levyIds: [q1.id], date: '2026-07-10' }, admin('2026-07-10'));
  let lev = t.get().levies.find((l) => l.id === q1.id);
  assert.equal(oc.effectiveDueDate(lev), '2026-08-07');
  assert.equal(lev.notices[0].dueDate, '2026-08-07');
  assert.equal(oc.levyStatus(t.get(), lev, '2026-08-01').stage, 'due');
  assert.equal(oc.levyStatus(t.get(), lev, '2026-08-08').stage, 'overdue');
  assert.equal(oc.inArrearsForVote(t.get(), t.ids[0], '2026-08-05'), false);
  // A second fee notice (a re-send) keeps the original due date.
  t.run('recordNotice', { type: 'fee', levyIds: [q1.id], date: '2026-08-10' }, admin('2026-08-10'));
  lev = t.get().levies.find((l) => l.id === q1.id);
  assert.equal(oc.effectiveDueDate(lev), '2026-08-07');
  assert.equal(lev.notices[1].dueDate, '2026-08-07');
});

test('s 29 interest accrues on the balance actually outstanding, is kept after payment and can be charged', () => {
  const t = threeLotOc();
  const b = approvedBudget(t);
  t.get().settings.penaltyInterest = { enabled: true, rate: 10 };
  t.run('raiseFees', { budgetId: b }, admin('2026-06-01'));
  const q1 = t.get().levies.find((l) => l.lotId === t.ids[0] && l.fund === 'admin' && l.period.index === 1);
  t.run('recordNotice', { type: 'fee', levyIds: [q1.id], date: '2026-06-03' }, admin('2026-06-03'));
  const amt = q1.amountCents;
  // Half paid 30 days after the due date (1 July), the rest 30 days later.
  t.run('recordPayment', { levyId: q1.id, amount: (Math.floor(amt / 2) / 100).toFixed(2), date: '2026-07-31' }, admin('2026-07-31'));
  let lev = t.get().levies.find((l) => l.id === q1.id);
  const rest = oc.outstandingCents(lev);
  t.run('recordPayment', { levyId: q1.id, amount: (rest / 100).toFixed(2), date: '2026-08-30' }, admin('2026-08-30'));
  lev = t.get().levies.find((l) => l.id === q1.id);
  const expected = Math.round((amt * 10 * 30) / 36500 + (rest * 10 * 30) / 36500);
  assert.equal(oc.accruedInterestCents(t.get(), lev, '2026-09-30'), expected);
  const st = oc.levyStatus(t.get(), lev, '2026-09-30');
  assert.equal(st.stage, 'paid');
  assert.equal(st.interestCents, expected);
  t.run('chargeInterest', { levyId: q1.id }, admin('2026-09-30'));
  const o = t.get();
  const charge = o.levies.find((l) => l.interest && l.parentLevyId === q1.id);
  assert.equal(charge.amountCents, expected);
  assert.equal(oc.interestCents(o, o.levies.find((l) => l.id === q1.id), '2026-09-30'), 0);
  assert.equal(oc.accruedInterestCents(o, charge, '2027-06-30'), 0); // no interest on interest
  assert.throws(() => t.run('chargeInterest', { levyId: q1.id }, admin('2026-09-30')), /No uncharged interest/);
  t.run('recordPayment', { levyId: charge.id, amount: (expected / 100).toFixed(2), date: '2026-09-30' }, admin('2026-09-30'));
  assert.ok(t.get().transactions.some((x) => x.category === 'Interest on overdue fees' && x.amountCents === expected));
});

test('meetings: motions with no votes stay open, can be tallied later, and a meeting can be reopened', () => {
  const t = threeLotOc();
  const mtg = t.run('createMeeting', { type: 'SGM', date: '2026-12-20' }, admin('2026-11-20')).id;
  const a = t.run('createMotion', { meetingId: mtg, type: 'ordinary', title: 'Paint fence', category: 'expenditure' }, admin('2026-11-20')).id;
  const b = t.run('createMotion', { meetingId: mtg, type: 'ordinary', title: 'Fix gutter', category: 'expenditure' }, admin('2026-11-20')).id;
  t.run('sendMeetingNotice', { id: mtg, date: '2026-11-26' }, admin('2026-11-26'));
  t.run('castVote', { motionId: a, lotId: t.ids[0], vote: 'for' }, admin('2026-12-20'));
  t.run('recordMeetingHeld', { id: mtg, attendance: t.ids.slice(0, 2).map((lotId) => ({ lotId, mode: 'person' })) }, admin('2026-12-20'));
  let o = t.get();
  assert.equal(o.motions.find((m) => m.id === a).status, 'passed');
  assert.equal(o.motions.find((m) => m.id === b).status, 'open');
  assert.throws(() => t.run('castVote', { motionId: b, lotId: t.ids[2], vote: 'for' }, admin('2026-12-21')), /not recorded as present/);
  t.run('castVote', { motionId: b, lotId: t.ids[1], vote: 'against' }, admin('2026-12-21'));
  t.run('tallyMeetingMotion', { motionId: b }, admin('2026-12-21'));
  assert.equal(t.get().motions.find((m) => m.id === b).status, 'failed');
  assert.throws(() => t.run('reopenMeeting', { id: mtg }, admin('2026-12-21')), /Say why/);
  t.run('reopenMeeting', { id: mtg, reason: 'Lot 3 attendance was missed' }, admin('2026-12-21'));
  o = t.get();
  const m = o.meetings.find((x) => x.id === mtg);
  assert.equal(m.status, 'notice_sent');
  assert.equal(m.corrections.length, 1);
  assert.ok(o.motions.filter((x) => x.meetingId === mtg).every((x) => x.status === 'open'));
});

test('s 18: VCAT fee recovery needs a resolution of the right type', () => {
  const t = threeLotOc();
  const b = approvedBudget(t);
  t.run('raiseFees', { budgetId: b }, admin('2026-06-01'));
  const q1 = t.get().levies.find((l) => l.lotId === t.ids[2] && l.fund === 'admin' && l.period.index === 1);
  t.run('recordNotice', { type: 'fee', levyIds: [q1.id], date: '2026-06-03' }, admin('2026-06-03'));
  t.run('recordNotice', { type: 'final', levyIds: [q1.id], date: '2026-07-05' }, admin('2026-07-05'));
  assert.throws(() => t.run('recordRecoveryApplication', { lotId: t.ids[2] }, admin('2026-08-03')), /needs an OC resolution/);
  const mo = passMotion(t, { title: 'Recover Lot 3 fees at VCAT', category: 'legal', meetingDate: '2026-08-10' });
  t.run('recordRecoveryApplication', { lotId: t.ids[2], resolutionId: mo }, admin('2026-08-11'));
  const lev = t.get().levies.find((l) => l.id === q1.id);
  assert.equal(lev.recovery.resolutionId, mo);
  assert.ok(!oc.buildObligations(t.get(), '2026-08-12').some((x) => x.title.startsWith('VCAT recovery available') && x.title.includes('Lot 3')));
});

test('sale handover: seller access, offices and proxies end; consent resets; arrears flagged', () => {
  const t = threeLotOc();
  const o0 = t.get();
  o0.members.push({ id: 'mem_s', label: 'Seller', userId: 'u-seller', role: 'owner', lotId: t.ids[1] });
  o0.officeHolders.secretaryLotId = t.ids[1];
  t.run('registerProxy', { lotId: t.ids[1], proxyName: 'Pat Proxy', givenAt: '2026-11-01', deliveredAt: '2026-11-02', formConfirmed: true }, admin('2026-11-02'));
  const lot = t.get().lots.find((l) => l.id === t.ids[1]);
  const r = t.run('upsertLot', { id: lot.id, number: lot.number, entitlement: lot.entitlement, liability: lot.liability,
    owners: [{ name: 'New Buyer', email: 'buyer@example.com', emailNotices: true, postalAddress: 'y' }], ownershipChange: { settlementDate: '2026-11-20' } });
  const o = t.get();
  assert.deepEqual(r.removedUserIds, ['u-seller']);
  assert.ok(!o.members.some((m) => m.id === 'mem_s'));
  assert.equal(o.officeHolders.secretaryLotId, null);
  assert.ok(o.proxies.every((p) => p.lotId !== t.ids[1] || p.revokedAt));
  assert.equal(o.lots.find((l) => l.id === t.ids[1]).owners[0].emailNotices, false);
  assert.ok(r.warnings.some((w) => /office/.test(w)));
});

test('compliance score is not 100% while required insurance is missing; PL inside the building policy counts', () => {
  const t = threeLotOc();
  t.get().createdAt = '2026-11-20T00:00:00Z';
  const obs = oc.buildObligations(t.get(), TODAY);
  assert.ok(oc.complianceScore(obs) < 100);
  t.run('upsertInsurance', { kind: 'building', insurer: 'Ins Co', policyNo: 'P1', from: '2026-11-01', to: '2027-10-31', sumInsured: '2000000', publicLiability: '20000000' });
  const pl = oc.buildObligations(t.get(), TODAY).find((x) => x.key.startsWith('ins-public_liability'));
  assert.ok(pl && !pl.missing, 'public liability in the building policy satisfies s 60');
});

test('financial statements treat fees paid in advance as a liability', () => {
  const t = threeLotOc();
  t.run('recordCredit', { lotId: t.ids[0], amount: '100.00', date: '2026-08-01' }, admin('2026-08-01'));
  const fs = oc.financialStatement(t.get(), '2026-08-01');
  assert.equal(fs.totals.incomeCents, 0);
  assert.equal(fs.prepaidCents, 10000);
  assert.equal(fs.totals.closingCents, 10000);
  assert.equal(fs.reconciles, true);
});

test('owner statement of account and Schedule 1 proxy form render', () => {
  const t = threeLotOc();
  const b = approvedBudget(t);
  t.run('raiseFees', { budgetId: b }, admin('2026-06-01'));
  const st = oc.docs.statementOfAccount(t.get(), t.ids[0], { date: '2026-07-10' });
  assert.match(st, /Statement of account/);
  assert.match(st, /not a fee notice/);
  const mtg = t.run('createMeeting', { type: 'SGM', date: '2026-12-20' }).id;
  const notice = oc.docs.meetingNotice(t.get(), mtg);
  assert.match(notice, /Schedule 1—Proxy form/);
  assert.match(notice, /I confirm that I have the right to sign this proxy form on behalf of all owners of this lot\./);
});

test('batch 2: impossible dates and non-finite amounts are rejected', () => {
  assert.equal(oc.isIsoDate('2026-02-28'), true);
  assert.equal(oc.isIsoDate('2026-02-31'), false);
  assert.throws(() => oc.toCents(Infinity), /valid amount/);
  assert.throws(() => oc.toCents(1e20), /too large/);
  assert.equal(oc.toCents(12.345), 1235);
  const t = threeLotOc();
  const lot = t.get().lots[0];
  assert.throws(() => t.run('recordCredit', { lotId: lot.id, amount: '10', date: '2026-02-31' }), /real date/);
});

test('owner payment reminders: opt-in, a week before the due date and once when overdue', () => {
  const t = threeLotOc();
  const b = approvedBudget(t);
  t.run('raiseFees', { budgetId: b }, admin('2026-06-01'));
  const q1 = t.get().levies.filter((l) => l.lotId === t.ids[0] && l.period.index === 1);
  t.run('recordNotice', { type: 'fee', levyIds: q1.map((l) => l.id), date: '2026-06-03' }, admin('2026-06-03'));
  assert.equal(oc.ownerPaymentReminders(t.get(), '2026-06-26').length, 0); // off by default
  t.run('updateSettings', { ownerPaymentReminders: true });
  const up = oc.ownerPaymentReminders(t.get(), '2026-06-26');
  assert.equal(up.length, 1);
  assert.equal(up[0].kind, 'upcoming');
  t.run('recordOwnerReminders', { keys: up[0].keys, lots: 1 }, { ...admin('2026-06-26') });
  assert.equal(oc.ownerPaymentReminders(t.get(), '2026-06-27').length, 0);
  assert.equal(oc.ownerPaymentReminders(t.get(), '2026-07-05')[0].kind, 'overdue');
});

test('a lot payment is applied to the oldest fees first, with any extra held as credit', () => {
  const t = threeLotOc();
  const b = approvedBudget(t);
  t.run('raiseFees', { budgetId: b }, admin('2026-06-01'));
  const lotId = t.ids[0];
  const issued = t.get().levies.filter((l) => l.lotId === lotId && l.issueDate <= '2026-09-10');
  const owing = issued.reduce((n, l) => n + l.amountCents, 0);
  t.run('recordLotPayment', { lotId, amount: ((owing + 5000) / 100).toFixed(2), date: '2026-09-10' }, admin('2026-09-10'));
  const o = t.get();
  assert.ok(o.levies.filter((l) => l.lotId === lotId && l.issueDate <= '2026-09-10').every((l) => oc.outstandingCents(l) === 0));
  assert.equal(oc.lotCreditCents(o, lotId), 5000);
  // A part payment goes to the earliest-due fee.
  const t2 = threeLotOc();
  t2.run('raiseFees', { budgetId: approvedBudget(t2) }, admin('2026-06-01'));
  t2.run('recordLotPayment', { lotId: t2.ids[1], amount: '10.00', date: '2026-06-10' }, admin('2026-06-10'));
  const first = t2.get().levies.filter((l) => l.lotId === t2.ids[1]).sort((a, c) => (a.dueDate < c.dueDate ? -1 : a.dueDate > c.dueDate ? 1 : a.fund === 'admin' ? -1 : 1))[0];
  assert.equal(oc.paidCents(first), 1000);
});

test('money controls: bank reconciliation, budget overruns and the tax summary', () => {
  const t = threeLotOc();
  t.run('addTransaction', { type: 'income', date: '2026-08-01', category: 'Bank interest', amount: '12.50', payee: 'Bank' }, admin('2026-08-02'));
  t.run('addTransaction', { type: 'expense', date: '2026-08-03', category: 'Gardening & grounds', amount: '100', payee: 'Gardener', approval: 'Chair and secretary' }, admin('2026-08-04'));
  // Book balance on 31 Aug = 12.50 - 100 = -87.50.
  assert.throws(() => t.run('recordReconciliation', { date: '2026-08-31', bankBalance: '-80.00' }, admin('2026-09-01')), /Add a note/);
  t.run('recordReconciliation', { date: '2026-08-31', bankBalance: '-87.50' }, admin('2026-09-01'));
  const rec = oc.reconciliationStatus(t.get(), '2026-09-01');
  assert.equal(rec.last.diffCents, 0);
  assert.ok(oc.buildObligations(t.get(), '2026-09-01').some((o) => o.key === 'reconcile-2026-08-31'));
  const tax = oc.taxSummary(t.get(), '2026-08-01');
  assert.equal(tax.nonMutualCents, 1250);
  assert.equal(tax.gst.registered, false);
  const b = approvedBudget(t);
  const lines = t.get().budgets.find((x) => x.id === b).lines;
  const cat = lines[0].category;
  t.run('addTransaction', { type: 'expense', date: '2026-08-05', category: cat, amount: String(lines[0].amountCents / 100 * 2), payee: 'Supplier', approval: 'OC resolution' }, admin('2026-08-06'));
  assert.ok(oc.budgetOverruns(t.get(), '2026-08-06').some((o) => o.category === cat));
});

test('s 78(4): a challenged interim resolution takes effect if confirmed, or 28 days after the SGM notice if no meeting is held', () => {
  const base = { status: 'interim', effectiveFrom: '2026-12-29' };
  assert.equal(oc.inForce({ ...base }, '2026-12-29'), true);
  const challenged = { ...base, challenged: { noticeAt: '2026-12-10' } };
  assert.equal(oc.inForce(challenged, '2026-12-29'), false);
  assert.equal(oc.inForce(challenged, '2027-01-07'), true); // 28 days after the SGM notice
  assert.equal(oc.inForce({ ...base, challenged: { noticeAt: '2026-12-10', outcome: 'not_confirmed', decidedAt: '2026-12-20' } }, '2027-02-01'), false);
  assert.equal(oc.inForce({ ...base, challenged: { noticeAt: '2026-12-10', outcome: 'confirmed', decidedAt: '2026-12-20' } }, '2026-12-20'), true);
});

test('posted interest appears on the final notice; the treasurer can classify income for tax', () => {
  const t = threeLotOc();
  const b = approvedBudget(t);
  t.get().settings.penaltyInterest = { enabled: true, rate: 10 };
  t.run('raiseFees', { budgetId: b }, admin('2026-06-01'));
  const q1 = t.get().levies.find((l) => l.lotId === t.ids[2] && l.fund === 'admin' && l.period.index === 1);
  t.run('recordNotice', { type: 'fee', levyIds: [q1.id], date: '2026-06-03' }, admin('2026-06-03'));
  t.run('chargeInterest', { levyId: q1.id }, admin('2026-07-20'));
  const html = oc.docs.finalNotice(t.get(), t.ids[2], [q1.id], { date: '2026-07-20' });
  assert.match(html, /Interest on overdue fees \(s 29\)/);
  t.run('addTransaction', { type: 'income', date: '2026-08-01', category: 'Laundry rebate', amount: '40', payee: 'X' }, admin('2026-08-02'));
  assert.equal(oc.taxSummary(t.get(), '2026-08-01').checkCents, 4000);
  t.run('updateSettings', { taxCategory: { category: 'Laundry rebate', kind: 'nonMutual' } });
  assert.equal(oc.taxSummary(t.get(), '2026-08-01').nonMutualCents, 4000);
});

test('s 11 delegations: by general-meeting resolution or instrument, revocable, and a gentle reminder without email', () => {
  const t = threeLotOc();
  assert.throws(() => t.run('addDelegation', { toKind: 'secretary', powers: ['feeNotices'], source: 'resolution' }), /needs an OC resolution/);
  const mo = passMotion(t, { title: 'Delegate notices and bank account', category: 'delegation', meetingDate: '2026-06-20' });
  const id = t.run('addDelegation', { toKind: 'secretary', powers: ['feeNotices', 'bankAccount', 'nonsense'], source: 'resolution', resolutionId: mo, from: '2026-06-20' }, admin('2026-06-21')).id;
  let o = t.get();
  assert.deepEqual(o.delegations[0].powers, ['feeNotices', 'bankAccount']);
  assert.equal(oc.delegationsFor(o, 'feeNotices', '2026-07-01').length, 1);
  assert.throws(() => t.run('addDelegation', { toKind: 'lotOwner', lotId: t.ids[1], powers: ['payments'], source: 'instrument', instrumentDate: '2026-07-01' }, admin('2026-07-02')), /Describe the instrument/);
  t.run('addDelegation', { toKind: 'lotOwner', lotId: t.ids[1], powers: ['payments'], source: 'instrument', instrumentDate: '2026-07-01', instrumentNote: 'Signed by all owners' }, admin('2026-07-02'));
  t.run('revokeDelegation', { id }, admin('2026-08-01'));
  o = t.get();
  assert.equal(oc.delegationsFor(o, 'feeNotices', '2026-08-02').length, 0);
  // Reminder appears in the calendar but never in reminder emails.
  const t2 = threeLotOc();
  t2.run('raiseFees', { budgetId: approvedBudget(t2) }, admin('2026-06-01'));
  assert.ok(oc.buildObligations(t2.get(), '2026-06-10').some((x) => x.key.startsWith('delegation-')));
  assert.ok(!oc.reminderItems(t2.get(), '2026-06-10').some((x) => x.key.startsWith('delegation-')));
});
