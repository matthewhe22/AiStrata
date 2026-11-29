// Financial statements (s 33, s 34) and GST summary, derived from the cash book.
//
// A small self-managed OC keeps a cash book: every receipt and payment through
// the OC bank account. Statements are reproducible from that data alone —
// same inputs, same numbers.

import { sum, financialYear, addDays, todayIso } from './util.js';
import { budgetFor, budgetTotals } from './model.js';
import { outstandingCents } from './levies.js';

const ADVANCE = 'Fees paid in advance';

function opening(oc) {
  const ob = oc.settings.openingBalance || {};
  return { date: ob.date || '', admin: ob.adminCents || 0, maintenance: ob.maintenanceCents || 0 };
}

/** Fund balance at the *end* of `asAt` (inclusive). */
export function fundBalances(oc, asAt = todayIso()) {
  const ob = opening(oc);
  const out = { admin: ob.admin, maintenance: ob.maintenance };
  for (const t of oc.transactions) {
    if (t.date > asAt || (ob.date && t.date < ob.date)) continue;
    out[t.fund] = (out[t.fund] || 0) + (t.type === 'income' ? t.amountCents : -t.amountCents);
  }
  return { ...out, total: out.admin + out.maintenance };
}

function byCategory(txs) {
  const m = new Map();
  for (const t of txs) m.set(t.category, (m.get(t.category) || 0) + t.amountCents);
  return [...m.entries()].map(([category, amountCents]) => ({ category, amountCents })).sort((a, b) => b.amountCents - a.amountCents);
}

/**
 * Income & expenditure statement + statement of funds for a financial year.
 * `fyLabel` e.g. '2025-26'; or pass { start, end }.
 */
export function financialStatement(oc, period) {
  const fy = period.start ? period : financialYear(period, oc.settings.fyEnd);
  const ob = opening(oc);
  // If the books were opened part-way through this year, the statement starts on the
  // opening-balance date: earlier transactions are already inside the opening balance.
  const startsMidYear = ob.date && ob.date > fy.start && ob.date <= fy.end;
  const from = startsMidYear ? ob.date : fy.start;
  const inYear = oc.transactions.filter((t) => t.date >= from && t.date <= fy.end && !(ob.date && t.date < ob.date));
  const closingCheck = fundBalances(oc, fy.end);
  const funds = ['admin', 'maintenance'].map((fund) => {
    const tx = inYear.filter((t) => t.fund === fund);
    // Money received in advance is owed back to (or held for) the owner until applied: a
    // liability, not income. It moves cash but is shown separately (see prepaidCents).
    const advance = tx.filter((t) => t.category === ADVANCE);
    const income = tx.filter((t) => t.type === 'income' && t.category !== ADVANCE);
    const expense = tx.filter((t) => t.type === 'expense');
    const openingBal = startsMidYear ? ob[fund] : fundBalances(oc, addDays(fy.start, -1))[fund];
    const incomeCents = sum(income, (t) => t.amountCents);
    const expenseCents = sum(expense, (t) => t.amountCents);
    const advanceCents = sum(advance, (t) => (t.type === 'income' ? t.amountCents : -t.amountCents));
    const closingCents = openingBal + incomeCents - expenseCents + advanceCents;
    return {
      fund,
      label: fund === 'admin' ? 'Administrative fund' : 'Maintenance fund',
      openingCents: openingBal,
      income: byCategory(income),
      expenses: byCategory(expense),
      incomeCents,
      expenseCents,
      surplusCents: incomeCents - expenseCents,
      advanceCents,
      closingCents,
      // Independent check: the statement must agree with the cash book balance at year end.
      reconciles: closingCents === closingCheck[fund],
    };
  }).filter((f) => f.fund === 'admin' || f.incomeCents || f.expenseCents || f.openingCents);

  // Receivables: fees issued in the year and still unpaid at year end.
  const receivable = oc.levies
    .filter((l) => !l.voided && l.issueDate <= fy.end)
    .map((l) => {
      const paidByEnd = sum((l.payments || []).filter((p) => p.date <= fy.end), (p) => p.amountCents);
      return Math.max(0, l.amountCents - paidByEnd);
    });
  // Fees paid in advance (unapplied credits) held at year end — a liability to the owners.
  const prepaid = sum(oc.transactions.filter((t) => t.category === ADVANCE && t.date <= fy.end && !(ob.date && t.date < ob.date)), (t) => (t.type === 'income' ? t.amountCents : -t.amountCents));

  const budget = budgetFor(oc, fy.label);
  const budgetCmp = budget ? (() => {
    const exp = new Map();
    for (const l of budget.lines) exp.set(l.category, (exp.get(l.category) || 0) + l.amountCents);
    const actual = new Map();
    for (const t of inYear.filter((x) => x.type === 'expense')) actual.set(t.category, (actual.get(t.category) || 0) + t.amountCents);
    const cats = [...new Set([...exp.keys(), ...actual.keys()])];
    return cats.map((c) => ({ category: c, budgetCents: exp.get(c) || 0, actualCents: actual.get(c) || 0 }));
  })() : null;

  const totalIncome = sum(funds, (f) => f.incomeCents);
  const totalExpense = sum(funds, (f) => f.expenseCents);
  return {
    fy,
    funds,
    totals: {
      incomeCents: totalIncome,
      expenseCents: totalExpense,
      surplusCents: totalIncome - totalExpense,
      openingCents: sum(funds, (f) => f.openingCents),
      closingCents: sum(funds, (f) => f.closingCents),
    },
    receivablesCents: sum(receivable),
    prepaidCents: Math.max(0, prepaid),
    budget: budget ? { status: budget.status, totals: budgetTotals(budget), comparison: budgetCmp } : null,
    transactionCount: inYear.length,
    reconciles: funds.every((f) => f.reconciles),
    periodStart: from,
  };
}

