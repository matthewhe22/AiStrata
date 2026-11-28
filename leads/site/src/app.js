/* Lead explorer. Plain JS, no framework. All data text is inserted with textContent. */
(() => {
'use strict';

// ---------------------------------------------------------------- helpers ---
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const nf = new Intl.NumberFormat('en-AU');
const fmt = (n) => nf.format(n);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'style') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) e.append(kid);
  return e;
}
const S = (tag, attrs) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
  return e;
};

// ---------------------------------------------------------------- tooltip ---
const ttEl = $('#tt');
const tip = {
  show(x, y, value, label, color) {
    ttEl.replaceChildren(h('b', { text: value }), h('span', {}, color ? h('i', { style: { background: color } }) : null, label));
    ttEl.hidden = false;
    const r = ttEl.getBoundingClientRect();
    let left = x + 14, top = y + 14;
    if (left + r.width > innerWidth - 8) left = x - r.width - 14;
    if (top + r.height > innerHeight - 8) top = y - r.height - 14;
    ttEl.style.left = Math.max(8, left) + 'px';
    ttEl.style.top = Math.max(8, top) + 'px';
  },
  hide() { ttEl.hidden = true; },
};
function bindTip(node, get) {
  const show = (x, y) => { const [v, l, c] = get(); tip.show(x, y, v, l, c); };
  node.addEventListener('pointermove', (e) => show(e.clientX, e.clientY));
  node.addEventListener('pointerleave', tip.hide);
  node.addEventListener('focus', () => { const r = node.getBoundingClientRect(); show(r.left + r.width / 2, r.top); });
  node.addEventListener('blur', tip.hide);
}

// ------------------------------------------------------------------ state ---
const TIER_LABEL = { A: 'Qualified', C: 'Review', P: 'Pipeline', X: 'Excluded' };
const TIER_SETS = { A: [0], AC: [0, 1], P: [2], X: [3], ACPX: [0, 1, 2, 3] };
const BLD_LABEL = ['Townhouse / villa style', 'Flats', 'Stacked lots'];
const defaults = () => ({
  tier: 'A', lots: new Set([3, 4, 5, 6]), lga: -1, sub: -1, q: '', since: 0, bld: 'all',
  sortKey: 'seq', sortDir: -1, page: 0, selected: -1,
});
const state = defaults();
const PAGE = 25;
let D, P, rows = [], agg = null, sorted = null;

// ------------------------------------------------------------------- data ---
async function load() {
  const res = await fetch('/data/plans.json', { credentials: 'same-origin', cache: 'no-store' });
  if (res.status === 401) { location.assign('/login'); return false; }
  if (!res.ok) throw new Error('Could not load data (HTTP ' + res.status + ')');
  D = await res.json();
  const d = D.dict;
  P = D.rows.map((r, i) => {
    const [id, lat, lon, n, t, lga, sub, street, zone, yr, bld, note, seq] = r;
    const [subName, pc] = d.sub[sub];
    return {
      i, id, lat, lon, n, t, lga, sub, street, zone, yr, bld, note, seq, subName, pc,
      fresh: seq >= 700000 && yr ? yr : 0,
      zfam: (d.zone[zone] || '').replace(/\d+$/, '') || '(none)',
      hay: `${id} ${street} ${subName} ${pc}`.toLowerCase(),
    };
  });
  return true;
}

function matches(p) {
  if (!TIER_SETS[state.tier].includes(p.t)) return false;
  if (!state.lots.has(p.n)) return false;
  if (state.lga >= 0 && p.lga !== state.lga) return false;
  if (state.sub >= 0 && p.sub !== state.sub) return false;
  if (state.since && !(p.fresh && p.fresh >= state.since)) return false;
  if (state.bld === 'th' && p.bld !== 0) return false;
  if (state.bld === 'fl' && p.bld === 0) return false;
  const q = state.q.trim().toLowerCase();
  return !q || p.hay.includes(q);
}

