// Every change to an owners corporation goes through applyCommand().
//
// - Pure: (oc, command, ctx) -> { oc, result }. The same code runs in the
//   browser (demo mode) and in the Pages Function (live mode).
// - Every write is validated, versioned and appended to the audit log.
// - Human gates: money-affecting and legal steps require explicit inputs
//   (who approved, which resolution) — the portal records the decision, it
//   never makes it.
// - Audit summaries never contain email addresses or phone numbers: every
//   member can read the activity log.

import { STATUTORY, CERT_FEES, feeCapCents, DELEGATION_POWERS } from './law.js';
import {
  clone, newId, toCents, assert, OcError, todayIso, isIsoDate, financialYear, addDays, addMonths, sum, allocate, fmtMoney,
} from './util.js';
import { lotById, tierOf, lotLabel, normalizeOc, budgetFor, budgetTotals, currentFy } from './model.js';
import { planLevyRun, materialiseLevyRun, outstandingCents, levyStatus, inArrears, creditLeftCents, interestCents, feeNoticeOf } from './levies.js';
import { tally, quorum, inForce, satisfiesType, inArrearsForVote } from './voting.js';
import { fundBalances } from './finance.js';

// Commands any member (lot owner) may run — always as their own lot. Everything else needs 'admin'.
// Commands only the server itself may run (email log, digests) — never from /api/oc/action.
export const SYSTEM_COMMANDS = new Set(['recordEmailsSent', 'recordDigest', 'recordOwnerReminders']);

const OWNER_COMMANDS = new Set(['castVote', 'reportMaintenance', 'raiseDispute', 'addRepairPhoto', 'requestApproval', 'completeObligation']);

// Size limits keep one member from growing the OC document without bound.
export const LIMITS = {
  lots: 120, members: 200, budgets: 50, levies: 6000, transactions: 8000, meetings: 300, motions: 1000, proxies: 500,
  insurance: 300, valuations: 100, maintenance: 1500, contracts: 300, ordersNotices: 300, disputes: 500,
  certificates: 1000, documents: 3000, tasks: 500, emailLog: 600, rulesChanges: 100, credits: 500, approvals: 500, delegations: 100,
};

export const MOTION_CATEGORIES = ['budget', 'expenditure', 'levy', 'interest', 'officers', 'delegation', 'rules', 'insurance', 'legal', 'general'];

const str = (v, max = 2000) => String(v ?? '').trim().slice(0, max);
const date = (v, label) => {
  const s = str(v, 10);
  assert(isIsoDate(s) && s >= '1900-01-01' && s <= '2199-12-31', `${label || 'Date'} must be a real date (YYYY-MM-DD)`);
  return s;
};
const optDate = (v, label) => (v ? date(v, label) : '');
const find = (arr, id, what) => {
  const x = arr.find((i) => i.id === id);
  if (!x) throw new OcError(`${what} not found`, 'not_found', 404);
  return x;
};
const money = (v, label = 'Amount', { allowZero = true } = {}) => {
  const c = toCents(v);
  assert(c >= 0 && (allowZero || c > 0), `${label} must be ${allowZero ? 'zero or more' : 'more than zero'}`);
  return c;
};
const safeUrl = (u) => {
  const s = str(u, 500);
  if (!s) return '';
  assert(/^https?:\/\/[^\s]+$/i.test(s), 'Links must start with https:// or http://');
  return s;
};
const PLACEHOLDER = /_{3,}|\[(?:insert|name|amount|date)[^\]]*\]/i;

function owner(o = {}) {
  return {
    name: str(o.name, 120),
    email: str(o.email, 200).toLowerCase(),
    phone: str(o.phone, 40),
    postalAddress: str(o.postalAddress, 300),
    // Agreed in writing to receive notices by email (Electronic Transactions (Victoria) Act 2000).
    emailNotices: Boolean(o.emailNotices && o.email),
  };
}

/** Lot an owner acts as: owners are always their own lot; admins may name one. */
function actingLot(oc, ctx, requested) {
  if (ctx.role !== 'admin') return ctx.lotId || null;
  if (requested) find(oc.lots, requested, 'Lot');
  return requested || ctx.lotId || null;
}

/** Annual fees currently set under s 23 (gross of GST), for s 18 / s 24 thresholds. */
export function currentAnnualFeesCents(oc, today) {
  const fy = currentFy(oc, today);
  const b = budgetFor(oc, fy.label);
  const approved = b && b.status === 'approved' ? b : [...oc.budgets].filter((x) => x.status === 'approved').sort((a, c) => (a.fy < c.fy ? 1 : -1))[0];
  if (!approved) return 0;
  const t = budgetTotals(approved);
  return oc.profile.gstRegistered ? Math.round(t.total * 1.1) : t.total;
}

/** s 18: resolution type needed to start a proceeding for `amountCents` (null = not required, tier 5). */
export function proceedingsResolutionType(oc, amountCents, today) {
  if (tierOf(oc) === 5) return null;
  const annual = currentAnnualFeesCents(oc, today);
  return amountCents <= STATUTORY.proceedingsOrdinaryMultiple * annual ? 'ordinary' : 'special';
}

/**
 * Check that a resolution authorises an action: it exists, is in force today, is of the
 * right purpose and type, and (for one-off decisions) has not already been used.
 */
function requireResolution(oc, id, { purposes, type = 'ordinary', today, generalMeeting = false, singleUse = true, what }) {
  assert(id, `${what} needs an OC resolution. Create the motion in Meetings & votes, then link it here.`);
  const m = find(oc.motions, id, 'Resolution');
  assert(inForce(m, today), `“${m.title}” is not in force (${m.status}${m.effectiveFrom ? `, effective ${m.effectiveFrom}` : ''}). Interim resolutions take effect after 29 days.`);
  assert(purposes.includes(m.category), `“${m.title}” was not a resolution about ${what.toLowerCase()} (its purpose is “${m.category}”).`);
  assert(satisfiesType(oc, m, type), `${what} needs a ${type} resolution${tierOf(oc) === 5 && type === 'special' ? ' (for a two-lot OC, both lots in favour — s 7A(2))' : ''}; “${m.title}” was ${m.type}.`);
  if (generalMeeting) assert(m.via === 'meeting', `${what} must be authorised at a general meeting, not by ballot.`);
  if (singleUse) assert(!(m.usedFor || []).length, `“${m.title}” has already been used for ${m.usedFor?.[0]?.what}. Each decision needs its own resolution.`);
  return m;
}
const markUsed = (m, what, refId) => { m.usedFor = [...(m.usedFor || []), { what, refId }]; };

/** s 89C: is the proxy valid for a meeting held on `meetingDate`? */
export function proxyValidAt(p, meetingDate, capacity = 'meeting') {
  if (!p || p.revokedAt) return false;
  if (!(p.capacities || []).includes(capacity)) return false;
  // Effective from the first meeting held *after* delivery to the secretary (s 89C(4)).
  if (capacity === 'meeting' ? !(p.deliveredAt < meetingDate) : !(p.deliveredAt <= meetingDate)) return false;
  return meetingDate <= p.expiresAt;
}

/** Decide a meeting motion from the votes of lots present (s 78, s 89, s 96). */
function decideMeetingMotion(oc, mo, m) {
  const present = (m.attendance || []).map((a) => a.lotId);
  mo.votes = mo.votes.filter((v) => present.includes(v.lotId));
  mo.decidedAt = m.heldAt || m.date;
  const r = tally(oc, mo, { present, today: mo.decidedAt });
  mo.status = r.result;
  mo.rule = r.rule;
  mo.tally = { for: r.forCount, against: r.againstCount, abstain: r.abstain };
  mo.effectiveFrom = r.effectiveFrom || null;
  mo.warnings = r.warnings;
}

/**
 * A lot has been sold: the seller's portal access, offices and proxies end, the buyer must
 * agree afresh to email notices, and anything still owing or in progress is flagged
 * (fees run with the lot, but a new fee notice must be given to the buyer).
 */
function saleHandover(oc, lot, prev, settled, ctx, consentConfirmed = false) {
  // Email consent is personal: a new owner must agree in writing (Electronic Transactions (Victoria) Act 2000).
  if (!consentConfirmed) for (const o of lot.owners) o.emailNotices = false;
  const removedUserIds = [];
  const notes = [];
  for (const m of oc.members.filter((x) => x.lotId === lot.id)) {
    if (m.role === 'admin') {
      m.lotId = null;
      notes.push(`${m.label || 'An administrator'} keeps administrator access but is no longer linked to Lot ${lot.number} — remove them in Settings if they no longer hold office`);
    } else {
      oc.members = oc.members.filter((x) => x !== m);
      if (m.userId) removedUserIds.push(m.userId);
    }
  }
  const oh = oc.officeHolders || {};
  const offices = [];
  for (const k of ['chairpersonLotId', 'secretaryLotId', 'treasurerLotId']) if (oh[k] === lot.id) { oh[k] = null; offices.push(k.replace('LotId', '')); }
  if ((oh.committeeLotIds || []).includes(lot.id)) { oh.committeeLotIds = oh.committeeLotIds.filter((x) => x !== lot.id); offices.push('committee member'); }
  if (offices.length) notes.push(`The seller no longer holds office (${offices.join(', ')}) — elect a replacement`);
  let proxies = 0;
  for (const px of oc.proxies.filter((x) => (x.lotId === lot.id || x.proxyLotId === lot.id) && !x.revokedAt && x.givenAt <= settled)) {
    if (px.lotId === lot.id) { px.revokedAt = settled; px.revokedReason = 'Lot sold'; proxies += 1; }
  }
  if (proxies) notes.push(`${proxies} proxy${proxies === 1 ? '' : 'ies'} given by the seller revoked`);
  const owing = oc.levies.filter((l) => l.lotId === lot.id && !l.voided && outstandingCents(l) > 0 && l.issueDate <= ctx.today);
  if (owing.length) {
    const cents = sum(owing, outstandingCents);
    notes.push(`${fmtMoney(cents)} is still owing on the lot — fees run with the lot, so give the new owner a fee notice before taking any recovery step`);
    for (const l of owing) l.ownerChangedAt = settled;
  }
  const open = oc.disputes.filter((d) => !['resolved', 'withdrawn'].includes(d.stage) && (d.againstLotId === lot.id || d.raisedByLotId === lot.id));
  if (open.length) notes.push(`${open.length} open complaint${open.length === 1 ? '' : 's'} involve${open.length === 1 ? 's' : ''} this lot — review whether ${open.length === 1 ? 'it' : 'they'} still apply to the new owner`);
  return { summary: `Recorded sale of Lot ${lot.number} (settled ${settled}) — seller's portal access removed`, warnings: notes, removedUserIds };
}

const levyCategory = (levy) => (levy.interest ? 'Interest on overdue fees' : levy.special ? 'Special levy' : 'Levies (fees)');

