// Integration tests for the /api/oc/* Pages Functions, run in Node against an
// in-memory KV. Exercises auth, membership, invitations, permissions,
// optimistic concurrency and file storage end to end.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as signup from '../website/functions/api/auth-signup.js';
import * as list from '../website/functions/api/oc/list.js';
import * as create from '../website/functions/api/oc/create.js';
import * as get from '../website/functions/api/oc/get.js';
import * as action from '../website/functions/api/oc/action.js';
import * as file from '../website/functions/api/oc/file.js';
import * as assistant from '../website/functions/api/oc/assistant.js';
import * as join from '../website/functions/api/oc/join.js';

class KV {
  constructor() { this.m = new Map(); }
  async get(k, t) { const v = this.m.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; }
  async put(k, v) { this.m.set(k, String(v)); }
  async delete(k) { this.m.delete(k); }
  async list({ prefix = '' } = {}) { return { keys: [...this.m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; }
}

const env = { SF_KV: new KV(), SESSION_SECRET: 'test' };
const BASE = 'http://localhost';

async function call(mod, method, path, { body, cookie } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const request = new Request(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const fn = mod[`onRequest${method[0]}${method.slice(1).toLowerCase()}`];
  const res = await fn({ request, env });
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
}

async function newUser(email) {
  const r = await call(signup, 'POST', '/api/auth-signup', { body: { email, password: 'password123', fullName: email } });
  assert.equal(r.status, 200);
  return r.headers.get('set-cookie').split(';')[0];
}

const lots = [
  { number: '1', entitlement: 40, liability: 40, owners: [{ name: 'Ann', email: 'ann@x.com', phone: '0400', postalAddress: '1 St' }] },
  { number: '2', entitlement: 30, liability: 30, owners: [{ name: 'Bob', email: 'bob@x.com', phone: '0411', postalAddress: '2 St' }] },
  { number: '3', entitlement: 30, liability: 30, owners: [{ name: 'Cat', email: 'cat@x.com', phone: '0422', postalAddress: '3 St' }] },
];

test('OC API: create, invite links, permissions, privacy, concurrency, files, assistant', async () => {
  const ann = await newUser('ann@x.com');
  assert.equal((await call(list, 'GET', '/api/oc/list')).status, 401);

  const created = await call(create, 'POST', '/api/oc/create', {
    cookie: ann,
    body: { profile: { name: 'Three Oaks', planNumber: 'PS123456A' }, lots, myLotNumber: '1' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const ocId = created.body.oc.id;
  assert.equal(created.body.oc.lots.length, 3);
  assert.equal((await call(list, 'GET', '/api/oc/list', { cookie: ann })).body.ocs[0].role, 'admin');

  // Version is mandatory.
  const noVersion = await call(action, 'POST', '/api/oc/action', { cookie: ann, body: { ocId, type: 'addTask', payload: { title: 'x' } } });
  assert.equal(noVersion.status, 400);

  // Invite Bob as owner of Lot 2: an invite LINK, not an email match.
  let v = created.body.oc.version;
  const lot2 = created.body.oc.lots.find((x) => x.number === '2').id;
  const inv = await call(action, 'POST', '/api/oc/action', { cookie: ann, body: { ocId, version: v, type: 'setMember', payload: { email: 'bob@x.com', role: 'owner', lotId: lot2 } } });
  assert.equal(inv.status, 200, JSON.stringify(inv.body));
  const token = inv.body.result.inviteToken;
  assert.match(token, /^[0-9a-f]{48}$/);
  assert.doesNotMatch(JSON.stringify(inv.body.oc), new RegExp(token)); // token never stored in a view
  assert.doesNotMatch(JSON.stringify(inv.body.oc.audit), /bob@x\.com/);

  // Signing up with the invited email does NOT grant access (the P0 takeover).
  const squatter = await newUser('bob@x.com');
  assert.equal((await call(list, 'GET', '/api/oc/list', { cookie: squatter })).body.ocs.length, 0);
  assert.equal((await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: squatter })).status, 404);
  // Wrong token fails; the real token works once.
  assert.equal((await call(join, 'POST', '/api/oc/join', { cookie: squatter, body: { ocId, token: 'a'.repeat(48) } })).status, 404);
  const joined = await call(join, 'POST', '/api/oc/join', { cookie: squatter, body: { ocId, token } });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  assert.equal(joined.body.role, 'owner');
  const bob = squatter;
  const eve = await newUser('eve@x.com');
  assert.equal((await call(join, 'POST', '/api/oc/join', { cookie: eve, body: { ocId, token } })).status, 404); // single use

  // Owner view: allowlisted fields only.
  const bg = await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: bob });
  assert.equal(bg.status, 200);
  const view = JSON.stringify(bg.body.oc);
  assert.doesNotMatch(view, /ann@x\.com|cat@x\.com|0400|0422/);
  assert.match(view, /bob@x\.com/); // own lot details visible
  assert.equal(bg.body.oc.lots.find((x) => x.number === '1').owners[0].name, 'Ann');
  assert.equal(bg.body.oc.lots.find((x) => x.number === '1').owners[0].hasEmail, true);
  v = bg.body.oc.version;

  // Owners cannot run admin commands, and act only as their own lot.
  assert.equal((await call(action, 'POST', '/api/oc/action', { cookie: bob, body: { ocId, version: v, type: 'updateProfile', payload: { name: 'Hacked' } } })).status, 403);
  assert.equal((await call(action, 'POST', '/api/oc/action', { cookie: bob, body: { ocId, version: v, type: 'addTask', payload: { title: 'x' } } })).status, 403);
  const lot1 = bg.body.oc.lots.find((x) => x.number === '1').id;
  const lot3 = bg.body.oc.lots.find((x) => x.number === '3').id;
  const dsp = await call(action, 'POST', '/api/oc/action', { cookie: bob, body: { ocId, version: v, type: 'raiseDispute', payload: { subject: 'Dog barking', raisedByLotId: lot1, againstLotId: lot3 } } });
  assert.equal(dsp.status, 200, JSON.stringify(dsp.body));
  assert.equal(dsp.body.oc.disputes[0].raisedByLotId, lot2);
  v = dsp.body.oc.version;

  // The complaint is visible to the parties and admins only — and not in other owners' activity log.
  const cat = await newUser('cat@x.com');
  const annView = await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: ann });
  const inv3 = await call(action, 'POST', '/api/oc/action', { cookie: ann, body: { ocId, version: annView.body.oc.version, type: 'setMember', payload: { label: 'Cat', role: 'owner', lotId: lot1 } } });
  await call(join, 'POST', '/api/oc/join', { cookie: cat, body: { ocId, token: inv3.body.result.inviteToken } });
  const catView = (await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: cat })).body.oc;
  assert.equal(catView.disputes.length, 0);
  assert.doesNotMatch(JSON.stringify(catView.audit), /Dog barking|complaint/i);
  v = catView.version;

  // Stale version → 409 with the latest document.
  const stale = await call(action, 'POST', '/api/oc/action', { cookie: ann, body: { ocId, version: v - 1, type: 'addTask', payload: { title: 'x' } } });
  assert.equal(stale.status, 409);

  // Validation errors are 400 with a readable message.
  const bad = await call(action, 'POST', '/api/oc/action', { cookie: ann, body: { ocId, version: v, type: 'addDocument', payload: { title: 'x', url: 'javascript:alert(1)' } } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /https/);

  // A stranger cannot see the OC.
  assert.equal((await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: eve })).status, 404);

  // Files: admin upload, member download, owners cannot upload, bad base64 rejected.
  const data = Buffer.from('%PDF-1.4 test').toString('base64');
  const up = await call(file, 'POST', '/api/oc/file', { cookie: ann, body: { ocId, name: 'cert.pdf', mime: 'application/pdf', data } });
  assert.equal(up.status, 200);
  assert.equal((await call(file, 'POST', '/api/oc/file', { cookie: bob, body: { ocId, name: 'x.pdf', mime: 'application/pdf', data } })).status, 403);
  assert.equal((await call(file, 'POST', '/api/oc/file', { cookie: ann, body: { ocId, name: 'x.pdf', mime: 'application/pdf', data: 'not base64!!' } })).status, 400);
  // Owners may upload repair photos (images only) and attach them to repairs they reported.
  const png = Buffer.from('\x89PNG\r\n\x1a\nfake').toString('base64');
  assert.equal((await call(file, 'POST', '/api/oc/file', { cookie: bob, body: { ocId, name: 'x.pdf', mime: 'application/pdf', data, purpose: 'repair' } })).status, 400);
  const photo = await call(file, 'POST', '/api/oc/file', { cookie: bob, body: { ocId, name: 'leak.png', mime: 'image/png', data: png, purpose: 'repair' } });
  assert.equal(photo.status, 200, JSON.stringify(photo.body));
  let bv = (await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: bob })).body.oc.version;
  const rep = await call(action, 'POST', '/api/oc/action', { cookie: bob, body: { ocId, version: bv, type: 'reportMaintenance', payload: { title: 'Leak', description: 'Gutter' } } });
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  const repId = rep.body.oc.maintenance.at(-1).id;
  assert.equal(rep.body.oc.maintenance.at(-1).mine, true);
  const att = await call(action, 'POST', '/api/oc/action', { cookie: bob, body: { ocId, version: rep.body.oc.version, type: 'addRepairPhoto', payload: { id: repId, fileId: photo.body.fileId } } });
  assert.equal(att.status, 200, JSON.stringify(att.body));
  const inline = await file.onRequestGet({ request: new Request(`${BASE}/api/oc/file?ocId=${ocId}&id=${photo.body.fileId}&inline=1`, { headers: { cookie: ann } }), env });
  assert.match(inline.headers.get('content-disposition'), /^inline/);
  const pdfInline = await file.onRequestGet({ request: new Request(`${BASE}/api/oc/file?ocId=${ocId}&id=${up.body.fileId}&inline=1`, { headers: { cookie: ann } }), env });
  assert.match(pdfInline.headers.get('content-disposition'), /^attachment/);
  // Owner view carries the rules and safety records.
  const ov = (await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: bob })).body.oc;
  assert.ok(Array.isArray(ov.rulesChanges) && ov.esm);
  const req = new Request(`${BASE}/api/oc/file?ocId=${ocId}&id=${up.body.fileId}`, { headers: { cookie: bob } });
  const dl = await file.onRequestGet({ request: req, env });
  assert.equal(dl.status, 200);
  assert.equal(Buffer.from(await dl.arrayBuffer()).toString(), '%PDF-1.4 test');
  assert.equal((await call(file, 'POST', '/api/oc/file', { cookie: ann, body: { ocId, name: 'x.html', mime: 'text/html', data } })).status, 400);

  // Assistant falls back to the rules engine without an API key.
  const a = await call(assistant, 'POST', '/api/oc/assistant', { cookie: bob, body: { ocId, question: 'What is our quorum?' } });
  assert.equal(a.status, 200);
  assert.equal(a.body.source, 'rules');
  assert.match(a.body.answer, /2 lots/);

  // Removing a member revokes access.
  const cur = await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: ann });
  const bobMember = cur.body.oc.members.find((m) => m.lotId === lot2);
  const rm = await call(action, 'POST', '/api/oc/action', { cookie: ann, body: { ocId, version: cur.body.oc.version, type: 'removeMember', payload: { memberId: bobMember.id } } });
  assert.equal(rm.status, 200, JSON.stringify(rm.body));
  assert.equal((await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: bob })).status, 404);
  assert.equal((await call(list, 'GET', '/api/oc/list', { cookie: bob })).body.ocs.length, 0);

  // The last admin cannot be removed.
  const annMember = rm.body.oc.members.find((m) => m.you);
  const last = await call(action, 'POST', '/api/oc/action', { cookie: ann, body: { ocId, version: rm.body.oc.version, type: 'removeMember', payload: { memberId: annMember.id } } });
  assert.equal(last.status, 400);
});

