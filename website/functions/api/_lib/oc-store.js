// Storage + access control for self-managed OC portal data (Cloudflare KV).
//
// Keys (same SF_KV namespace as accounts, prefixed):
//   oc:<ocId>              the OC document (JSON, versioned)
//   userocs:<userId>       [ocId]   — OCs a signed-in user belongs to
//   ocfile:<ocId>:<fileId> { name, mime, size, data (base64) }
//   rl:<bucket>            soft rate-limit counters
//
// Access is bound to the signed-in *user id*. An email address never grants
// access by itself (sign-up does not verify email ownership): a person joins
// an OC only by accepting a single-use invite link issued by an administrator.
//
// Two storage modes:
//  * KV only (default). KV is eventually consistent and has no compare-and-set:
//    writes check the version the client last saw and the version stored just
//    before writing, which narrows but cannot close the race between two writers.
//  * Durable Object (when the OC_DO binding exists — worker-oc-store/). Each OC
//    lives in its own Durable Object and every save is an atomic
//    compare-and-set on the version. KV keeps a mirror for listing and backup.

import { timingSafeEqual } from 'node:crypto';
import { requireUser, json } from './auth.js';
import { applyCommand, emptyOc, normalizeOc, OcError, todayIso, lotLabel, SYSTEM_COMMANDS } from '../../../../oc-core/src/index.js';

const K_OC = 'oc:';
const K_USEROCS = 'userocs:';
const K_FILE = 'ocfile:';
export const MAX_DOC_BYTES = 4 * 1024 * 1024;

function kv(env) {
  if (!env || !env.SF_KV) throw new Error('KV binding SF_KV is missing');
  return env.SF_KV;
}

const validId = (id) => typeof id === 'string' && /^[\w-]{3,64}$/.test(id);
const stub = (env, id) => env.OC_DO.get(env.OC_DO.idFromName(id));

export const getOc = async (env, id) => {
  if (!validId(id)) return null;
  let oc = null;
  if (env?.OC_DO) {
    const res = await stub(env, id).fetch('https://oc/doc');
    if (!res.ok) throw new Error(`OC store read failed (${res.status})`);
    oc = await res.json();
  }
  // Not yet in the Durable Object (or no DO): read the KV copy.
  if (!oc) oc = await kv(env).get(K_OC + id, 'json');
  return oc ? normalizeOc(oc) : null;
};

function serialise(oc) {
  const body = JSON.stringify(oc);
  if (body.length > MAX_DOC_BYTES) throw new OcError('This owners corporation has too much data to save. Remove old documents or contact support.', 'too_large', 413);
  return body;
}

/** Unconditional write (new OCs only). */
export async function putOc(env, oc) {
  const body = serialise(oc);
  if (env?.OC_DO) {
    const res = await stub(env, oc.id).fetch('https://oc/cas', { method: 'POST', body: JSON.stringify({ expected: null, doc: body }) });
    if (!res.ok) throw new Error(`OC store write failed (${res.status})`);
  }
  await kv(env).put(K_OC + oc.id, body);
}

/**
 * Save `next` only if the stored document is still at `expectedVersion`.
 * Returns true when saved, false on a conflict (someone else saved first).
 */
export async function saveOcIfUnchanged(env, next, expectedVersion) {
  const body = serialise(next);
  if (env?.OC_DO) {
    const res = await stub(env, next.id).fetch('https://oc/cas', { method: 'POST', body: JSON.stringify({ expected: expectedVersion, doc: body }) });
    if (res.status === 409) return false;
    if (!res.ok) throw new Error(`OC store write failed (${res.status})`);
    try { await kv(env).put(K_OC + next.id, body); } catch (err) { console.error('KV mirror write failed', err); }
    return true;
  }
  const latest = await getOc(env, next.id);
  if (!latest || latest.version !== expectedVersion) return false;
  await kv(env).put(K_OC + next.id, body);
  return true;
}

async function getList(env, key) {
  return (await kv(env).get(key, 'json')) || [];
}
async function addToList(env, key, value) {
  const list = await getList(env, key);
  if (!list.includes(value)) {
    list.push(value);
    await kv(env).put(key, JSON.stringify(list.slice(-200)));
  }
}
async function removeFromList(env, key, value) {
  const list = (await getList(env, key)).filter((x) => x !== value);
  if (list.length) await kv(env).put(key, JSON.stringify(list));
  else await kv(env).delete(key);
}

