/**
 * Lead explorer gate: password check + static assets.
 * Cloudflare Pages "advanced mode" worker (one file, no build step).
 *
 * Nothing sensitive lives in this file. LEADS_PASSWORD and SESSION_SECRET are
 * Pages secrets (never committed). The gate fails CLOSED: every path except
 * the few listed below needs a valid signed session cookie, including every
 * data file, so the lead data is never served to an unauthenticated visitor.
 *
 *   GET  /login        login page (public)
 *   POST /api/login    check password, set session cookie
 *   POST /api/logout   clear cookie
 *   GET  /robots.txt   Disallow: /
 *   GET  /favicon.svg  public
 */

const SESSION_SECONDS = 12 * 60 * 60;   // one working day
const MAX_FAILS = 8;                    // failed logins per IP ...
const MAX_GLOBAL_FAILS = 30;            // ... and across ALL IPs (defeats guessing from a rotating IP pool) ...
const WINDOW_SECONDS = 15 * 60;         // ... per window (it restarts with every new failure), then locked out
const RL_VERSION = 'v1';                // bump to reset every counter at once
const FAIL_DELAY_MS = 800;              // slows every guess
const MAX_BODY = 2048;

const enc = new TextEncoder();

const HEADERS = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin', // OSM tiles want an origin Referer
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://tile.openstreetmap.org",
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

function withHeaders(res, extra = {}) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries({ ...HEADERS, ...extra })) r.headers.set(k, v);
  return r;
}
const text = (body, status = 200, extra = {}) =>
  withHeaders(new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }), extra);
const json = (obj, status = 200) =>
  withHeaders(new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } }));
const redirect = (url, status = 303, headers = {}) =>
  withHeaders(new Response(null, { status, headers: { Location: url, ...headers } }));

// ---- crypto helpers (Web Crypto: available in Workers and Node >= 18) --------
const b64url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function configured(env) {
  return typeof env.LEADS_PASSWORD === 'string' && env.LEADS_PASSWORD.length > 0 &&
         typeof env.SESSION_SECRET === 'string' && env.SESSION_SECRET.length >= 16;
}

// The signing key mixes in the password, so changing the password logs everyone out.
async function sign(env, data) {
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(`${env.SESSION_SECRET}|${env.LEADS_PASSWORD}`),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

// Compare HMACs of both strings: leaks neither the length nor the content of the password.
async function passwordMatches(env, supplied) {
  const [a, b] = await Promise.all([sign(env, 'pw|' + supplied), sign(env, 'pw|' + env.LEADS_PASSWORD)]);
  return timingSafeEqual(a, b);
}

async function makeToken(env) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(12)));
  const body = `v1.${exp}.${nonce}`;
  return `${body}.${b64url(await sign(env, body))}`;
}

