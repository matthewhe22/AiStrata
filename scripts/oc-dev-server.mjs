// Local dev server for the marketing site + self-managed OC portal.
//
// Serves website/ statically and runs the real Cloudflare Pages Functions in
// website/functions/api/** against an in-memory KV (persisted to a temp file),
// so the full stack can be exercised without wrangler or a Cloudflare account.
//
//   node scripts/oc-dev-server.mjs            # http://localhost:8788
//   PORT=9000 ANTHROPIC_API_KEY=... node scripts/oc-dev-server.mjs
//
// Production runs on Cloudflare Pages (see website/deploy.sh); this file is
// never deployed.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', 'website');
const FUNCS = path.join(ROOT, 'functions');
const PORT = Number(process.env.PORT || 8788);
const STORE = process.env.OC_DEV_STORE || path.join(os.tmpdir(), 'aistrata-oc-dev-kv.json');

class MemoryKV {
  constructor(file) {
    this.file = file;
    this.map = new Map();
    if (file && fs.existsSync(file)) {
      try { this.map = new Map(Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))); } catch { /* fresh */ }
    }
  }
  persist() { if (this.file) fs.writeFileSync(this.file, JSON.stringify(Object.fromEntries(this.map))); }
  async get(key, type) {
    if (!this.map.has(key)) return null;
    const v = this.map.get(key);
    return type === 'json' ? JSON.parse(v) : v;
  }
  async put(key, value) { this.map.set(key, String(value)); this.persist(); }
  async delete(key) { this.map.delete(key); this.persist(); }
  async list({ prefix = '' } = {}) {
    return { keys: [...this.map.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
  }
}

const env = {
  SF_KV: new MemoryKV(process.env.OC_DEV_MEMORY ? null : STORE),
  SESSION_SECRET: process.env.SESSION_SECRET || 'local-dev-secret',
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || '',
  CRON_SECRET: process.env.CRON_SECRET || 'dev-cron-secret',
  ...(process.env.RESEND_API_KEY
    ? { RESEND_API_KEY: process.env.RESEND_API_KEY, EMAIL_FROM: process.env.EMAIL_FROM }
    : { EMAIL_OUTBOX: devOutbox() }),
};

// Without a real email key, emails are captured locally (GET /__dev/outbox to read them).
function devOutbox() {
  const box = [];
  const push = box.push.bind(box);
  box.push = (msg) => { console.log(`[dev email] to ${msg.to.join(', ')} — ${msg.subject}`); return push(msg); };
  return box;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};

async function handleApi(req, res, url) {
  const rel = url.pathname.replace(/^\/+/, '');
  const file = path.join(FUNCS, `${rel}.js`);
  if (!file.startsWith(path.join(FUNCS, 'api')) || rel.includes('/_') || !fs.existsSync(file)) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Not found' }));
  }
  const mod = await import(pathToFileURL(file).href);
  const m = req.method[0] + req.method.slice(1).toLowerCase();
  const handler = mod[`onRequest${m}`] || mod.onRequest;
  if (!handler) { res.writeHead(405); return res.end(); }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
  const request = new Request(url, { method: req.method, headers: req.headers, body });
  const response = await handler({ request, env, params: {}, waitUntil() {}, next() {} });
  const headers = {};
  response.headers.forEach((v, k) => { headers[k] = v; });
  // Browsers drop `Secure` cookies on plain http except for localhost; keep as-is.
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}

function handleStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith('/')) p += 'index.html';
  let file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) file = `${file}.html`;
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file) || file.includes(`${path.sep}functions${path.sep}`)) {
    res.writeHead(404, { 'Content-Type': 'text/html' });
    return res.end(fs.readFileSync(path.join(ROOT, '404.html')));
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (url.pathname === '/__dev/outbox') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify((env.EMAIL_OUTBOX || []).map((m) => ({ to: m.to, subject: m.subject, html: m.html }))));
    }
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else handleStatic(req, res, url);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: String(err && err.message) }));
  }
}).listen(PORT, () => {
  console.log(`AiStrata dev server → http://localhost:${PORT}  (OC portal: /oc/)`);
  console.log(`KV store: ${env.SF_KV.file || 'memory only'}${env.ANTHROPIC_API_KEY ? ' · Claude assistant enabled' : ' · assistant in offline rules mode'}`);
});