function aggregate(list) {
  const a = { n: list.length, lots: 0, fresh: 0, byLots: {}, byYear: new Map(), byLga: new Map(), bySub: new Map(), byZone: new Map(),
              subs: new Set(), lgas: new Set() };
  for (const p of list) {
    a.lots += p.n;
    a.byLots[p.n] = (a.byLots[p.n] || 0) + 1;
    a.subs.add(p.sub); a.lgas.add(p.lga);
    if (p.fresh >= 2023) a.fresh++;
    if (p.fresh >= 2016) a.byYear.set(p.fresh, (a.byYear.get(p.fresh) || 0) + 1);
    const l = a.byLga.get(p.lga) || { plans: 0, lots: 0 }; l.plans++; l.lots += p.n; a.byLga.set(p.lga, l);
    const s = a.bySub.get(p.sub) || { plans: 0, lots: 0 }; s.plans++; s.lots += p.n; a.bySub.set(p.sub, s);
    const z = a.byZone.get(p.zfam) || { plans: 0, desc: D.dict.zdesc[p.zone] || '' }; z.plans++; a.byZone.set(p.zfam, z);
  }
  return a;
}

// ---------------------------------------------------------------- summary ---
function renderSummary() {
  const lgaName = state.lga >= 0 ? D.dict.lga[state.lga] : '';
  $('#k-plans').textContent = fmt(agg.n);
  $('#k-lots').textContent = fmt(agg.lots);
  $('#k-avg').textContent = agg.n ? (agg.lots / agg.n).toFixed(1) : '–';
  $('#k-new').textContent = fmt(agg.fresh);
  $('#k-geo').textContent = `${fmt(agg.subs.size)} · ${fmt(agg.lgas.size)}`;
  const status = { A: 'qualified', AC: 'qualified and review', P: 'pipeline (not yet registered)', X: 'excluded', ACPX: 'all' }[state.tier];
  $('#k-sub').textContent = `${status} plans ${lgaName ? 'in ' + lgaName : 'across Victoria'}${state.q ? ` matching “${state.q}”` : ''}, ${fmt(agg.lots)} lots`;
  $('#f-count').textContent = `${fmt(agg.n)} of ${fmt(P.length)} plans match`;
  const chip = $('#f-chip');
  chip.hidden = state.sub < 0;
  if (state.sub >= 0) chip.textContent = `Suburb: ${D.dict.sub[state.sub][0]} ${D.dict.sub[state.sub][1]}  ✕`;
}

// ----------------------------------------------------------------- charts ---
const niceTop = (v) => {
  const p = 10 ** Math.floor(Math.log10(Math.max(v, 1)));
  for (const m of [1, 2, 4, 6, 8, 10]) if (m * p >= v) return Math.max(4, m * p);
  return 10 * p;
};
const roundedTop = (x, y, w, hgt, r) => {
  r = Math.min(r, hgt, w / 2);
  return `M${x},${y + hgt}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt}Z`;
};

function columns(host, items, o) {
  host.replaceChildren();
  if (!items.length || items.every((d) => !d.value)) { host.append(h('p', { class: 'empty', text: 'No plans match these filters.' })); return; }
  const W = Math.max(240, Math.floor(host.clientWidth || 320)), H = 320;
  const m = { t: 24, r: 8, b: 30, l: 44 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const top = niceTop(Math.max(...items.map((d) => d.value)));
  const svg = S('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': o.label });
  [0, top / 2, top].forEach((t) => {
    const y = m.t + ih - (t / top) * ih;
    svg.append(S('line', { x1: m.l, x2: W - m.r, y1: y, y2: y, class: t === 0 ? 'axis' : 'grid' }));
    const tx = S('text', { x: m.l - 8, y: y + 4, 'text-anchor': 'end', class: 'tick' });
    tx.textContent = top >= 10000 ? (t === 0 ? '0' : `${t / 1000}K`) : fmt(t);
    svg.append(tx);
  });
  const slot = iw / items.length, bw = Math.min(24, slot * 0.6);
  const step = slot < 30 ? 2 : 1, tail = (items.length - 1) % step;
  const peak = items.reduce((b, d, i) => (d.value > items[b].value ? i : b), 0);
  items.forEach((d, i) => {
    const cx = m.l + slot * i + slot / 2, hgt = (d.value / top) * ih, y = m.t + ih - hgt;
    const g = S('g', { class: 'col', tabindex: '0', role: 'img', 'aria-label': `${d.label}: ${fmt(d.value)} ${o.unit}` });
    g.append(S('rect', { class: 'hit', x: cx - slot / 2, y: m.t - 8, width: slot, height: ih + 8 }));
    if (hgt > 0) g.append(S('path', { class: 'mark', d: roundedTop(cx - bw / 2, y, bw, hgt, 4), fill: d.color || 'var(--series-1)' }));
    if (o.labelAll || i === peak || i === items.length - 1) {
      const v = S('text', { x: cx, y: y - 6, 'text-anchor': 'middle', class: 'val' });
      v.textContent = fmt(d.value); g.append(v);
    }
    if (i % step === tail) {
      const l = S('text', { x: cx, y: H - 10, 'text-anchor': 'middle' });
      l.textContent = d.short; g.append(l);
    }
    bindTip(g, () => [fmt(d.value), d.tip || d.label, d.color || 'var(--series-1)']);
    if (o.onClick) g.addEventListener('click', () => o.onClick(d));
    svg.append(g);
  });
  host.append(svg);
}

