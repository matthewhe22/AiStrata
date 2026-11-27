// Bank statement import: read a CSV exported from internet banking and match the
// deposits to outstanding fees. Nothing is recorded until an administrator
// reviews the matches and confirms (command `recordPayments`).
//
// Handles the common Australian formats: CBA (no header: date, amount,
// description, balance), and headed exports from NAB, ANZ, Westpac, Bendigo,
// ING, Macquarie etc. (Date / Description / Amount, or Debit + Credit columns).

import { toCents } from './util.js';
import { outstandingCents } from './levies.js';

/** Split CSV text into rows (quoted fields, commas and newlines inside quotes). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i += 1; } else if (c === '"') q = false; else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
/** Australian bank dates: dd/mm/yyyy, d/m/yy, yyyy-mm-dd, 05 Nov 2026, 05-Nov-26. */
export function parseBankDate(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    const mm = Number(m[2]); const dd = Number(m[1]);
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
    return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  }
  m = s.match(/^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -](\d{2}|\d{4})$/);
  if (m && MONTHS[m[2].toLowerCase()]) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${String(MONTHS[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

function amount(v) {
  let s = String(v || '').replace(/[$,\s]/g, '');
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/CR$/i.test(s)) s = s.slice(0, -2);
  if (/DR$/i.test(s)) { neg = true; s = s.slice(0, -2); }
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); } else if (s.startsWith('+')) s = s.slice(1);
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const c = toCents(s);
  return neg ? -c : c;
}

/**
 * Read a bank CSV into transactions. Returns { rows: [{ line, date, description, amountCents }], skipped, error }.
 * Only well-formed rows are returned; debits have negative amounts.
 */
export function readBankCsv(text) {
  const all = parseCsv(text);
  if (!all.length) return { rows: [], skipped: 0, error: 'The file is empty' };
  const head = all[0].map((h) => h.toLowerCase());
  const hasHeader = !parseBankDate(all[0][0]) && head.some((h) => /date/.test(h));
  let col;
  if (hasHeader) {
    const find = (re) => head.findIndex((h) => re.test(h));
    col = {
      date: find(/date/),
      desc: find(/desc|narrat|details|particulars|transaction|memo|payee/),
      amount: find(/^amount|amount$|^value/),
      credit: find(/credit|deposit|money in|paid in/),
      debit: find(/debit|withdraw|money out|paid out/),
    };
  } else {
    // CBA: date, amount, description, balance
    col = { date: 0, amount: 1, desc: 2, credit: -1, debit: -1 };
  }
  if (col.date < 0 || (col.amount < 0 && col.credit < 0)) {
    return { rows: [], skipped: all.length, error: 'Could not find the date and amount columns. Export the statement as CSV from your internet banking.' };
  }
  const rows = [];
  let skipped = 0;
  all.slice(hasHeader ? 1 : 0).forEach((r, i) => {
    const date = parseBankDate(r[col.date]);
    let cents = col.amount >= 0 ? amount(r[col.amount]) : null;
    if (cents === null && col.credit >= 0) {
      const cr = amount(r[col.credit]); const dr = col.debit >= 0 ? amount(r[col.debit]) : null;
      cents = cr ? Math.abs(cr) : dr ? -Math.abs(dr) : null;
    }
    if (!date || cents === null) { skipped += 1; return; }
    const desc = col.desc >= 0 ? r[col.desc] : r.filter((_, k) => k !== col.date && k !== col.amount).join(' ');
    rows.push({ line: i + (hasHeader ? 2 : 1), date, description: String(desc || '').slice(0, 200), amountCents: cents });
  });
  if (rows.length > 2000) return { rows: [], skipped, error: 'That statement is too long — export a shorter date range (up to 2,000 lines).' };
  return { rows, skipped, error: rows.length ? null : 'No transactions could be read from that file.' };
}

/**
 * Match deposits to outstanding fees.
 *  1. A lot reference in the description (LOT2, "Lot 2", "unit 2") — the reference on fee notices.
 *  2. Otherwise the amount equals one lot's next fee, or its total owing — only if exactly one lot fits.
 * The deposit is spread across that lot's oldest outstanding fees first. Deposits already
 * recorded (same lot, date and amount) are flagged as duplicates. Returns one proposal per deposit:
 *   { row, status: matched|partial|duplicate|unmatched, lotId, allocations: [{ levyId, amountCents }], leftoverCents, why }
 */
