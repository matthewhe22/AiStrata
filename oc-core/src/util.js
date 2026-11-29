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
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new OcError(`Not a valid amount: ${value}`);
    const c = Math.round(value * 100);
    if (!Number.isSafeInteger(c) || Math.abs(c) > MAX_AMOUNT_CENTS) throw new OcError(`Amount is too large: ${value}`);
    return c;
  }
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

// ------------------------------------------------------------------ Victorian public holidays
// Public Holidays Act 1993 (Vic). Business days exclude weekends and these days.
// Melbourne Cup Day is a holiday in metropolitan Melbourne (some regional councils
// substitute another day). The Friday before the AFL Grand Final is set each year by
// the Government: known dates are listed; otherwise the last Friday in September is
// assumed (the usual date) — an estimate, flagged by `estimated`.
const GRAND_FINAL_EVE = { 2024: '2024-09-27', 2025: '2025-09-26', 2026: '2026-09-25' };

const ymd = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const weekday = (s) => parseDate(s).getUTCDay();
function nthWeekday(y, m, wd, n) {
  let d = 1;
  while (weekday(ymd(y, m, d)) !== wd) d += 1;
  return ymd(y, m, d + 7 * (n - 1));
}
function easterSunday(y) { // anonymous Gregorian algorithm
  const a = y % 19; const b = Math.floor(y / 100); const c = y % 100;
  const d = Math.floor(b / 4); const e = b % 4; const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3); const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4); const k = c % 4; const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return ymd(y, month, ((h + l - 7 * m + 114) % 31) + 1);
}

const holidayCache = new Map();
/** Victorian public holidays for a year: [{ date, name, estimated? }]. */
export function vicPublicHolidays(y) {
  if (holidayCache.has(y)) return holidayCache.get(y);
  const out = [];
  const add = (date, name, extra = {}) => out.push({ date, name, ...extra });
  const nextMonday = (s) => addDays(s, weekday(s) === 6 ? 2 : 1);
  const fixed = (m, d, name) => { const s = ymd(y, m, d); add(s, name); if ([0, 6].includes(weekday(s))) add(nextMonday(s), `${name} (additional day)`); };
  fixed(1, 1, "New Year's Day");
  fixed(1, 26, 'Australia Day');
  add(nthWeekday(y, 3, 1, 2), 'Labour Day');
  const easter = easterSunday(y);
  add(addDays(easter, -2), 'Good Friday');
  add(addDays(easter, -1), 'Saturday before Easter Sunday');
  add(easter, 'Easter Sunday');
  add(addDays(easter, 1), 'Easter Monday');
  add(ymd(y, 4, 25), 'ANZAC Day');
  add(nthWeekday(y, 6, 1, 2), "King's Birthday");
  if (GRAND_FINAL_EVE[y]) add(GRAND_FINAL_EVE[y], 'Friday before the AFL Grand Final');
  else { let d = ymd(y, 9, 30); while (weekday(d) !== 5) d = addDays(d, -1); add(d, 'Friday before the AFL Grand Final', { estimated: true }); }
  add(nthWeekday(y, 11, 2, 1), 'Melbourne Cup Day');
  const xmas = ymd(y, 12, 25);
  add(xmas, 'Christmas Day');
  add(ymd(y, 12, 26), 'Boxing Day');
  const xw = weekday(xmas);
  if (xw === 6) { add(ymd(y, 12, 27), 'Christmas Day (additional day)'); add(ymd(y, 12, 28), 'Boxing Day (additional day)'); }
  if (xw === 5) add(ymd(y, 12, 28), 'Boxing Day (additional day)');
  if (xw === 0) add(ymd(y, 12, 27), 'Christmas Day (additional day)');
  out.sort((a, b) => (a.date < b.date ? -1 : 1));
  holidayCache.set(y, out);
  return out;
}

export function isPublicHoliday(s) {
  return vicPublicHolidays(Number(s.slice(0, 4))).some((h) => h.date === s);
}

/** Monday–Friday and not a Victorian public holiday. */
export function isBusinessDay(s) {
  const wd = weekday(s);
  return wd !== 0 && wd !== 6 && !isPublicHoliday(s);
}

/** The date `n` business days after `s` (weekends and Victorian public holidays skipped). */
export function addBusinessDays(s, n) {
  let d = s;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    if (isBusinessDay(d)) left -= 1;
  }
  return d;
}

/** The business day `n` business days before `s`. */
export function subBusinessDays(s, n) {
  let d = s;
  let left = n;
  while (left > 0) {
    d = addDays(d, -1);
    if (isBusinessDay(d)) left -= 1;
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

/** True only for a real calendar date in YYYY-MM-DD form (rejects 2026-02-31). */
export function isIsoDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
