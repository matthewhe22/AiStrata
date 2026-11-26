import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as oc from '../src/index.js';

const TODAY = '2026-11-26';
const admin = (today = TODAY) => ({ actor: { email: 'sec@example.com' }, role: 'admin', today });

function threeLotOc({ ents = [40, 30, 30], gst = false } = {}) {
  let o = oc.emptyOc({ id: 't' });
  o.members.push({ email: 'sec@example.com', role: 'admin', lotId: null });
  const run = (type, payload, ctx = admin()) => { const r = oc.applyCommand(o, { type, payload }, ctx); o = r.oc; return r.result; };
  run('updateProfile', { name: 'Test OC', planNumber: 'ps 1 2 3', gstRegistered: gst, bank: { name: 'OC1', bsb: '000-000', account: '1' } });
  const ids = ents.map((e, i) => run('upsertLot', { number: String(i + 1), entitlement: e, liability: e, owners: [{ name: `Owner ${i + 1}`, postalAddress: 'x' }] }).id);
  return { get: () => o, run, ids };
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
  const mtg = t.run('createMeeting', { type: 'AGM', date: '2026-06-20' }, admin('2026-05-01')).id;
  const mo = t.run('createMotion', { meetingId: mtg, type: 'ordinary', title: 'Budget' }, admin('2026-05-01')).id;
  t.ids.forEach((id) => t.run('castVote', { motionId: mo, lotId: id, vote: 'for' }, admin('2026-06-20')));
  t.run('recordMeetingHeld', { id: mtg, attendance: t.ids.map((lotId) => ({ lotId, mode: 'person' })) }, admin('2026-06-20'));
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

test('fees cannot be raised or approved without a resolution', () => {
  const t = threeLotOc();
  const b = t.run('saveBudget', { fyStart: '2026-07-01', lines: [{ category: 'X', amount: '100' }] }).id;
  assert.throws(() => t.run('approveBudget', { id: b }), /passed OC resolution/);
  assert.throws(() => t.run('raiseFees', { budgetId: b }), /approved budget/);
});

test('arrears ladder: fee notice → final notice (s 32) → VCAT (s 163)', () => {
  const t = threeLotOc();
  const b = approvedBudget(t);
  t.run('raiseFees', { budgetId: b }, admin('2026-06-01'));
  const o = t.get();
  const q1 = o.levies.find((l) => l.lotId === t.ids[2] && l.fund === 'admin' && l.period.index === 1);
  assert.equal(q1.issueDate, '2026-06-03');
  assert.equal(q1.dueDate, '2026-07-01');
  assert.equal(oc.levyStatus(o, q1, '2026-06-02').stage, 'scheduled');
  assert.equal(oc.levyStatus(o, q1, '2026-06-20').stage, 'due');
  assert.equal(oc.levyStatus(o, q1, '2026-07-01').stage, 'due');
  const od = oc.levyStatus(o, q1, '2026-07-02');
  assert.equal(od.stage, 'overdue');
  assert.equal(od.finalNoticeAvailable, true); // 28 days after the notice date has passed
  assert.throws(() => t.run('recordNotice', { type: 'final', levyIds: [q1.id] }, admin('2026-06-25')), /s 32/);
  t.run('recordNotice', { type: 'final', levyIds: [q1.id], date: '2026-07-05' }, admin('2026-07-05'));
  const lev = t.get().levies.find((l) => l.id === q1.id);
  assert.equal(oc.levyStatus(t.get(), lev, '2026-08-02').stage, 'final_notice');
  assert.equal(oc.levyStatus(t.get(), lev, '2026-08-03').stage, 'vcat_eligible');
  const obligations = oc.buildObligations(t.get(), '2026-08-10');
  assert.ok(obligations.some((x) => x.title.startsWith('VCAT recovery available')));
});

test('payments mirror into the cash book and cannot exceed the amount owing', () => {
  const t = threeLotOc();
  const b = approvedBudget(t);
  t.run('raiseFees', { budgetId: b }, admin('2026-06-01'));
  const lev = t.get().levies[0];
  assert.throws(() => t.run('recordPayment', { levyId: lev.id, amount: (lev.amountCents / 100 + 1).toFixed(2) }), /exceeds/);
  t.run('recordPayment', { levyId: lev.id, amount: (lev.amountCents / 100).toFixed(2), date: '2026-06-10' });
  assert.equal(oc.levyStatus(t.get(), t.get().levies[0], TODAY).stage, 'paid');
  assert.equal(t.get().transactions.filter((x) => x.levyId === lev.id).length, 1);
  assert.deepEqual(oc.checkInvariants(t.get()), []);
});

test('penalty interest requires a resolution and is capped (s 29)', () => {
  const t = threeLotOc();
  assert.throws(() => t.run('updateSettings', { penaltyInterest: { enabled: true, rate: 12 } }), /cannot exceed/);
  assert.throws(() => t.run('updateSettings', { penaltyInterest: { enabled: true, rate: 10 } }), /resolution/);
});

// ------------------------------------------------------------ voting
test('3-lot thresholds: quorum 2, special resolution needs all 3 at a meeting', () => {
  const t = threeLotOc();
  const o = t.get();
  assert.deepEqual(oc.thresholds(o), { quorumLots: 2, specialLots: 3, interimSpecialForLots: 2, interimSpecialMaxAgainst: 0, unanimousLots: 3 });
  assert.equal(oc.quorum(o, [t.ids[0]]).met, false);
  assert.equal(oc.quorum(o, [t.ids[0], t.ids[1]]).met, true);
  const special = { type: 'special', via: 'meeting', votes: [{ lotId: t.ids[0], vote: 'for' }, { lotId: t.ids[1], vote: 'for' }, { lotId: t.ids[2], vote: 'against' }] };
  assert.equal(oc.tally(o, special).result, 'failed');
  const interim = { ...special, decidedAt: '2026-11-01', votes: special.votes.slice(0, 2) };
  const r = oc.tally(o, interim);
  assert.equal(r.result, 'interim_special');
  assert.equal(r.effectiveFrom, '2026-11-30');
  // By ballot, special = 75% of entitlement: lots with 40+30 = 70% fail; 40+30+30 pass
  assert.equal(oc.tally(o, { type: 'special', via: 'ballot', votes: special.votes.slice(0, 2) }).result, 'failed');
});

test('quorum can be met on entitlement when lots are not (s 77)', () => {
  const t = threeLotOc({ ents: [60, 20, 20] });
  // 1 of 3 lots = 33% of lots but 60% of entitlement
  const q = oc.quorum(t.get(), [t.ids[0]]);
  assert.equal(q.met, true);
  assert.equal(q.basis, 'entitlement');
});

test('ordinary resolution without quorum is interim for 29 days (s 78)', () => {
  const t = threeLotOc({ ents: [30, 30, 40] });
  const mtg = t.run('createMeeting', { type: 'SGM', date: '2026-12-20' }).id;
  const mo = t.run('createMotion', { meetingId: mtg, type: 'ordinary', title: 'Paint fence' }).id;
  t.run('castVote', { motionId: mo, lotId: t.ids[0], vote: 'for' }, admin('2026-12-20'));
  t.run('recordMeetingHeld', { id: mtg, attendance: [{ lotId: t.ids[0], mode: 'person' }] }, admin('2026-12-20'));
  const m = t.get().motions.find((x) => x.id === mo);
  assert.equal(m.status, 'interim');
  assert.equal(m.effectiveFrom, '2027-01-18');
  assert.equal(oc.inForce(m, '2027-01-17'), false);
  assert.equal(oc.inForce(m, '2027-01-18'), true);
});

test('ballot needs a quorum of returns (s 86) and 14 days notice (s 85)', () => {
  const t = threeLotOc();
  assert.throws(() => t.run('createMotion', { via: 'ballot', title: 'X', noticeDate: '2026-11-26', closingDate: '2026-12-01' }), /14 days/);
  const mo = t.run('createMotion', { via: 'ballot', title: 'X', noticeDate: '2026-11-26' }).id;
  t.run('castVote', { motionId: mo, lotId: t.ids[0], vote: 'for' });
  t.run('closeBallot', { motionId: mo }, admin('2026-12-10'));
  assert.equal(t.get().motions[0].status, 'failed');
});

test('owners can vote only for their own lot; admin-only actions are guarded', () => {
  const t = threeLotOc();
  const mo = t.run('createMotion', { via: 'ballot', title: 'X' }).id;
  const ownerCtx = { actor: { email: 'o@x' }, role: 'owner', lotId: t.ids[1], today: TODAY };
  assert.throws(() => t.run('castVote', { motionId: mo, lotId: t.ids[0], vote: 'for' }, ownerCtx), /own lot/);
  t.run('castVote', { motionId: mo, lotId: t.ids[1], vote: 'for' }, ownerCtx);
  assert.throws(() => t.run('addTransaction', { type: 'expense', date: TODAY, amount: '5', approval: 'x' }, ownerCtx), /administrators/);
});

// ------------------------------------------------------------ guards
test('expenses need an approval record; duplicate invoices are rejected', () => {
  const t = threeLotOc();
  assert.throws(() => t.run('addTransaction', { type: 'expense', date: TODAY, amount: '50', payee: 'A', invoiceNo: '1' }), /approved/);
  t.run('addTransaction', { type: 'expense', date: TODAY, amount: '50', payee: 'A', invoiceNo: '1', approval: 'Committee 1/11' });
  assert.throws(() => t.run('addTransaction', { type: 'expense', date: TODAY, amount: '50', payee: 'A', invoiceNo: '1', approval: 'x' }), /already recorded/);
});

test('certificate fee cannot exceed the statutory cap; due 10 business days after payment', () => {
  const t = threeLotOc();
  assert.throws(() => t.run('addCertificateRequest', { lotId: t.ids[0], applicant: 'Conv', turnaround: 'standard', fee: '200' }), /statutory maximum/);
  t.run('addCertificateRequest', { lotId: t.ids[0], applicant: 'Conv', turnaround: 'standard', feePaidAt: '2026-11-27' });
  const c = t.get().certificates[0];
  assert.equal(c.feeCents, oc.feeCapCents(9.64, 17.27)); // $166.48
  assert.equal(c.feeCents, 16648);
  const ob = oc.buildObligations(t.get(), TODAY).find((x) => x.key === `cert-${c.id}`);
  assert.equal(ob.due, '2026-12-11');
});

test('AGM notice must be at least 14 days before the meeting (s 72)', () => {
  const t = threeLotOc();
  const m = t.run('createMeeting', { type: 'AGM', date: '2026-12-05' }).id;
  assert.throws(() => t.run('sendMeetingNotice', { id: m, date: '2026-11-26' }), /at least 14 days/);
  t.run('updateMeeting', { id: m, date: '2026-12-10' });
  t.run('sendMeetingNotice', { id: m, date: '2026-11-26' });
  const agenda = t.get().meetings[0].agenda.map((a) => a.title).join('\n');
  assert.match(agenda, /financial statements/);
  assert.match(agenda, /budget/);
  assert.match(agenda, /insurance/);
});

test('special resolutions must be in the notice (s 72(2)(c))', () => {
  const t = threeLotOc();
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
  assert.match(fee, /10% per annum/);
  assert.match(fee, /dispute resolution process/i);
  const fin = oc.docs.finalNotice(demo, lot3.id, owing);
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