export function errorResponse(err) {
  if (err instanceof OcError || err?.name === 'OcError') {
    return json({ error: err.message, code: err.code }, err.status || 400);
  }
  console.error(err);
  return json({ error: 'Something went wrong. Please try again.' }, 500);
}

/**
 * Soft rate limit (per bucket per window). KV counters are approximate and a
 * failed counter write never blocks the request — this is abuse damping, not
 * an exact quota.
 */
export async function rateLimit(env, bucket, max, windowSeconds, { cheap = false } = {}) {
  const slot = Math.floor(Date.now() / 1000 / windowSeconds);
  // High-volume buckets (every portal action) count in the edge cache instead of KV, so
  // normal use does not spend the KV daily write allowance. Per-location and approximate.
  const cache = cheap && typeof caches !== 'undefined' && caches.default;
  if (cache) {
    try {
      const url = `https://rl.internal/${encodeURIComponent(bucket)}/${slot}`;
      const hit = await cache.match(url);
      const n = hit ? Number(await hit.text()) || 0 : 0;
      if (n >= max) return json({ error: 'Too many requests — please wait a little and try again.', code: 'rate_limited' }, 429, { 'Retry-After': String(windowSeconds) });
      await cache.put(url, new Response(String(n + 1), { headers: { 'Cache-Control': `max-age=${windowSeconds * 2}` } }));
      return null;
    } catch { /* fall through to KV */ }
  }
  const key = `rl:${bucket}:${slot}`;
  let n = 0;
  try { n = Number(await kv(env).get(key)) || 0; } catch { return null; }
  if (n >= max) return json({ error: 'Too many requests — please wait a little and try again.', code: 'rate_limited' }, 429, { 'Retry-After': String(windowSeconds) });
  try { await kv(env).put(key, String(n + 1), { expirationTtl: Math.max(60, windowSeconds * 2) }); } catch { /* ignore */ }
  return null;
}

/** Resolve the signed-in user's membership of an OC (by user id only). */
export async function requireMember(request, env, ocId, { adminOnly = false } = {}) {
  const user = await requireUser(request, env);
  if (!user) return { response: json({ error: 'Not signed in' }, 401) };
  if (!ocId) return { response: json({ error: 'ocId is required' }, 400) };
  const oc = await getOc(env, ocId);
  const member = oc && oc.members.find((m) => m.userId && m.userId === user.id);
  if (!oc || !member) return { response: json({ error: 'Owners corporation not found' }, 404) };
  if (adminOnly && member.role !== 'admin') return { response: json({ error: 'Administrators only' }, 403) };
  return { user, oc, member };
}

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && o[k] !== undefined).map((k) => [k, o[k]]));

function publicMember(m, viewer) {
  return {
    id: m.id,
    label: viewer.role === 'admin' || m.userId === viewer.userId ? m.label || '' : '',
    role: m.role,
    lotId: m.lotId,
    joined: Boolean(m.userId),
    you: m.userId === viewer.userId,
    invitedAt: viewer.role === 'admin' ? m.invitedAt : undefined,
    inviteExpires: viewer.role === 'admin' && !m.userId ? m.inviteExpires : undefined,
  };
}

/**
 * What a member may see. Administrators see everything except invite secrets.
 * Owners get an explicit allowlist: OC records are open to lot owners (s 146),
 * but other owners' contact details, previous owners, who-did-what, other
 * people's complaints and portal secrets are not.
 */
