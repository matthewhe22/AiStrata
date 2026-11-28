// A realistic 3-lot (tier 4) Victorian OC for demo mode and tests.
// Built entirely through applyCommand, so the seed obeys the same rules as
// real data. Dates are relative to `today` so the demo always looks current.

import { emptyOc } from './model.js';
import { applyCommand } from './commands.js';
import { addDays, addMonths, financialYear, todayIso } from './util.js';

export function buildDemoOc(today = todayIso()) {
  let oc = emptyOc({ id: 'demo', now: `${today}T00:00:00.000Z` });
  const fy = financialYear(today, '06-30');
  const prevFy = financialYear(addDays(fy.start, -1), '06-30');
  const admin = { actor: { email: 'secretary@example.com', name: 'Demo secretary' }, role: 'admin' };
  const run = (type, payload, at = today, ctx = admin) => {
    const r = applyCommand(oc, { type, payload }, { ...ctx, today: at, now: `${at}T09:00:00.000Z` });
    oc = r.oc;
    return r.result;
  };
  // An owner acting for their own lot (e.g. voting in a ballot from the portal).
  const asOwner = (lotId) => ({ actor: { userId: `demo-${lotId}` }, role: 'owner', lotId });

  const lastAgmDate = addMonths(prevFy.start, 3); // ~October last FY
  const firstDay = addMonths(prevFy.start, -8);

  run('updateProfile', {
    name: 'Wattle Grove Townhouses',
    planNumber: 'PS812345X',
    ocNumber: 'OC1',
    address: { street: '14 Wattle Grove', suburb: 'Box Hill', state: 'VIC', postcode: '3128' },
    registeredDate: addMonths(prevFy.start, -30),
    hasCommonPropertyBuildings: true,
    rules: 'model',
    contactEmail: 'wattlegrove.oc@example.com',
    contactName: 'Priya Raman (secretary)',
    contactPhone: '0400 000 000',
    bank: { name: 'Owners Corporation 1 PS812345X', bsb: '063-000', account: '1234 5678' },
  }, firstDay);
  run('updateSettings', { feeFrequency: 'quarterly', openingBalance: { date: prevFy.start, admin: '4250.00', maintenance: '0' } }, firstDay);

  const l1 = run('upsertLot', { number: '1', unit: '1/14 Wattle Grove', entitlement: 40, liability: 40, owners: [{ name: 'Priya Raman', email: 'priya@example.com', phone: '0400 111 222', postalAddress: '1/14 Wattle Grove, Box Hill VIC 3128', emailNotices: true }] }, firstDay).id;
  const l2 = run('upsertLot', { number: '2', unit: '2/14 Wattle Grove', entitlement: 30, liability: 30, owners: [{ name: 'Tom & Grace Nguyen', email: 'nguyen.family@example.com', postalAddress: '2/14 Wattle Grove, Box Hill VIC 3128', emailNotices: true }] }, firstDay).id;
  const l3 = run('upsertLot', { number: '3', unit: '3/14 Wattle Grove', entitlement: 30, liability: 30, owners: [{ name: 'Daniel Okafor', email: 'daniel.o@example.com', postalAddress: '22 Station St, Ringwood VIC 3134' }], occupancy: 'tenant', agent: { name: 'Eastside Property Management', email: 'pm@eastside.example.com' }, noticeDelivery: 'owner' }, firstDay).id;

  // Insurance (combined residential strata policy) + valuation
  const insFrom = addMonths(today, -11);
  run('upsertInsurance', { kind: 'building', insurer: 'CHU Underwriting', policyNo: 'CHU-RS-448812', broker: '', from: insFrom, to: addMonths(insFrom, 12), sumInsured: '2450000', premium: '3180.00', premiumDue: insFrom, premiumPaidDate: addDays(insFrom, -5) }, insFrom);
  run('upsertInsurance', { kind: 'public_liability', insurer: 'CHU Underwriting', policyNo: 'CHU-RS-448812', from: insFrom, to: addMonths(insFrom, 12), sumInsured: '20000000', premium: '0' }, insFrom);
  run('addValuation', { date: addMonths(today, -50), valuer: 'Insurance Valuation Services Pty Ltd', amount: '2450000' }, insFrom);

  // Last AGM: last FY's budget approved, office holders elected
  const prevBudget = run('saveBudget', {
    fyStart: prevFy.start,
    lines: [
      { fund: 'admin', category: 'Insurance', description: 'Residential strata policy', amount: '3200' },
      { fund: 'admin', category: 'Gardening & grounds', description: 'Monthly garden care', amount: '1800' },
      { fund: 'admin', category: 'Common electricity', description: 'Driveway lighting', amount: '420' },
      { fund: 'admin', category: 'Bank & admin', description: 'Bank fees, postage, portal', amount: '180' },
      { fund: 'admin', category: 'Repairs & maintenance', description: 'General repairs', amount: '900' },
    ],
  }, addDays(lastAgmDate, -30)).id;
  const agm = run('createMeeting', { type: 'AGM', date: lastAgmDate, time: '18:30', location: 'Lot 1 dining room, 1/14 Wattle Grove' }, addDays(lastAgmDate, -30)).id;
  const mBudget = run('createMotion', { meetingId: agm, type: 'ordinary', title: `Approve budget and fees for FY ${prevFy.label}`, text: `That the owners corporation approves the budget of $6,500 (ex GST) and fixes annual fees in proportion to lot liability, payable quarterly.`, category: 'budget' }, addDays(lastAgmDate, -30)).id;
  const mInterest = run('createMotion', { meetingId: agm, type: 'ordinary', title: 'Interest on overdue fees', text: 'That, under section 29, interest at 10% per annum is payable on fees that remain unpaid after the due date.', category: 'interest', rate: 10 }, addDays(lastAgmDate, -30)).id;
  run('sendMeetingNotice', { id: agm, date: addDays(lastAgmDate, -21) }, addDays(lastAgmDate, -21));
  // Lot 3's owner lives elsewhere and appoints an individual proxy, delivered to the secretary before the meeting.
  const pxy = run('registerProxy', { lotId: l3, proxyName: 'Mia Chen', givenAt: addDays(lastAgmDate, -12), deliveredAt: addDays(lastAgmDate, -10), capacities: ['meeting'], formConfirmed: true }, addDays(lastAgmDate, -10)).id;
  for (const lotId of [l1, l2, l3]) {
    run('castVote', { motionId: mBudget, lotId, vote: 'for' }, lastAgmDate);
    run('castVote', { motionId: mInterest, lotId, vote: lotId === l3 ? 'against' : 'for' }, lastAgmDate);
  }
  run('recordMeetingHeld', { id: agm, attendance: [{ lotId: l1, mode: 'person' }, { lotId: l2, mode: 'person' }, { lotId: l3, mode: 'proxy', proxyId: pxy }], chairLotId: l1 }, lastAgmDate);
  run('recordMinutes', { id: agm, minutes: `Meeting opened 6:32pm. All three lots represented (Lot 3 by proxy).\nFinancial statements for the previous year received.\nInsurance: CHU residential strata policy reported.\nBudget approved. Interest on overdue fees approved (Lot 3 against).\nPriya Raman (Lot 1) elected chairperson; Grace Nguyen (Lot 2) elected secretary.\nGeneral business: owners agreed to obtain quotes for driveway resealing.\nMeeting closed 7:20pm.`, distributedAt: addDays(lastAgmDate, 5) }, addDays(lastAgmDate, 5));
  run('setOfficeHolders', { chairpersonLotId: l1, secretaryLotId: l2, electedAt: lastAgmDate }, lastAgmDate);
  run('approveBudget', { id: prevBudget, resolutionId: mBudget, approvedAt: lastAgmDate }, lastAgmDate);
  run('updateSettings', { penaltyInterest: { enabled: true, rate: 10, resolutionId: mInterest } }, lastAgmDate);

  // This year's budget approved by ballot in July
  const ballotDate = addDays(fy.start, 10);
  const budget = run('saveBudget', {
    fyStart: fy.start,
    lines: [
      { fund: 'admin', category: 'Insurance', description: 'Residential strata policy (renewal estimate)', amount: '3450' },
      { fund: 'admin', category: 'Gardening & grounds', description: 'Monthly garden care', amount: '1900' },
      { fund: 'admin', category: 'Common electricity', description: 'Driveway lighting', amount: '450' },
      { fund: 'admin', category: 'Bank & admin', description: 'Bank fees, postage, portal', amount: '200' },
      { fund: 'admin', category: 'Repairs & maintenance', description: 'General repairs', amount: '1000' },
      { fund: 'maintenance', category: 'Maintenance fund', description: 'Driveway reseal saving', amount: '1200' },
    ],
  }, addDays(fy.start, 1)).id;
  const mB2 = run('createMotion', { via: 'ballot', type: 'ordinary', title: `Approve budget and fees for FY ${fy.label}`, text: 'That the owners corporation approves the budget of $8,200 (ex GST), including $1,200 for a maintenance fund, with fees payable quarterly in proportion to lot liability.', noticeDate: addDays(fy.start, -10), closingDate: ballotDate, category: 'budget' }, addDays(fy.start, -10)).id;
  for (const lotId of [l1, l2, l3]) run('castVote', { motionId: mB2, lotId, vote: 'for' }, addDays(fy.start, 2), asOwner(lotId));
  run('closeBallot', { motionId: mB2 }, ballotDate);
  run('approveBudget', { id: budget, resolutionId: mB2, approvedAt: ballotDate }, ballotDate);
  run('raiseFees', { budgetId: budget }, ballotDate);

  // Payments: everyone paid Q1; lots 1 & 2 paid Q2; lot 3 has not paid Q2.
  let s = oc;
  const paid = (lotId, index, at) => {
    const levies = s.levies.filter((l) => l.lotId === lotId && l.fy === fy.label && l.period.index === index);
    for (const lev of levies) {
      if (lev.issueDate > today) continue;
      run('recordPayment', { levyId: lev.id, amount: (lev.amountCents / 100).toFixed(2), date: at, ref: `LOT${lotId === l1 ? 1 : lotId === l2 ? 2 : 3}` }, at);
      s = oc;
    }
  };
  for (const lotId of [l1, l2, l3]) paid(lotId, 1, addDays(ballotDate, 7));
  s = oc;
  const q2 = addMonths(fy.start, 3);
  if (q2 <= addDays(today, 28)) for (const lotId of [l1, l2]) paid(lotId, 2, addDays(q2, -6));

  // Record fee notices as sent on issue date for issued levies
  const issueDates = [...new Set(oc.levies.filter((l) => l.issueDate <= today).map((l) => l.issueDate))].sort();
  for (const d of issueDates) {
    run('recordNotice', { type: 'fee', date: d, levyIds: oc.levies.filter((l) => l.issueDate === d).map((l) => l.id), method: 'email' }, d);
  }

  // Cash book: expenses this FY (each with an approval record)
  const exp = (date, category, payee, description, amount, invoiceNo, fund = 'admin') => {
    if (date <= today) run('addTransaction', { type: 'expense', date, category, payee, description, amount, invoiceNo, fund, approval: 'Within approved budget — authorised by chair and secretary' }, date);
  };
  exp(addDays(fy.start, 20), 'Gardening & grounds', 'Leafy Gardens', 'July garden care', '158.00', 'LG-2201');
  exp(addDays(fy.start, 51), 'Gardening & grounds', 'Leafy Gardens', 'August garden care', '158.00', 'LG-2274');
  exp(addDays(fy.start, 82), 'Gardening & grounds', 'Leafy Gardens', 'September garden care', '158.00', 'LG-2350');
  exp(addDays(fy.start, 40), 'Common electricity', 'Red Energy', 'Driveway lighting Q1', '104.35', 'RE-88213');
  exp(addDays(fy.start, 30), 'Bank & admin', 'Bank', 'Account fees', '15.00', '');
  exp(addDays(fy.start, 60), 'Repairs & maintenance', 'Box Hill Plumbing', 'Clear blocked stormwater pit', '264.00', 'BHP-1043');
  // Last FY summary entries so statements show a full year
  const prevExp = [
    ['Insurance', 'CHU Underwriting', 'Strata policy premium', '3180.00', 'CHU-25'],
    ['Gardening & grounds', 'Leafy Gardens', 'Garden care (12 months)', '1764.00', 'LG-FY'],
    ['Common electricity', 'Red Energy', 'Driveway lighting (12 months)', '402.10', 'RE-FY'],
    ['Bank & admin', 'Bank', 'Account fees', '180.00', ''],
    ['Repairs & maintenance', 'EastCo Electrical', 'Replace driveway light sensor', '385.00', 'EC-552'],
  ];
  prevExp.forEach(([cat, payee, desc, amt, inv], i) => {
    const d = addMonths(prevFy.start, 2 + i * 2);
    run('addTransaction', { type: 'expense', date: d, category: cat, payee, description: desc, amount: amt, invoiceNo: inv, approval: 'Within approved budget' }, d);
  });
  run('addTransaction', { type: 'income', date: addMonths(prevFy.start, 4), category: 'Levies (fees)', payee: 'Lots 1–3', description: `FY ${prevFy.label} fees received (summary)`, amount: '6500.00' }, addMonths(prevFy.start, 4));

  // Open repair, a pending certificate request, a task
  run('reportMaintenance', { title: 'Driveway cracking near Lot 3 garage', description: 'Several cracks widening after winter rain. Trip hazard near the letterboxes.', location: 'Common driveway', priority: 'high', lotId: l3 }, addDays(today, -40));
  const wo = oc.maintenance[oc.maintenance.length - 1].id;
  run('updateMaintenance', { id: wo, quote: { supplier: 'Eastern Asphalt', amount: '4180.00' } }, addDays(today, -25));
  run('addCertificateRequest', { lotId: l2, applicant: 'Hill & Co Conveyancing', applicantEmail: 'settlements@hillco.example.com', turnaround: 'standard', feePaidAt: addDays(today, -3), requestedAt: addDays(today, -4) }, addDays(today, -4));
  run('addTask', { title: 'Ask Lot 3 about overdue fees before sending a final notice', due: addDays(today, 3) }, addDays(today, -1));
  run('addDocument', { title: 'Plan of Subdivision PS812345X', category: 'Plan & rules', date: addMonths(prevFy.start, -30) }, addDays(today, -1));
  run('addDocument', { title: `Certificate of currency ${insFrom.slice(0, 4)}–${String(Number(insFrom.slice(0, 4)) + 1).slice(2)}`, category: 'Insurance', date: insFrom }, addDays(today, -1));
  run('addDocument', { title: `AGM minutes ${lastAgmDate}`, category: 'Meetings', date: addDays(lastAgmDate, 5) }, addDays(today, -1));

  oc.members = [
    { id: 'mem_demo1', label: 'Priya Raman', role: 'admin', lotId: l1, userId: 'demo-user-1', invitedAt: firstDay, joinedAt: firstDay },
    { id: 'mem_demo2', label: 'Grace Nguyen (you)', role: 'admin', lotId: l2, userId: 'demo-user-2', invitedAt: firstDay, joinedAt: firstDay },
    { id: 'mem_demo3', label: 'Daniel Okafor', role: 'owner', lotId: l3, userId: null, invitedAt: firstDay, joinedAt: '' },
  ];
  oc.audit = oc.audit.slice(-40);
  oc.createdAt = `${firstDay}T00:00:00.000Z`;
  return oc;
}