function hbars(host, items, o) {
  host.replaceChildren();
  if (!items.length) { host.append(h('p', { class: 'empty', text: 'No plans match these filters.' })); return; }
  const max = Math.max(...items.map((d) => d.value));
  const list = h('div', { class: 'hbars', role: 'list', 'aria-label': o.label });
  for (const d of items) {
    const bar = h('span', { class: 'ht' }, h('span', { class: 'hb' }), h('span', { class: 'hv', text: fmt(d.value) }));
    bar.style.setProperty('--r', (d.value / max).toFixed(4));   // share of the track left after the value label
    const row = h('button', { class: 'hrow' + (d.active ? ' on' : ''), type: 'button', role: 'listitem',
                              'aria-label': `${d.label}: ${fmt(d.value)} ${o.unit}${d.sub ? ', ' + d.sub : ''}` },
                  h('span', { class: 'hl', text: d.label }), bar);
    bindTip(row, () => [fmt(d.value) + ' ' + o.unit, d.sub ? `${d.label} · ${d.sub}` : d.label, 'var(--series-1)']);
    if (o.onClick) row.addEventListener('click', () => o.onClick(d));
    list.append(row);
  }
  host.append(list);
}

function twin(host, heads, body) {
  host.replaceChildren(h('table', { class: 'tbl' },
    h('thead', {}, h('tr', {}, heads.map((t, i) => h('th', { class: i ? 'num' : '', text: t })))),
    h('tbody', {}, body.map((r) => h('tr', {}, r.map((c, i) => h('td', { class: i ? 'num' : '', text: c })))))));
}

function renderCharts() {
  const d = D.dict;
  const lotItems = [3, 4, 5, 6].map((n) => ({
    key: n, label: `${n} lots`, short: String(n), value: agg.byLots[n] || 0, color: `var(--lot-${n})`,
    tip: `plans with ${n} lots · ${fmt((agg.byLots[n] || 0) * n)} lots`,
  }));
  columns($('#c-lots .plot'), lotItems, { label: 'Plans by lot count', unit: 'plans', labelAll: true, onClick: (it) => soloLots(it.key) });
  twin($('#c-lots .twin'), ['Lots in plan', 'Plans', 'Lots'], lotItems.map((it) => [it.label, fmt(it.value), fmt(it.value * it.key)]));

  const years = [...agg.byYear.keys()];
  const y0 = 2016, y1 = Math.max(new Date().getFullYear(), ...years, y0);
  const yearItems = [];
  for (let y = y0; y <= y1; y++) {
    yearItems.push({ key: y, label: String(y), short: `’${String(y).slice(2)}`, value: agg.byYear.get(y) || 0,
                     tip: `plans first mapped in ${y}${y === new Date().getFullYear() ? ' (year to date)' : ''}` });
  }
  columns($('#c-years .plot'), yearItems, { label: 'New plans by year first mapped', unit: 'plans' });
  twin($('#c-years .twin'), ['Year first mapped', 'Plans'], yearItems.map((it) => [it.label, fmt(it.value)]));

  const lgaItems = [...agg.byLga].sort((a, b) => b[1].plans - a[1].plans).slice(0, 12).map(([i, v]) => ({
    key: i, label: d.lga[i], value: v.plans, sub: `${fmt(v.lots)} lots`, active: state.lga === i,
  }));
  hbars($('#c-lga .plot'), lgaItems, { label: 'Top local government areas', unit: 'plans', onClick: (it) => setLga(state.lga === it.key ? -1 : it.key) });
  twin($('#c-lga .twin'), ['LGA', 'Plans', 'Lots'], [...agg.byLga].sort((a, b) => b[1].plans - a[1].plans).map(([i, v]) => [d.lga[i], fmt(v.plans), fmt(v.lots)]));

  const zs = [...agg.byZone].sort((a, b) => b[1].plans - a[1].plans);
  const zoneItems = zs.slice(0, 8).map(([k, v]) => ({ key: k, label: k, value: v.plans, sub: v.desc.replace(/\s*-\s*schedule.*$/i, '') }));
  const rest = zs.slice(8).reduce((s, [, v]) => s + v.plans, 0);
  if (rest) zoneItems.push({ key: '_o', label: 'Other zones', value: rest, sub: `${zs.length - 8} zone families` });
  hbars($('#c-zone .plot'), zoneItems, { label: 'Planning zones', unit: 'plans' });
  twin($('#c-zone .twin'), ['Zone family', 'Plans'], zs.map(([k, v]) => [`${k}${v.desc ? ' – ' + v.desc.replace(/\s*-\s*schedule.*$/i, '') : ''}`, fmt(v.plans)]));
}

