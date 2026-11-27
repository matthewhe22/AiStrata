// Data access for the portal. Two interchangeable backends:
//   - live: the /api/oc/* Pages Functions (signed-in users, data in Cloudflare KV)
//   - demo: a seeded 3-lot OC held in this browser's localStorage, using the
//           exact same oc-core command engine, so the demo behaves like the real thing.

import { applyCommand, buildDemoOc, answerOffline, todayIso } from '../../oc-core/src/index.js';

const DEMO_KEY = 'aistrata.demo.oc.v3';

async function api(path, opts = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  if (!data) throw Object.assign(new Error('The server returned an unexpected response.'), { status: 502 });
  return data;
}

export const live = {
  mode: 'live',
  list: () => api('/api/oc/list'),
  get: (id) => api(`/api/oc/get?id=${encodeURIComponent(id)}`),
  create: (body) => api('/api/oc/create', { method: 'POST', body }),
  join: (ocId, token) => api('/api/oc/join', { method: 'POST', body: { ocId, token } }),
  async run(oc, type, payload) {
    try {
      return await api('/api/oc/action', { method: 'POST', body: { ocId: oc.id, version: oc.version, type, payload } });
    } catch (err) {
      if (err.status === 409 && err.data?.oc) err.latest = err.data.oc;
      throw err;
    }
  },
  ask: (oc, question, history) => api('/api/oc/assistant', { method: 'POST', body: { ocId: oc.id, question, history } }),
  async send(oc, kind, payload) {
    try {
      return await api('/api/oc/send', { method: 'POST', body: { ocId: oc.id, version: oc.version, kind, ...payload } });
    } catch (err) {
      if (err.status === 409 && err.data?.oc) err.latest = err.data.oc;
      throw err;
    }
  },
  async upload(oc, file, purpose) {
    const data = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1]);
      r.onerror = () => reject(new Error('Could not read the file'));
      r.readAsDataURL(file);
    });
    return api('/api/oc/file', { method: 'POST', body: { ocId: oc.id, name: file.name, mime: file.type || 'application/octet-stream', data, purpose } });
  },
  fileUrl: (oc, fileId) => `/api/oc/file?ocId=${encodeURIComponent(oc.id)}&id=${encodeURIComponent(fileId)}`,
  async logout() {
    await fetch('/api/auth-logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
  },
};

function loadDemo() {
  try {
    const raw = localStorage.getItem(DEMO_KEY);
    if (raw) {
      const oc = JSON.parse(raw);
      if (oc && oc.schema === 1) return oc;
    }
  } catch { /* storage blocked */ }
  return buildDemoOc(todayIso());
}
function saveDemo(oc) {
  try { localStorage.setItem(DEMO_KEY, JSON.stringify(oc)); } catch { /* ignore */ }
}

export const demo = {
  mode: 'demo',
  async list() {
    const oc = loadDemo();
    return { user: { email: 'you@demo', fullName: 'Demo user' }, ocs: [{ id: oc.id, name: oc.profile.name, planNumber: oc.profile.planNumber, lots: oc.lots.length, role: 'admin' }] };
  },
  async get() {
    const oc = loadDemo();
    return { oc, role: 'admin', lotId: oc.lots[1]?.id || null, email: 'you@demo', userId: 'demo-user-2', emailEnabled: false };
  },
  async create() {
    throw new Error('Sign in to create your own owners corporation — the demo is read/write but stays in this browser only.');
  },
  async run(oc, type, payload) {
    const { oc: next, result } = applyCommand(oc, { type, payload }, { actor: { userId: 'demo-user-2' }, role: 'admin', lotId: oc.lots[1]?.id });
    saveDemo(next);
    return { oc: next, result };
  },
  async ask(oc, question) {
    await new Promise((r) => setTimeout(r, 350));
    return answerOffline(oc, question, todayIso());
  },
  async join() {
    throw new Error('Invitations work in the live portal only.');
  },
  async send() {
    throw new Error('Emailing works in the live portal. In the demo, use Preview / print instead.');
  },
  async upload() {
    throw new Error('File uploads are disabled in the demo. Sign in to store documents.');
  },
  fileUrl: () => '#',
  reset() {
    try { localStorage.removeItem(DEMO_KEY); } catch { /* ignore */ }
  },
  async logout() {},
};
