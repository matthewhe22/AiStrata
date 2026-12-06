// Victorian legal spine for small, self-managed owners corporations.
// Source: Owners Corporations Act 2006 (Vic) as amended by the Owners
// Corporations and Other Acts Amendment Act 2021 (tiers from 1 Dec 2021),
// and the Owners Corporations Regulations 2018. Section numbers were checked
// against the AustLII consolidation (Nov 2026).
//
// "The law outranks configuration": statutory values live here, settings may
// only be stricter. Values that are re-indexed (fee units) are stored with
// the year they apply to, so the UI can warn when they are stale.

export const ACT = 'Owners Corporations Act 2006 (Vic)';
export const REGS = 'Owners Corporations Regulations 2018 (Vic)';

export const STATUTORY = {
  agmMaxGapMonths: 15, // s 69(2)
  agmNoticeDays: 14, // s 72(1)
  sgmNoticeDays: 14, // s 76
  ballotNoticeDays: 14, // s 85(1)
  interimResolutionDays: 29, // s 78(4)
  interimMinutesDays: 14, // s 78(2)
  feeNoticePayDays: 28, // s 31(2)(a)
  finalNoticeAfterDays: 28, // s 32(1)
  vcatAfterFinalDays: 28, // s 32(2)(c), s 163(2)
  valuationYears: 5, // s 65(2)
  certificateBusinessDays: 10, // s 151 / Regs
  recordsRetentionYears: 7, // s 145 (ballot papers and proxies: 12 months)
  firstMeetingMonths: 6, // s 66
  proxyLapseMonths: 12, // s 89C(6)
  arrearsClearBusinessDays: 4, // s 89B(3)
  specialLevyMultiple: 2, // s 24(4)
  proceedingsOrdinaryMultiple: 2, // s 18(2)
  specialResolutionShare: 0.75, // s 96
  quorumShare: 0.5, // s 77
  publicLiabilityMinCents: 20_000_000_00, // $20m — Regs 2018 (s 60)
  // Penalty Interest Rates Act 1983 (Vic) rate — s 29 caps OC interest at it.
  penaltyInterestMaxRate: 10,
};

// Statutory fee caps for information requests, in fee units (Regs 2018).
// Fee unit value is re-indexed every 1 July.
export const FEE_UNIT = { value: 17.27, year: '2026-27' };
export const CERT_FEES = {
  standard: { label: '6–10 business days', units: 9.64, additionalUnits: 5.30, businessDays: 10 },
  express: { label: '3–5 business days', units: 14.46, additionalUnits: 7.95, businessDays: 5 },
  urgent: { label: '2 business days', units: 17.35, additionalUnits: 9.54, businessDays: 2 },
};
export const RECORD_FEES = {
  register: { label: 'Copy of register', units: 3.03 },
  record: { label: 'Copy of a record', units: 1.15 },
};

export function feeCapCents(units, unitValue = FEE_UNIT.value) {
  return Math.round(units * unitValue * 100);
}

// ------------------------------------------------------------------ tiers

export const TIER_DEFS = {
  1: 'More than 100 occupiable lots',
  2: '51 to 100 occupiable lots',
  3: '10 to 50 occupiable lots',
  4: '3 to 9 occupiable lots',
  5: 'Two-lot subdivision, or services-only owners corporation',
};

/** s 7, 7A, 8 — `lotCount` is the number of *occupiable* lots (accessory lots excluded). */
export function computeTier({ lotCount, servicesOnly = false }) {
  if (servicesOnly || lotCount <= 2) return 5;
  if (lotCount <= 9) return 4;
  if (lotCount <= 50) return 3;
  if (lotCount <= 100) return 2;
  return 1;
}

/**
 * What the Act requires of an OC of this tier. `required` = must do;
 * `optional` = may choose to; `exempt` = Act does not require it (but the
 * portal may still recommend it).
 */