// ------------------------------------------------------------ suburb table ---
function renderSubs() {
  const top = [...agg.bySub].sort((a, b) => b[1].plans - a[1].plans).slice(0, 10);
  const tb = $('#subs-t tbody');
  tb.replaceChildren();
  if (!top.length) { tb.append(h('tr', {}, h('td', { colspan: '3', class: 'empty', text: 'No plans match these filters.' }))); return; }
  for (const [i, v] of top) {
    const [name, pc] = D.dict.sub[i];
    const tr = h('tr', { class: 'clickable', tabindex: '0', 'aria-label': `Focus on ${name} ${pc}` },
      h('td', { text: `${name} ${pc}` }), h('td', { class: 'num', text: fmt(v.plans) }), h('td', { class: 'num', text: fmt(v.lots) }));
    const go = () => setSub(i);
    tr.addEventListener('click', go);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    tb.append(tr);
  }
}

// ------------------------------------------------------------------- table ---
const COLS = [
  { k: 'seq', t: 'Plan', get: (p) => p.id, val: (p) => p.seq },
  { k: 'street', t: 'Address', get: (p) => p.street || '–', val: (p) => p.street.toLowerCase() },
  { k: 'sub', t: 'Suburb', get: (p) => p.subName, val: (p) => p.subName.toLowerCase() },
  { k: 'lga', t: 'LGA', get: (p) => D.dict.lga[p.lga], val: (p) => D.dict.lga[p.lga].toLowerCase() },
  { k: 'n', t: 'Lots', num: true, get: (p) => p.n, val: (p) => p.n },
  { k: 'zone', t: 'Zone', get: (p) => D.dict.zone[p.zone] || '–', val: (p) => D.dict.zone[p.zone] },
  { k: 'fresh', t: 'First mapped', num: true, get: (p) => (p.fresh || '–'), val: (p) => p.fresh },
  { k: 't', t: 'Status', get: (p) => TIER_LABEL[D.dict.tier[p.t]], val: (p) => p.t },
];

function sortedRows() {
  if (sorted) return sorted;
  const c = COLS.find((x) => x.k === state.sortKey) || COLS[0];
  sorted = rows.slice().sort((a, b) => {
    const x = c.val(a), y = c.val(b);
    const r = x < y ? -1 : x > y ? 1 : 0;
    return (r || a.seq - b.seq) * state.sortDir;
  });
  return sorted;
}

function renderTableHead() {
  const tr = $('#plans-t thead tr');
  tr.replaceChildren(...COLS.map((c) => {
    const th = h('th', { class: c.num ? 'num' : '', scope: 'col', 'aria-sort': state.sortKey === c.k ? (state.sortDir > 0 ? 'ascending' : 'descending') : null },
      h('button', { type: 'button', text: c.t, onclick: () => {
        if (state.sortKey === c.k) state.sortDir *= -1; else { state.sortKey = c.k; state.sortDir = c.num || c.k === 'seq' ? -1 : 1; }
        sorted = null; state.page = 0; renderTableHead(); renderTable();
      } }));
    return th;
  }));
}

