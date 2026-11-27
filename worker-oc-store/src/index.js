// One Durable Object per owners corporation: a strongly consistent home for the
// OC document with an atomic compare-and-set on its version.
//
// Cloudflare KV has no compare-and-set, so two people saving at the same moment
// from different places could overwrite each other. A Durable Object handles one
// request at a time for a given OC, so "save only if the version is still N" is
// atomic here. The Pages Functions use it when the OC_DO binding exists and fall
// back to KV otherwise (see website/functions/api/_lib/oc-store.js).
//
// Protocol (internal only — reachable solely through the Pages binding):
//   GET  /doc                       → the stored JSON document, or `null`
//   POST /cas  { expected, doc }    → 200 { version } | 409 { version }
//      `expected` is the version the writer read. When nothing is stored yet
//      (first write after moving from KV), the write is accepted; any writer
//      that read the same version afterwards then gets 409.

// Values in Durable Object storage are limited in size, so the document is
// stored in chunks (40k chars ≤ 120 KB even if every char were 3 bytes).
const CHUNK = 40000;
const MAX_CHUNKS = 120; // 4.8M chars, above the 4 MB document limit; one put() takes ≤ 128 keys

export class OcDocument {
  constructor(state) {
    this.storage = state.storage;
  }

  async read() {
    const meta = await this.storage.get('meta');
    if (!meta) return null;
    const keys = Array.from({ length: meta.chunks }, (_, i) => `c${i}`);
    const parts = await this.storage.get(keys);
    return keys.map((k) => parts.get(k) || '').join('');
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/doc') {
      return new Response((await this.read()) ?? 'null', { headers: { 'content-type': 'application/json' } });
    }
    if (request.method === 'POST' && url.pathname === '/cas') {
      const { expected, doc } = await request.json();
      const meta = await this.storage.get('meta');
      if (meta && meta.version !== expected) return Response.json({ version: meta.version }, { status: 409 });
      const parsed = JSON.parse(doc);
      if (!Number.isInteger(parsed.version) || parsed.version <= (meta?.version ?? -1)) {
        return Response.json({ error: 'version must increase' }, { status: 400 });
      }
      const chunks = Math.max(1, Math.ceil(doc.length / CHUNK));
      if (chunks > MAX_CHUNKS) return Response.json({ error: 'too large' }, { status: 413 });
      const entries = { meta: { version: parsed.version, chunks } };
      for (let i = 0; i < chunks; i += 1) entries[`c${i}`] = doc.slice(i * CHUNK, (i + 1) * CHUNK);
      await this.storage.put(entries); // one atomic batch
      if (meta && meta.chunks > chunks) {
        await this.storage.delete(Array.from({ length: meta.chunks - chunks }, (_, i) => `c${chunks + i}`));
      }
      return Response.json({ version: parsed.version });
    }
    return new Response('Not found', { status: 404 });
  }
}

// The Worker itself serves nothing publicly; it only hosts the class.
export default {
  fetch() {
    return new Response('Not found', { status: 404 });
  },
};