export function viewFor(oc, member) {
  const viewer = { role: member.role, userId: member.userId, lotId: member.lotId };
  if (member.role === 'admin') {
    const v = JSON.parse(JSON.stringify(oc));
    v.members = oc.members.map((m) => publicMember(m, viewer));
    return v;
  }
  const own = (lotId) => lotId && lotId === member.lotId;
  return {
    schema: oc.schema,
    id: oc.id,
    version: oc.version,
    createdAt: oc.createdAt,
    updatedAt: oc.updatedAt,
    restricted: true,
    profile: pick(oc.profile, ['name', 'planNumber', 'ocNumber', 'address', 'abn', 'gstRegistered', 'registeredDate', 'servicesOnly', 'hasCommonProperty', 'hasCommonPropertyBuildings', 'multiLevel', 'singleDwellings', 'insuranceArrangements', 'rules', 'rulesRecordedDate', 'bank', 'contactEmail', 'contactName', 'contactPhone']),
    settings: oc.settings,
    lots: oc.lots.map((l) => (own(l.id)
      ? { ...l }
      : {
        id: l.id, number: l.number, unit: l.unit, entitlement: l.entitlement, liability: l.liability, occupiable: l.occupiable,
        occupancy: l.occupancy, noticeDelivery: l.noticeDelivery,
        owners: (l.owners || []).map((o) => ({ name: o.name, postalAddress: o.postalAddress, hasEmail: Boolean(o.email) })),
      })),
    officeHolders: oc.officeHolders,
    members: oc.members.map((m) => publicMember(m, viewer)),
    budgets: oc.budgets,
    levies: oc.levies.map((l) => ({ ...l, payments: (l.payments || []).map((p) => (own(l.lotId) ? p : pick(p, ['id', 'date', 'amountCents']))) })),
    transactions: oc.transactions.map((t) => pick(t, ['id', 'date', 'type', 'fund', 'category', 'payee', 'description', 'amountCents', 'gstCents', 'invoiceNo', 'approval', 'resolutionId', 'levyId', 'certificateId'])),
    meetings: oc.meetings.map((m) => ({ ...m, attendance: (m.attendance || []).map((a) => pick(a, ['lotId', 'mode', 'proxyName'])) })),
    motions: oc.motions.map((m) => ({ ...m, votes: (m.votes || []).map((v) => pick(v, ['lotId', 'vote', 'at'])), petition: m.petition ? { upheld: m.petition.upheld, receivedAt: m.petition.receivedAt } : undefined })),
    proxies: (oc.proxies || []).filter((p) => own(p.lotId)),
    insurance: oc.insurance,
    valuations: oc.valuations,
    maintenance: oc.maintenance.map((w) => { const { reportedBy, ...rest } = w; return { ...rest, mine: reportedBy === member.userId }; }),
    contracts: oc.contracts,
    ordersNotices: oc.ordersNotices,
    credits: (oc.credits || []).filter((c) => own(c.lotId)),
    approvals: (oc.approvals || []).map((x) => { const { requestedBy, ...rest } = x; return { ...rest, mine: requestedBy === member.userId }; }),
    assignments: oc.assignments || {},
    delegations: oc.delegations || [],
    rulesChanges: oc.rulesChanges || [],
    esm: oc.esm,
    disputes: oc.disputes.filter((d) => own(d.raisedByLotId) || own(d.againstLotId)).map((d) => { const { raisedBy, ...rest } = d; return rest; }),
    certificates: oc.certificates.map((c) => (own(c.lotId) ? { ...c } : pick(c, ['id', 'lotId', 'requestedAt', 'turnaround', 'additional', 'feeCents', 'feePaidAt', 'issuedAt']))),
    documents: oc.documents.map((d) => { const { uploadedBy, ...rest } = d; return rest; }),
    tasks: [],
    completions: Object.fromEntries(Object.entries(oc.completions || {}).map(([k, c]) => [k, pick(c, ['at', 'note'])])),
    audit: oc.audit.filter((a) => !a.private).map((a) => ({ at: a.at, type: a.type, summary: a.summary, by: '' })),
  };
}

/** List a user's OCs. */
export async function listForUser(env, user) {
  const ids = await getList(env, K_USEROCS + user.id);
  const out = [];
  for (const id of ids) {
    const oc = await getOc(env, id);
    const m = oc && oc.members.find((x) => x.userId === user.id);
    if (!m) continue;
    out.push({ id: oc.id, name: oc.profile.name, planNumber: oc.profile.planNumber, lots: oc.lots.length, role: m.role, lotId: m.lotId });
  }
  return out;
}