function renderTable() {
  const list = sortedRows(), pages = Math.max(1, Math.ceil(list.length / PAGE));
  state.page = Math.min(state.page, pages - 1);
  const slice = list.slice(state.page * PAGE, state.page * PAGE + PAGE);
  const tb = $('#plans-t tbody');
  tb.replaceChildren();
  if (!slice.length) tb.append(h('tr', {}, h('td', { colspan: String(COLS.length), class: 'empty', text: 'No plans match these filters.' })));
  for (const p of slice) {
    const tr = h('tr', { class: 'clickable' + (p.i === state.selected ? ' sel' : ''), tabindex: '0', 'aria-label': `Show ${p.id} on the map` },
      COLS.map((c) => h('td', { class: c.num ? 'num' : '', text: String(c.get(p)) })));
    const go = () => select(p.i, { fly: true });
    tr.addEventListener('click', go);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    tb.append(tr);
  }
  const from = list.length ? state.page * PAGE + 1 : 0;
  $('#pg-info').textContent = `Showing ${fmt(from)}–${fmt(Math.min(list.length, (state.page + 1) * PAGE))} of ${fmt(list.length)}`;
  $('#pg-prev').disabled = state.page === 0;
  $('#pg-next').disabled = state.page >= pages - 1;
}

function exportCsv() {
  const q = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;           // never let a cell act as a formula
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const d = D.dict;
  const head = ['plan_number', 'status', 'lots', 'street_address', 'suburb', 'postcode', 'lga', 'zone', 'first_mapped_year',
                'building_guess', 'lat', 'lon', 'notes'];
  const lines = [head.join(',')];
  for (const p of sortedRows()) {
    lines.push([p.id, TIER_LABEL[d.tier[p.t]], p.n, p.street, p.subName, p.pc, d.lga[p.lga], d.zone[p.zone], p.fresh || '',
                BLD_LABEL[p.bld], p.lat ?? '', p.lon ?? '', d.note[p.note]].map(q).join(','));
  }
  const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `vic-small-oc-plans_${state.tier}_${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// --------------------------------------------------------------------- map ---
let map, layer, index = null;
const MELB = { c: [-37.83, 145.02], z: 10 };

function initMap() {
  map = L.map('map', { minZoom: 6, maxZoom: 19, zoomControl: true }).setView(MELB.c, MELB.z);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer">OpenStreetMap</a> contributors',
  }).addTo(map);
  layer = L.layerGroup().addTo(map);
  map.on('moveend', drawMap);
}

function rebuildMap(fit) {
  const feats = [];
  for (const p of rows) if (p.lat != null) feats.push({ type: 'Feature', properties: { i: p.i }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });
  index = new Supercluster({ radius: 64, maxZoom: 16, minPoints: 4 }).load(feats);
  if (fit && feats.length) fitRows();
  drawMap();
}

function fitRows() {
  const pts = rows.filter((p) => p.lat != null).map((p) => [p.lat, p.lon]);
  if (!pts.length) return;
  const b = L.latLngBounds(pts);
  map.fitBounds(b, { padding: [30, 30], maxZoom: 15, animate: !reduceMotion });
}

function drawMap() {
  layer.clearLayers();
  if (!index) return;
  const b = map.getBounds().pad(0.15);
  const z = Math.round(map.getZoom());
  for (const f of index.getClusters([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], z)) {
    const [lon, lat] = f.geometry.coordinates;
    if (f.properties.cluster) {
      const n = f.properties.point_count, size = 26 + Math.min(18, Math.round(Math.log2(n) * 2.4));
      const icon = L.divIcon({ className: 'cl', html: `<span>${n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : n}</span>`, iconSize: [size, size] });
      const m = L.marker([lat, lon], { icon, keyboard: true, title: `${fmt(n)} plans. Press Enter to zoom in.`, riseOnHover: true });
      m.on('click', () => {
        const target = Math.min(index.getClusterExpansionZoom(f.properties.cluster_id), 18);
        reduceMotion ? map.setView([lat, lon], target) : map.flyTo([lat, lon], target, { duration: 0.6 });
      });
      layer.addLayer(m);
    } else {
      const p = P[f.properties.i];
      const m = L.circleMarker([lat, lon], { radius: 8, weight: 2, className: `pm l${p.n}${p.i === state.selected ? ' sel' : ''}` });
      m.bindTooltip(h('span', { text: `${p.id} · ${p.street || p.subName} · ${p.n} lots` }), { direction: 'top', offset: [0, -6] });
      m.on('click', () => select(p.i, { fly: false }));
      layer.addLayer(m);
    }
  }
}

// ------------------------------------------------------------------ detail ---
const shards = new Map();
async function lotsFor(p) {
  if (!shards.has(p.lga)) {
    shards.set(p.lga, fetch(`/data/lots/${p.lga}.json`, { credentials: 'same-origin', cache: 'no-store' }).then((r) => {
      if (r.status === 401) { location.assign('/login'); return {}; }
      return r.ok ? r.json() : {};
    }).catch(() => ({})));
  }
  return (await shards.get(p.lga))[p.id] || [];
}

async function select(i, { fly }) {
  state.selected = i;
  const p = P[i];
  renderTable();
  if (p.lat != null) {
    const z = Math.max(map.getZoom(), 17);
    if (fly) { reduceMotion ? map.setView([p.lat, p.lon], z) : map.flyTo([p.lat, p.lon], z, { duration: 0.7 }); }
    else drawMap();
  }
  const d = D.dict, tierName = TIER_LABEL[d.tier[p.t]];
  const zone = d.zone[p.zone] ? `${d.zone[p.zone]}${d.zdesc[p.zone] ? ' – ' + d.zdesc[p.zone] : ''}` : 'Not checked';
  const box = $('#detail');
  const list = h('ul', { class: 'lots-list', 'aria-label': 'Lot addresses' }, h('li', { text: 'Loading lot addresses…' }));
  const copy = h('button', { class: 'btn', type: 'button', text: 'Copy addresses', disabled: true });
  const rowsKv = [
    ['Address', [p.street || '–', p.subName, p.pc].filter(Boolean).join(', ')],
    ['LGA', d.lga[p.lga]],
    ['Lots', `${p.n} · ${BLD_LABEL[p.bld]}`],
    ['Zone', zone],
    ['First mapped', p.fresh ? String(p.fresh) : 'Older plan (date not reliable)'],
    d.note[p.note] ? ['Note', d.note[p.note]] : null,
  ].filter(Boolean);
  box.replaceChildren(
    h('h3', {}, h('span', { text: p.id }), h('span', { class: 'chip', text: tierName })),
    h('dl', { class: 'kv' }, rowsKv.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])),
    h('h3', { style: { marginTop: '14px', fontSize: '14px' }, text: 'Lot addresses' }),
    list,
    h('div', { class: 'row-actions' }, copy,
      p.lat != null ? h('a', { class: 'btn', target: '_blank', rel: 'noopener noreferrer',
        href: `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}`, text: 'Open in Google Maps' }) : null));
  const lots = await lotsFor(p);
  if (state.selected !== i) return;                       // user moved on while loading
  list.replaceChildren(...(lots.length ? lots.map((a) => h('li', { text: a })) : [h('li', { text: 'No lot addresses resolved for this plan.' })]));
  if (lots.length && lots.length < p.n) list.append(h('li', { class: 'empty', text: `${p.n - lots.length} lot address(es) not resolved.` }));
  copy.disabled = !lots.length;
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(lots.map((a) => `${a}, ${p.subName} ${p.pc}`).join('\n')); copy.textContent = 'Copied'; }
    catch { copy.textContent = 'Copy not available'; }
    setTimeout(() => { copy.textContent = 'Copy addresses'; }, 1800);
  });
}

// ----------------------------------------------------------------- filters ---
function syncControls() {
  $$('#f-tier button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === state.tier)));
  $$('#f-lots button').forEach((b) => b.setAttribute('aria-pressed', String(state.lots.has(Number(b.dataset.v)))));
  $('#f-lga').value = String(state.lga);
  $('#f-age').value = String(state.since);
  $('#f-bld').value = state.bld;
  if ($('#f-q').value !== state.q) $('#f-q').value = state.q;
}

function refresh(fit) {
  rows = P.filter(matches);
  sorted = null;
  agg = aggregate(rows);
  state.page = 0;
  renderSummary(); renderCharts(); renderSubs(); renderTable(); rebuildMap(fit);
}

function setLga(i) { state.lga = i; state.sub = -1; syncControls(); refresh(true); }
function setSub(i) { state.sub = i; state.q = ''; syncControls(); refresh(true); }
function soloLots(n) {
  state.lots = (state.lots.size === 1 && state.lots.has(n)) ? new Set([3, 4, 5, 6]) : new Set([n]);
  syncControls(); refresh(false);
}

function bindFilters() {
  $$('#f-tier button').forEach((b) => b.addEventListener('click', () => { state.tier = b.dataset.v; syncControls(); refresh(false); }));
  $$('#f-lots button').forEach((b) => b.addEventListener('click', () => {
    const n = Number(b.dataset.v);
    if (state.lots.has(n)) { if (state.lots.size > 1) state.lots.delete(n); } else state.lots.add(n);
    syncControls(); refresh(false);
  }));
  const lga = $('#f-lga');
  D.dict.lga.forEach((name, i) => lga.append(h('option', { value: String(i), text: name })));
  lga.addEventListener('change', () => setLga(Number(lga.value)));
  const q = $('#f-q');
  q.addEventListener('input', debounce(() => { state.q = q.value; state.sub = -1; refresh(state.q.trim().length >= 3); }, 180));
  $('#f-age').addEventListener('change', (e) => { state.since = Number(e.target.value); refresh(false); });
  $('#f-bld').addEventListener('change', (e) => { state.bld = e.target.value; refresh(false); });
  $('#f-chip').addEventListener('click', () => { state.sub = -1; refresh(false); });
  $('#f-reset').addEventListener('click', () => {
    Object.assign(state, defaults(), { selected: state.selected });
    syncControls(); refresh(false); setView('melb');
  });
  $$('#f-view button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.v)));
  $('#pg-prev').addEventListener('click', () => { state.page = Math.max(0, state.page - 1); renderTable(); });
  $('#pg-next').addEventListener('click', () => { state.page++; renderTable(); });
  $('#export').addEventListener('click', exportCsv);
  $$('.chart').forEach((fig) => {
    const [bc, bt] = $$('.seg button', fig);
    const plot = $('.plot', fig), tw = $('.twin', fig);
    const set = (mode) => {
      plot.hidden = mode === 'table'; tw.hidden = mode !== 'table';
      bc.setAttribute('aria-pressed', String(mode !== 'table')); bt.setAttribute('aria-pressed', String(mode === 'table'));
      if (mode !== 'table' && agg) renderCharts();
    };
    bc.addEventListener('click', () => set('chart'));
    bt.addEventListener('click', () => set('table'));
  });
}

function setView(v) {
  $$('#f-view button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
  if (v === 'melb') reduceMotion ? map.setView(MELB.c, MELB.z) : map.flyTo(MELB.c, MELB.z, { duration: 0.6 });
  else if (v === 'vic') map.fitBounds([[-39.2, 140.9], [-33.9, 150.0]], { animate: !reduceMotion });
  else fitRows();
}

// -------------------------------------------------------------- page chrome ---
function initChrome() {
  const when = D.built ? new Date(D.built) : null;
  $('#stamp').textContent = when ? `Data built ${when.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}` : '';
  $('#foot-def').textContent = `Definition: ${D.definition}. Source data stamped ${D.source || 'n/a'}. No owner names or contact details are held.`;
  const ul = $('#dl-list');
  for (const f of D.downloads || []) {
    ul.append(h('li', {}, h('a', { class: 'btn primary', href: f.file, download: f.name, text: f.name }),
                h('span', { text: `${f.desc} · ${(f.bytes / 1e6).toFixed(1)} MB` })));
  }
  if (!(D.downloads || []).length) $('#downloads').hidden = true;

  const root = document.documentElement;
  const dark = () => root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  try { const t = localStorage.getItem('leads-theme'); if (t) root.dataset.theme = t; } catch { /* storage may be blocked */ }
  $('#theme').addEventListener('click', () => {
    const next = dark() ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem('leads-theme', next); } catch { /* ignore */ }
  });
}

let lastW = 0;
new ResizeObserver(debounce(() => {
  const w = Math.round(($('#c-lots') || document.body).clientWidth);
  if (agg && Math.abs(w - lastW) > 6) { lastW = w; renderCharts(); }
}, 120)).observe(document.body);

// -------------------------------------------------------------------- boot ---
(async () => {
  try {
    document.body.classList.add('loading');
    if (!(await load())) return;
    initChrome();
    initMap();
    bindFilters();
    renderTableHead();
    syncControls();
    refresh(false);
    lastW = Math.round($('#c-lots').clientWidth);
    setTimeout(() => map.invalidateSize(), 50);
  } catch (err) {
    $('#k-sub').textContent = 'Could not load the data. Please reload the page.';
    console.error(err);
  } finally {
    document.body.classList.remove('loading');
  }
})();
})();
