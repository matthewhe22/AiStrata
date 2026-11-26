// Money, date and id helpers. Pure functions, no dependencies.
//
// Money is always integer cents. Never store or add floats: statutory outputs
// (levy notices, financial statements, certificates) must reconcile to the cent.

export class OcError extends Error {
  constructor(message, code = 'invalid', status = 400) {
    super(message);
    this.name = 'OcError';
    this.code = code;
    this.status = status;
  }
}

export function assert(cond, message, code) {
  if (!cond) throw new OcError(message, code);
}

// ------------------------------------------------------------------ money

export const MAX_AMOUNT_CENTS = 100_000_000_00; // $100m — far above any small OC amount

/** Parse a dollar amount to integer cents exactly (no float rounding: "1.005" -> 101). */
export function toCents(value) {
  if (value === null || value === undefined || value === '') return 0;
  const s = typeof value === 'number' ? String(value) : String(value).replace(/[$,\s]/g, '');
  const m = /^(-)?(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (m[2] === '' && (m[3] === undefined || m[3] === ''))) {
    if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100); // e.g. 1e-7
    throw new OcError(`Not a valid amount: ${value}`);
  }
  const whole = Number(m[2] || '0');
  const frac = (m[3] || '').padEnd(3, '0');
  let cents = whole * 100 + Number(frac.slice(0, 2)) + (Number(frac[2]) >= 5 ? 1 : 0);
  if (m[1]) cents = -cents;
  if (!Number.isSafeInteger(cents) || Math.abs(cents) > MAX_AMOUNT_CENTS) throw new OcError(`Amount is too large: ${value}`);
  return cents;
}

export function fmtMoney(cents, { sign = false } = {}) {
  const c = Math.round(cents || 0);
  const abs = Math.abs(c);
  const s = '$' + (abs / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (c < 0) return `(${s})`;
  return sign && c > 0 ? `+${s}` : s;
}

export const sum = (arr, f = (x) => x) => arr.reduce((acc, x) => acc + (f(x) || 0), 0);

/**
 * Split `totalCents` across `weights` so the parts sum to the total exactly
 * (largest-remainder method). Ties in the remainder go to the earlier entry,
 * so lots with equal liability differ by at most 1 cent.
 */
export function allocate(totalCents, weights) {
  const W = sum(weights);
  if (W <= 0) throw new OcError('Cannot allocate: total lot liability is zero', 'no_liability');
  const raw = weights.map((w) => (totalCents * w) / W);
  const parts = raw.map((r) => Math.floor(r));
  let remainder = totalCents - sum(parts);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; remainder > 0; k = (k + 1) % order.length) {
    parts[order[k].i] += 1;
    remainder -= 1;
  }
  return parts;
}

// ------------------------------------------------------------------ dates
// ISO calendar dates ('YYYY-MM-DD'), computed in UTC so there are no DST surprises.

const pad = (n) => String(n).padStart(2, '0');

export function isoDate(d) {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function parseDate(s) {
  if (s instanceof Date) return new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()));
  assert(typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s), `Not a valid date: ${s}`);
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function todayIso(now = new Date()) {
  // Melbourne local date: the OC operates on Victorian calendar days.
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(now);
    if (/^\d{4}-\d{2}-\d{2}$/.test(parts)) return parts;
  } catch { /* fall through */ }
  return isoDate(now);
}

export function addDays(s, n) {
  const d = parseDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDate(d);
}

export function addMonths(s, n) {
  const d = parseDate(s);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return isoDate(d);
}

export function addYears(s, n) {
  return addMonths(s, 12 * n);
}

export function daysBetween(a, b) {
  return Math.round((parseDate(b) - parseDate(a)) / 86400000);
}

/** Business days (Mon–Fri). Public holidays are not modelled — the result is a
 *  conservative *latest* date only if no holidays intervene; the UI says so. */
export function addBusinessDays(s, n) {
  let d = s;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    const wd = parseDate(d).getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return d;
}

/** The business day `n` business days before `s` (weekends skipped; public holidays not modelled). */
export function subBusinessDays(s, n) {
  let d = s;
  let left = n;
  while (left > 0) {
    d = addDays(d, -1);
    const wd = parseDate(d).getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return d;
}

export function fmtDate(s) {
  if (!s) return '—';
  const d = parseDate(s);
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export const maxDate = (...ds) => ds.filter(Boolean).sort().pop() || null;
export const minDate = (...ds) => ds.filter(Boolean).sort()[0] || null;

/** Financial year containing `date`, given the FY end as 'MM-DD' (default 30 June). */
export function financialYear(date, fyEnd = '06-30') {
  const [em, ed] = fyEnd.split('-').map(Number);
  const y = parseDate(date).getUTCFullYear();
  let end = isoDate(new Date(Date.UTC(y, em - 1, ed)));
  if (end < date) end = isoDate(new Date(Date.UTC(y + 1, em - 1, ed)));
  const start = addDays(addYears(end, -1), 1);
  const sy = parseDate(start).getUTCFullYear();
  const ey = parseDate(end).getUTCFullYear();
  const label = sy === ey ? String(ey) : `${sy}-${String(ey).slice(2)}`;
  return { start, end, label };
}

// ------------------------------------------------------------------ ids

export function newId(prefix = 'id') {
  const g = globalThis.crypto;
  if (g && typeof g.randomUUID === 'function') return `${prefix}_${g.randomUUID().slice(0, 13).replace(/-/g, '')}`;
  return `${prefix}_${Math.random().toString(36).slice(2, 12)}`;
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export const clone = (x) => JSON.parse(JSON.stringify(x));
