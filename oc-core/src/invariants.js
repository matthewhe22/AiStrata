// Health checks adapted from the OC System Foundation acceptance invariants
// (spec-invariants.md) to a self-managed OC. A build that violates one is
// wrong even if the UI looks healthy; the portal shows failures on the
// dashboard rather than hiding them.

import { sum } from './util.js';
import { STATUTORY, CERT_FEES, feeCapCents } from './law.js';
import { budgetTotals } from './model.js';
import { paidCents, creditLeftCents } from './levies.js';
import { financialStatement } from './finance.js';

export function checkInvariants(oc) {
  const issues = [];
  const add = (code, message, severity = 'error') => issues.push({ code, message, severity });

  // Register (inv. 1–4)
  for (const l of oc.lots) {
    if (!(l.entitlement > 0) || !(l.liability > 0)) add('lot_entitlement', `Lot ${l.number} is missing lot entitlement or liability`);
    if (!l.number) add('lot_number', 'A lot has no lot number');
  }
  const numbers = oc.lots.map((l) => l.number);
  if (new Set(numbers).size !== numbers.length) add('lot_duplicate', 'Duplicate lot numbers');

  // Money (inv. 6–10)
  const byBatch = new Map();
  for (const l of oc.levies.filter((x) => !x.voided && !x.special)) {
    if (!byBatch.has(l.fy)) byBatch.set(l.fy, []);
    byBatch.get(l.fy).push(l);
    if (paidCents(l) > l.amountCents) add('overpaid', `Fee ${l.id} has payments above its amount`);
  }
  for (const [fy, levies] of byBatch) {
    const b = oc.budgets.find((x) => x.fy === fy);
    if (!b) { add('levy_without_budget', `Fees exist for FY ${fy} without a budget`); continue; }
    const t = budgetTotals(b);
    const gross = (cents) => (oc.profile.gstRegistered ? Math.round(cents * 1.1) : cents);
    const expected = gross(t.admin) + gross(t.maintenance);
    const actual = sum(levies, (l) => l.amountCents);
    if (expected !== actual) add('levy_reconcile', `FY ${fy} fees total ${actual} cents but the budget requires ${expected} cents`);
  }
  for (const l of oc.levies) {
    for (const p of l.payments || []) {
      if (!oc.transactions.some((t) => t.paymentId === p.id)) add('payment_not_in_cashbook', `Payment ${p.id} is not in the cash book`);
    }
  }
  for (const c of oc.credits || []) {
    if (creditLeftCents(c) < 0) add('credit_overapplied', `Credit ${c.id} has been applied or refunded beyond its amount`);
  }
  const seen = new Set();
  for (const t of oc.transactions.filter((x) => x.type === 'expense' && x.invoiceNo)) {
    const k = `${t.payee}|${t.invoiceNo}`;
    if (seen.has(k)) add('duplicate_invoice', `Invoice ${t.invoiceNo} from ${t.payee} is recorded twice`);
    seen.add(k);
  }

  for (const l of oc.levies.filter((x) => x.voided && (x.payments || []).length)) add('payment_on_voided', `Voided fee ${l.id} has payments recorded`);
  const certIncome = new Map();
  for (const t of oc.transactions.filter((x) => x.certificateId)) certIncome.set(t.certificateId, (certIncome.get(t.certificateId) || 0) + 1);
  for (const [id, n] of certIncome) if (n > 1) add('cert_income_dup', `Certificate ${id} fee is in the cash book ${n} times`);
  const used = new Map();
  for (const b of oc.budgets.filter((x) => x.status === 'approved' && x.resolutionId)) used.set(b.resolutionId, (used.get(b.resolutionId) || 0) + 1);
  for (const [id, n] of used) if (n > 1) add('resolution_reused', `Resolution ${id} approved ${n} budgets`);
  for (const m of oc.meetings.filter((x) => ['held', 'minuted'].includes(x.status) && x.type !== 'Committee' && oc.lots.length > 2)) {
    if (!m.noticeSentAt) add('meeting_without_notice', `${m.type} ${m.date} has no notice recorded`, 'warning');
  }

  // Statements reconcile
  for (const b of oc.budgets) {
    const fs = financialStatement(oc, { start: b.fyStart, end: b.fyEnd, label: b.fy });
    if (!fs.reconciles) add('fs_reconcile', `FY ${b.fy} statement does not reconcile`);
  }

  // Statutory (inv. 26, 29)
  for (const c of oc.certificates) {
    const cap = feeCapCents((CERT_FEES[c.turnaround] || CERT_FEES.standard).units, oc.settings.feeUnit.value);
    if (c.feeCents > cap) add('cert_fee_cap', `Certificate fee for request ${c.id} exceeds the statutory cap`);
  }
  for (const m of oc.motions) {
    if (m.status === 'interim' && !m.effectiveFrom) add('interim_no_date', `Interim resolution “${m.title}” has no effective date`);
  }
  if (oc.settings.penaltyInterest?.rate > STATUTORY.penaltyInterestMaxRate) add('interest_cap', 'Penalty interest above the statutory maximum');
  for (const p of oc.insurance.filter((x) => x.kind === 'public_liability')) {
    if (p.sumInsuredCents < STATUTORY.publicLiabilityMinCents) add('pl_minimum', `Public liability policy ${p.policyNo} is below $20m`, 'warning');
  }

  // Governance
  if (!oc.members.some((m) => m.role === 'admin')) add('no_admin', 'No portal administrator', 'warning');
  return issues;
}
