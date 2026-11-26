// Quorum and resolution tallies (OC Act Pt 4 Div 4–7).
//
// One vote per lot (s 87). At a meeting, ordinary resolutions pass on a
// majority of votes cast (s 89); without a quorum they are interim (s 78).
// By ballot, ordinary resolutions need a majority of votes returned and at
// least a quorum of returns (s 86). Special resolutions need 75% of the total
// votes (meeting) or 75% of total lot entitlement (ballot/poll) (s 96), with
// the s 97 interim-special fallback. Unanimous = every lot (s 95).

import { STATUTORY } from './law.js';
import { addDays, sum } from './util.js';
import { tierOf } from './model.js';
import { inArrears } from './levies.js';

/** s 77 — returns the quorum test for the set of lots present (in person or proxy). */
export function quorum(oc, presentLotIds) {
  const total = oc.lots.length;
  const present = new Set(presentLotIds);
  const lotsNeeded = Math.ceil(total * STATUTORY.quorumShare - 1e-9);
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
  return {
    quorumLots: Math.ceil(n * STATUTORY.quorumShare - 1e-9),
    specialLots: Math.ceil(n * STATUTORY.specialResolutionShare - 1e-9),
    interimSpecialForLots: Math.ceil(n * 0.5 - 1e-9),
    interimSpecialMaxAgainst: Math.floor(n * 0.25 + 1e-9),
    unanimousLots: n,
  };
}

/**
 * Tally a motion. `motion.votes` = [{ lotId, vote: 'for'|'against'|'abstain' }].
 * For meeting motions `present` is the list of lots present at the meeting.
 */
export function tally(oc, motion, { present = null, today = null } = {}) {
  const lots = oc.lots;
  const n = lots.length;
  const entOf = (id) => Number(lots.find((l) => l.id === id)?.entitlement) || 0;
  const totalEnt = sum(lots, (l) => Number(l.entitlement) || 0);
  const tier = tierOf(oc);
  const votes = (motion.votes || []).filter((v) => lots.some((l) => l.id === v.lotId));
  const warnings = [];

  // s 89B — arrears restrict voting on ordinary resolutions (not tier 5).
  let counted = votes;
  if (motion.type === 'ordinary' && tier !== 5 && today) {
    const restricted = votes.filter((v) => v.vote !== 'abstain' && inArrears(oc, v.lotId, today));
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
  const base = { forCount, againstCount, abstain: counted.length - forCount - againstCount, forEnt, totalEnt, total: n, warnings };
  const via = motion.via || 'meeting';

  if (motion.type === 'unanimous') {
    const ok = via === 'ballot' ? forEnt === totalEnt && totalEnt > 0 : forCount === n && n > 0;
    return { ...base, result: ok ? 'passed' : 'failed', rule: 's 95 — every lot must vote in favour' };
  }

  if (motion.type === 'special') {
    const ok = via === 'ballot'
      ? forEnt >= totalEnt * STATUTORY.specialResolutionShare - 1e-9
      : forCount >= n * STATUTORY.specialResolutionShare - 1e-9;
    if (ok) return { ...base, result: 'passed', rule: via === 'ballot' ? 's 96(a) — 75% of total lot entitlement' : 's 96(b) — 75% of total votes of all lots' };
    if (via === 'meeting' && forCount >= n * 0.5 - 1e-9 && againstCount <= n * 0.25 + 1e-9) {
      return {
        ...base,
        result: 'interim_special',
        rule: 's 97 — ≥50% for and ≤25% against: interim special resolution',
        effectiveFrom: motion.decidedAt ? addDays(motion.decidedAt, STATUTORY.interimResolutionDays) : null,
      };
    }
    return { ...base, result: 'failed', rule: 's 96 — 75% required' };
  }

  // ordinary
  if (via === 'ballot') {
    const returned = forCount + againstCount + base.abstain;
    const q = Math.ceil(n * STATUTORY.quorumShare - 1e-9);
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
      effectiveFrom: majority && motion.decidedAt ? addDays(motion.decidedAt, STATUTORY.interimResolutionDays) : null,
    };
  }
  return { ...base, result: majority ? 'passed' : 'failed', rule: 's 89 — majority of votes cast' };
}

/** Is a decided motion currently in force? (interim resolutions only after 29 days, s 78(4)) */
export function inForce(motion, today) {
  if (motion.status === 'passed') return true;
  if ((motion.status === 'interim' || motion.status === 'interim_special') && motion.effectiveFrom) {
    return today >= motion.effectiveFrom && !motion.challenged;
  }
  return false;
}