async function tokenValid(env, token) {
  const parts = (token || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const expected = b64url(await sign(env, parts.slice(0, 3).join('.')));
  return timingSafeEqual(enc.encode(expected), enc.encode(parts[3]));
}

// ---- cookies ---------------------------------------------------------------
const cookieName = (url) => (url.protocol === 'https:' ? '__Host-sf_leads' : 'sf_leads');

function readCookie(request, name) {
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

function setCookie(url, value, maxAge) {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${cookieName(url)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

// ---- brute-force limiter (Cache API: per-datacentre, best effort) -------------
// Two counters: one per client IP and one global. Verified in production: the Cache API keeps state
// across requests, but a rotating IP pool never repeats an IP, so the global counter is what stops it.
const ipOf = (request) => request.headers.get('CF-Connecting-IP') || 'unknown';
const rateKey = (scope) => new Request(`https://rate.invalid/${RL_VERSION}/${encodeURIComponent(scope)}`);

async function getCount(scope) {
  try {
    const hit = await caches.default.match(rateKey(scope));
    return hit ? parseInt(await hit.text(), 10) || 0 : 0;
  } catch { return 0; }
}
async function putCount(scope, n) {
  try {
    await caches.default.put(rateKey(scope),
      new Response(String(n), { headers: { 'Cache-Control': `max-age=${n > 0 ? WINDOW_SECONDS : 1}` } }));
  } catch { /* limiter is best effort; the failure delay still applies */ }
}

// ---- file serving --------------------------------------------------------------
// Two interchangeable backends, so the same gate runs locally and in production:
//   LEADS_KV bound  -> files live in a Workers KV namespace, one key per path ("data/plans.json")
//   otherwise       -> Pages static assets (env.ASSETS), used by `wrangler pages dev` and the tests
const MIME = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  json: 'application/json', svg: 'image/svg+xml', png: 'image/png', gz: 'application/gzip',
  csv: 'text/csv; charset=utf-8', txt: 'text/plain; charset=utf-8',
};

function keyFor(pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { return null; }
  if (p === '/') return 'index.html';
  if (p === '/login') return 'login.html';
  if (p.includes('..') || p.includes('\\') || p.includes('\0') || p.includes('//')) return null;
  if (p.endsWith('/')) p += 'index.html';
  return p.replace(/^\/+/, '');
}

async function fromKv(env, key, method) {
  const body = key ? await env.LEADS_KV.get(key, { type: 'stream', cacheTtl: 300 }) : null;
  if (body) {
    const ext = key.split('.').pop();
    return new Response(method === 'HEAD' ? null : body, { status: 200, headers: { 'Content-Type': MIME[ext] || 'application/octet-stream' } });
  }
  const nf = await env.LEADS_KV.get('404.html', { type: 'text' });
  return new Response(method === 'HEAD' ? null : (nf || 'Not found'), { status: 404, headers: { 'Content-Type': MIME.html } });
}

async function serve(request, env, url) {
  return env.LEADS_KV ? fromKv(env, keyFor(url.pathname), request.method) : env.ASSETS.fetch(request);
}

// ---- pages -------------------------------------------------------------------
const MESSAGES = {
  bad: 'That password is not right.',
  locked: 'Too many attempts. Please wait 15 minutes and try again.',
  config: 'This site is not configured yet.',
};
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function loginPage(env, url, kind, status = 200) {
  const asset = env.LEADS_KV
    ? { text: async () => (await env.LEADS_KV.get('login.html', { type: 'text' })) || '<p><!--ERR--></p>' }
    : await env.ASSETS.fetch(new Request(new URL('/login', url), { method: 'GET' }));
  const html = (await asset.text()).replace('<!--ERR-->', kind ? escapeHtml(MESSAGES[kind]) : '');
  return withHeaders(new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
}

function sameOrigin(request, url) {
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = request.headers.get('Origin');
  return !origin || origin === url.origin;
}

async function readPassword(request) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_BODY) return null;
  const type = request.headers.get('Content-Type') || '';
  try {
    if (type.includes('application/json')) return String((await request.json()).password ?? '');
    const form = await request.formData();
    return String(form.get('password') ?? '');
  } catch { return null; }
}

async function handleLogin(request, env, url) {
  if (!configured(env)) return loginPage(env, url, 'config', 503);
  if (!sameOrigin(request, url)) return text('Forbidden', 403);
  const ip = 'ip:' + ipOf(request);
  const [ipFails, allFails] = await Promise.all([getCount(ip), getCount('all')]);
  if (ipFails >= MAX_FAILS || allFails >= MAX_GLOBAL_FAILS) return loginPage(env, url, 'locked', 429);
  const supplied = await readPassword(request);
  if (supplied !== null && supplied.length <= 256 && (await passwordMatches(env, supplied))) {
    await putCount(ip, 0);                                           // clears this IP's strikes only
    return redirect('/', 303, { 'Set-Cookie': setCookie(url, await makeToken(env), SESSION_SECONDS) });
  }
  await Promise.all([putCount(ip, ipFails + 1), putCount('all', allFails + 1)]);
  await new Promise((r) => setTimeout(r, Number(env.LOGIN_FAIL_DELAY_MS ?? FAIL_DELAY_MS)));   // env knob is for tests
  const locked = ipFails + 1 >= MAX_FAILS || allFails + 1 >= MAX_GLOBAL_FAILS;
  return loginPage(env, url, locked ? 'locked' : 'bad', locked ? 429 : 401);
}

// ---- entry point ---------------------------------------------------------------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    if (path === '/robots.txt') return text('User-agent: *\nDisallow: /\n');
    if (path === '/favicon.svg' && (method === 'GET' || method === 'HEAD')) return withHeaders(await serve(request, env, url));

    if (path === '/api/login') return method === 'POST' ? handleLogin(request, env, url) : text('Method Not Allowed', 405, { Allow: 'POST' });
    if (path === '/api/logout') {
      if (method !== 'POST') return text('Method Not Allowed', 405, { Allow: 'POST' });
      return redirect('/login', 303, { 'Set-Cookie': setCookie(url, '', 0) });
    }

    const authed = configured(env) && (await tokenValid(env, readCookie(request, cookieName(url))));

    if (path === '/login' && (method === 'GET' || method === 'HEAD')) {
      return authed ? redirect('/', 302) : loginPage(env, url, configured(env) ? '' : 'config', configured(env) ? 200 : 503);
    }

    if (!authed) {
      const wantsPage = method === 'GET' && (request.headers.get('Accept') || '').includes('text/html');
      return wantsPage ? redirect('/login', 302) : json({ error: 'unauthorized' }, 401);
    }
    if (method !== 'GET' && method !== 'HEAD') return text('Method Not Allowed', 405, { Allow: 'GET, HEAD' });
    return withHeaders(await serve(request, env, url));
  },
};