export function matchDeposits(oc, rows) {
  const owing = new Map(); // levyId -> cents still open (decreases as we allocate within this import)
  for (const l of oc.levies) if (!l.voided) owing.set(l.id, outstandingCents(l));
  const openFor = (lotId) => oc.levies
    .filter((l) => l.lotId === lotId && !l.voided && owing.get(l.id) > 0)
    .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.fund === 'admin' ? -1 : 1));
  // A deposit is often split across funds, so compare with each payment and with the day's total per lot.
  const recorded = new Set();
  const dayTotals = new Map();
  for (const l of oc.levies) {
    for (const p of l.payments || []) {
      recorded.add(`${l.lotId}|${p.date}|${p.amountCents}`);
      const k = `${l.lotId}|${p.date}`;
      dayTotals.set(k, (dayTotals.get(k) || 0) + p.amountCents);
    }
  }
  for (const [k, v] of dayTotals) recorded.add(`${k}|${v}`);
  const lotByNumber = new Map(oc.lots.map((l) => [String(l.number).toLowerCase(), l]));
  const out = [];
  for (const row of rows) {
    if (row.amountCents <= 0) continue;
    const base = { row, lotId: null, allocations: [], leftoverCents: row.amountCents };
    // 1. reference
    let lot = null; let why = '';
    const m = row.description.match(/\b(?:lot|unit|u)\s*[#:-]?\s*0*([0-9]+[a-z]?)\b/i);
    if (m && lotByNumber.has(m[1].toLowerCase())) { lot = lotByNumber.get(m[1].toLowerCase()); why = `Reference “${m[0].trim()}”`; }
    // 2. amount
    if (!lot) {
      const fits = oc.lots.filter((l) => {
        const open = openFor(l.id);
        if (!open.length) return false;
        const due = open[0].dueDate;
        const next = open.filter((x) => x.dueDate === due).reduce((n, x) => n + owing.get(x.id), 0);
        const total = open.reduce((n, x) => n + owing.get(x.id), 0);
        return next === row.amountCents || total === row.amountCents;
      });
      if (fits.length === 1) { lot = fits[0]; why = 'Amount matches what this lot owes'; }
      else if (fits.length > 1) { out.push({ ...base, status: 'unmatched', why: 'The amount matches more than one lot — choose the lot' }); continue; }
    }
    if (!lot) { out.push({ ...base, status: 'unmatched', why: 'No lot reference and no matching amount' }); continue; }
    if (recorded.has(`${lot.id}|${row.date}|${row.amountCents}`)) { out.push({ ...base, lotId: lot.id, status: 'duplicate', why: 'A payment of this amount on this date is already recorded for this lot' }); continue; }
    let left = row.amountCents;
    const allocations = [];
    for (const l of openFor(lot.id)) {
      if (!left) break;
      const take = Math.min(left, owing.get(l.id));
      allocations.push({ levyId: l.id, amountCents: take });
      owing.set(l.id, owing.get(l.id) - take);
      left -= take;
    }
    out.push({ ...base, lotId: lot.id, allocations, leftoverCents: left, status: left ? 'partial' : 'matched', why: left ? `${why} — more than this lot owes; the rest is not allocated` : why });
  }
  return out;
}

/**
 * Turn reviewed deposits [{ lotId, amountCents, date, ref }] into `recordPayments` entries,
 * spreading each over that lot's oldest outstanding fees (earlier deposits first).
 * Returns { entries, leftovers: [{ index, leftoverCents }] }.
 */
export function allocateDeposits(oc, deposits) {
  const owing = new Map(oc.levies.filter((l) => !l.voided).map((l) => [l.id, outstandingCents(l)]));
  const entries = [];
  const leftovers = [];
  deposits.forEach((d, index) => {
    let left = d.amountCents;
    const open = oc.levies.filter((l) => l.lotId === d.lotId && owing.get(l.id) > 0)
      .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.fund === 'admin' ? -1 : 1));
    for (const l of open) {
      if (!left) break;
      const take = Math.min(left, owing.get(l.id));
      owing.set(l.id, owing.get(l.id) - take);
      left -= take;
      entries.push({ levyId: l.id, amount: (take / 100).toFixed(2), date: d.date, ref: d.ref || 'Bank statement', method: 'bank transfer' });
    }
    if (left) leftovers.push({ index, leftoverCents: left });
  });
  return { entries, leftovers };
}
