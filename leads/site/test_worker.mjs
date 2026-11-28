// Tests for the password gate (src/_worker.js). Run:  node leads/site/test_worker.mjs
// The whole suite runs twice: once against Pages static assets (env.ASSETS, local dev) and once
// against a Workers KV namespace (env.LEADS_KV, production). Uses a throwaway test password, a
// Map-backed Cache API and fake bindings.
import worker from './src/_worker.js';
import assert from 'node:assert/strict';

const TEST_PASSWORD = 'test-password-not-the-real-one';
const SECRETS = { LEADS_PASSWORD: TEST_PASSWORD, SESSION_SECRET: 'x'.repeat(40), LOGIN_FAIL_DELAY_MS: '0' };
const FILES = {
  'index.html': '<h1>dashboard</h1>', 'login.html': '<form><p><!--ERR--></p></form>', '404.html': '<p>nothing here</p>',
  'data/plans.json': '{"secret":"rows"}', 'data/lots/3.json': '{"PS1":["1/2 Test St"]}',
  'downloads/db.sqlite.gz': 'GZBYTES', 'assets/app.js': 'console.log(1)', 'favicon.svg': '<svg/>',
};

const store = new Map();                                    // Cache API stand-in (per IP key)
globalThis.caches = { default: {
  async match(req) { const v = store.get(req.url); return v ? new Response(v) : undefined; },
  async put(req, res) { store.set(req.url, await res.text()); },
} };

const BASE = 'https://leads.example.test';
let touched = [];                                           // every backend read, to prove nothing leaks

function makeEnv(mode) {
  if (mode === 'kv') {
    return { ...SECRETS, LEADS_KV: {
      async get(key, opts) {
        touched.push(key);
        if (!(key in FILES)) return null;
        return (opts.type === 'text') ? FILES[key] : new Response(FILES[key]).body;
      },
    } };
  }
  const pathToKey = (p) => (p === '/' ? 'index.html' : p === '/login' ? 'login.html' : p.slice(1));
  return { ...SECRETS, ASSETS: {
    async fetch(req) {
      const k = pathToKey(new URL(req.url).pathname); touched.push(k);
      return k in FILES ? new Response(FILES[k], { status: 200 }) : new Response('nf', { status: 404 });
    },
  } };
}

