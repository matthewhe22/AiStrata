// Quorum and resolution tallies (OC Act Pt 4 Div 4–7), checked against the
// AustLII consolidation (Nov 2026).
//
// - One vote per lot (s 87).
// - Meeting, ordinary: majority of votes cast (s 89); no quorum -> interim (s 78).
// - Ballot, ordinary: majority of votes returned, returns >= quorum (s 86(2)(a)).
// - Special: 75% of total votes (meeting) or of total lot entitlement (ballot/poll) (s 96).
// - Interim special (s 97): at a meeting or by ballot, >= 50% of total votes for and
//   <= 25% against (s 97(1)); or at a general meeting with a quorum and no votes
//   against (s 97(1A)). Becomes special 29 days later unless owners with more than
//   25% of the total votes petition the secretary (s 97(5)).
// - Unanimous: every lot (s 95).
// - Tier 5 (two lots): a special resolution means a unanimous resolution (s 7A(2)),
//   and s 89B/95–97 do not apply (s 7A(1)).
// - Arrears (s 89B): an owner in arrears cannot vote on ordinary resolutions; arrears
//   count as paid only if paid in cash, or otherwise >= 4 business days before the vote.

import { STATUTORY } from './law.js';
import { addDays, sum, subBusinessDays } from './util.js';
import { tierOf } from './model.js';
import { effectiveDueDate } from './levies.js';

const EPS = 1e-9;

/** s 77 — quorum test for the set of lots present (in person or by proxy). */
export function quorum(oc, presentLotIds) {
  const total = oc.lots.length;
  const present = new Set(presentLotIds);
  const lotsNeeded = Math.ceil(total * STATUTORY.quorumShare - EPS);
  const byLots = present.size >= lotsNeeded && total > 0;
  const totalEnt = sum(oc.lots, (l) => Number(l.entitlement) || 0);
  const presentEnt = sum(oc.lots.filter((l) => present.has(l.id)), (l) => Number(l.entitlement) || 0);
  const byEntitlement = totalEnt > 0 && presentEnt >= totalEnt * STATUTORY.quorumShare;
  return {
    met: byLots || byEntitlement,
    lotsPresent: present.size,
    lotsNeeded,
    entitlementPresent: presentEnt,
    entitlementNeeded: totalEnt * STATUTORY.quorumShare,
    basis: byLots ? 'lots' : byEntitlement ? 'entitlement' : null,
  };
}

/** Plain-English thresholds for this OC — shown before anyone votes. */
export function thresholds(oc) {
  const n = oc.lots.length;
  const t5 = tierOf(oc) === 5;
  return {
    quorumLots: Math.ceil(n * STATUTORY.quorumShare - EPS),
    specialLots: t5 ? n : Math.ceil(n * STATUTORY.specialResolutionShare - EPS),
    interimSpecialForLots: Math.ceil(n * 0.5 - EPS),
    interimSpecialMaxAgainst: Math.floor(n * 0.25 + EPS),
    unanimousLots: n,
    specialMeansUnanimous: t5,
  };
}

/**
 * s 89B: is the lot in arrears for the purpose of a vote held on `voteDate`?
 * Any amount overdue at the vote date counts, unless covered by payments made in
 * cash on or before the vote, or by other payments at least 4 business days before.
 */
export function inArrearsForVote(oc, lotId, voteDate) {
  const cutoff = subBusinessDays(voteDate, STATUTORY.arrearsClearBusinessDays);
  for (const levy of oc.levies) {
    if (levy.lotId !== lotId || levy.voided || levy.interest) continue;
    // A fee is only "due and payable" once the date on its fee notice has passed (s 31): with
    // no fee notice, or a notice still running, the owner is not in arrears for s 89B.
    const due = effectiveDueDate(levy);
    if (!due || due >= voteDate) continue;
    const counted = sum((levy.payments || []).filter((p) => (p.method === 'cash' ? p.date <= voteDate : p.date <= cutoff)), (p) => p.amountCents);
    if (counted < levy.amountCents) return true;
  }
  return false;
}

/**
 * Tally a motion. `motion.votes` = [{ lotId, vote: 'for'|'against'|'abstain' }].
 * For meeting motions `present` is the list of lots present (in person or proxy).
 */