const handlers = {
  // ------------------------------------------------------------ profile & settings
  updateProfile(oc, p) {
    const pr = oc.profile;
    for (const k of ['name', 'planNumber', 'ocNumber', 'abn', 'contactEmail', 'contactName', 'contactPhone', 'rules']) if (k in p) pr[k] = str(p[k], 200);
    if ('planNumber' in p) pr.planNumber = pr.planNumber.toUpperCase().replace(/\s+/g, '');
    for (const k of ['gstRegistered', 'servicesOnly', 'hasCommonProperty', 'hasCommonPropertyBuildings', 'multiLevel', 'singleDwellings']) if (k in p) pr[k] = Boolean(p[k]);
    if ('registeredDate' in p) pr.registeredDate = optDate(p.registeredDate, 'Registration date');
    if ('rulesRecordedDate' in p) pr.rulesRecordedDate = optDate(p.rulesRecordedDate, 'Rules recorded date');
    if (p.address) for (const k of ['street', 'suburb', 'state', 'postcode']) if (k in p.address) pr.address[k] = str(p.address[k], 200);
    if (p.bank) for (const k of ['name', 'bsb', 'account']) if (k in p.bank) pr.bank[k] = str(p.bank[k], 80);
    assert(['model', 'registered'].includes(pr.rules), 'Rules must be "model" or "registered"');
    return { summary: 'Updated OC details' };
  },

  updateSettings(oc, p, ctx) {
    const s = oc.settings;
    if ('fyEnd' in p) { assert(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(p.fyEnd), 'FY end must be MM-DD'); s.fyEnd = p.fyEnd; }
    if ('feeFrequency' in p) { assert(['annual', 'half-yearly', 'quarterly', 'monthly'].includes(p.feeFrequency), 'Unknown frequency'); s.feeFrequency = p.feeFrequency; }
    if ('insuranceReminderDays' in p) s.insuranceReminderDays = Math.max(7, Math.min(120, Number(p.insuranceReminderDays) || 45));
    for (const k of ['auditOptIn', 'maintenancePlanOptIn', 'remindersEnabled', 'ownerPaymentReminders']) if (k in p) s[k] = Boolean(p[k]);
    if (p.taxCategory) {
      const cat = str(p.taxCategory.category, 80);
      assert(cat && !['__proto__', 'constructor', 'prototype'].includes(cat), 'Choose a category');
      const kind = p.taxCategory.kind;
      assert(['mutual', 'nonMutual', 'check'].includes(kind), 'Choose member income, outside income or check');
      const map = { ...(s.taxCategories || {}) };
      if (kind === 'check') delete map[cat]; else map[cat] = kind;
      assert(Object.keys(map).length <= 100, 'Too many category settings');
      s.taxCategories = map;
    }
    if (p.penaltyInterest) {
      const pi = { enabled: Boolean(p.penaltyInterest.enabled), rate: Number(p.penaltyInterest.rate) || 0, resolutionId: p.penaltyInterest.resolutionId || null };
      assert(pi.rate >= 0 && pi.rate <= STATUTORY.penaltyInterestMaxRate, `Penalty interest cannot exceed the Penalty Interest Rates Act rate (${STATUTORY.penaltyInterestMaxRate}% p.a.) — s 29`);
      if (pi.enabled) {
        const m = requireResolution(oc, pi.resolutionId, { purposes: ['interest'], today: ctx.today, generalMeeting: true, singleUse: false, what: 'Charging interest' });
        if (m.rate) assert(pi.rate <= m.rate, `The resolution authorised at most ${m.rate}% p.a.`);
      }
      s.penaltyInterest = pi;
    }
    if (p.openingBalance) {
      s.openingBalance = {
        date: optDate(p.openingBalance.date, 'Opening balance date'),
        adminCents: toCents(p.openingBalance.admin),
        maintenanceCents: toCents(p.openingBalance.maintenance),
      };
    }
    if (p.feeUnit) {
      const v = Number(p.feeUnit.value);
      assert(!p.feeUnit.value || (v > 5 && v < 100), 'Fee unit value looks wrong — check consumer.vic.gov.au');
      s.feeUnit = { value: v || s.feeUnit.value, year: str(p.feeUnit.year, 10) || s.feeUnit.year };
    }
    return { summary: 'Updated settings' };
  },

  setInsuranceArrangement(oc, p, ctx) {
    const a = { ...oc.profile.insuranceArrangements };
    if ('s61AResolutionId' in p) {
      if (p.s61AResolutionId) {
        assert(oc.profile.singleDwellings && !oc.profile.multiLevel, 's 61A only applies to a plan of multiple single dwellings (not multi-level buildings).');
        requireResolution(oc, p.s61AResolutionId, { purposes: ['insurance'], type: 'unanimous', today: ctx.today, singleUse: false, what: 'Owners insuring their own dwellings (s 61A)' });
      }
      a.s61AResolutionId = p.s61AResolutionId || null;
    }
    if ('s63ResolutionId' in p) {
      if (p.s63ResolutionId) {
        assert(!oc.profile.hasCommonProperty, 's 63 only applies where there is no common property.');
        requireResolution(oc, p.s63ResolutionId, { purposes: ['insurance'], type: 'unanimous', today: ctx.today, singleUse: false, what: 'Owners arranging their own insurance (s 63)' });
      }
      a.s63ResolutionId = p.s63ResolutionId || null;
    }
    oc.profile.insuranceArrangements = a;
    return { summary: 'Recorded insurance arrangement resolution' };
  },

  // ------------------------------------------------------------ lots & register
  upsertLot(oc, p, ctx) {
    const number = str(p.number, 20);
    assert(number, 'Lot number is required');
    const entitlement = Number(p.entitlement);
    const liability = Number(p.liability);
    assert(entitlement > 0 && liability > 0 && entitlement < 1e7 && liability < 1e7, 'Lot entitlement and lot liability must both be positive numbers (from the plan of subdivision)');
    assert(!oc.lots.some((l) => l.number === number && l.id !== p.id), `Lot ${number} already exists`);
    const data = {
      number,
      unit: str(p.unit, 40),
      entitlement,
      liability,
      occupiable: p.occupiable !== false, // accessory lots (car park, storage) are not occupiable (s 7)
      owners: (p.owners || []).slice(0, 6).map(owner).filter((o) => o.name || o.email),
      agent: p.agent && (p.agent.name || p.agent.email) ? { name: str(p.agent.name, 120), email: str(p.agent.email, 200).toLowerCase(), phone: str(p.agent.phone, 40), emailNotices: p.agent.emailNotices !== false } : null,
      noticeDelivery: ['owner', 'agent'].includes(p.noticeDelivery) ? p.noticeDelivery : 'owner',
      occupancy: ['owner', 'tenant', 'vacant'].includes(p.occupancy) ? p.occupancy : 'owner',
      notes: str(p.notes, 1000),
      // The owner's own building policy, where lots insure themselves (tier 5, s 61A or s 63).
      ownPolicy: p.ownPolicy && (p.ownPolicy.insurer || p.ownPolicy.to) ? { insurer: str(p.ownPolicy.insurer, 120), to: optDate(p.ownPolicy.to, 'Owner policy expiry'), coversShared: Boolean(p.ownPolicy.coversShared) } : null,
    };
    if (p.id) {
      const lot = find(oc.lots, p.id, 'Lot');
      const prev = clone(lot);
      Object.assign(lot, data);
      const changedOwner = JSON.stringify(prev.owners) !== JSON.stringify(lot.owners);
      if (changedOwner && p.ownershipChange) {
        const settled = date(p.ownershipChange.settlementDate, 'Settlement date');
        assert(settled <= ctx.today, 'Record the sale once it has settled');
        lot.ownerHistory = [...(lot.ownerHistory || []), { owners: prev.owners, until: settled, noticeOfAcquisition: true }].slice(-20);
        return { ...saleHandover(oc, lot, prev, settled, ctx, Boolean(p.ownershipChange.consentConfirmed)), id: lot.id };
      }
      return { summary: `Updated Lot ${number}${changedOwner ? ' (owner details changed)' : ''}`, id: lot.id };
    }
    const lot = { id: newId('lot'), ...data, ownerHistory: [] };
    oc.lots.push(lot);
    oc.lots.sort((a, b) => String(a.number).localeCompare(String(b.number), 'en', { numeric: true }));
    return { summary: `Added Lot ${number}`, id: lot.id };
  },

  removeLot(oc, p) {
    const lot = find(oc.lots, p.id, 'Lot');
    assert(!oc.levies.some((l) => l.lotId === lot.id && !l.voided), 'This lot has fee records. Lots on a registered plan are not deleted — edit the owner details instead.');
    oc.lots = oc.lots.filter((l) => l.id !== lot.id);
    return { summary: `Removed Lot ${lot.number}` };
  },

  setOfficeHolders(oc, p, ctx) {
    const check = (id) => { if (id) find(oc.lots, id, 'Lot'); return id || null; };
    if (p.resolutionId) requireResolution(oc, p.resolutionId, { purposes: ['officers', 'general'], today: ctx.today, singleUse: false, what: 'Electing office holders' });
    oc.officeHolders = {
      chairpersonLotId: check(p.chairpersonLotId),
      secretaryLotId: check(p.secretaryLotId),
      treasurerLotId: check(p.treasurerLotId),
      committeeLotIds: [...new Set((p.committeeLotIds || []).map(check).filter(Boolean))],
      electedAt: optDate(p.electedAt, 'Election date'),
      resolutionId: p.resolutionId || null,
    };
    return { summary: 'Recorded office holders' };
  },

  /**
   * s 11(2): record a delegation of OC powers to an office holder, a lot owner or the committee —
   * by resolution at a general meeting (recorded in the minutes, s 11(4)) or by instrument.
   * Powers needing a special/unanimous resolution or a general meeting cannot be delegated (s 11(3)).
   */
  addDelegation(oc, p, ctx) {
    const toKind = ['secretary', 'chairperson', 'lotOwner', 'committee'].includes(p.toKind) ? p.toKind : null;
    assert(toKind, 'Choose who the power is delegated to');
    const lotId = toKind === 'lotOwner' ? find(oc.lots, p.lotId, 'Lot').id : null;
    const keys = DELEGATION_POWERS.map(([k]) => k);
    const powers = [...new Set((p.powers || []).filter((k) => keys.includes(k)))];
    assert(powers.length, 'Choose at least one power to delegate');
    const source = p.source === 'instrument' ? 'instrument' : 'resolution';
    const d = { id: newId('dlg'), toKind, lotId, powers, source, from: optDate(p.from, 'Start date') || ctx.today, note: str(p.note, 500), recordedAt: ctx.today };
    if (source === 'resolution') {
      const m = requireResolution(oc, p.resolutionId, { purposes: ['delegation', 'officers', 'general'], today: ctx.today, generalMeeting: tierOf(oc) !== 5, singleUse: false, what: 'A delegation of OC powers' });
      d.resolutionId = m.id;
    } else {
      d.instrumentDate = date(p.instrumentDate, 'Date of the instrument');
      assert(d.instrumentDate <= ctx.today, 'The instrument date cannot be in the future');
      d.instrumentNote = str(p.instrumentNote, 300);
      assert(d.instrumentNote, 'Describe the instrument (e.g. "Written delegation signed by all lot owners") and keep a copy in Documents');
      d.documentId = p.documentId ? find(oc.documents, p.documentId, 'Document').id : null;
    }
    oc.delegations.push(d);
    return { summary: `Recorded a delegation (s 11) to ${toKind === 'lotOwner' ? lotLabel(oc, lotId) : toKind}: ${powers.length} power${powers.length === 1 ? '' : 's'}`, id: d.id };
  },

  revokeDelegation(oc, p, ctx) {
    const d = find(oc.delegations, p.id, 'Delegation');
    assert(!d.revokedAt, 'This delegation was already revoked');
    d.revokedAt = optDate(p.date, 'Revocation date') || ctx.today;
    d.revokedNote = str(p.note, 300);
    return { summary: 'Revoked a delegation (s 11)' };
  },

  // ------------------------------------------------------------ budget & fees
  saveBudget(oc, p, ctx) {
    const fy = financialYear(date(p.fyStart || ctx.today, 'FY start'), oc.settings.fyEnd);
    let b = oc.budgets.find((x) => x.fy === fy.label);
    if (b && b.status === 'approved') throw new OcError('This budget is approved. Changes need a new resolution — record an amended budget as a new motion.', 'locked');
    const lines = (p.lines || []).slice(0, 200).map((l) => ({
      id: newId('bl'),
      fund: l.fund === 'maintenance' ? 'maintenance' : 'admin',
      category: str(l.category, 80) || 'Other',
      description: str(l.description, 200),
      amountCents: money(l.amount ?? (l.amountCents / 100), 'Budget amounts'),
    })).filter((l) => l.amountCents !== 0 || l.description);
    if (!b) { b = { id: newId('bud'), fy: fy.label, fyStart: fy.start, fyEnd: fy.end, status: 'draft' }; oc.budgets.push(b); }
    b.lines = lines;
    b.notes = str(p.notes, 2000);
    b.updatedAt = ctx.today;
    return { summary: `Saved draft budget FY ${fy.label} (${lines.length} lines)`, id: b.id };
  },

  approveBudget(oc, p, ctx) {
    const b = find(oc.budgets, p.id, 'Budget');
    assert(b.status !== 'approved', 'This budget is already approved');
    assert(b.lines?.length, 'Budget has no lines');
    const m = requireResolution(oc, p.resolutionId, { purposes: ['budget'], today: ctx.today, what: 'Approving the budget and fixing fees (s 23)' });
    markUsed(m, `budget FY ${b.fy}`, b.id);
    b.status = 'approved';
    b.approvedAt = optDate(p.approvedAt, 'Approval date') || ctx.today;
    b.resolutionId = m.id;
    return { summary: `Approved budget FY ${b.fy}` };
  },

  raiseFees(oc, p, ctx) {
    const b = find(oc.budgets, p.budgetId, 'Budget');
    assert(b.status === 'approved', 'Fees can only be raised from an approved budget (s 23)');
    const plan = planLevyRun(oc, b, { frequency: p.frequency || oc.settings.feeFrequency });
    assert(plan.check.reconciles, 'Fee run does not reconcile to the budget — aborting');
    const created = materialiseLevyRun(oc, plan, { now: ctx.today });
    assert(created.length, 'Fees for this year have already been raised');
    oc.levies.push(...created);
    return { summary: `Raised ${created.length} fee instalments for FY ${b.fy} (${fmtMoney(sum(created, (l) => l.amountCents))} total)`, count: created.length };
  },

  /**
   * s 24 special fees. Shared by lot liability (s 24(2)), or by benefit when the works
   * are wholly or substantially for some lots (s 24(2A)), or charged to one lot for works
   * arising from its particular use (s 24(2B)). More than twice the current annual fees
   * needs a special resolution (s 24(4)) unless urgent safety/loss works (s 24(5)).
   */
  raiseSpecialLevy(oc, p, ctx) {
    const total = money(p.amount, 'Amount', { allowZero: false });
    const purpose = str(p.purpose, 160);
    assert(purpose, 'State what the special levy is for');
    const annual = currentAnnualFeesCents(oc, ctx.today);
    const overThreshold = total > STATUTORY.specialLevyMultiple * annual;
    const urgent = Boolean(p.urgentSafety);
    if (urgent) assert(str(p.urgentReason), 'Explain why immediate expenditure was necessary for safety or to prevent significant loss or damage (s 24(5))');
    const type = overThreshold && !urgent ? 'special' : 'ordinary';
    const m = requireResolution(oc, p.resolutionId, { purposes: ['levy', 'expenditure'], type, today: ctx.today, what: overThreshold && !urgent ? `A special levy of more than twice the annual fees (${fmtMoney(annual)}) (s 24(4))` : 'A special levy (s 24)' });
    const dueDate = date(p.dueDate, 'Due date');
    assert(dueDate >= addDays(ctx.today, STATUTORY.feeNoticePayDays), 'Due date must be at least 28 days after the notice (s 31)');

    const basis = ['liability', 'benefit', 'particular_use'].includes(p.basis) ? p.basis : 'liability';
    let weights;
    if (basis === 'liability') {
      weights = oc.lots.map((l) => Number(l.liability) || 0);
    } else if (basis === 'particular_use') {
      const lot = find(oc.lots, p.lotId, 'Lot');
      weights = oc.lots.map((l) => (l.id === lot.id ? 1 : 0));
    } else {
      assert(str(p.benefitReason), 'Explain which lots benefit and why (s 24(2A))');
      weights = oc.lots.map((l) => Math.max(0, Number(p.shares?.[l.id]) || 0));
      assert(sum(weights) > 0, 'Enter each lot’s share of the benefit');
    }
    const parts = allocate(total, weights);
    const batchId = newId('run');
    oc.lots.forEach((lot, i) => {
      if (!parts[i]) return;
      oc.levies.push({
        id: newId('lev'), batchId, fy: financialYear(ctx.today, oc.settings.fyEnd).label, lotId: lot.id,
        fund: p.fund === 'maintenance' ? 'maintenance' : 'admin', special: true, basis,
        period: { from: ctx.today, to: dueDate, index: 1, of: 1 },
        // Special levies are entered as the total payable; GST (if registered) is the 1/11 share.
        amountCents: parts[i], gstCents: oc.profile.gstRegistered ? Math.round(parts[i] / 11) : 0,
        issueDate: ctx.today, dueDate, description: `Special levy — ${purpose}`,
        payments: [], notices: [], createdAt: ctx.today, resolutionId: m.id,
        urgent: urgent ? str(p.urgentReason, 300) : undefined,
      });
    });
    markUsed(m, `special levy: ${purpose}`, batchId);
    return { summary: `Raised special levy of ${fmtMoney(total)} (${basis.replace('_', ' ')} basis)` };
  },

  recordPayment(oc, p, ctx) {
    const levy = find(oc.levies, p.levyId, 'Fee');
    assert(!levy.voided, 'This fee was voided — record the payment against a current fee');
    const amountCents = money(p.amount, 'Payment amount', { allowZero: false });
    assert(amountCents <= outstandingCents(levy), `Payment exceeds the amount owing on this fee (${fmtMoney(outstandingCents(levy))}). Record the balance against the next fee.`);
    const payment = { id: newId('pay'), date: optDate(p.date, 'Payment date') || ctx.today, amountCents, method: ['bank transfer', 'BPAY', 'cheque', 'cash'].includes(p.method) ? p.method : 'bank transfer', ref: str(p.ref, 80) };
    assert(payment.date <= ctx.today, 'Payment date cannot be in the future');
    levy.payments.push(payment);
    // mirror into the cash book so statements reconcile
    oc.transactions.push({
      id: newId('tx'), date: payment.date, type: 'income', fund: levy.fund, category: levyCategory(levy),
      payee: lotLabel(oc, levy.lotId), description: levy.description, amountCents, gstCents: oc.profile.gstRegistered && !levy.interest ? Math.round(amountCents / 11) : 0,
      ref: payment.ref, levyId: levy.id, paymentId: payment.id,
    });
    return { summary: `Recorded payment of ${fmtMoney(amountCents)} from ${lotLabel(oc, levy.lotId)}` };
  },

  /**
   * Money received that is more than a lot owes (or paid before fees are raised) is held
   * as a credit — fees paid in advance — and applied to the lot's fees later.
   * Cash book: income in the administrative fund, category "Fees paid in advance".
   */
  recordCredit(oc, p, ctx) {
    const lot = find(oc.lots, p.lotId, 'Lot');
    const amountCents = money(p.amount, 'Credit amount', { allowZero: false });
    const c = { id: newId('cr'), lotId: lot.id, date: optDate(p.date, 'Date received') || ctx.today, amountCents, ref: str(p.ref, 80), applied: [], refunded: [] };
    assert(c.date <= ctx.today, 'The date received cannot be in the future');
    oc.credits.push(c);
    oc.transactions.push({ id: newId('tx'), date: c.date, type: 'income', fund: 'admin', category: 'Fees paid in advance', payee: lotLabel(oc, lot.id), description: 'Received in advance / overpayment held as credit', amountCents, gstCents: 0, ref: c.ref, creditId: c.id });
    return { summary: `Held ${fmtMoney(amountCents)} as a credit for ${lotLabel(oc, lot.id)}` };
  },

  /** Apply a lot's credit to its oldest outstanding fees. */
  applyCredit(oc, p, ctx) {
    const lot = find(oc.lots, p.lotId, 'Lot');
    const at = optDate(p.date, 'Date') || ctx.today;
    const credits = oc.credits.filter((c) => c.lotId === lot.id && creditLeftCents(c) > 0).sort((a, b) => (a.date < b.date ? -1 : 1));
    assert(credits.length, `${lotLabel(oc, lot.id)} has no credit to apply`);
    const open = oc.levies.filter((l) => l.lotId === lot.id && !l.voided && outstandingCents(l) > 0 && l.issueDate <= at)
      .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.fund === 'admin' ? -1 : 1));
    assert(open.length, 'There are no fees issued to apply the credit to yet');
    let total = 0;
    for (const levy of open) {
      for (const c of credits) {
        const take = Math.min(creditLeftCents(c), outstandingCents(levy));
        if (take <= 0) continue;
        const payment = { id: newId('pay'), date: at, amountCents: take, method: 'credit', ref: `Credit ${c.ref || c.date}`, creditId: c.id };
        levy.payments.push(payment);
        c.applied.push({ levyId: levy.id, paymentId: payment.id, amountCents: take, at });
        // Reclassify: out of "fees paid in advance" (admin fund) into this fee's fund. Net cash unchanged.
        oc.transactions.push({ id: newId('tx'), date: at, type: 'income', fund: 'admin', category: 'Fees paid in advance', payee: lotLabel(oc, lot.id), description: `Credit applied to ${levy.description}`, amountCents: -take, gstCents: 0, creditId: c.id, paymentId: payment.id, levyId: levy.id });
        oc.transactions.push({ id: newId('tx'), date: at, type: 'income', fund: levy.fund, category: levyCategory(levy), payee: lotLabel(oc, lot.id), description: levy.description, amountCents: take, gstCents: oc.profile.gstRegistered && !levy.interest ? Math.round(take / 11) : 0, ref: payment.ref, levyId: levy.id, paymentId: payment.id, creditId: c.id });
        total += take;
        if (!outstandingCents(levy)) break;
      }
    }
    assert(total > 0, 'Nothing to apply');
    return { summary: `Applied ${fmtMoney(total)} of credit to ${lotLabel(oc, lot.id)}'s fees` };
  },

  /** Pay a credit back to the owner. */
  refundCredit(oc, p, ctx) {
    const c = find(oc.credits, p.creditId, 'Credit');
    const left = creditLeftCents(c);
    const amountCents = p.amount ? money(p.amount, 'Refund', { allowZero: false }) : left;
    assert(amountCents > 0 && amountCents <= left, `Up to ${fmtMoney(left)} can be refunded`);
    const at = optDate(p.date, 'Refund date') || ctx.today;
    c.refunded.push({ at, amountCents });
    oc.transactions.push({ id: newId('tx'), date: at, type: 'income', fund: 'admin', category: 'Fees paid in advance', payee: lotLabel(oc, c.lotId), description: 'Credit refunded to owner', amountCents: -amountCents, gstCents: 0, creditId: c.id });
    return { summary: `Refunded ${fmtMoney(amountCents)} credit to ${lotLabel(oc, c.lotId)}` };
  },

  /**
   * One payment from a lot owner, allocated to that lot's oldest unpaid fees first (interest
   * charges last); anything left over is held as a credit (fees paid in advance).
   */
  recordLotPayment(oc, p, ctx) {
    const lot = find(oc.lots, p.lotId, 'Lot');
    let left = money(p.amount, 'Payment amount', { allowZero: false });
    const at = optDate(p.date, 'Payment date') || ctx.today;
    assert(at <= ctx.today, 'Payment date cannot be in the future');
    const method = ['bank transfer', 'BPAY', 'cheque', 'cash'].includes(p.method) ? p.method : 'bank transfer';
    const open = oc.levies.filter((l) => l.lotId === lot.id && !l.voided && outstandingCents(l) > 0 && l.issueDate <= at)
      .sort((a, b) => (Boolean(a.interest) - Boolean(b.interest)) || (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.fund === 'admin' ? -1 : 1));
    let paid = 0;
    let count = 0;
    for (const levy of open) {
      if (left <= 0) break;
      const take = Math.min(left, outstandingCents(levy));
      handlers.recordPayment(oc, { levyId: levy.id, amount: (take / 100).toFixed(2), date: at, method, ref: p.ref }, ctx);
      left -= take; paid += take; count += 1;
    }
    if (left > 0) handlers.recordCredit(oc, { lotId: lot.id, amount: (left / 100).toFixed(2), date: at, ref: p.ref }, ctx);
    return { summary: `Recorded ${fmtMoney(paid + left)} from ${lotLabel(oc, lot.id)}${count ? ` against ${count} fee${count === 1 ? '' : 's'}` : ''}${left > 0 ? ` — ${fmtMoney(left)} held as credit` : ''}` };
  },

  /** Bank import: several payments at once, all or nothing. */
  recordPayments(oc, p, ctx) {
    const entries = Array.isArray(p.entries) ? p.entries : [];
    const credits = Array.isArray(p.credits) ? p.credits : [];
    assert(entries.length + credits.length > 0, 'Nothing to record');
    assert(entries.length + credits.length <= 200, 'Record up to 200 payments at a time');
    for (const [i, c] of credits.entries()) {
      try { handlers.recordCredit(oc, c, ctx); } catch (err) { throw new OcError(`Credit ${i + 1}: ${err.message}`, err.code || 'invalid'); }
    }
    let total = 0;
    for (const [i, e] of entries.entries()) {
      try {
        handlers.recordPayment(oc, { levyId: e.levyId, amount: e.amount, date: e.date, ref: e.ref, method: e.method || 'bank transfer' }, ctx);
      } catch (err) {
        throw new OcError(`Line ${i + 1}: ${err.message}`, err.code || 'invalid');
      }
      total += toCents(e.amount);
    }
    const held = credits.reduce((n, c) => n + toCents(c.amount), 0);
    return { summary: `Recorded ${entries.length} payment${entries.length === 1 ? '' : 's'} totalling ${fmtMoney(total)}${held ? ` and held ${fmtMoney(held)} as credit` : ''} from the bank statement` };
  },

  recordNotice(oc, p, ctx) {
    const type = p.type;
    assert(['fee', 'reminder', 'final'].includes(type), 'Unknown notice type');
    const ids = [...new Set(p.levyIds || [])];
    assert(ids.length, 'Select at least one fee');
    const when = optDate(p.date, 'Notice date') || ctx.today;
    assert(when <= ctx.today, 'A notice cannot be recorded as given in the future');
    for (const id of ids) {
      const levy = find(oc.levies, id, 'Fee');
      assert(!levy.voided, 'This fee was voided');
      if (type === 'fee') assert(when >= levy.issueDate || levy.special, `${lotLabel(oc, levy.lotId)}: the fee notice for this instalment is not due to be given until ${levy.issueDate}`);
      if (type === 'final') {
        const st = levyStatus(oc, levy, when);
        assert(st.stage === 'overdue' && st.finalNoticeAvailable, `${lotLabel(oc, levy.lotId)}: a final notice can only be given once a fee notice has been given and the fee is still unpaid 28 days later (s 32)`);
      }
      const n = { type, date: when, method: str(p.method, 40) || 'email' };
      // The first fee notice fixes the due date (s 31(2): at least 28 days after it is given).
      // Later fee notices (reminders of the same fee) keep that date.
      if (type === 'fee') {
        const first = feeNoticeOf(levy);
        const earliest = addDays(when, STATUTORY.feeNoticePayDays);
        n.dueDate = first ? (first.dueDate || (levy.dueDate > addDays(first.date, STATUTORY.feeNoticePayDays) ? levy.dueDate : addDays(first.date, STATUTORY.feeNoticePayDays))) : (levy.dueDate > earliest ? levy.dueDate : earliest);
      }
      levy.notices.push(n);
    }
    return { summary: `Recorded ${type} notice for ${ids.length} fee(s)` };
  },

  /** s 29(3)-(4): decide whether to waive interest in a particular case; reported to the AGM. */
  decideInterestWaiver(oc, p, ctx) {
    const levy = find(oc.levies, p.levyId, 'Fee');
    assert(['waive', 'not_waive'].includes(p.decision), 'Decision must be waive or not_waive');
    const reason = str(p.reason, 500);
    assert(reason, 'Record the reasons — they must be reported to the AGM (s 29(4))');
    levy.interestWaiver = { decision: p.decision, reason, at: ctx.today };
    return { summary: `Interest ${p.decision === 'waive' ? 'waived' : 'not waived'} for ${lotLabel(oc, levy.lotId)}` };
  },

  /**
   * Post accrued s 29 interest as its own charge, so it appears on statements and can be
   * paid or recovered. The charge does not itself accrue interest.
   */
  chargeInterest(oc, p, ctx) {
    const levies = p.levyId ? [find(oc.levies, p.levyId, 'Fee')] : oc.levies.filter((l) => l.lotId === find(oc.lots, p.lotId, 'Lot').id && !l.voided && !l.interest);
    const at = optDate(p.date, 'Date') || ctx.today;
    assert(at <= ctx.today, 'Interest cannot be charged for a future date');
    let total = 0;
    let lotId = null;
    for (const levy of levies) {
      const cents = interestCents(oc, levy, at);
      if (cents <= 0) continue;
      levy.interestChargedCents = (levy.interestChargedCents || 0) + cents;
      lotId = levy.lotId;
      oc.levies.push({
        id: newId('lev'), lotId: levy.lotId, fund: 'admin', interest: true, parentLevyId: levy.id, fy: levy.fy,
        description: `Interest on overdue fees (s 29) — ${levy.description}, to ${at}`,
        amountCents: cents, gstCents: 0, issueDate: at, dueDate: at, payments: [], notices: [], createdAt: ctx.today,
      });
      total += cents;
    }
    assert(total > 0, 'No uncharged interest to post');
    return { summary: `Charged ${fmtMoney(total)} interest to ${lotLabel(oc, lotId)}` };
  },

  /**
   * Record that the OC has applied to VCAT to recover a lot's unpaid fees (Part 11, s 163).
   * s 18: needs an ordinary resolution if the claim is no more than twice the current annual
   * fees, otherwise a special resolution (tier 5 exempt).
   */
  recordRecoveryApplication(oc, p, ctx) {
    const lot = find(oc.lots, p.lotId, 'Lot');
    const at = optDate(p.date, 'Application date') || ctx.today;
    assert(at <= ctx.today, 'The application date cannot be in the future');
    const levies = oc.levies.filter((l) => l.lotId === lot.id && !l.voided && !l.recovery && levyStatus(oc, l, at).stage === 'vcat_eligible');
    assert(levies.length, `${lotLabel(oc, lot.id)} has no fees at the VCAT stage — a final notice must have expired unpaid (s 32)`);
    // Interest already posted as a charge on these fees is part of the claim too.
    const ids = new Set(levies.map((l) => l.id));
    const charges = oc.levies.filter((l) => l.interest && !l.voided && !l.recovery && ids.has(l.parentLevyId) && outstandingCents(l) > 0);
    levies.push(...charges);
    const claim = sum(levies, (l) => outstandingCents(l) + interestCents(oc, l, at));
    const type = proceedingsResolutionType(oc, claim, at);
    let resolutionId = null;
    if (type) {
      const m = requireResolution(oc, p.resolutionId, { purposes: ['legal'], type, today: at, what: `Applying to VCAT to recover ${fmtMoney(claim)} (s 18)` });
      markUsed(m, 'VCAT fee recovery', lot.id);
      resolutionId = m.id;
    }
    for (const l of levies) l.recovery = { at, resolutionId, ref: str(p.ref, 80) };
    return { summary: `Recorded VCAT application to recover ${fmtMoney(claim)} from ${lotLabel(oc, lot.id)}` };
  },

  voidLevy(oc, p, ctx) {
    const levy = find(oc.levies, p.id, 'Fee');
    assert(!levy.payments.length, 'Fee has payments recorded — it cannot be voided');
    assert(str(p.reason), 'A reason is required');
    levy.voided = { at: ctx.today, reason: str(p.reason, 300) };
    return { summary: `Voided fee ${levy.description} for ${lotLabel(oc, levy.lotId)}` };
  },

  // ------------------------------------------------------------ cash book
  addTransaction(oc, p, ctx) {
    const type = p.type === 'income' ? 'income' : 'expense';
    const amountCents = money(p.amount, 'Amount', { allowZero: false });
    const tx = {
      id: newId('tx'), date: date(p.date, 'Date'), type, fund: p.fund === 'maintenance' ? 'maintenance' : 'admin',
      category: str(p.category, 80) || (type === 'income' ? 'Other income' : 'Other expense'), payee: str(p.payee, 120),
      description: str(p.description, 300), amountCents, gstCents: money(p.gst, 'GST'), ref: str(p.ref, 80),
      invoiceNo: str(p.invoiceNo, 60), approval: str(p.approval, 200), resolutionId: p.resolutionId || null, documentId: p.documentId || null,
    };
    assert(tx.gstCents <= Math.ceil(amountCents / 11), 'GST cannot be more than 1/11 of a GST-inclusive amount');
    if (type === 'expense' && tx.invoiceNo) {
      const dup = oc.transactions.find((t) => t.type === 'expense' && t.payee === tx.payee && t.invoiceNo === tx.invoiceNo);
      assert(!dup, `Invoice ${tx.invoiceNo} from ${tx.payee} is already recorded (${dup?.date})`);
    }
    if (tx.resolutionId) {
      const m = find(oc.motions, tx.resolutionId, 'Resolution');
      assert(inForce(m, ctx.today), `“${m.title}” is not in force`);
    }
    if (type === 'expense') assert(tx.approval || tx.resolutionId, 'Record who approved this payment (or link the resolution) — an individual owner, including the chairperson, has no authority to spend OC money alone.');
    oc.transactions.push(tx);
    return { summary: `Recorded ${type} ${fmtMoney(amountCents)} — ${tx.category}`, id: tx.id };
  },

  /** Compare the cash book with the bank statement balance on a date (a money control). */
  recordReconciliation(oc, p, ctx) {
    const at = date(p.date, 'Statement date');
    assert(at <= ctx.today, 'The statement date cannot be in the future');
    assert(String(p.bankBalance ?? '').trim() !== '', 'Enter the closing balance from the bank statement');
    const bankCents = toCents(p.bankBalance);
    const bookCents = fundBalances(oc, at).total;
    const diffCents = bankCents - bookCents;
    if (diffCents !== 0) assert(str(p.note), `The cash book is ${fmtMoney(Math.abs(diffCents))} ${diffCents > 0 ? 'below' : 'above'} the bank balance. Add a note explaining the difference (e.g. an unpresented cheque), or record the missing entries first.`);
    oc.reconciliations = [...(oc.reconciliations || []), { id: newId('rec'), date: at, bankCents, bookCents, diffCents, note: str(p.note, 500), at: ctx.today }].slice(-60);
    return { summary: diffCents === 0 ? `Cash book agrees with the bank at ${at} (${fmtMoney(bankCents)})` : `Bank reconciliation at ${at}: difference ${fmtMoney(diffCents)} noted` };
  },

  deleteTransaction(oc, p) {
    const tx = find(oc.transactions, p.id, 'Transaction');
    assert(!tx.levyId, 'This entry came from a levy payment — reverse the payment instead');
    assert(!tx.certificateId, 'This entry came from a certificate fee');
    assert(!tx.creditId, 'This entry belongs to an owner credit — refund or reverse it from Levies');
    oc.transactions = oc.transactions.filter((t) => t.id !== tx.id);
    return { summary: `Deleted ${tx.type} ${fmtMoney(tx.amountCents)} (${tx.date})` };
  },

  reversePayment(oc, p) {
    const levy = find(oc.levies, p.levyId, 'Fee');
    const pay = find(levy.payments, p.paymentId, 'Payment');
    levy.payments = levy.payments.filter((x) => x.id !== pay.id);
    oc.transactions = oc.transactions.filter((t) => t.paymentId !== pay.id);
    if (pay.creditId) { // credit goes back to the lot
      const c = oc.credits.find((x) => x.id === pay.creditId);
      if (c) c.applied = c.applied.filter((a) => a.paymentId !== pay.id);
    }
    return { summary: `Reversed payment ${fmtMoney(pay.amountCents)} for ${lotLabel(oc, levy.lotId)}` };
  },

  // ------------------------------------------------------------ meetings & votes
  createMeeting(oc, p, ctx) {
    const type = ['AGM', 'SGM', 'Committee'].includes(p.type) ? p.type : 'AGM';
    const m = {
      id: newId('mtg'), type, date: date(p.date, 'Meeting date'), time: str(p.time, 10) || '18:30',
      location: str(p.location, 200) || 'Online (video call)', status: 'draft', agenda: [], attendance: [], minutes: '', createdAt: ctx.today,
    };
    if (type === 'AGM') m.agenda = standardAgmAgenda(oc, m.date).map((title) => ({ id: newId('ag'), title, kind: 'standard' }));
    oc.meetings.push(m);
    const warn = type !== 'Committee' && m.date < addDays(ctx.today, STATUTORY.agmNoticeDays)
      ? ` Warning: less than ${STATUTORY.agmNoticeDays} days away — notice must be given at least 14 days before (s 72/76).` : '';
    return { summary: `Scheduled ${type} for ${m.date}.${warn}`, id: m.id };
  },

  updateMeeting(oc, p) {
    const m = find(oc.meetings, p.id, 'Meeting');
    assert(m.status === 'draft' || !('date' in p), 'The notice has been sent — to change the date, give a fresh notice');
    if ('date' in p) m.date = date(p.date, 'Meeting date');
    for (const k of ['time', 'location']) if (k in p) m[k] = str(p[k], 200);
    if (p.agenda) {
      const motionItems = m.agenda.filter((a) => a.motionId);
      const custom = p.agenda.slice(0, 60).filter((a) => !a.motionId).map((a) => ({ id: newId('ag'), title: str(a.title, 300), kind: a.kind === 'standard' ? 'standard' : 'custom' })).filter((a) => a.title);
      m.agenda = [...custom, ...motionItems];
    }
    return { summary: `Updated ${m.type} ${m.date}` };
  },

  sendMeetingNotice(oc, p, ctx) {
    const m = find(oc.meetings, p.id, 'Meeting');
    assert(m.status === 'draft', 'Notice already recorded');
    const sent = optDate(p.date, 'Notice date') || ctx.today;
    assert(sent <= ctx.today, 'A notice cannot be recorded as given in the future');
    const gap = Math.round((Date.parse(m.date) - Date.parse(sent)) / 86400000);
    if (m.type !== 'Committee' && tierOf(oc) !== 5) {
      assert(gap >= STATUTORY.agmNoticeDays, `Notice must be given at least ${STATUTORY.agmNoticeDays} days before the meeting (s 72/76). Move the meeting to ${addDays(sent, STATUTORY.agmNoticeDays)} or later.`);
    }
    if (m.type === 'AGM' && tierOf(oc) !== 5) {
      const fy = currentFy(oc, m.date);
      const next = financialYear(addDays(fy.end, 1), oc.settings.fyEnd);
      assert(budgetFor(oc, fy.label) || budgetFor(oc, next.label), 'The AGM notice must include the proposed annual budget (s 72(2)(e)). Prepare a draft budget in Money → Budget first.');
    }
    m.status = 'notice_sent';
    m.noticeSentAt = sent;
    m.noticeMethod = str(p.method, 40) || 'email';
    return { summary: `Recorded ${m.type} notice sent ${sent}` };
  },

  recordMeetingHeld(oc, p, ctx) {
    const m = find(oc.meetings, p.id, 'Meeting');
    const formal = m.type !== 'Committee' && tierOf(oc) !== 5;
    assert(m.status === 'notice_sent' || (!formal && m.status === 'draft'), 'Record the notice as sent before recording the meeting as held (s 72/76)');
    const heldDate = date(p.heldDate || m.date, 'Meeting date');
    assert(heldDate <= ctx.today, 'A meeting cannot be recorded as held before the day it happens');
    if (formal) assert(heldDate >= addDays(m.noticeSentAt, STATUTORY.agmNoticeDays), `The meeting can only be held at least 14 days after the notice (${m.noticeSentAt}) — s 72/76`);

    const occupiableCount = oc.lots.filter((l) => l.occupiable !== false).length;
    const proxyUse = new Map(); // proxy holder -> lots represented (s 89D)
    const attendance = (p.attendance || []).filter((a) => a.mode && a.mode !== 'absent').map((a) => {
      const lot = find(oc.lots, a.lotId, 'Lot');
      if (a.mode !== 'proxy') return { lotId: lot.id, mode: 'person' };
      const px = find(oc.proxies, a.proxyId, 'Proxy');
      assert(px.lotId === lot.id, `That proxy was not given by the owner of ${lotLabel(oc, lot.id)}`);
      assert(proxyValidAt(px, heldDate, 'meeting'), `${lotLabel(oc, lot.id)}: the proxy for ${px.proxyName} is not valid for this meeting — it takes effect from the first meeting after it was delivered to the secretary and lapses after 12 months (s 89C)`);
      if (px.proxyLotId) assert(!inArrearsForVote(oc, px.proxyLotId, heldDate) || tierOf(oc) === 5, `${px.proxyName} is a lot owner in arrears and cannot vote as a proxy (s 89C(10))`);
      const key = px.proxyName.toLowerCase();
      proxyUse.set(key, [...(proxyUse.get(key) || []), { lot: lot.id, family: px.family }]);
      return { lotId: lot.id, mode: 'proxy', proxyId: px.id, proxyName: px.proxyName };
    });
    if (occupiableCount <= 20) {
      for (const [name, uses] of proxyUse) {
        assert(uses.length <= 1 || uses.every((u) => u.family), `${name} cannot be proxy for more than one lot owner in an OC of 20 or fewer occupiable lots (s 89D), unless they are family members`);
      }
    }
    const q = quorum(oc, attendance.map((a) => a.lotId));
    m.attendance = attendance;
    m.quorumMet = q.met;
    m.status = 'held';
    m.date = heldDate;
    m.heldAt = heldDate;
    m.chairLotId = p.chairLotId ? find(oc.lots, p.chairLotId, 'Lot').id : null;
    const presentIds = new Set(attendance.map((a) => a.lotId));
    let left = 0;
    for (const mo of oc.motions.filter((x) => x.meetingId === m.id && x.status === 'open')) {
      // Only lots present in person or by proxy can vote at a meeting.
      mo.votes = mo.votes.filter((v) => presentIds.has(v.lotId));
      // A motion with no votes recorded yet is not decided — leave it open to record the
      // votes and tally it, rather than recording it as lost.
      if (!mo.votes.length) { left += 1; continue; }
      decideMeetingMotion(oc, mo, m);
    }
    return { summary: `${m.type} held ${heldDate} — quorum ${q.met ? 'met' : 'NOT met (resolutions are interim, s 78)'}${left ? ` · ${left} motion${left === 1 ? '' : 's'} left open to record votes` : ''}` };
  },

  /** Tally a meeting motion whose votes were recorded after the meeting was marked held. */
  tallyMeetingMotion(oc, p) {
    const mo = find(oc.motions, p.motionId, 'Motion');
    assert(mo.via === 'meeting' && mo.status === 'open', 'Only an open meeting motion can be tallied');
    const m = find(oc.meetings, mo.meetingId, 'Meeting');
    assert(['held', 'minuted'].includes(m.status), 'Record the meeting as held first');
    assert(mo.votes.length, 'Record the votes cast at the meeting first');
    decideMeetingMotion(oc, mo, m);
    return { summary: `“${mo.title}” ${mo.status === 'passed' ? 'passed' : mo.status}` };
  },

  /**
   * Correct a meeting recorded in error: back to "notice sent" so attendance and votes can
   * be re-entered. Not allowed once a resolution from it has been relied on.
   */
  reopenMeeting(oc, p, ctx) {
    const m = find(oc.meetings, p.id, 'Meeting');
    assert(['held', 'minuted'].includes(m.status), 'Only a meeting recorded as held can be reopened');
    const reason = str(p.reason, 500);
    assert(reason, 'Say why the record is being corrected — it is kept in the meeting history');
    const decided = oc.motions.filter((x) => x.meetingId === m.id && x.status !== 'withdrawn');
    const used = decided.find((x) => (x.usedFor || []).length);
    assert(!used, `“${used?.title}” has already been relied on (${used?.usedFor?.[0]?.what}). Record a correcting resolution at a new meeting instead.`);
    for (const mo of decided) {
      Object.assign(mo, { status: 'open', decidedAt: null, tally: null, effectiveFrom: null, warnings: [], rule: null });
    }
    m.corrections = [...(m.corrections || []), { at: ctx.today, reason, previous: { heldAt: m.heldAt, quorumMet: m.quorumMet, attendance: m.attendance } }].slice(-20);
    m.status = m.noticeSentAt ? 'notice_sent' : 'draft';
    m.attendance = [];
    m.quorumMet = null;
    m.heldAt = null;
    return { summary: `${m.type} ${m.date} reopened for correction — ${reason}` };
  },

  recordMinutes(oc, p, ctx) {
    const m = find(oc.meetings, p.id, 'Meeting');
    assert(m.status === 'held' || m.status === 'minuted', 'Record the meeting as held first');
    m.minutes = str(p.minutes, 20000);
    m.status = 'minuted';
    m.minutesDistributedAt = optDate(p.distributedAt, 'Distribution date') || ctx.today;
    return { summary: `Minutes recorded for ${m.type} ${m.date}` };
  },

  createMotion(oc, p, ctx) {
    const type = ['ordinary', 'special', 'unanimous'].includes(p.type) ? p.type : 'ordinary';
    const via = p.via === 'ballot' ? 'ballot' : 'meeting';
    const mo = {
      id: newId('mot'), title: str(p.title, 200), text: str(p.text, 5000), type, via,
      category: MOTION_CATEGORIES.includes(p.category) ? p.category : 'general',
      amountCents: p.amount ? money(p.amount) : 0, rate: p.rate ? Number(p.rate) : undefined,
      votes: [], status: 'open', createdAt: ctx.today, proposedBy: str(p.proposedBy, 120),
    };
    assert(mo.title, 'Motion title is required');
    assert(!PLACEHOLDER.test(`${mo.title} ${mo.text}`), 'Fill in the blanks (____) in the motion before it goes to owners');
    if (via === 'meeting') {
      const m = find(oc.meetings, p.meetingId, 'Meeting');
      assert(m.status === 'draft' || (m.status === 'notice_sent' && type === 'ordinary'), 'Special and unanimous resolutions must be in the meeting notice (s 72(2)(c)) — add them before the notice is sent.');
      mo.meetingId = m.id;
      m.agenda.push({ id: newId('ag'), title: `${type[0].toUpperCase()}${type.slice(1)} resolution: ${mo.title}`, kind: 'motion', motionId: mo.id });
    } else {
      const noticeDate = optDate(p.noticeDate, 'Notice date') || ctx.today;
      const closing = date(p.closingDate || addDays(noticeDate, STATUTORY.ballotNoticeDays), 'Closing date');
      assert(closing > noticeDate, 'Closing date must be after the notice date');
      if (!p.urgent && tierOf(oc) !== 5) assert(closing >= addDays(noticeDate, STATUTORY.ballotNoticeDays), 'Ballot closing date must be at least 14 days after the notice (s 85) unless the matter is urgent');
      mo.ballot = { noticeDate, closingDate: closing, urgent: Boolean(p.urgent) };
    }
    oc.motions.push(mo);
    return { summary: `Created ${type} resolution “${mo.title}” (${via})`, id: mo.id };
  },

  castVote(oc, p, ctx) {
    const mo = find(oc.motions, p.motionId, 'Motion');
    assert(mo.status === 'open', 'Voting on this motion has closed');
    const lot = find(oc.lots, p.lotId, 'Lot');
    assert(['for', 'against', 'abstain'].includes(p.vote), 'Vote must be for, against or abstain');
    const vote = { lotId: lot.id, vote: p.vote, at: ctx.today, recordedBy: ctx.role };
    if (mo.via === 'meeting') {
      // Votes at a meeting are recorded by the secretary at (or after) the meeting.
      const m = find(oc.meetings, mo.meetingId, 'Meeting');
      assert(ctx.role === 'admin', 'Votes at a meeting are cast at the meeting and recorded by the secretary');
      assert(m.status !== 'draft' || tierOf(oc) === 5 || m.type === 'Committee', 'Send the meeting notice before recording votes');
      assert(ctx.today >= m.date, `Votes can only be recorded at or after the meeting (${m.date})`);
      if (['held', 'minuted'].includes(m.status)) assert((m.attendance || []).some((a) => a.lotId === lot.id), `${lotLabel(oc, lot.id)} was not recorded as present (in person or by proxy), so it could not vote at the meeting`);
    } else {
      assert(ctx.today >= mo.ballot.noticeDate, 'The ballot has not opened yet');
      assert(ctx.today <= mo.ballot.closingDate, 'The ballot has closed');
      if (ctx.lotId !== lot.id) {
        assert(ctx.role === 'admin', 'You can only vote for your own lot');
        // An administrator may only enter another lot's ballot vote from a returned
        // ballot paper or under a valid ballot proxy — never on their own say-so.
        if (p.proxyId) {
          const px = find(oc.proxies, p.proxyId, 'Proxy');
          assert(px.lotId === lot.id && proxyValidAt(px, ctx.today, 'ballot'), 'That proxy does not authorise ballot votes for this lot (s 89C)');
          vote.proxyId = px.id;
        } else {
          const evidence = str(p.evidence, 200);
          assert(evidence, `Recording a vote for ${lotLabel(oc, lot.id)} needs evidence — e.g. "Signed ballot paper received 3 Dec" — or a ballot proxy`);
          vote.evidence = evidence;
        }
      }
    }
    mo.votes = mo.votes.filter((v) => v.lotId !== lot.id);
    mo.votes.push(vote);
    return { summary: `Vote recorded for Lot ${lot.number} on “${mo.title}”` };
  },

  closeBallot(oc, p, ctx) {
    const mo = find(oc.motions, p.motionId, 'Motion');
    assert(mo.via === 'ballot' && mo.status === 'open', 'Not an open ballot');
    const allVoted = new Set(mo.votes.map((v) => v.lotId)).size === oc.lots.length;
    assert(allVoted || ctx.today > mo.ballot.closingDate, `The ballot closes on ${mo.ballot.closingDate}; it can only be counted early once every lot has voted`);
    mo.decidedAt = ctx.today;
    const r = tally(oc, mo, { today: ctx.today });
    mo.status = r.result; // interim_special stays interim_special (s 97(1) applies to ballots)
    mo.rule = r.rule;
    mo.tally = { for: r.forCount, against: r.againstCount, abstain: r.abstain };
    mo.effectiveFrom = r.effectiveFrom || null;
    mo.warnings = r.warnings;
    return { summary: `Ballot “${mo.title}”: ${mo.status.replace('_', ' ')}` };
  },

  /** s 97(5): a petition to the secretary by owners holding > 25% of total votes stops an interim special resolution. */
  recordPetition(oc, p, ctx) {
    const mo = find(oc.motions, p.motionId, 'Motion');
    assert(mo.status === 'interim_special', 'Only interim special resolutions can be petitioned against (s 97)');
    const received = optDate(p.receivedAt, 'Date received') || ctx.today;
    assert(received < mo.effectiveFrom, 'The petition must reach the secretary within 29 days of the resolution');
    const lotIds = [...new Set(p.lotIds || [])].map((id) => find(oc.lots, id, 'Lot').id);
    const upheld = lotIds.length > oc.lots.length * 0.25;
    mo.petition = { receivedAt: received, lotIds, upheld };
    if (upheld) mo.status = 'lapsed';
    return { summary: `Petition against “${mo.title}” recorded — ${upheld ? 'more than 25% of votes: the resolution does not take effect' : 'not more than 25% of votes: no effect'}` };
  },

  /** s 78(4)(b)-(c): notice of a special general meeting within 29 days suspends an interim resolution. */
  recordInterimChallenge(oc, p, ctx) {
    const mo = find(oc.motions, p.motionId, 'Motion');
    assert(mo.status === 'interim', 'Only interim resolutions (no quorum) can be challenged this way');
    const noticeAt = optDate(p.noticeAt, 'SGM notice date') || ctx.today;
    assert(noticeAt < mo.effectiveFrom, 'The special general meeting must be called within 29 days of the resolution');
    mo.challenged = { noticeAt, meetingId: p.meetingId || null };
    return { summary: `Interim resolution “${mo.title}” referred to a special general meeting` };
  },

  /** s 78(4)(b): the special general meeting confirmed (or did not confirm) the interim resolution. */
  resolveInterimChallenge(oc, p, ctx) {
    const mo = find(oc.motions, p.motionId, 'Motion');
    assert(mo.challenged && !mo.challenged.outcome, 'This interim resolution is not awaiting a special general meeting');
    assert(['confirmed', 'not_confirmed'].includes(p.outcome), 'Choose whether the meeting confirmed the resolution');
    const at = optDate(p.date, 'Meeting date') || ctx.today;
    assert(at <= ctx.today, 'The meeting date cannot be in the future');
    assert(at <= addDays(mo.challenged.noticeAt, 28), `The meeting had to be held within 28 days of its notice (by ${addDays(mo.challenged.noticeAt, 28)}). It was not, so the interim resolution took effect at the end of that period (s 78(4)(c)).`);
    mo.challenged = { ...mo.challenged, outcome: p.outcome, decidedAt: at };
    return { summary: `“${mo.title}” ${p.outcome === 'confirmed' ? 'confirmed' : 'not confirmed'} at the special general meeting (s 78(4))` };
  },

  withdrawMotion(oc, p) {
    const mo = find(oc.motions, p.motionId, 'Motion');
    assert(mo.status === 'open', 'Only open motions can be withdrawn');
    mo.status = 'withdrawn';
    for (const m of oc.meetings) m.agenda = m.agenda.filter((a) => a.motionId !== mo.id);
    return { summary: `Withdrew “${mo.title}”` };
  },

  // ------------------------------------------------------------ proxies (s 89C)
  registerProxy(oc, p, ctx) {
    const lot = find(oc.lots, p.lotId, 'Lot');
    const proxyName = str(p.proxyName, 120);
    assert(proxyName && !/\b(pty|ltd|limited|management|realty|services|inc)\b/i.test(proxyName), 'A proxy must be an individual person, not a company (s 89C(3)(b))');
    const givenAt = date(p.givenAt || ctx.today, 'Date given');
    const deliveredAt = date(p.deliveredAt || ctx.today, 'Date delivered to the secretary');
    assert(deliveredAt >= givenAt && deliveredAt <= ctx.today, 'Delivery date must be on or after the date given, and not in the future');
    const lapse = addMonths(givenAt, STATUTORY.proxyLapseMonths);
    const expiresAt = p.expiresAt ? date(p.expiresAt, 'Expiry date') : lapse;
    const capacities = ['meeting', 'ballot'].filter((c) => (p.capacities || ['meeting', 'ballot']).includes(c));
    assert(capacities.length, 'Choose whether the proxy covers meetings, ballots or both');
    const px = {
      id: newId('pxy'), lotId: lot.id, proxyName, proxyLotId: p.proxyLotId ? find(oc.lots, p.proxyLotId, 'Lot').id : null,
      family: Boolean(p.family), capacities, givenAt, deliveredAt, expiresAt: expiresAt < lapse ? expiresAt : lapse,
      instructions: str(p.instructions, 1000), formConfirmed: Boolean(p.formConfirmed),
    };
    assert(px.formConfirmed, 'Confirm the proxy is in the prescribed form and signed by the lot owner (s 89C(3)(a))');
    oc.proxies.push(px);
    return { summary: `Proxy registered for ${lotLabel(oc, lot.id)} (to ${px.expiresAt})`, id: px.id };
  },

  revokeProxy(oc, p, ctx) {
    const px = find(oc.proxies, p.id, 'Proxy');
    px.revokedAt = ctx.today;
    return { summary: `Proxy for ${lotLabel(oc, px.lotId)} revoked` };
  },

  // ------------------------------------------------------------ insurance
  upsertInsurance(oc, p) {
    const data = {
      kind: ['building', 'public_liability', 'office_bearers', 'fidelity', 'other'].includes(p.kind) ? p.kind : 'building',
      insurer: str(p.insurer, 120), policyNo: str(p.policyNo, 60), broker: str(p.broker, 120),
      from: date(p.from, 'Start date'), to: date(p.to, 'End date'),
      sumInsuredCents: money(p.sumInsured, 'Sum insured'), premiumCents: money(p.premium, 'Premium'),
      premiumDue: optDate(p.premiumDue, 'Premium due'), premiumPaidDate: optDate(p.premiumPaidDate, 'Premium paid'),
      excessCents: money(p.excess, 'Excess'), certificateDocId: p.certificateDocId || null, notes: str(p.notes, 500),
      coversAllLots: Boolean(p.coversAllLots),
      buildingsCovered: str(p.buildingsCovered, 200), // reg 16(f)(iv)
      insuredName: str(p.insuredName, 160), // should be the owners corporation
      publicLiabilityCents: p.publicLiability ? money(p.publicLiability, 'Public liability amount') : 0, // combined policies
    };
    assert(data.to > data.from, 'Policy end must be after its start');
    if (data.kind === 'public_liability') assert(data.sumInsuredCents >= STATUTORY.publicLiabilityMinCents || p.acknowledgeBelowMinimum, 'Public liability cover must be at least $20,000,000 (Regulations). Tick to acknowledge if recording a non-compliant policy.');
    if (p.id) { Object.assign(find(oc.insurance, p.id, 'Policy'), data); return { summary: `Updated ${data.kind.replace('_', ' ')} policy ${data.policyNo}` }; }
    const pol = { id: newId('ins'), ...data };
    oc.insurance.push(pol);
    return { summary: `Recorded ${data.kind.replace('_', ' ')} policy ${data.policyNo} (${data.from} → ${data.to})`, id: pol.id };
  },

  addValuation(oc, p) {
    const v = { id: newId('val'), date: date(p.date, 'Valuation date'), valuer: str(p.valuer, 120), amountCents: money(p.amount, 'Valuation', { allowZero: false }), documentId: p.documentId || null };
    oc.valuations.push(v);
    return { summary: `Recorded valuation ${v.date}` };
  },

  // ------------------------------------------------------------ maintenance
  reportMaintenance(oc, p, ctx) {
    const w = {
      id: newId('wo'), title: str(p.title, 160), description: str(p.description, 3000), location: str(p.location, 120),
      priority: ['urgent', 'high', 'normal', 'low'].includes(p.priority) ? p.priority : 'normal', status: 'reported',
      reportedAt: ctx.today, reportedBy: ctx.actor?.userId || ctx.actor?.email || '', reportedLotId: actingLot(oc, ctx, p.lotId),
      quotes: [], log: [{ at: ctx.today, note: 'Reported' }],
    };
    assert(w.title, 'Describe the problem');
    if (ctx.role !== 'admin') {
      const open = oc.maintenance.filter((x) => x.reportedBy === w.reportedBy && x.reportedAt === ctx.today).length;
      assert(open < 10, 'You have reported 10 problems today — please contact your secretary');
    }
    oc.maintenance.push(w);
    return { summary: `Repair request: ${w.title}`, id: w.id };
  },

  updateMaintenance(oc, p, ctx) {
    const w = find(oc.maintenance, p.id, 'Repair');
    if (p.quote) {
      assert(w.quotes.length < 20, 'Too many quotes on one job');
      w.quotes.push({ id: newId('q'), supplier: str(p.quote.supplier, 120), amountCents: money(p.quote.amount, 'Quote', { allowZero: false }), documentId: p.quote.documentId || null, at: ctx.today });
      if (w.status === 'reported') w.status = 'quoting';
    }
    if (p.status) {
      assert(['reported', 'quoting', 'approved', 'in_progress', 'done', 'cancelled'].includes(p.status), 'Unknown status');
      if (p.status === 'approved') {
        assert(p.approval || p.resolutionId, 'Record who approved the work (OC resolution or committee decision within a delegation)');
        if (p.resolutionId) {
          const m = requireResolution(oc, p.resolutionId, { purposes: ['expenditure', 'budget'], today: ctx.today, singleUse: false, what: 'Approving the works' });
          w.resolutionId = m.id;
        }
        w.approval = str(p.approval, 200);
        w.approvedQuoteId = p.quoteId && w.quotes.some((q) => q.id === p.quoteId) ? p.quoteId : null;
      }
      if (p.status === 'done') w.completedAt = ctx.today;
      w.status = p.status;
    }
    if (p.note) w.log.push({ at: ctx.today, note: str(p.note, 500) });
    else if (p.status) w.log.push({ at: ctx.today, note: `Status → ${p.status}` });
    w.log = w.log.slice(-100);
    return { summary: `Updated repair “${w.title}”` };
  },

  // ------------------------------------------------------------ certificates (s 151)
  addCertificateRequest(oc, p, ctx) {
    const turnaround = CERT_FEES[p.turnaround] ? p.turnaround : 'standard';
    const additional = Boolean(p.additional);
    const units = additional ? CERT_FEES[turnaround].additionalUnits : CERT_FEES[turnaround].units;
    const cap = feeCapCents(units, oc.settings.feeUnit.value);
    const fee = p.fee === undefined || p.fee === '' ? cap : money(p.fee, 'Fee');
    assert(fee <= cap, `The fee cannot exceed the statutory maximum of ${fmtMoney(cap)} for ${additional ? 'an additional certificate, ' : ''}${CERT_FEES[turnaround].label} (Regs 2018)`);
    const lot = find(oc.lots, p.lotId, 'Lot');
    const c = {
      id: newId('cert'), lotId: lot.id, applicant: str(p.applicant, 160), applicantEmail: str(p.applicantEmail, 200),
      requestedAt: optDate(p.requestedAt, 'Request date') || ctx.today, turnaround, additional, feeCents: fee,
      feePaidAt: optDate(p.feePaidAt, 'Fee paid date'), issuedAt: '',
    };
    assert(c.applicant, 'Applicant name is required');
    oc.certificates.push(c);
    return { summary: `Certificate request for Lot ${lot.number}`, id: c.id };
  },

  updateCertificate(oc, p, ctx) {
    const c = find(oc.certificates, p.id, 'Certificate');
    if (p.feePaidAt !== undefined) {
      assert(!c.issuedAt, 'Certificate already issued');
      c.feePaidAt = optDate(p.feePaidAt, 'Fee paid date');
    }
    if (p.issue) {
      assert(!c.issuedAt, `This certificate was already issued on ${c.issuedAt}`);
      assert(c.feePaidAt, 'Record the fee as paid before issuing (the 10-business-day clock starts on payment)');
      const hasRecorded = (oc.rulesChanges || []).some((r) => r.status === 'recorded');
      if (oc.profile.rules === 'registered' && !hasRecorded) {
        assert(p.rulesAttached, 'This OC has registered rules that are not recorded in the portal. Attach a copy of the consolidated rules to the certificate, then confirm (s 151(4)(a)).');
        c.rulesAttached = true;
      }
      c.issuedAt = optDate(p.issuedAt, 'Issue date') || ctx.today;
      if (c.feeCents > 0 && !oc.transactions.some((t) => t.certificateId === c.id)) {
        oc.transactions.push({
          id: newId('tx'), date: c.feePaidAt, type: 'income', fund: 'admin', category: 'Certificate fees',
          payee: 'Certificate applicant', description: `OC certificate ${lotLabel(oc, c.lotId)}`, amountCents: c.feeCents, gstCents: 0, ref: c.id, certificateId: c.id,
        });
      }
    }
    return { summary: `Certificate ${c.issuedAt ? 'issued' : 'updated'} for ${lotLabel(oc, c.lotId)}` };
  },

  // ------------------------------------------------------------ disputes (Pt 10, model rule 7)
  raiseDispute(oc, p, ctx) {
    const d = {
      id: newId('dsp'), subject: str(p.subject, 160), description: str(p.description, 3000),
      raisedByLotId: actingLot(oc, ctx, p.raisedByLotId), againstLotId: p.againstLotId ? find(oc.lots, p.againstLotId, 'Lot').id : null,
      // Who allegedly breached: the lot owner, or an occupier (tenant) — a notice to an occupier is copied to the owner (s 155(4)).
      respondent: p.againstLotId ? { kind: p.respondentKind === 'occupier' ? 'occupier' : 'owner', name: str(p.respondentName, 120) } : null,
      kind: ['rules', 'fees', 'common_property', 'other'].includes(p.kind) ? p.kind : 'rules',
      stage: 'complaint', raisedAt: ctx.today, nextStepDue: addDays(ctx.today, 28), raisedBy: ctx.actor?.userId || '',
      events: [{ at: ctx.today, stage: 'complaint', note: 'Complaint lodged with the OC (s 152)' }],
    };
    assert(d.subject, 'Subject is required');
    if (ctx.role !== 'admin') {
      assert(oc.disputes.filter((x) => x.raisedBy === d.raisedBy && x.raisedAt === ctx.today).length < 5, 'Too many complaints today — please contact your secretary');
    }
    oc.disputes.push(d);
    return { summary: 'A complaint was lodged', id: d.id, private: true };
  },

  /**
   * Part 10 steps, in the order the Act allows:
   *   complaint → meeting (grievance procedure, model rule 7: within 28 days)
   *   → decision (s 153: act | vcat | no_action — act/vcat only after the grievance
   *      procedure failed to resolve it and on reasonable grounds)
   *   → no_action: notice with reasons to the complainant (s 154)
   *   → notice_to_rectify (s 155: specify the breach, 28 days, copy to owner if occupier)
   *   → final_notice (s 157(1): after the 28 days, another 28 days)
   *   → final_decision (s 157(2)-(3): apply to VCAT or no further action; notify both)
   *   → vcat | cav | resolved | withdrawn
   */
  advanceDispute(oc, p, ctx) {
    const d = find(oc.disputes, p.id, 'Dispute');
    const t5 = tierOf(oc) === 5;
    const has = (stage) => d.events.some((e) => e.stage === stage);
    const note = str(p.note, 2000);
    const at = ctx.today;
    const stages = ['meeting', 'decision', 'no_action', 'notice_to_rectify', 'final_notice', 'final_decision', 'cav', 'vcat', 'resolved', 'withdrawn'];
    assert(stages.includes(p.stage), 'Unknown stage');
    assert(!['resolved', 'withdrawn'].includes(d.stage), 'This matter is closed');
    let nextStepDue = null;
    const event = { at, stage: p.stage, note };

    if (p.stage === 'meeting') {
      event.outcome = p.outcome === 'resolved' ? 'resolved' : 'not_resolved';
      nextStepDue = addDays(at, 14);
    }
    if (p.stage === 'decision') {
      assert(['act', 'vcat', 'no_action'].includes(p.decision), 'Choose the decision: take action, apply to VCAT, or take no action (s 153(2))');
      event.decision = p.decision;
      if (p.decision !== 'no_action') {
        if (!t5) assert(d.events.some((e) => e.stage === 'meeting' && e.outcome === 'not_resolved'), 'First follow the dispute resolution process in the rules and record that it did not resolve the matter (s 153(3))');
        assert(str(p.grounds), 'Record the reasonable grounds for believing the breach happened (s 153(4))');
        assert(d.againstLotId, 'Record which lot the alleged breach relates to');
        event.grounds = str(p.grounds, 2000);
      }
      if (p.resolutionId) event.resolutionId = find(oc.motions, p.resolutionId, 'Resolution').id;
      nextStepDue = p.decision === 'no_action' ? addDays(at, 7) : addDays(at, 7);
    }
    if (p.stage === 'no_action') {
      assert(d.events.some((e) => e.stage === 'decision' && e.decision === 'no_action') || d.events.some((e) => e.stage === 'final_decision' && e.decision === 'no_further_action'), 'Record the decision not to act first');
      assert(note, 'The notice must set out the reasons for the decision (s 154(2))');
      event.reasons = note;
    }
    if (p.stage === 'notice_to_rectify') {
      assert(d.events.some((e) => e.stage === 'decision' && e.decision === 'act'), 'The OC must first decide to take action (s 153(2)(a))');
      const breach = str(p.breach, 2000);
      assert(breach, 'Specify the alleged breach (s 155(2))');
      event.breach = breach;
      event.breachRef = str(p.breachRef, 120); // rule number / section, if known
      event.breachDate = p.breachDate ? date(p.breachDate, 'Date of breach') : '';
      event.action = str(p.action, 1000); // what must be done to rectify
      assert(event.action, 'Describe what the person must do to rectify the breach (approved form)');
      event.rectifyBy = addDays(at, 28);
      event.copyToOwner = d.respondent?.kind === 'occupier';
      nextStepDue = event.rectifyBy;
    }
    if (p.stage === 'final_notice') {
      const ntr = [...d.events].reverse().find((e) => e.stage === 'notice_to_rectify');
      assert(ntr, 'A final notice follows a notice to rectify (s 155, s 157)');
      assert(at > ntr.rectifyBy, `The 28 days to rectify run until ${ntr.rectifyBy}; a final notice can be given after that`);
      event.breach = ntr.breach;
      event.breachRef = ntr.breachRef || '';
      event.breachDate = ntr.breachDate || '';
      event.action = str(p.action, 1000) || ntr.action || '';
      event.rectifyBy = addDays(at, 28);
      nextStepDue = event.rectifyBy;
    }
    if (p.stage === 'final_decision') {
      const fn = [...d.events].reverse().find((e) => e.stage === 'final_notice');
      assert(fn, 'Give a final notice first (s 157(1))');
      assert(at > fn.rectifyBy, `Wait until the final notice period ends (${fn.rectifyBy})`);
      assert(['vcat', 'no_further_action'].includes(p.decision), 'Decide to apply to VCAT or take no further action (s 157(2))');
      event.decision = p.decision;
      event.notify = ['respondent', d.raisedByLotId ? 'complainant' : null].filter(Boolean); // s 157(3)
      nextStepDue = addDays(at, 7);
    }
    if (p.stage === 'vcat') {
      assert(t5 || d.events.some((e) => (e.stage === 'decision' && e.decision === 'vcat') || (e.stage === 'final_decision' && e.decision === 'vcat')), 'Record the OC’s decision to apply to VCAT first (s 153(2)(b) or s 157(2)(a))');
      // s 18: an OC may only start a VCAT proceeding if authorised by resolution (tier 5 exempt, s 7A).
      if (!t5) {
        const m = requireResolution(oc, p.resolutionId, { purposes: ['legal'], type: 'ordinary', today: at, what: 'Applying to VCAT' });
        markUsed(m, 'VCAT application (dispute)', d.id);
        event.resolutionId = m.id;
      } else if (p.resolutionId) event.resolutionId = find(oc.motions, p.resolutionId, 'Resolution').id;
      nextStepDue = addDays(at, 60);
    }
    if (p.stage === 'cav') nextStepDue = addDays(at, 30);

    d.stage = p.stage;
    d.nextStepDue = nextStepDue;
    d.events.push(event);
    d.events = d.events.slice(-100);
    return { summary: `A complaint moved to: ${p.stage.replace(/_/g, ' ')}`, private: true };
  },

  // ------------------------------------------------------------ rules (s 138–143)
  proposeRules(oc, p, ctx) {
    const r = {
      id: newId('rul'), title: str(p.title, 160), change: str(p.change, 10000), consolidated: str(p.consolidated, 60000),
      status: 'proposed', proposedAt: ctx.today, resolutionId: null, lodgedAt: '', recordedAt: '', effectiveFrom: '',
    };
    assert(r.title && r.change, 'Describe the new or amended rules');
    assert(r.consolidated, 'Paste the full consolidated rules as they will read after the change (s 142(2))');
    oc.rulesChanges.push(r);
    return { summary: `Proposed rules change: ${r.title}`, id: r.id };
  },

  /** s 138: rules are made, amended or revoked by special resolution. */
  passRules(oc, p, ctx) {
    const r = find(oc.rulesChanges, p.id, 'Rules change');
    assert(r.status === 'proposed', 'Already linked to a resolution');
    const m = requireResolution(oc, p.resolutionId, { purposes: ['rules'], type: 'special', today: ctx.today, what: 'Making or changing rules (s 138)' });
    markUsed(m, `rules: ${r.title}`, r.id);
    r.resolutionId = m.id;
    r.passedAt = m.decidedAt || ctx.today;
    r.status = 'passed';
    return { summary: `Rules change “${r.title}” approved by special resolution` };
  },

  /** s 142(1)-(2): lodge a secretary-certified (consolidated) copy with the Registrar. */
  lodgeRules(oc, p, ctx) {
    const r = find(oc.rulesChanges, p.id, 'Rules change');
    assert(r.status === 'passed', 'Only rules passed by special resolution can be lodged');
    r.lodgedAt = optDate(p.date, 'Lodgement date') || ctx.today;
    r.lodgementRef = str(p.ref, 80);
    r.status = 'lodged';
    return { summary: `Rules “${r.title}” lodged with Land Use Victoria` };
  },

  /** s 142(4)-(5): rules take effect when recorded by the Registrar (or a later stated date). */
  recordRulesRecorded(oc, p, ctx) {
    const r = find(oc.rulesChanges, p.id, 'Rules change');
    assert(r.status === 'lodged', 'Lodge the rules first');
    r.recordedAt = date(p.date || ctx.today, 'Recorded date');
    assert(r.recordedAt >= r.lodgedAt, 'The rules cannot be recorded before they were lodged');
    r.effectiveFrom = p.effectiveFrom ? date(p.effectiveFrom, 'Effective date') : r.recordedAt;
    assert(r.effectiveFrom >= r.recordedAt, 'Rules take effect on or after the day they are recorded (s 142(4))');
    r.status = 'recorded';
    oc.profile.rules = 'registered';
    oc.profile.rulesRecordedDate = r.recordedAt;
    return { summary: `Rules “${r.title}” recorded — in effect from ${r.effectiveFrom}` };
  },

  // ------------------------------------------------------------ essential safety measures (Building Regulations 2018 Pt 15)
  setEsm(oc, p) {
    const cls = str(p.buildingClass, 4);
    assert(['1a', '1b', '2', '3', '5', '6', '7', '8', '9', '10'].includes(cls), 'Choose the building class from the occupancy permit');
    oc.esm = {
      ...oc.esm,
      buildingClass: cls,
      builtBefore1994: Boolean(p.builtBefore1994),
      anniversary: p.builtBefore1994 ? '06-13' : (/^\d{2}-\d{2}$/.test(p.anniversary || '') ? p.anniversary : ''),
    };
    assert(!['1b', '2', '3', '5', '6', '7', '8', '9'].includes(cls) || oc.esm.anniversary, 'Enter the anniversary date from the occupancy permit or maintenance determination');
    return { summary: `Building class ${cls} recorded` };
  },

  upsertEsmItem(oc, p) {
    const data = { name: str(p.name, 120), frequencyMonths: Math.max(1, Math.min(60, Number(p.frequencyMonths) || 12)), standard: str(p.standard, 80), contractor: str(p.contractor, 120) };
    assert(data.name, 'Name the safety measure (e.g. emergency lighting)');
    if (p.id) { Object.assign(find(oc.esm.items, p.id, 'Safety measure'), data); return { summary: `Updated ${data.name}` }; }
    oc.esm.items.push({ id: newId('esm'), ...data, services: [] });
    assert(oc.esm.items.length <= 60, 'Too many safety measures');
    return { summary: `Added safety measure: ${data.name}` };
  },

  recordEsmService(oc, p, ctx) {
    const it = find(oc.esm.items, p.itemId, 'Safety measure');
    const svc = { at: date(p.date || ctx.today, 'Service date'), contractor: str(p.contractor, 120) || it.contractor, result: p.result === 'defect' ? 'defect' : 'ok', note: str(p.note, 500) };
    assert(svc.at <= ctx.today, 'Service date cannot be in the future');
    it.services = [...it.services, svc].slice(-40);
    return { summary: `${it.name} serviced ${svc.at}${svc.result === 'defect' ? ' — defect found' : ''}` };
  },

  recordAesmr(oc, p, ctx) {
    const at = date(p.date || ctx.today, 'Report date');
    oc.esm.reports = [...oc.esm.reports, { at, by: str(p.by, 120), documentId: p.documentId || null }].slice(-20);
    return { summary: `Annual essential safety measures report prepared ${at}` };
  },

  addRepairPhoto(oc, p, ctx) {
    const w = find(oc.maintenance, p.id, 'Repair');
    if (ctx.role !== 'admin') assert(w.reportedBy && w.reportedBy === ctx.actor?.userId, 'You can add photos to repairs you reported');
    assert(typeof p.fileId === 'string' && /^file_\w+$/.test(p.fileId), 'Upload the photo first');
    w.photos = [...(w.photos || []), { fileId: p.fileId, at: ctx.today, caption: str(p.caption, 120) }];
    assert(w.photos.length <= 8, 'Up to 8 photos per repair');
    return { summary: `Photo added to “${w.title}”` };
  },

  // ------------------------------------------------------------ register extras
  addContract(oc, p) {
    const c = { id: newId('con'), supplier: str(p.supplier, 120), service: str(p.service, 200), start: optDate(p.start), end: optDate(p.end), amountCents: money(p.amount), documentId: p.documentId || null, affectsCommonProperty: p.affectsCommonProperty !== false, servicesToOwners: Boolean(p.servicesToOwners) }; // reg 16(j), 16(k)
    assert(c.supplier, 'Supplier is required');
    oc.contracts.push(c);
    return { summary: `Recorded contract with ${c.supplier}` };
  },

  addOrderNotice(oc, p) {
    const n = { id: newId('ord'), date: date(p.date), issuer: str(p.issuer, 120), description: str(p.description, 1000), status: str(p.status, 40) || 'open' };
    assert(n.issuer, 'Who issued it?');
    oc.ordersNotices.push(n);
    return { summary: `Recorded notice/order from ${n.issuer}` };
  },

  // ------------------------------------------------------------ documents
  addDocument(oc, p, ctx) {
    const d = {
      id: newId('doc'), title: str(p.title, 200), category: str(p.category, 60) || 'Other', date: optDate(p.date) || ctx.today,
      fileId: typeof p.fileId === 'string' && /^file_[\w]+$/.test(p.fileId) ? p.fileId : null, fileName: str(p.fileName, 200),
      size: Math.max(0, Number(p.size) || 0), mime: str(p.mime, 100), url: safeUrl(p.url),
      uploadedBy: ctx.actor?.userId || '', uploadedAt: ctx.today,
    };
    assert(d.title, 'Document title is required');
    if (d.fileId) assert(!oc.documents.some((x) => x.fileId === d.fileId), 'That file is already in the vault');
    oc.documents.push(d);
    return { summary: `Added document “${d.title}”`, id: d.id };
  },

  removeDocument(oc, p) {
    const d = find(oc.documents, p.id, 'Document');
    assert(p.confirm === true, 'Deleting a record needs explicit confirmation (records must be kept 7 years, s 145)');
    oc.documents = oc.documents.filter((x) => x.id !== d.id);
    return { summary: `Removed document “${d.title}”`, fileId: d.fileId };
  },

  // ------------------------------------------------------------ obligations & tasks
  completeObligation(oc, p, ctx) {
    const key = str(p.key, 200);
    assert(/^[\w.:-]{1,200}$/.test(key) && !['__proto__', 'constructor', 'prototype'].includes(key), 'Invalid obligation key');
    if (ctx.role !== 'admin') assert(ctx.lotId && oc.assignments?.[key]?.lotId === ctx.lotId, 'Only the owner this task is assigned to (or an office holder) can mark it done');
    assert(str(p.note), 'Add a short note of what was done (evidence for the record)');
    oc.completions[key] = { at: ctx.today, by: ctx.actor?.userId || '', note: str(p.note, 500), documentId: p.documentId || null };
    return { summary: `Marked done: ${str(p.title, 200) || key}` };
  },

  reopenObligation(oc, p) {
    const key = str(p.key, 200);
    assert(Object.hasOwn(oc.completions, key), 'Not marked done');
    delete oc.completions[key];
    return { summary: `Reopened: ${key}` };
  },

  /** Share the work: give a to-do to a lot owner (or clear it). */
  assignObligation(oc, p, ctx) {
    const key = str(p.key, 200);
    assert(/^[\w.:-]{1,200}$/.test(key) && !['__proto__', 'constructor', 'prototype'].includes(key), 'Invalid obligation key');
    oc.assignments = oc.assignments || {};
    if (!p.lotId) { delete oc.assignments[key]; return { summary: 'Unassigned a to-do' }; }
    const lot = find(oc.lots, p.lotId, 'Lot');
    oc.assignments[key] = { lotId: lot.id, at: ctx.today };
    assert(Object.keys(oc.assignments).length <= 500, 'Too many assignments');
    return { summary: `Assigned “${str(p.title, 120) || key}” to ${lotLabel(oc, lot.id)}` };
  },

  /**
   * Model rules 4.1(2), 4.3 and 5.2: many changes need the OC's *written* approval
   * (altering common property, the outside of a lot, using common property as a garden).
   */
  requestApproval(oc, p, ctx) {
    const kind = ['external_change', 'common_property_alteration', 'common_property_use', 'other'].includes(p.kind) ? p.kind : 'other';
    const a = {
      id: newId('apr'), lotId: actingLot(oc, ctx, p.lotId), kind, description: str(p.description, 2000), location: str(p.location, 160),
      requestedAt: ctx.today, requestedBy: ctx.actor?.userId || '', status: 'pending', conditions: '', reasons: '', decidedAt: '',
    };
    assert(a.lotId, 'Which lot is the request for?');
    assert(a.description, 'Describe what you would like to do');
    if (ctx.role !== 'admin') assert(oc.approvals.filter((x) => x.requestedBy === a.requestedBy && x.requestedAt === ctx.today).length < 5, 'Too many requests today');
    oc.approvals.push(a);
    return { summary: `Approval requested by ${lotLabel(oc, a.lotId)}`, id: a.id };
  },

  decideApproval(oc, p, ctx) {
    const a = find(oc.approvals, p.id, 'Approval request');
    assert(a.status === 'pending', 'This request has already been decided');
    assert(['approved', 'refused'].includes(p.decision), 'Approve or refuse the request');
    if (p.decision === 'refused') assert(str(p.reasons), 'Give the reasons — approval cannot be unreasonably withheld (model rule 5.2(2))');
    a.status = p.decision;
    a.conditions = p.decision === 'approved' ? str(p.conditions, 1000) : '';
    a.reasons = str(p.reasons, 1000);
    a.decidedAt = optDate(p.date, 'Decision date') || ctx.today;
    if (p.resolutionId) a.resolutionId = find(oc.motions, p.resolutionId, 'Resolution').id;
    return { summary: `${p.decision === 'approved' ? 'Approved' : 'Refused'} the request from ${lotLabel(oc, a.lotId)}` };
  },

  addTask(oc, p, ctx) {
    const t = { id: newId('task'), title: str(p.title, 200), due: optDate(p.due), note: str(p.note, 500), done: false, createdBy: ctx.actor?.userId || '' };
    assert(t.title, 'Task title is required');
    oc.tasks.push(t);
    return { summary: `Task: ${t.title}` };
  },

  toggleTask(oc, p) {
    const t = find(oc.tasks, p.id, 'Task');
    t.done = !t.done;
    return { summary: `${t.done ? 'Completed' : 'Reopened'} task: ${t.title}` };
  },

  // ------------------------------------------------------------ email & onboarding
  /** Record emails the server has just sent (called by the send endpoint, never by the browser alone). */
  recordEmailsSent(oc, p, ctx) {
    const entries = (Array.isArray(p.entries) ? p.entries : []).slice(0, 60).map((e) => ({
      at: ctx.now, kind: str(e.kind, 30), lotId: e.lotId || null, to: str(e.to, 200), subject: str(e.subject, 200),
      status: ['sent', 'failed', 'post'].includes(e.status) ? e.status : 'sent', ref: str(e.ref, 80),
    }));
    oc.emailLog = [...oc.emailLog, ...entries].slice(-500);
    const sent = entries.filter((e) => e.status === 'sent').length;
    return { summary: `Emailed ${p.what ? str(p.what, 80) : 'notice'} (${sent} sent${entries.some((e) => e.status === 'post') ? `, ${entries.filter((e) => e.status === 'post').length} to post` : ''})`, private: p.private === true };
  },

  /** System: record that a reminder digest went to the administrators. */
  recordDigest(oc, p, ctx) {
    oc.digest = { lastSentAt: ctx.today, keys: (p.keys || []).slice(0, 100).map((k) => str(k, 200)) };
    return { summary: `Sent a reminder email to administrators (${(p.keys || []).length} item${(p.keys || []).length === 1 ? '' : 's'})`, private: true };
  },

  recordOwnerReminders(oc, p, ctx) {
    const keys = (p.keys || []).slice(0, 200).map((k) => str(k, 120));
    oc.ownerReminders = [...(oc.ownerReminders || []), ...keys.map((key) => ({ key, at: ctx.today }))].slice(-500);
    return { summary: `Sent payment reminders to ${Number(p.lots) || 0} lot owner${Number(p.lots) === 1 ? '' : 's'}`, private: true };
  },

  dismissOnboarding(oc, p) {
    oc.settings.onboardingDismissed = p.dismissed !== false;
    return { summary: oc.settings.onboardingDismissed ? 'Hid the getting-started checklist' : 'Showed the getting-started checklist' };
  },

  // ------------------------------------------------------------ members (portal access)
  /**
   * Invite someone (or re-issue their invite link). Access is granted only by
   * accepting the single-use link — never by matching an email address — so
   * nobody can gain access by signing up with someone else's email.
   */
  setMember(oc, p, ctx) {
    const role = p.role === 'admin' ? 'admin' : 'owner';
    const lotId = p.lotId ? find(oc.lots, p.lotId, 'Lot').id : null;
    if (p.memberId) {
      const m = find(oc.members, p.memberId, 'Member');
      if (m.role === 'admin' && role !== 'admin') assert(oc.members.filter((x) => x.role === 'admin' && x.userId).length > 1, 'The OC must keep at least one administrator');
      m.role = role;
      m.lotId = lotId;
      let token;
      if (p.reissue && !m.userId) { token = newToken(); m.inviteToken = token; m.inviteExpires = addDays(ctx.today, 14); }
      return { summary: `Updated a member's access (${role}${lotId ? `, ${lotLabel(oc, lotId)}` : ''})`, inviteToken: token, memberId: m.id };
    }
    const label = str(p.label || p.email, 120);
    assert(label, 'Enter a name or email so you can recognise this invitation');
    assert(oc.members.filter((m) => !m.userId).length < 50, 'Too many pending invitations');
    const token = newToken();
    const m = { id: newId('mem'), label, role, lotId, userId: null, invitedAt: ctx.today, joinedAt: '', inviteToken: token, inviteExpires: addDays(ctx.today, 14) };
    oc.members.push(m);
    return { summary: `Invited a new ${role}${lotId ? ` for ${lotLabel(oc, lotId)}` : ''}`, inviteToken: token, memberId: m.id };
  },

  removeMember(oc, p) {
    const m = oc.members.find((x) => x.id === p.memberId);
    assert(m, 'Member not found');
    if (m.role === 'admin' && m.userId) assert(oc.members.filter((x) => x.role === 'admin' && x.userId).length > 1, 'The OC must keep at least one administrator');
    oc.members = oc.members.filter((x) => x !== m);
    return { summary: 'Removed a member’s access', removed: { userId: m.userId } };
  },
};

