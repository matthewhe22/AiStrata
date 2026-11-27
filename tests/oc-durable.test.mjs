// The optional Durable Object store: atomic compare-and-set, chunked storage,
// lazy move from KV, and the Pages Functions using it through the OC_DO binding.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OcDocument } from '../worker-oc-store/src/index.js';
import { getOc, putOc, saveOcIfUnchanged } from '../website/functions/api/_lib/oc-store.js';

class Storage {
  constructor() { this.m = new Map(); }
  async get(k) { if (Array.isArray(k)) return new Map(k.filter((x) => this.m.has(x)).map((x) => [x, this.m.get(x)])); return this.m.get(k); }
  async put(entries) { for (const [k, v] of Object.entries(entries)) this.m.set(k, structuredClone(v)); }
  async delete(keys) { for (const k of keys) this.m.delete(k); }
}

/** A fake namespace: one object per name, requests to it run one at a time (like Cloudflare). */
function namespace() {
  const objects = new Map();
  return {
    idFromName: (name) => name,
    get(id) {
      if (!objects.has(id)) objects.set(id, { obj: new OcDocument({ storage: new Storage() }), queue: Promise.resolve() });
      const o = objects.get(id);
      return {
        fetch(url, init) {
          const run = o.queue.then(() => o.obj.fetch(new Request(url, init)));
          o.queue = run.catch(() => {});
          return run;
        },
      };
    },
  };
}

class KV {
  constructor() { this.m = new Map(); }
  async get(k, t) { const v = this.m.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; }
  async put(k, v) { this.m.set(k, String(v)); }
}

const doc = (version, extra = {}) => ({ id: 'oc_test1', version, profile: { name: 'X' }, settings: {}, lots: [], members: [], esm: {}, ...extra });

test('two concurrent saves from the same version: exactly one wins', async () => {
  const env = { SF_KV: new KV(), OC_DO: namespace() };
  await putOc(env, doc(1));
  const results = await Promise.all([
    saveOcIfUnchanged(env, doc(2, { profile: { name: 'A' } }), 1),
    saveOcIfUnchanged(env, doc(2, { profile: { name: 'B' } }), 1),
  ]);
  assert.deepEqual(results.sort(), [false, true]);
  const stored = await getOc(env, 'oc_test1');
  assert.equal(stored.version, 2);
  assert.equal(JSON.parse(env.SF_KV.m.get('oc:oc_test1')).profile.name, stored.profile.name, 'KV mirror matches');
});

test('existing KV documents move into the Durable Object on their next save', async () => {
  const env = { SF_KV: new KV(), OC_DO: namespace() };
  await env.SF_KV.put('oc:oc_test1', JSON.stringify(doc(7)));
  assert.equal((await getOc(env, 'oc_test1')).version, 7, 'reads fall back to KV');
  assert.equal(await saveOcIfUnchanged(env, doc(8), 7), true);
  assert.equal(await saveOcIfUnchanged(env, doc(8), 7), false, 'a second writer from version 7 now conflicts');
});

test('large documents are chunked and shrink cleanly', async () => {
  const env = { SF_KV: new KV(), OC_DO: namespace() };
  const big = doc(1, { notes: 'x'.repeat(150000) });
  await putOc(env, big);
  assert.equal((await getOc(env, 'oc_test1')).notes.length, 150000);
  assert.equal(await saveOcIfUnchanged(env, doc(2, { notes: 'small' }), 1), true);
  assert.equal((await getOc(env, 'oc_test1')).notes, 'small');
});

test('without the binding the KV path still detects a stale version', async () => {
  const env = { SF_KV: new KV() };
  await putOc(env, doc(3));
  assert.equal(await saveOcIfUnchanged(env, doc(4), 2), false);
  assert.equal(await saveOcIfUnchanged(env, doc(4), 3), true);
});