/** GST summary for a period (cash basis): G1, 1A (GST on sales), G11, 1B (GST on purchases). */
export function gstSummary(oc, { start, end }) {
  const tx = oc.transactions.filter((t) => t.date >= start && t.date <= end);
  const sales = tx.filter((t) => t.type === 'income');
  const purchases = tx.filter((t) => t.type === 'expense');
  const g1 = sum(sales, (t) => t.amountCents);
  const gstOnSales = sum(sales, (t) => t.gstCents);
  const g11 = sum(purchases, (t) => t.amountCents);
  const gstOnPurchases = sum(purchases, (t) => t.gstCents);
  return { start, end, g1, gstOnSales, g11, gstOnPurchases, net: gstOnSales - gstOnPurchases };
}

export function totalOwing(oc) {
  return sum(oc.levies.filter((l) => !l.voided), outstandingCents);
}

/** Last bank reconciliation, and whether the cash book agreed with the bank. */
export function reconciliationStatus(oc, today = todayIso()) {
  const list = [...(oc.reconciliations || [])].sort((a, b) => (a.date < b.date ? 1 : -1));
  const last = list[0] || null;
  return { last, daysSince: last ? Math.round((Date.parse(today) - Date.parse(last.date)) / 86400000) : null, history: list };
}

/** Expense categories where spending this year is more than 10% (and $100) over the budget line. */
export function budgetOverruns(oc, period) {
  const fs = financialStatement(oc, period);
  return (fs.budget?.comparison || []).filter((r) => r.budgetCents > 0 && r.actualCents > r.budgetCents * 1.1 && r.actualCents - r.budgetCents >= 10000)
    .map((r) => ({ ...r, overCents: r.actualCents - r.budgetCents }));
}

// Income an owners corporation receives from its members (fees, levies) is generally mutual
// income, not taxable; income from outside (bank interest, rent, commissions) generally is.
const MUTUAL = /^(levies \(fees\)|special levy|interest on overdue fees)$/i;
const NON_MUTUAL = /(bank interest|interest received|interest income|rent|commission|licen[cs]e fee|advertising|telco|antenna)/i;

/**
 * A plain summary for the treasurer and accountant — not tax advice. Splits the year's
 * income into member (mutual) income, outside (non-mutual) income and income to check, and
 * compares GST turnover with the registration threshold.
 */
export function taxSummary(oc, period) {
  const fy = period.start ? period : financialYear(period, oc.settings.fyEnd);
  const inYear = oc.transactions.filter((t) => t.date >= fy.start && t.date <= fy.end && t.type === 'income' && t.category !== ADVANCE);
  const group = (test) => {
    const m = new Map();
    for (const t of inYear.filter(test)) m.set(t.category, (m.get(t.category) || 0) + t.amountCents);
    return [...m.entries()].map(([category, amountCents]) => ({ category, amountCents }));
  };
  // The treasurer can classify a category once (settings.taxCategories); otherwise a guess by name.
  const set = oc.settings.taxCategories || {};
  const kindOf = (t) => set[t.category] || (MUTUAL.test(t.category) ? 'mutual' : NON_MUTUAL.test(`${t.category} ${t.description || ''}`) ? 'nonMutual' : 'check');
  const mutual = group((t) => kindOf(t) === 'mutual');
  const nonMutual = group((t) => kindOf(t) === 'nonMutual');
  const check = group((t) => kindOf(t) === 'check');
  const turnover = sum(inYear, (t) => t.amountCents - (t.gstCents || 0));
  return {
    fy,
    mutual, nonMutual, check,
    mutualCents: sum(mutual, (r) => r.amountCents),
    nonMutualCents: sum(nonMutual, (r) => r.amountCents),
    checkCents: sum(check, (r) => r.amountCents),
    gst: { registered: Boolean(oc.profile.gstRegistered), turnoverCents: turnover, thresholdCents: 7500000, near: !oc.profile.gstRegistered && turnover >= 6000000 },
  };
}