function newToken() {
  const g = globalThis.crypto;
  const bytes = new Uint8Array(24);
  if (g && g.getRandomValues) g.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function standardAgmAgenda(oc, meetingDate = todayIso()) {
  const items = [
    'Confirm quorum and appoint the chair of the meeting',
    'Confirm the minutes of the previous AGM (s 71(2)(i))',
    'Receive the financial statements for the last financial year (s 71(2)(e))',
    'Report on insurance held by the owners corporation (s 71(2)(c))',
    'Report on fees fixed during the year (s 71(2)(d))',
    'Consider and approve the proposed annual budget and fees (s 71(2)(f))',
    'Elect the chairperson and secretary (s 98, s 99)',
  ];
  if (tierOf(oc) <= 3) items.push('Elect the committee (s 71(2)(a))');
  else items.push('Decide whether to elect a committee (optional for tier 4)');
  items.push('Appointment of a manager, if the OC wants one (s 71(2)(b))');
  items.push('Any delegations to the committee or office holders (s 71(2)(g))');
  if (tierOf(oc) >= 4) items.push('Decide whether to have the financial statements audited or independently reviewed (optional, s 35(5))');
  const since = addMonths(meetingDate, -15);
  if (oc.valuations.some((v) => v.date >= since)) items.push('Table the valuer’s report received since the last general meeting (s 65(3))');
  if (oc.levies.some((l) => l.interestWaiver && l.interestWaiver.at >= since)) items.push('Report on decisions to waive or not waive interest (s 29(4))');
  if (oc.disputes.some((d) => d.raisedAt >= since)) items.push('Report on disputes dealt with under Part 10 (s 159)');
  items.push('General business');
  return items;
}

export const COMMANDS = Object.keys(handlers);

/**
 * Apply a command. ctx = { actor: {userId,email,name}, role: 'admin'|'owner', lotId, today, now }.
 * Returns { oc, result } with oc.version incremented and an audit entry appended.
 */
export function applyCommand(ocIn, command, ctx = {}) {
  const type = command?.type;
  if (typeof type !== 'string' || !Object.hasOwn(handlers, type)) throw new OcError(`Unknown action: ${String(type).slice(0, 40)}`, 'unknown_command');
  const role = ctx.role === 'admin' ? 'admin' : 'owner';
  if (role !== 'admin' && !OWNER_COMMANDS.has(type)) {
    throw new OcError('Only the OC administrators (office holders) can do this. Ask your secretary or chairperson.', 'forbidden', 403);
  }
  const payload = command.payload && typeof command.payload === 'object' ? command.payload : {};
  const today = ctx.today || todayIso();
  const now = ctx.now || new Date().toISOString();
  const oc = normalizeOc(clone(ocIn));
  const result = handlers[type](oc, payload, { ...ctx, role, today, now }) || {};
  for (const [k, max] of Object.entries(LIMITS)) {
    if (Array.isArray(oc[k]) && oc[k].length > max) throw new OcError(`This owners corporation has reached the limit of ${max} ${k}. Contact support.`, 'limit');
  }
  oc.version = (oc.version || 0) + 1;
  oc.updatedAt = now;
  oc.audit.push({ at: now, by: ctx.actor?.userId || ctx.actor?.email || 'system', type, summary: result.summary || type, ...(result.private ? { private: true } : {}) });
  if (oc.audit.length > 1000) oc.audit = oc.audit.slice(-1000);
  return { oc, result };
}

export { lotById, inArrears };