export function requirements(tier) {
  const t5 = tier === 5;
  return {
    tier,
    definition: TIER_DEFS[tier],
    agm: t5 ? 'exempt' : 'required', // s 69, exempt for tier 5 (s 7A/8)
    financialStatements: t5 ? 'exempt' : tier === 4 ? 'required_if_fees' : 'required', // s 34
    audit: tier === 1 ? 'audit' : tier === 2 ? 'review' : 'optional', // s 35
    committee: tier <= 3 ? 'required' : 'optional', // s 100
    manager: tier === 1 ? 'required' : 'optional', // s 119
    maintenancePlan: tier <= 2 ? 'required' : 'optional', // s 36
    insurance: t5 ? 'exempt' : 'required', // s 59, 60
    valuation: t5 ? 'exempt' : 'required', // s 65
    register: t5 ? 'exempt' : 'required', // s 147
    approvedFeeForms: t5 ? 'exempt' : 'required', // s 31, 32
    voteRestrictionForArrears: t5 ? 'exempt' : 'applies', // s 89B
    // s 7A(2): for a 2-lot OC a special resolution means a unanimous resolution.
    resolutions: t5 ? 'special_means_unanimous' : 'applies', // Pt 4 Div 7
    legalProceedingsResolution: t5 ? 'exempt' : 'applies', // s 18
    officeHolders: 'applies', // Pt 4 Div 8 is not in the s 7A exemptions
  };
}

// ------------------------------------------------------------------ references
// Short, plain-English summaries keyed by section. Used for citations in the
// compliance calendar and as grounding for the assistant.

