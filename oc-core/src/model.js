// The owners-corporation document and read-only selectors over it.
//
// A small self-managed OC (2–9 lots) fits comfortably in one JSON document,
// stored and versioned as a unit. Money is integer cents; dates are ISO strings.

import { computeTier, requirements, FEE_UNIT, STATUTORY } from './law.js';
import { sum, todayIso, financialYear, newId } from './util.js';

export const SCHEMA_VERSION = 1;

export function emptyOc({ id = newId('oc'), now = new Date().toISOString() } = {}) {
  return {
    schema: SCHEMA_VERSION,
    id,
    version: 0,
    createdAt: now,
    updatedAt: now,
    profile: {
      name: '',
      planNumber: '', // e.g. PS812345X
      ocNumber: 'OC1',
      address: { street: '', suburb: '', state: 'VIC', postcode: '' },
      abn: '',
      gstRegistered: false,
      registeredDate: '', // date plan registered / OC came into existence
      servicesOnly: false,
      hasCommonProperty: true, // any common property at all (s 60, s 63)
      hasCommonPropertyBuildings: true, // OC is liable to insure buildings (s 59)
      multiLevel: false, // a building is above/below a lot or common property (s 61)
      singleDwellings: false, // plan of multiple single dwellings (s 61A)
      insuranceArrangements: { s61AResolutionId: null, s63ResolutionId: null },
      rules: 'model', // 'model' | 'registered'
      rulesRecordedDate: '',
      bank: { name: '', bsb: '', account: '' },
      contactEmail: '',
      contactName: '', // contact person shown on approved-form notices
      contactPhone: '',
    },
    settings: {
      fyEnd: '06-30',
      feeFrequency: 'quarterly', // annual | half-yearly | quarterly | monthly
      penaltyInterest: { enabled: false, rate: 10, resolutionId: null },
      feeUnit: { ...FEE_UNIT },
      insuranceReminderDays: 45,
      auditOptIn: false,
      maintenancePlanOptIn: false,
      onboardingDismissed: false,
      remindersEnabled: true,
      openingBalance: { date: '', adminCents: 0, maintenanceCents: 0 },
    },
    lots: [],
    officeHolders: { chairpersonLotId: null, secretaryLotId: null, treasurerLotId: null, committeeLotIds: [], electedAt: '' },
    members: [], // portal access: { email, userId, role: 'admin'|'owner', lotId, invitedAt, joinedAt }
    budgets: [],
    levies: [],
    transactions: [],
    meetings: [],
    motions: [],
    proxies: [], // s 89C register: { id, lotId, proxyName, proxyLotId, capacities, givenAt, deliveredAt, expiresAt, revokedAt }
    insurance: [],
    valuations: [],
    maintenance: [],
    contracts: [],
    ordersNotices: [],
    disputes: [],
    credits: [],
    delegations: [], // s 11: { id, toKind, lotId, powers[], source: 'resolution'|'instrument', resolutionId, instrumentDate, instrumentNote, from, revokedAt }
    approvals: [], // owner requests for approval of alterations / use of common property (model rules 4.1–4.3, 5.2): { id, lotId, kind, description, status, ... }
    assignments: {}, // obligation key -> { lotId, at } — shares the work between owners // fees paid in advance / overpayments: { id, lotId, date, amountCents, ref, applied: [{ levyId, paymentId, amountCents, at }], refunded: [{ at, amountCents }] }
    rulesChanges: [], // s 138–142: { id, title, change, consolidated, status: proposed|passed|lodged|recorded, ... }
    esm: { buildingClass: '', builtBefore1994: false, anniversary: '', items: [], reports: [] }, // Building Regulations 2018 Pt 15
    certificates: [],
    documents: [],
    tasks: [],
    emailLog: [], // admin-only record of emails the portal sent: { at, kind, lotId, to, subject, status }
    digest: { lastSentAt: '', keys: [] }, // reminder e-mails: what was last reported
    completions: {}, // obligation key -> { at, by, note, evidenceDocId }
    audit: [],
  };
}

// ------------------------------------------------------------------ selectors

export const lotById = (oc, id) => oc.lots.find((l) => l.id === id);
export const lotLabel = (oc, id) => {
  const l = lotById(oc, id);
  return l ? `Lot ${l.number}${l.unit ? ` (${l.unit})` : ''}` : '—';
};
export const ownerNames = (lot) => (lot?.owners || []).map((o) => o.name).filter(Boolean).join(' & ') || '—';

/** Lots that count for the tier (s 7): accessory lots such as car parks or storage are not occupiable. */
export const occupiableLots = (oc) => oc.lots.filter((l) => l.occupiable !== false);