let n = 0;
async function suite(mode) {
  const env = makeEnv(mode);
  const call = (path, init = {}) => worker.fetch(new Request(BASE + path, init), env);
  const form = (pw, ip = '203.0.113.7') => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': ip }, body: `password=${encodeURIComponent(pw)}` });
  const cookieOf = (res) => (res.headers.get('Set-Cookie') || '').split(';')[0];
  const test = async (name, fn) => { store.clear(); touched = []; await fn(); console.log(`ok ${++n} [${mode}] ${name}`); };

  await test('unauthenticated page request is redirected to /login and serves nothing', async () => {
    const r = await call('/', { headers: { Accept: 'text/html' } });
    assert.equal(r.status, 302); assert.equal(r.headers.get('Location'), '/login');
    assert.deepEqual(touched, []);
  });

  await test('unauthenticated data / download / asset requests get 401 and never touch storage', async () => {
    for (const p of ['/data/plans.json', '/data/lots/3.json', '/downloads/db.sqlite.gz', '/assets/app.js', '/index.html', '/_worker.js', '/%2e%2e/data/plans.json', '/404.html']) {
      const r = await call(p, { headers: { Accept: '*/*' } });
      assert.equal(r.status, 401, p);
      assert.equal(r.headers.get('Cache-Control'), 'private, no-store');
    }
    assert.deepEqual(touched, []);
  });

  await test('security headers are present on every response', async () => {
    const r = await call('/login');
    for (const h of ['Content-Security-Policy', 'X-Robots-Tag', 'X-Content-Type-Options', 'X-Frame-Options', 'Strict-Transport-Security'])
      assert.ok(r.headers.get(h), h);
    assert.match(r.headers.get('X-Robots-Tag'), /noindex/);
    assert.match(r.headers.get('Content-Security-Policy'), /script-src 'self'/);
  });

  await test('robots.txt disallows everything', async () => {
    const r = await call('/robots.txt');
    assert.equal(r.status, 200); assert.match(await r.text(), /Disallow: \//);
  });

  await test('wrong password: 401, message shown, no cookie', async () => {
    const r = await call('/api/login', form('nope'));
    assert.equal(r.status, 401); assert.equal(r.headers.get('Set-Cookie'), null);
    assert.match(await r.text(), /not right/);
  });

  await test('right password: 303 to /, HttpOnly + Secure + SameSite=Strict + __Host- cookie', async () => {
    const r = await call('/api/login', form(TEST_PASSWORD));
    assert.equal(r.status, 303); assert.equal(r.headers.get('Location'), '/');
    const c = r.headers.get('Set-Cookie');
    assert.match(c, /^__Host-sf_leads=v1\./); assert.match(c, /HttpOnly/); assert.match(c, /Secure/);
    assert.match(c, /SameSite=Strict/); assert.match(c, /Path=\//); assert.doesNotMatch(c, /Domain=/);
  });

  await test('JSON login also works', async () => {
    const r = await call('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: TEST_PASSWORD }) });
    assert.equal(r.status, 303);
  });

  await test('valid session cookie unlocks the dashboard and the data', async () => {
    const c = cookieOf(await call('/api/login', form(TEST_PASSWORD)));
    const page = await call('/', { headers: { Cookie: c, Accept: 'text/html' } });
    assert.equal(page.status, 200); assert.match(await page.text(), /dashboard/);
    const data = await call('/data/plans.json', { headers: { Cookie: c } });
    assert.equal(data.status, 200); assert.match(await data.text(), /secret/);
    assert.equal((await call('/login', { headers: { Cookie: c } })).status, 302);      // already signed in
  });

  await test('tampered, truncated, foreign and expired cookies are rejected', async () => {
    const good = cookieOf(await call('/api/login', form(TEST_PASSWORD)));
    const [name, val] = good.split('=');
    const bad = [`${name}=${val.slice(0, -2)}xx`, `${name}=v1.9999999999.abc.AAAA`, `${name}=garbage`, `${name}=`,
                 `${name}=${val.replace(/^v1\.\d+/, 'v1.1')}`];
    for (const b of bad) assert.equal((await call('/data/plans.json', { headers: { Cookie: b } })).status, 401, b);
  });

  await test('a cookie signed under a different secret or password is rejected', async () => {
    const good = cookieOf(await call('/api/login', form(TEST_PASSWORD)));
    const req = () => new Request(BASE + '/data/plans.json', { headers: { Cookie: good } });
    assert.equal((await worker.fetch(req(), { ...env, SESSION_SECRET: 'y'.repeat(40) })).status, 401);
    assert.equal((await worker.fetch(req(), { ...env, LEADS_PASSWORD: 'a-new-password' })).status, 401);   // rotation logs everyone out
  });

  await test('brute force: lockout after 8 failures, even the right password is then refused', async () => {
    for (let i = 0; i < 7; i++) assert.equal((await call('/api/login', form('guess' + i))).status, 401);
    assert.equal((await call('/api/login', form('guess8'))).status, 429);
    const r = await call('/api/login', form(TEST_PASSWORD));
    assert.equal(r.status, 429); assert.equal(r.headers.get('Set-Cookie'), null);
    store.clear();                                                      // window expiry
    assert.equal((await call('/api/login', form(TEST_PASSWORD))).status, 303);
  });

  await test('rotating-IP guessing: the global ceiling locks everyone out, even a fresh IP with the right password', async () => {
    for (let i = 0; i < 29; i++) assert.equal((await call('/api/login', form('guess' + i, `198.51.100.${i}`))).status, 401, `attempt ${i}`);
    assert.equal((await call('/api/login', form('guess29', '198.51.100.99'))).status, 429);       // the 30th failure trips it
    const r = await call('/api/login', form(TEST_PASSWORD, '198.51.100.200'));
    assert.equal(r.status, 429); assert.equal(r.headers.get('Set-Cookie'), null);
    store.clear();                                                                               // window expiry
    assert.equal((await call('/api/login', form(TEST_PASSWORD, '198.51.100.200'))).status, 303);
  });

  await test('a successful login clears that IP\'s strikes but not the global count', async () => {
    for (let i = 0; i < 10; i++) await call('/api/login', form('bad' + i, `192.0.2.${i}`));       // 10 global failures
    assert.equal((await call('/api/login', form(TEST_PASSWORD, '192.0.2.100'))).status, 303);     // legit login succeeds
    for (let i = 0; i < 19; i++) assert.equal((await call('/api/login', form('more' + i, `192.0.2.${110 + i}`))).status, 401);
    assert.equal((await call('/api/login', form('last', '192.0.2.250'))).status, 429);           // 10 + 19 + 1 = 30
  });

  await test('cross-site login POST is refused', async () => {
    const init = form(TEST_PASSWORD); init.headers['Sec-Fetch-Site'] = 'cross-site';
    assert.equal((await call('/api/login', init)).status, 403);
    const init2 = form(TEST_PASSWORD); init2.headers.Origin = 'https://evil.test';
    assert.equal((await call('/api/login', init2)).status, 403);
  });

  await test('fails closed when secrets are missing', async () => {
    const { LEADS_PASSWORD, SESSION_SECRET, ...bindings } = env;
    for (const bare of [bindings, { ...bindings, LEADS_PASSWORD: 'pw' }, { ...bindings, SESSION_SECRET: 'x'.repeat(40) }]) {
      assert.equal((await worker.fetch(new Request(BASE + '/data/plans.json'), bare)).status, 401);
      const l = await worker.fetch(new Request(BASE + '/api/login', form('pw')), bare);
      assert.equal(l.status, 503); assert.equal(l.headers.get('Set-Cookie'), null);
    }
  });

  await test('non-GET methods on assets are refused; logout clears the cookie', async () => {
    const c = cookieOf(await call('/api/login', form(TEST_PASSWORD)));
    assert.equal((await call('/data/plans.json', { method: 'POST', headers: { Cookie: c } })).status, 405);
    const out = await call('/api/logout', { method: 'POST', headers: { Cookie: c } });
    assert.equal(out.status, 303); assert.match(out.headers.get('Set-Cookie'), /Max-Age=0/);
    assert.equal((await call('/api/login')).status, 405);
  });

  await test('local http dev uses a plain cookie name without Secure', async () => {
    const r = await worker.fetch(new Request('http://localhost:8788/api/login', form(TEST_PASSWORD)), env);
    assert.equal(r.status, 303);
    const c = r.headers.get('Set-Cookie');
    assert.match(c, /^sf_leads=/); assert.doesNotMatch(c, /Secure/);
  });

  if (mode === 'kv') {
    await test('KV: content types, 404 page, HEAD, and path tricks after sign-in', async () => {
      const c = cookieOf(await call('/api/login', form(TEST_PASSWORD)));
      const h = { Cookie: c };
      assert.match((await call('/data/plans.json', { headers: h })).headers.get('Content-Type'), /application\/json/);
      assert.match((await call('/assets/app.js', { headers: h })).headers.get('Content-Type'), /javascript/);
      const gz = await call('/downloads/db.sqlite.gz', { headers: h });
      assert.equal(gz.headers.get('Content-Type'), 'application/gzip'); assert.equal(gz.headers.get('Content-Encoding'), null);
      assert.equal(await gz.text(), 'GZBYTES');
      const miss = await call('/data/nope.json', { headers: h });
      assert.equal(miss.status, 404); assert.match(await miss.text(), /nothing here/);
      // (plain ../ is normalised away by the URL parser before the worker runs; these survive parsing)
      for (const p of ['/data/%2e%2e%2fplans.json', '/data//plans.json', '/data%5Cplans.json', '/data/%00x']) {
        assert.equal((await call(p, { headers: h })).status, 404, p);
      }
      const head = await call('/data/plans.json', { method: 'HEAD', headers: h });
      assert.equal(head.status, 200); assert.equal(await head.text(), '');
    });
  }
}

await suite('assets');
await suite('kv');
console.log(`\nall ${n} gate tests passed`);