export const SECTIONS = {
  's4': 'Functions of the OC: manage and administer common property, repair and maintain it, take out insurance, keep records, and carry out any other function conferred by the Act or the rules.',
  's7': 'Five tiers. Tier 4 = 3–9 occupiable lots; tier 5 = two-lot subdivisions or services-only OCs.',
  's7A': 'Tier 5 (two-lot) OCs are exempt from s 18, 31, 32, 59–62, 65, 89A, 89B and 95–97, from the accounts, audit, maintenance plan and fund rules, from the first-meeting, AGM, SGM, meeting-procedure and ballot rules, from the records and register rules, and from the Part 10 grievance procedure. For a two-lot OC a special resolution means a unanimous resolution (both lots).',
  's18': 'The OC must not start a court or VCAT proceeding unless authorised by special resolution — or by ordinary resolution if the claim is for no more than twice the current annual fees, or for a non-monetary order (as amended in 2026).',
  's24': 'Special (extraordinary) fees are based on lot liability, except that works carried out wholly or substantially for some lots must be levied so that the lot that benefits more pays more. A special resolution is needed if the amount is more than twice the current annual fees, unless the work was urgently needed for safety or to prevent significant loss or damage.',
  's61': 'If a building is above or below common property or another lot (multi-level), the OC must insure all lots on the plan (building and public liability), except single-storey buildings.',
  's61A': 'A plan of multiple single dwellings with common property may, by unanimous resolution, make each lot owner responsible for insuring their own lot.',
  's23': 'The OC may levy annual fees on lot owners in proportion to lot liability. Fees are set by resolution (usually when the annual budget is approved at the AGM).',
  's27': 'The OC must keep a bank account in its own name; all money received must be paid into it.',
  's28': 'Lot owners are liable to pay fees in proportion to their lot liability.',
  's29': 'If authorised by a resolution at a general meeting, the OC may charge interest on overdue amounts at no more than the Penalty Interest Rates Act 1983 rate. It may waive interest in a particular case and must report waiver decisions, with reasons, to the AGM.',
  's31': 'Fee notice in the approved form: lot owner must pay within 28 days; must state any interest rate and the dispute process.',
  's32': 'If unpaid 28 days after the fee notice, a final notice (approved form) may be given; it must state the OC intends to recover through VCAT if not paid within 28 days.',
  's33': 'The OC must keep proper financial records.',
  's34': 'Financial statements: tier 4 OCs must prepare annual financial statements for any year in which they levy annual fees; they are presented at the AGM.',
  's35': 'Audit: tier 1 must be audited, tier 2 reviewed; tiers 3–5 may choose to have an audit or review.',
  's36': 'Maintenance plan: required for tiers 1 and 2, optional for tiers 3–5.',
  's40': 'An OC may establish a maintenance fund.',
  's46': 'The OC must repair and maintain the common property and the chattels, fixtures and services related to it.',
  's52': 'A significant alteration to common property requires a special resolution.',
  's59': 'The OC must take out reinstatement and replacement insurance on all buildings it is liable to insure (not required for tier 5).',
  's60': 'The OC must take out public liability insurance for the common property (minimum $20 million under the Regulations).',
  's63': 'If there is no common property, the OC may resolve by unanimous resolution that each lot owner arranges their own insurance.',
  's65': 'The OC must obtain a valuation of buildings it insures at least every 5 years and present the valuer’s report at the next general meeting. Tier 5 exempt.',
  's66': 'The applicant for registration of the plan (usually the developer) must convene the first meeting of the OC within 6 months of registration.',
  's69': 'The OC must hold an AGM if it receives or pays out money in a financial year. No more than 15 months between AGMs.',
  's71': 'AGM agenda must include: committee election (if any), insurance details, fees fixed during the year, financial statements, proposed budget, delegations, required reports, and minutes of the previous AGM.',
  's72': 'At least 14 days’ written notice of the AGM to each lot owner, including date/time/place, agenda, text of special/unanimous resolutions, financial statements, proposed budget, the right to appoint a proxy, and the previous AGM minutes.',
  's74': 'A special general meeting may be convened by the chairperson, the committee, or lot owners holding 25% of the lot entitlement.',
  's77': 'Quorum: at least 50% of the total number of lots, or if that is not available, 50% of the total lot entitlement.',
  's78': 'Without a quorum, the meeting may proceed but resolutions are interim. Minutes and interim resolutions must go to all owners within 14 days; they take effect after 29 days unless a special general meeting is called to consider them.',
  's81': 'Minutes of meetings must be kept.',
  's85': 'Ballot notice: at least 14 days before the closing date, with the motion text and a statement of the right to appoint a proxy.',
  's86': 'Ordinary resolution by ballot: a majority of votes returned, provided the votes returned are at least a quorum. Other matters need a special or unanimous resolution.',
  's87': 'One vote for each lot.',
  's89B': 'A lot owner in arrears cannot vote (in person, by ballot or by proxy) except on special or unanimous resolutions. Arrears count as paid only if paid in cash, or otherwise at least 4 business days before the vote. Tier 5 exempt.',
  's89C': 'A proxy must be in the prescribed form, name an individual and be delivered to the secretary. It takes effect from the first meeting after delivery and lapses after 12 months (or earlier if stated). A lot owner in arrears cannot vote as a proxy for another owner.',
  's89D': 'With 20 or fewer occupiable lots, a person may vote as proxy for no more than one lot owner at a meeting (family members excepted).',
  's95': 'Unanimous resolution: passed by all lots (by entitlement if a ballot or poll).',
  's96': 'Special resolution: 75% of the total votes of all lots, or 75% of total lot entitlement if a ballot or poll is taken. Needed e.g. to make or change rules.',
  's97': 'Interim special resolution (meeting or ballot): at least 50% of total votes for and no more than 25% against — or, at a general meeting with a quorum, no votes against. Notice must go to all owners within 14 days; it becomes a special resolution after 29 days unless owners with more than 25% of the total votes petition the secretary.',
  's98': 'The OC must have a chairperson (elected at a general meeting).',
  's99': 'Lot owners may elect a secretary at a general meeting. Without a manager, a secretary is strongly recommended to keep records and send notices.',
  's100': 'Committee: required for tiers 1–3; optional for tiers 4 and 5.',
  's138': 'Rules are made, amended or revoked by special resolution and must be recorded with Land Use Victoria.',
  's139': 'Model rules (Schedule 2 of the Regulations) apply to any matter not covered by the OC’s own registered rules.',
  's143': 'The OC must give a copy of the rules to lot owners on request.',
  's144': 'The OC must keep records including the register, minutes, financial records, contracts, insurance policies and correspondence.',
  's145': 'Records must be kept for at least 7 years (ballot papers and voting records 12 months; proxies 12 months after they lapse).',
  's146': 'Lot owners (and their agents) may inspect OC records free of charge.',
  's147': 'The OC must keep an owners corporation register (tier 5 exempt).',
  's148': 'The register must hold: plan number and address; each owner’s name and address; manager details; total and per-lot liability and entitlement; rule amendment dates; notices and orders served on the OC; contracts, leases and licences; and insurance details (insurer, policy number, risk, amount, premium due and last paid).',
  's151': 'OC certificate: on application and payment of the prescribed fee, the OC must issue a certificate (with the prescribed attachments) within 10 business days.',
  's152': 'Complaints about breaches of the Act or rules are made to the OC; the OC must follow its grievance procedure.',
  's155': 'Notice to rectify a breach (approved form), giving at least 28 days.',
  's157': 'Final notice for an unrectified breach (approved form).',
  's159': 'Disputes dealt with under Part 10 must be reported to the next AGM.',
  's163': 'An OC may apply to VCAT to recover unpaid fees only if the amount is unpaid 28 days after a final notice.',
};