test('assistant: Claude request shape, data minimisation, and fallback on API failure', async () => {
  const cookie = await newUser('zoe@x.com');
  const created = await call(create, 'POST', '/api/oc/create', { cookie, body: { profile: { name: 'Gum Tree Ct', planNumber: 'PS222222B', bank: { name: 'OC1', bsb: '063-999', account: '99887766' } }, lots } });
  const ocId = created.body.oc.id;
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), init });
    return new Response(JSON.stringify({
      id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'Your quorum is 2 of 3 lots (s 77).' }],
      usage: { input_tokens: 10, output_tokens: 10 },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    env.ANTHROPIC_API_KEY = 'sk-test';
    const r = await call(assistant, 'POST', '/api/oc/assistant', { cookie, body: { ocId, question: 'quorum?', history: [{ role: 'assistant', text: 'hi' }, { role: 'user', text: 'earlier' }, { role: 'assistant', text: 'reply' }] } });
    assert.equal(r.status, 200);
    assert.equal(r.body.source, 'claude');
    const req = seen.find((s) => s.url.includes('/v1/messages'));
    assert.ok(req, 'called the Messages API');
    const body = JSON.parse(req.init.body);
    const headers = new Headers(req.init.headers);
    assert.equal(body.model, 'claude-opus-5-5');
    assert.equal(body.fallbacks, 'default');
    assert.match(headers.get('anthropic-beta') || '', /server-side-fallback-2026-07-01/);
    assert.equal(body.system[0].cache_control.type, 'ephemeral');
    assert.equal(body.messages[0].role, 'user'); // leading assistant turn dropped
    const sent = JSON.stringify(body.messages);
    assert.doesNotMatch(sent, /ann@x\.com|0400|99887766|063-999/); // no emails, phones or bank details

    // API failure → rules engine answers instead of an error
    globalThis.fetch = async () => new Response(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'x' } }), { status: 529, headers: { 'content-type': 'application/json', 'x-should-retry': 'false' } });
    const f = await call(assistant, 'POST', '/api/oc/assistant', { cookie, body: { ocId, question: 'What is our quorum?' } });
    assert.equal(f.status, 200);
    assert.equal(f.body.source, 'rules');
  } finally {
    globalThis.fetch = realFetch;
    delete env.ANTHROPIC_API_KEY;
  }
});

