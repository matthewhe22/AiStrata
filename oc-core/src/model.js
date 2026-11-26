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
      hasCommonPropertyBuildings: true,
      multiLevel: false,
      rules: 'model', // 'model' | 'registered'
      rulesRecordedDate: '',
      bank: { name: '', bsb: '', account: '' },
      contactEmail: '',
    },
    settings: {
      fyEnd: '06-30',
      feeFrequency: 'quarterly', // annual | half-yearly | quarterly | monthly
      penaltyInterest: { enabled: false, rate: 10, resolutionId: null },
      feeUnit: { ...FEE_UNIT },
      insuranceReminderDays: 45,
      auditOptIn: false,
      maintenancePlanOptIn: false,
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
    insurance: [],
    valuations: [],
    maintenance: [],
    contracts: [],
    ordersNotices: [],
    disputes: [],
    certificates: [],
    documents: [],
    tasks: [],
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

export function tierOf(oc) {
  return computeTier({ lotCount: oc.lots.length, servicesOnly: oc.profile.servicesOnly });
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

export function lastAgm(oc) {
  const h = heldAgms(oc);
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