export function tally(oc, motion, { present = null, today = null } = {}) {
  const lots = oc.lots;
  const n = lots.length;
  const entOf = (id) => Number(lots.find((l) => l.id === id)?.entitlement) || 0;
  const totalEnt = sum(lots, (l) => Number(l.entitlement) || 0);
  const tier = tierOf(oc);
  const votes = (motion.votes || []).filter((v) => lots.some((l) => l.id === v.lotId));
  const warnings = [];
  const via = motion.via || 'meeting';
  // s 7A(2): for a two-lot OC a special resolution is a unanimous resolution.
  const type = tier === 5 && motion.type === 'special' ? 'unanimous' : motion.type;
  if (type !== motion.type) warnings.push('Two-lot OC: a special resolution must be unanimous (s 7A(2)).');

  // s 89B — arrears restrict voting on ordinary resolutions (not tier 5, s 7A).
  let counted = votes;
  const voteDate = motion.decidedAt || today;
  if (type === 'ordinary' && tier !== 5 && voteDate) {
    const restricted = votes.filter((v) => v.vote !== 'abstain' && inArrearsForVote(oc, v.lotId, voteDate));
    if (restricted.length) {
      warnings.push(`${restricted.length} vote(s) excluded: lot owner in arrears (s 89B).`);
      counted = votes.filter((v) => !restricted.includes(v));
    }
  }

  const forV = counted.filter((v) => v.vote === 'for');
  const againstV = counted.filter((v) => v.vote === 'against');
  const forCount = forV.length;
  const againstCount = againstV.length;
  const forEnt = sum(forV, (v) => entOf(v.lotId));
  const base = { forCount, againstCount, abstain: counted.length - forCount - againstCount, forEnt, totalEnt, total: n, warnings, effectiveType: type };
  const interimDate = motion.decidedAt ? addDays(motion.decidedAt, STATUTORY.interimResolutionDays) : null;

  if (type === 'unanimous') {
    const ok = via === 'ballot' ? forEnt === totalEnt && totalEnt > 0 && forCount === n : forCount === n && n > 0;
    return { ...base, result: ok ? 'passed' : 'failed', rule: tier === 5 ? 's 7A(2), s 95 — both lots must vote in favour' : 's 95 — every lot must vote in favour' };
  }

  if (type === 'special') {
    const ok = via === 'ballot'
      ? forEnt >= totalEnt * STATUTORY.specialResolutionShare - EPS
      : forCount >= n * STATUTORY.specialResolutionShare - EPS;
    if (ok) return { ...base, result: 'passed', rule: via === 'ballot' ? 's 96(a) — 75% of total lot entitlement' : 's 96(b) — 75% of total votes of all lots' };
    // s 97(1): at a meeting or by ballot.
    if (forCount >= n * 0.5 - EPS && againstCount <= n * 0.25 + EPS) {
      return { ...base, result: 'interim_special', rule: 's 97(1) — at least 50% of total votes for and no more than 25% against: interim special resolution', effectiveFrom: interimDate };
    }
    // s 97(1A): general meeting with a quorum and no votes against.
    if (via === 'meeting' && present && quorum(oc, present).met && againstCount === 0 && forCount > 0) {
      return { ...base, result: 'interim_special', rule: 's 97(1A) — quorum present and no votes against: interim special resolution', effectiveFrom: interimDate };
    }
    return { ...base, result: 'failed', rule: 's 96 — 75% required' };
  }

  // ordinary
  if (via === 'ballot') {
    const returned = votes.length;
    const q = Math.ceil(n * STATUTORY.quorumShare - EPS);
    if (returned < q) return { ...base, result: 'failed', rule: `s 86(2)(a) — only ${returned} of the ${q} votes needed for a quorum were returned` };
    return { ...base, result: forCount > againstCount ? 'passed' : 'failed', rule: 's 86(2)(a) — majority of votes returned' };
  }
  const q = quorum(oc, present || votes.map((v) => v.lotId));
  const majority = forCount > againstCount;
  if (!q.met) {
    return {
      ...base,
      result: majority ? 'interim' : 'failed',
      rule: 's 78 — no quorum: resolution is interim',
      effectiveFrom: majority ? interimDate : null,
    };
  }
  return { ...base, result: majority ? 'passed' : 'failed', rule: 's 89 — majority of votes cast' };
}

/**
 * Is a decided motion in force on `today`?
 *  - passed: yes
 *  - interim (s 78): from 29 days after, unless a special general meeting was called
 *    in that time — then only if confirmed there, or (if that meeting is not held within
 *    28 days of its notice) at the end of those 28 days (s 78(4)(b)–(c))
 *  - interim_special (s 97): from 29 days after, unless petitioned by > 25% of votes
 */
export function inForce(motion, today) {
  if (!motion) return false;
  if (motion.status === 'passed') return true;
  if ((motion.status === 'interim' || motion.status === 'interim_special') && motion.effectiveFrom) {
    if (motion.petition?.upheld) return false;
    const c = motion.challenged;
    if (c) {
      // s 78(4)(b): only if confirmed at the special general meeting (held within 28 days of
      // its notice); s 78(4)(c): if that meeting is not held in time, at the end of the 28 days.
      if (c.outcome === 'confirmed') return today >= c.decidedAt;
      if (c.outcome === 'not_confirmed') return false;
      return today >= addDays(c.noticeAt, 28);
    }
    return today >= motion.effectiveFrom;
  }
  return false;
}

/** The resolution type the law requires for a special resolution in this OC. */
export function satisfiesType(oc, motion, required) {
  if (!required || required === 'ordinary') return true;
  const t5 = tierOf(oc) === 5;
  if (required === 'unanimous') return motion.type === 'unanimous' || (t5 && motion.type === 'special');
  // special
  if (t5) return motion.type === 'unanimous' || motion.type === 'special';
  return motion.type === 'special' || motion.type === 'unanimous';
}