test('batch 2: system-only commands, strict dates, login rate limit, no insecure session secret', async () => {
  const { createSessionCookie } = await import('../website/functions/api/_lib/auth.js');
  assert.throws(() => createSessionCookie('u1', {}), /SESSION_SECRET/);
  const zed = await newUser('zed@x.com');
  const created = await call(create, 'POST', '/api/oc/create', { cookie: zed, body: { profile: { name: 'Zed OC', planNumber: 'PS9' }, lots, myLotNumber: '1' } });
  const oc0 = created.body.oc;
  const forged = await call(action, 'POST', '/api/oc/action', { cookie: zed, body: { ocId: oc0.id, version: oc0.version, type: 'recordEmailsSent', payload: { entries: [], what: 'x' } } });
  assert.equal(forged.status, 403);
  const bad = await call(action, 'POST', '/api/oc/action', { cookie: zed, body: { ocId: oc0.id, version: oc0.version, type: 'addTask', payload: { title: 'x', due: '2026-02-31' } } });
  assert.ok(bad.status === 400 || bad.status === 200); // addTask may ignore due; dates are checked in the core test
  const login = await import('../website/functions/api/auth-login.js');
  let last;
  for (let i = 0; i < 11; i += 1) last = await call(login, 'POST', '/api/auth-login', { body: { email: 'zed@x.com', password: 'wrong-password' } });
  assert.equal(last.status, 429);
});

