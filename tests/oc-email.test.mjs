// Email flows: invitations, notices (consent + post fallback), digest reminders.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as signup from '../website/functions/api/auth-signup.js';
import * as create from '../website/functions/api/oc/create.js';
import * as get from '../website/functions/api/oc/get.js';
import * as action from '../website/functions/api/oc/action.js';
import * as send from '../website/functions/api/oc/send.js';
import * as join from '../website/functions/api/oc/join.js';
import * as digest from '../website/functions/api/oc/digest.js';
import { todayIso, addDays } from '../oc-core/src/index.js';

class KV {
  constructor() { this.m = new Map(); }
  async get(k, t) { const v = this.m.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; }
  async put(k, v) { this.m.set(k, String(v)); }
  async delete(k) { this.m.delete(k); }
  async list({ prefix = '' } = {}) { return { keys: [...this.m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; }
}
const outbox = [];
const env = { SF_KV: new KV(), SESSION_SECRET: 't', EMAIL_OUTBOX: outbox, CRON_SECRET: 'cron-secret-123', SITE_URL: 'https://portal.test' };

async function call(mod, method, path, { body, cookie, headers = {} } = {}) {
  const h = { 'content-type': 'application/json', ...headers };
  if (cookie) h.cookie = cookie;
  const request = new Request('http://localhost' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const res = await mod[`onRequest${method[0]}${method.slice(1).toLowerCase()}`]({ request, env });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function newUser(email) {
  const request = new Request('http://localhost/api/auth-signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123' }) });
  const res = await signup.onRequestPost({ request, env });
  return res.headers.get('set-cookie').split(';')[0];
}

test('email: invites, consent-based notices, legal gating, digest', async () => {
  const sec = await newUser('sec@x.com');
  const lots = [
    { number: '1', entitlement: 40, liability: 40, owners: [{ name: 'Ann', email: 'ann@x.com', postalAddress: '1 St', emailNotices: true }] },
    { number: '2', entitlement: 30, liability: 30, owners: [{ name: 'Bob', email: 'bob@x.com', postalAddress: '2 St', emailNotices: false }] },
    { number: '3', entitlement: 30, liability: 30, owners: [{ name: 'Cat', email: 'cat@x.com', postalAddress: '3 St', emailNotices: true }] },
  ];
  const c = await call(create, 'POST', '/api/oc/create', { cookie: sec, body: { profile: { name: 'Gum Ct', planNumber: 'PS1', bank: { name: 'OC1', bsb: '000-000', account: '1' } }, lots, myLotNumber: '1' } });
  const ocId = c.body.oc.id;
  let oc = c.body.oc;
  const L = (n) => oc.lots.find((l) => l.number === n).id;

  // Invitation email with a working link.
  let r = await call(send, 'POST', '/api/oc/send', { cookie: sec, body: { ocId, version: oc.version, kind: 'invite', email: 'cat@x.com', label: 'Cat', role: 'owner', lotId: L('3') } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const inviteMail = outbox.at(-1);
  assert.deepEqual(inviteMail.to, ['cat@x.com']);
  const link = /https:\/\/portal\.test\/oc\/\?join=([\w-]+)\.([0-9a-f]{48})/.exec(inviteMail.html);
  assert.ok(link, 'invite email contains the join link');
  const cat = await newUser('someone-else@x.com');
  assert.equal((await call(join, 'POST', '/api/oc/join', { cookie: cat, body: { ocId: link[1], token: link[2] } })).status, 200);
  oc = (await call(get, 'GET', `/api/oc/get?id=${ocId}`, { cookie: sec })).body.oc;
  assert.doesNotMatch(JSON.stringify(oc.audit), /cat@x\.com/);

  // Fee notice to a lot that has not consented -> must be posted, nothing sent or recorded.
  // First approve a budget via ballot and raise fees.
  const act = async (type, payload, cookie = sec) => { const x = await call(action, 'POST', '/api/oc/action', { cookie, body: { ocId, version: oc.version, type, payload } }); assert.equal(x.status, 200, JSON.stringify(x.body)); oc = x.body.oc; return x.body.result; };
  const mo = (await act('createMotion', { via: 'ballot', title: 'Budget', category: 'budget' })).id;
  for (const n of ['1', '2', '3']) await act('castVote', { motionId: mo, lotId: L(n), vote: 'for', evidence: n === '1' ? undefined : 'Signed ballot paper' });
  await act('closeBallot', { motionId: mo });
  const b = (await act('saveBudget', { lines: [{ category: 'Insurance', amount: '3000' }] })).id;
  await act('approveBudget', { id: b, resolutionId: mo });
  await act('raiseFees', { budgetId: b });
  const lot2Fees = oc.levies.filter((l) => l.lotId === L('2') && l.issueDate <= todayIso()).map((l) => l.id);
  const sentBefore = outbox.length;
  r = await call(send, 'POST', '/api/oc/send', { cookie: sec, body: { ocId, version: oc.version, kind: 'fee', lotId: L('2'), levyIds: lot2Fees } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /has not agreed to receive notices by email/);
  assert.equal(outbox.length, sentBefore);

  // Final notice is refused before anything is sent (s 32 gate).
  const lot1Fees = oc.levies.filter((l) => l.lotId === L('1') && l.issueDate <= todayIso()).map((l) => l.id);
  r = await call(send, 'POST', '/api/oc/send', { cookie: sec, body: { ocId, version: oc.version, kind: 'final', lotId: L('1'), levyIds: lot1Fees } });
  assert.equal(r.status, 400);
  assert.equal(outbox.length, sentBefore);

  // Fee notice by email to a consenting owner is sent and recorded as given.
  r = await call(send, 'POST', '/api/oc/send', { cookie: sec, body: { ocId, version: oc.version, kind: 'fee', lotId: L('1'), levyIds: lot1Fees } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  oc = r.body.oc;
  assert.deepEqual(outbox.at(-1).to, ['ann@x.com']);
  assert.match(outbox.at(-1).html, /within 28 days after the date of this notice/);
  // …with the notice attached as a PDF
  const att = outbox.at(-1).attachments;
  assert.equal(att.length, 1);
  assert.match(att[0].filename, /^fee-notice\.pdf$/);
  assert.equal(Buffer.from(att[0].content, 'base64').subarray(0, 5).toString(), '%PDF-');
  assert.ok(oc.levies.filter((l) => lot1Fees.includes(l.id)).every((l) => l.notices.some((n) => n.type === 'fee' && n.method === 'email')));

  // Ballot notice: emailed to consenting lots, the rest flagged for post.
  const bal = (await act('createMotion', { via: 'ballot', title: 'Paint fence', category: 'expenditure' })).id;
  r = await call(send, 'POST', '/api/oc/send', { cookie: sec, body: { ocId, version: oc.version, kind: 'ballot', motionId: bal } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.result.postLots, ['Lot 2']);
  oc = r.body.oc;

  // Owners cannot send.
  const ownerCookie = cat;
  assert.equal((await call(send, 'POST', '/api/oc/send', { cookie: ownerCookie, body: { ocId, version: oc.version, kind: 'ballot', motionId: bal } })).status, 403);

  // Digest: wrong secret refused; first run emails admins; second run the same day is silent.
  assert.equal((await call(digest, 'POST', '/api/oc/digest', { headers: { 'x-cron-secret': 'nope' } })).status, 403);
  // Day one: the new OC's gaps are set-up tasks, not overdue — nothing to nag about yet.
  const d0 = await call(digest, 'POST', '/api/oc/digest', { headers: { 'x-cron-secret': 'cron-secret-123' } });
  assert.equal(d0.status, 200, JSON.stringify(d0.body));
  assert.equal(d0.body.emailed, 0);
  // 40 days later the missing insurance is overdue and administrators are emailed once.
  const later = addDays(todayIso(), 40);
  const before = outbox.length;
  const d1 = { body: await digest.runDigest(env, { today: later }) };
  assert.equal(d1.body.emailed, 1);
  assert.deepEqual(outbox.at(-1).to, ['sec@x.com']);
  assert.match(outbox.at(-1).subject, /Reminder: Gum Ct/);
  const d2 = { body: await digest.runDigest(env, { today: later }) };
  assert.equal(d2.body.emailed, 0); // same day, nothing new: silent
  assert.equal(outbox.length, before + 1);
});