export async function createOc(env, user, { profile = {}, settings = {}, lots = [], myLotNumber = null } = {}) {
  const mine = await getList(env, K_USEROCS + user.id);
  if (mine.length >= 20) throw new OcError('You already belong to 20 owners corporations', 'limit');
  let oc = emptyOc();
  oc.members.push({ id: `mem_${user.id.slice(0, 12)}`, label: user.fullName || 'Creator', userId: user.id, role: 'admin', lotId: null, invitedAt: todayIso(), joinedAt: todayIso() });
  const ctx = { actor: { userId: user.id }, role: 'admin' };
  oc = applyCommand(oc, { type: 'updateProfile', payload: profile }, ctx).oc;
  if (Object.keys(settings).length) oc = applyCommand(oc, { type: 'updateSettings', payload: settings }, ctx).oc;
  for (const lot of (Array.isArray(lots) ? lots : []).slice(0, 20)) oc = applyCommand(oc, { type: 'upsertLot', payload: lot }, ctx).oc;
  if (myLotNumber) {
    const lot = oc.lots.find((l) => l.number === String(myLotNumber));
    if (lot) oc.members[0].lotId = lot.id;
  }
  await putOc(env, oc);
  await addToList(env, K_USEROCS + user.id, oc.id);
  return oc;
}

function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/** Accept an invite link: bind the member to this user. Single use, expires after 14 days. */
export async function joinOc(env, user, ocId, token) {
  const oc = await getOc(env, ocId);
  if (!oc) throw new OcError('This invitation link is not valid', 'invalid_invite', 404);
  if (oc.members.some((m) => m.userId === user.id)) return { oc, alreadyMember: true };
  const m = oc.members.find((x) => !x.userId && x.inviteToken && sameToken(x.inviteToken, String(token || '')));
  if (!m) throw new OcError('This invitation link is not valid or has already been used. Ask your secretary for a new one.', 'invalid_invite', 404);
  if (m.inviteExpires && m.inviteExpires < todayIso()) throw new OcError('This invitation has expired. Ask your secretary for a new link.', 'invite_expired', 410);
  m.userId = user.id;
  m.joinedAt = todayIso();
  delete m.inviteToken;
  delete m.inviteExpires;
  oc.version += 1;
  oc.updatedAt = new Date().toISOString();
  oc.audit.push({ at: oc.updatedAt, by: user.id, type: 'joined', summary: `${m.role === 'admin' ? 'An administrator' : 'An owner'} joined the portal${m.lotId ? ` (${lotLabel(oc, m.lotId)})` : ''}` });
  if (!(await saveOcIfUnchanged(env, oc, oc.version - 1))) {
    throw new OcError('The OC was being changed at the same moment — please open the invitation link again.', 'conflict', 409);
  }
  await addToList(env, K_USEROCS + user.id, oc.id);
  return { oc, member: m };
}

/** Apply a command with optimistic concurrency and keep the indexes in sync. */
export async function runAction(env, { user, oc, member }, { type, payload, version }) {
  if (version === undefined || version === null || !Number.isInteger(Number(version))) {
    throw new OcError('The request is missing the version you last saw. Refresh the page and try again.', 'version_required');
  }
  if (SYSTEM_COMMANDS.has(type)) throw new OcError('That action can only be recorded by the portal itself.', 'forbidden', 403);
  if (Number(version) !== oc.version) return { conflict: true, oc };
  const ctx = { actor: { userId: user.id, name: user.fullName }, role: member.role, lotId: member.lotId };
  const { oc: next, result } = applyCommand(oc, { type, payload }, ctx);

  if (!(await saveOcIfUnchanged(env, next, oc.version))) {
    return { conflict: true, oc: (await getOc(env, oc.id)) || oc };
  }

  if (result.removed?.userId) await removeFromList(env, K_USEROCS + result.removed.userId, oc.id);
  for (const uid of result.removedUserIds || []) await removeFromList(env, K_USEROCS + uid, oc.id);
  if (result.fileId) await kv(env).delete(`${K_FILE}${oc.id}:${result.fileId}`);
  return { oc: next, result };
}

// ------------------------------------------------------------------ files

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_FILES_PER_OC = 400;

export async function putFile(env, ocId, fileId, file) {
  await kv(env).put(`${K_FILE}${ocId}:${fileId}`, JSON.stringify(file));
}
export const getFile = (env, ocId, fileId) => (typeof fileId === 'string' && /^file_\w+$/.test(fileId) ? kv(env).get(`${K_FILE}${ocId}:${fileId}`, 'json') : null);