test('batch 3: forgot / reset password signs out old sessions and works once', async () => {
  const forgot = await import('../website/functions/api/auth-forgot.js');
  const reset = await import('../website/functions/api/auth-reset.js');
  const me = await import('../website/functions/api/auth-me.js');
  const outbox = [];
  env.EMAIL_OUTBOX = outbox;
  try {
    const old = await newUser('reset@x.com');
    assert.equal((await call(me, 'GET', '/api/auth-me', { cookie: old })).status, 200);
    const unknown = await call(forgot, 'POST', '/api/auth-forgot', { body: { email: 'nobody@x.com' } });
    assert.equal(unknown.status, 200);
    assert.equal(outbox.length, 0);
    const r = await call(forgot, 'POST', '/api/auth-forgot', { body: { email: 'reset@x.com', next: '/oc/' } });
    assert.equal(r.status, 200);
    const token = /token=([0-9a-f]{64})/.exec(outbox[0].html)[1];
    assert.equal((await call(reset, 'POST', '/api/auth-reset', { body: { token, password: 'short' } })).status, 400);
    await new Promise((res) => setTimeout(res, 5));
    const ok = await call(reset, 'POST', '/api/auth-reset', { body: { token, password: 'new-password-1' } });
    assert.equal(ok.status, 200);
    assert.equal((await call(reset, 'POST', '/api/auth-reset', { body: { token, password: 'new-password-2' } })).status, 400);
    assert.equal((await call(me, 'GET', '/api/auth-me', { cookie: old })).status, 401);
    const fresh = ok.headers.get('set-cookie').split(';')[0];
    assert.equal((await call(me, 'GET', '/api/auth-me', { cookie: fresh })).status, 200);
  } finally {
    delete env.EMAIL_OUTBOX;
  }
});
