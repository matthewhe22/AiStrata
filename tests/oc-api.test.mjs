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

class KV {
  constructor() { this.m = new Map(); }
  async get(k, t) { const v = this.m.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; }
  async put(k, v) { this.m.set(k, String(v)); }
  async delete(k) { this.m.delete(k); }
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

test('OC API: create, invite, permissions, concurrency, files, assistant', async () => {
  const ann = await newUser('ann@x.com');
  assert.equal((await call(list, 'GET', '/api/oc/list')).status, 401);

  const created = await call(create, 'POST', '/api/oc/create', {
    cookie: ann,
    body: { profile: { name: 'Three Oaks', planNumber: 'PS123456A' }, lots, myLotNumber: '1' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const ocId = created.body.oc.id;
  assert.equal(created.body.oc.lots.length, 3);

  const l = await call(list, 'GET', '/api/oc/list', { cookie: ann });
  assert.equal(l.body.ocs.length, 1);
  assert.equal(l.body.ocs[0].role, 'admin');

  // Invite Bob before he has an account; he claims it on first list.
  let v = created.body.oc.version;
  const lot2 = created.body.oc.lots.find((x) => x.number === '2').id;
  const inv = await call(action, 'POST', '/api/oc/action', { cookie: ann, body: { ocId, version: v, type: 'setMember', payload: { email: 'bob@x.com', role: 'owner', lotId: lot2 } } });
  assert.equal(inv.status, 200, JSON.stringify(inv.body));
  v = inv.body.oc.version;

  const bob = await newUser('bob@x.com');
  const bl = await call(list, 'GET', '/api/oc/list', { cookie: bob });
  assert.equal(bl.body.ocs.length, 1);
  assert.equal(bl.body.ocs[0].role, 'owner');

  // Owner view hides other owners' contact details (admins see them).
  const bg = await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: bob });
  assert.equal(bg.status, 200);
  const annLot = bg.body.oc.lots.find((x) => x.number === '1');
  assert.equal(annLot.owners[0].email, undefined);
  assert.equal(annLot.owners[0].name, 'Ann');
  assert.equal(bg.body.oc.lots.find((x) => x.number === '2').owners[0].email, 'bob@x.com');
  v = bg.body.oc.version;

  // Owners cannot run admin commands.
  const forbidden = await call(action, 'POST', '/api/oc/action', { cookie: bob, body: { ocId, version: v, type: 'updateProfile', payload: { name: 'Hacked' } } });
  assert.equal(forbidden.status, 403);

  // Owners can report repairs.
  const rep = await call(action, 'POST', '/api/oc/action', { cookie: bob, body: { ocId, version: v, type: 'reportMaintenance', payload: { title: 'Gate latch broken' } } });
  assert.equal(rep.status, 200, JSON.stringify(rep.body));

  // Stale version → 409 with the latest document.
  const stale = await call(action, 'POST', '/api/oc/action', { cookie: ann, body: { ocId, version: v, type: 'addTask', payload: { title: 'x' } } });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.oc.maintenance.length, 1);

  // Validation errors are 400 with a readable message.
  const bad = await call(action, 'POST', '/api/oc/action', { cookie: ann, body: { ocId, version: stale.body.oc.version, type: 'addTransaction', payload: { type: 'expense', date: '2026-11-01', amount: '10' } } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /approved/);

  // A stranger cannot see the OC.
  const eve = await newUser('eve@x.com');
  assert.equal((await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: eve })).status, 404);

  // Files: admin upload, member download, owners cannot upload.
  const data = Buffer.from('%PDF-1.4 test').toString('base64');
  const up = await call(file, 'POST', '/api/oc/file', { cookie: ann, body: { ocId, name: 'cert.pdf', mime: 'application/pdf', data } });
  assert.equal(up.status, 200);
  const upBob = await call(file, 'POST', '/api/oc/file', { cookie: bob, body: { ocId, name: 'x.pdf', mime: 'application/pdf', data } });
  assert.equal(upBob.status, 403);
  const req = new Request(`${BASE}/api/oc/file?ocId=${ocId}&id=${up.body.fileId}`, { headers: { cookie: bob } });
  const dl = await file.onRequestGet({ request: req, env });
  assert.equal(dl.status, 200);
  assert.equal(Buffer.from(await dl.arrayBuffer()).toString(), '%PDF-1.4 test');
  const html = await call(file, 'POST', '/api/oc/file', { cookie: ann, body: { ocId, name: 'x.html', mime: 'text/html', data } });
  assert.equal(html.status, 400);

  // Assistant falls back to the rules engine without an API key.
  const a = await call(assistant, 'POST', '/api/oc/assistant', { cookie: bob, body: { ocId, question: 'What is our quorum?' } });
  assert.equal(a.status, 200);
  assert.equal(a.body.source, 'rules');
  assert.match(a.body.answer, /2 lots/);

  // Removing a member revokes access.
  const cur = await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: ann });
  const rm = await call(action, 'POST', '/api/oc/action', { cookie: ann, body: { ocId, version: cur.body.oc.version, type: 'removeMember', payload: { email: 'bob@x.com' } } });
  assert.equal(rm.status, 200, JSON.stringify(rm.body));
  assert.equal((await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: bob })).status, 404);
  assert.equal((await call(list, 'GET', '/api/oc/list', { cookie: bob })).body.ocs.length, 0);

  // The last admin cannot be removed.
  const last = await call(action, 'POST', '/api/oc/action', { cookie: ann, body: { ocId, version: rm.body.oc.version, type: 'removeMember', payload: { email: 'ann@x.com' } } });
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