export function tierOf(oc) {
  return computeTier({ lotCount: occupiableLots(oc).length, servicesOnly: oc.profile.servicesOnly });
}

/** Fill in collections/fields added after a document was first stored. */
export function normalizeOc(oc) {
  const base = emptyOc({ id: oc.id, now: oc.createdAt });
  for (const [k, v] of Object.entries(base)) if (oc[k] === undefined) oc[k] = v;
  for (const [k, v] of Object.entries(base.profile)) if (oc.profile[k] === undefined) oc.profile[k] = v;
  for (const [k, v] of Object.entries(base.settings)) if (oc.settings[k] === undefined) oc.settings[k] = v;
  for (const [k, v] of Object.entries(base.esm)) if (oc.esm[k] === undefined) oc.esm[k] = v;
  if (oc.profile.hasCommonProperty === undefined) oc.profile.hasCommonProperty = !oc.profile.servicesOnly;
  oc.members.forEach((m, i) => { if (!m.id) m.id = `mem_legacy${i}`; if (!m.label && m.email) m.label = m.email; });
  return oc;
}

export function reqsOf(oc) {
  return requirements(tierOf(oc));
}

export function totals(oc) {
  return {
    lots: oc.lots.length,
    entitlement: sum(oc.lots, (l) => Number(l.entitlement) || 0),
    liability: sum(oc.lots, (l) => Number(l.liability) || 0),
  };
}

export function currentFy(oc, today = todayIso()) {
  return financialYear(today, oc.settings.fyEnd);
}

export function budgetFor(oc, fyLabel) {
  return oc.budgets.find((b) => b.fy === fyLabel);
}

export function budgetTotals(budget) {
  const lines = budget?.lines || [];
  const admin = sum(lines.filter((l) => l.fund !== 'maintenance'), (l) => l.amountCents);
  const maintenance = sum(lines.filter((l) => l.fund === 'maintenance'), (l) => l.amountCents);
  return { admin, maintenance, total: admin + maintenance };
}

export function heldAgms(oc) {
  return oc.meetings
    .filter((m) => m.type === 'AGM' && (m.status === 'held' || m.status === 'minuted'))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

export function lastAgm(oc, before = null, excludeId = null) {
  const h = heldAgms(oc).filter((m) => m.id !== excludeId && (!before || m.date < before));
  return h[h.length - 1] || null;
}

export function upcomingMeetings(oc, today = todayIso()) {
  return oc.meetings.filter((m) => m.date >= today && (m.status === 'draft' || m.status === 'notice_sent'))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

export function currentInsurance(oc, kind, today = todayIso()) {
  return oc.insurance
    .filter((p) => p.kind === kind && p.from <= today && p.to >= today)
    .sort((a, b) => (a.to < b.to ? 1 : -1))[0] || null;
}

export function latestInsurance(oc, kind) {
  return oc.insurance.filter((p) => p.kind === kind).sort((a, b) => (a.to < b.to ? 1 : -1))[0] || null;
}

export function memberRole(oc, { userId, email }) {
  const e = (email || '').toLowerCase();
  const m = oc.members.find((x) => (userId && x.userId === userId) || (e && x.email === e));
  return m ? m.role : null;
}

export function officeHolderLotIds(oc) {
  const o = oc.officeHolders;
  return [o.chairpersonLotId, o.secretaryLotId, o.treasurerLotId, ...(o.committeeLotIds || [])].filter(Boolean);
}

export { STATUTORY };

/**
 * Who receives a notice for a lot by email. Notices may be given electronically
 * (Electronic Transactions (Victoria) Act 2000, noted under s 72 and s 85), but
 * only to people who have agreed to receive them that way — everyone else is
 * sent a printed copy to their address for service.
 */
export function noticeRecipients(oc, lotId) {
  const lot = oc.lots.find((l) => l.id === lotId);
  if (!lot) return { emails: [], needsPost: true, via: 'post' };
  if (lot.noticeDelivery === 'agent' && lot.agent?.email && lot.agent.emailNotices !== false) {
    return { emails: [lot.agent.email], needsPost: false, via: 'agent' };
  }
  const emails = (lot.owners || []).filter((o) => o.email && o.emailNotices).map((o) => o.email);
  return { emails: [...new Set(emails)], needsPost: emails.length === 0, via: emails.length ? 'email' : 'post' };
}

/** Delegations (s 11) in force on `today` that include `power`. */
export function delegationsFor(oc, power, today) {
  return (oc.delegations || []).filter((d) => d.powers.includes(power) && d.from <= today && !(d.revokedAt && d.revokedAt <= today));
}
