// Storage + access control for self-managed OC portal data (Cloudflare KV).
//
// Keys (same SF_KV namespace as accounts, prefixed):
//   oc:<ocId>              the OC document (JSON, versioned)
//   userocs:<userId>       [ocId]   — OCs a signed-in user belongs to
//   ocinvite:<email>       [ocId]   — pending invitations, claimed on next sign-in
//   ocfile:<ocId>:<fileId> { name, mime, size, data (base64) }
//
// KV has no transactions. Each OC write checks the version the client last
// saw (optimistic concurrency) and re-reads after writing ("every write is
// read back"). For a 2–9 lot OC with a handful of editors this is ample.

import { requireUser, json } from './auth.js';
import { applyCommand, emptyOc, OcError, todayIso } from '../../../../oc-core/src/index.js';

const K_OC = 'oc:';
const K_USEROCS = 'userocs:';
const K_INVITE = 'ocinvite:';
const K_FILE = 'ocfile:';

function kv(env) {
  if (!env || !env.SF_KV) throw new Error('KV binding SF_KV is missing');
  return env.SF_KV;
}

export const getOc = (env, id) => kv(env).get(K_OC + id, 'json');
export const putOc = (env, oc) => kv(env).put(K_OC + oc.id, JSON.stringify(oc));

async function getList(env, key) {
  return (await kv(env).get(key, 'json')) || [];
}
async function addToList(env, key, value) {
  const list = await getList(env, key);
  if (!list.includes(value)) {
    list.push(value);
    await kv(env).put(key, JSON.stringify(list));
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

/** Resolve the signed-in user's membership of an OC. Returns { user, oc, member } or a Response. */
export async function requireMember(request, env, ocId, { adminOnly = false } = {}) {
  const user = await requireUser(request, env);
  if (!user) return { response: json({ error: 'Not signed in' }, 401) };
  if (!ocId) return { response: json({ error: 'ocId is required' }, 400) };
  const oc = await getOc(env, ocId);
  const member = oc && oc.members.find((m) => m.userId === user.id || m.email === user.email);
  if (!oc || !member) return { response: json({ error: 'Owners corporation not found' }, 404) };
  if (adminOnly && member.role !== 'admin') return { response: json({ error: 'Administrators only' }, 403) };
  return { user, oc, member };
}

/** What a member may see. OC records are open to lot owners (s 146), but other
 *  owners' phone numbers and emails are only shown to administrators. */
export function viewFor(oc, member) {
  if (member.role === 'admin') return oc;
  const v = JSON.parse(JSON.stringify(oc));
  for (const lot of v.lots) {
    if (lot.id === member.lotId) continue;
    lot.owners = lot.owners.map((o) => ({ name: o.name, postalAddress: o.postalAddress }));
    if (lot.agent) lot.agent = { name: lot.agent.name };
  }
  v.members = v.members.map((m) => ({ email: m.email === member.email ? m.email : '', role: m.role, lotId: m.lotId, joined: Boolean(m.joinedAt) }));
  v.profile.bank = { ...v.profile.bank }; // bank details are on every fee notice anyway
  return v;
}

/** List a user's OCs, claiming any pending invitations for their email. */
export async function listForUser(env, user) {
  const invites = await getList(env, K_INVITE + user.email);
  for (const ocId of invites) {
    const oc = await getOc(env, ocId);
    const m = oc && oc.members.find((x) => x.email === user.email);
    if (m) {
      if (!m.userId) {
        m.userId = user.id;
        m.joinedAt = todayIso();
        oc.version += 1;
        await putOc(env, oc);
      }
      await addToList(env, K_USEROCS + user.id, ocId);
    }
  }
  if (invites.length) await kv(env).delete(K_INVITE + user.email);

  const ids = await getList(env, K_USEROCS + user.id);
  const out = [];
  for (const id of ids) {
    const oc = await getOc(env, id);
    const m = oc && oc.members.find((x) => x.userId === user.id || x.email === user.email);
    if (!m) continue;
    out.push({ id: oc.id, name: oc.profile.name, planNumber: oc.profile.planNumber, lots: oc.lots.length, role: m.role, lotId: m.lotId });
  }
  return out;
}

export async function createOc(env, user, { profile = {}, settings = {}, lots = [], myLotNumber = null } = {}) {
  let oc = emptyOc();
  oc.members.push({ email: user.email, userId: user.id, role: 'admin', lotId: null, invitedAt: todayIso(), joinedAt: todayIso() });
  const ctx = { actor: { email: user.email, userId: user.id }, role: 'admin' };
  oc = applyCommand(oc, { type: 'updateProfile', payload: profile }, ctx).oc;
  if (Object.keys(settings).length) oc = applyCommand(oc, { type: 'updateSettings', payload: settings }, ctx).oc;
  for (const lot of lots.slice(0, 20)) oc = applyCommand(oc, { type: 'upsertLot', payload: lot }, ctx).oc;
  if (myLotNumber) {
    const lot = oc.lots.find((l) => l.number === String(myLotNumber));
    if (lot) oc.members[0].lotId = lot.id;
  }
  await putOc(env, oc);
  await addToList(env, K_USEROCS + user.id, oc.id);
  return oc;
}

/** Apply a command with optimistic concurrency and keep the indexes in sync. */
export async function runAction(env, { user, oc, member }, { type, payload, version }) {
  if (version !== undefined && version !== null && Number(version) !== oc.version) {
    return { conflict: true, oc };
  }
  const ctx = { actor: { email: user.email, userId: user.id, name: user.fullName }, role: member.role, lotId: member.lotId };
  const { oc: next, result } = applyCommand(oc, { type, payload }, ctx);

  // Re-check the stored version immediately before writing (narrow the race window).
  const latest = await getOc(env, oc.id);
  if (latest.version !== oc.version) return { conflict: true, oc: latest };
  await putOc(env, next);

  if (result.invited) {
    // Existing account? attach directly; otherwise leave an invite to claim at sign-in.
    const existingUserId = await kv(env).get('email:' + result.invited);
    if (existingUserId) await addToList(env, K_USEROCS + existingUserId, oc.id);
    else await addToList(env, K_INVITE + result.invited, oc.id);
  }
  if (result.removed) {
    if (result.removed.userId) await removeFromList(env, K_USEROCS + result.removed.userId, oc.id);
    await removeFromList(env, K_INVITE + result.removed.email, oc.id);
  }
  if (result.fileId) await kv(env).delete(`${K_FILE}${oc.id}:${result.fileId}`);

  const saved = await getOc(env, oc.id);
  if (!saved || saved.version !== next.version) {
    return { error: 'The change could not be verified after saving. Please refresh.' };
  }
  return { oc: saved, result };
}

// ------------------------------------------------------------------ files

export const MAX_FILE_BYTES = 5 * 1024 * 1024;

export async function putFile(env, ocId, fileId, file) {
  await kv(env).put(`${K_FILE}${ocId}:${fileId}`, JSON.stringify(file));
}
export const getFile = (env, ocId, fileId) => kv(env).get(`${K_FILE}${ocId}:${fileId}`, 'json');