export function cite(...keys) {
  return keys.map((k) => (k.startsWith('r') ? k : `s ${k.slice(1)}`)).join(', ');
}

/**
 * s 67 (documents the applicant for registration — usually the developer — must provide at
 * the first meeting) and s 67A (disclosures). AustLII consolidation, checked Nov 2026;
 * para (h) is repealed.
 */
/** Powers an OC commonly delegates to an office holder or lot owner (s 11(2)). */
export const DELEGATION_POWERS = [
  ['feeNotices', 'Give fee notices, final fee notices and other notices on behalf of the OC'],
  ['bankAccount', 'Operate the OC bank account (authorised signatory)'],
  ['payments', 'Approve and pay expenses within the approved budget'],
  ['contracts', 'Engage contractors and sign contracts within the approved budget'],
  ['records', 'Keep the OC register and records, and issue OC certificates'],
];

export const FIRST_MEETING_HANDOVER = [
  ['register', 's 67(1)(a)', 'The owners corporation register'],
  ['accounts', 's 67(1)(b)', 'Any accounts or records made on behalf of the owners corporation'],
  ['books', 's 67(1)(c)', 'Books to keep the minutes, accounts and other records'],
  ['maintenance-plan', 's 67(1)(d)', 'A maintenance plan'],
  ['plans', 's 67(1)(e)', 'A copy of the plan of subdivision and all related building plans, planning documents and similar documents'],
  ['legislation', 's 67(1)(f)', 'A copy of the Owners Corporations Act and regulations, and the Subdivision Act 1988 and its regulations'],
  ['contracts', 's 67(1)(g)', 'Any contracts, leases and licences binding on or benefiting the owners corporation'],
  ['warranty-suppliers', 's 67(1)(i)', 'Names of the companies, tradespeople or suppliers who gave a warranty or guarantee, with copies'],
  ['maintenance-manual', 's 67(1)(j)', 'The building maintenance manual'],
  ['asset-register', 's 67(1)(k)', 'An asset register'],
  ['warranties', 's 67(1)(l)', 'Copies (or details) of any warranties'],
  ['permits', 's 67(1)(m)', 'Copies of specifications, reports, certificates, permits, notices or orders about the plan of subdivision'],
  ['manager-disclosure', 's 67A', 'Disclosure of any relationship with the OC manager, and any financial transactions or benefits arising from it'],
];
