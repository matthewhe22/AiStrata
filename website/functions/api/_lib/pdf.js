// Render the portal's generated statutory documents (oc-core/src/documents.js) to PDF,
// so emailed notices carry a printable attachment.
//
// Workers cannot run a browser, so this is a small layout engine for the limited,
// well-formed HTML our own generators produce: headings, paragraphs, lists, tables,
// boxes and bold/italic text. It is not a general HTML renderer.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const A4 = [595.28, 841.89];
const M = 48; // margin
const W = A4[0] - 2 * M;
const VOID = new Set(['br', 'meta', 'img', 'hr', 'input', 'link']);
const INLINE = new Set(['strong', 'b', 'em', 'i', 'span', 'a', 'small', 'code', 'u', 'label']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

// ------------------------------------------------------------ tiny HTML parser
export function parseHtml(html) {
  const root = { tag: 'root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-zA-Z0-9]+)([^>]*)>|([^<]+)/gi;
  let m;
  while ((m = re.exec(String(html)))) {
    const top = stack[stack.length - 1];
    if (m[4] !== undefined) {
      top.children.push({ text: m[4].replace(/&(#?\w+);/g, (x, e) => ENTITIES[e] ?? (e[0] === '#' ? String.fromCodePoint(Number(e.slice(1))) : x)) });
      continue;
    }
    if (!m[2]) continue;
    const tag = m[2].toLowerCase();
    if (m[1]) { // closing
      const i = stack.map((n) => n.tag).lastIndexOf(tag);
      if (i > 0) stack.length = i;
      continue;
    }
    const attrs = {};
    m[3].replace(/([a-zA-Z-]+)\s*=\s*"([^"]*)"/g, (_, k, v) => { attrs[k.toLowerCase()] = v; return ''; });
    const node = { tag, attrs, children: [] };
    top.children.push(node);
    if (!VOID.has(tag) && !m[3].trim().endsWith('/')) stack.push(node);
  }
  return root;
}

const cls = (n) => ` ${n.attrs?.class || ''} `;
const find = (n, tag) => (n.tag === tag ? n : (n.children || []).map((c) => find(c, tag)).find(Boolean));

// ------------------------------------------------------------ layout
export async function htmlToPdf(html, { title = 'Document' } = {}) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator('StrataFlow Portal');
  const fonts = {
    r: await pdf.embedFont(StandardFonts.Helvetica),
    b: await pdf.embedFont(StandardFonts.HelveticaBold),
    i: await pdf.embedFont(StandardFonts.HelveticaOblique),
    bi: await pdf.embedFont(StandardFonts.HelveticaBoldOblique),
  };
  const charset = new Set(fonts.r.getCharacterSet());
  const clean = (s) => [...s].map((ch) => {
    if (charset.has(ch.codePointAt(0))) return ch;
    return { '≥': '>=', '≤': '<=', '→': '->', '←': '<-', '✓': 'v', ' ': ' ', ' ': ' ', ' ': ' ' }[ch] ?? '?';
  }).join('');
  const font = (st) => fonts[(st.b ? 'b' : '') + (st.i ? 'i' : '') || 'r'] || fonts.r;

  let page;
  let y;
  const newPage = () => { page = pdf.addPage(A4); y = A4[1] - M; };
  newPage();
  const ensure = (h) => { if (y - h < M) newPage(); };

  // Inline runs: [{ text, b, i, size, br }]
  function runsOf(node, st, out = []) {
    for (const c of node.children || []) {
      if (c.text !== undefined) out.push({ text: c.text.replace(/\s+/g, ' '), ...st });
      else if (c.tag === 'br') out.push({ br: true });
      else if (INLINE.has(c.tag) || c.tag === 'th' || c.tag === 'td') {
        runsOf(c, { ...st, b: st.b || ['strong', 'b'].includes(c.tag), i: st.i || ['em', 'i'].includes(c.tag), size: c.tag === 'small' || /small/.test(cls(c)) ? st.size * 0.88 : st.size }, out);
      } else runsOf(c, st, out); // stray block inside inline context
    }
    return out;
  }

  /** Break runs into lines that fit `width`. Returns [{ words: [{ text, st, w }], width }]. */
  function wrap(runs, width) {
    const lines = [];
    let line = [];
    let lw = 0;
    const push = () => { lines.push({ words: line, width: lw }); line = []; lw = 0; };
    for (const r of runs) {
      if (r.br) { push(); continue; }
      const f = font(r);
      const parts = clean(r.text).split(/(\s+)/);
      for (const part of parts) {
        if (!part) continue;
        const isSpace = /^\s+$/.test(part);
        if (isSpace && !line.length) continue;
        const text = isSpace ? ' ' : part;
        let w = f.widthOfTextAtSize(text, r.size);
        if (!isSpace && lw + w > width && line.length) {
          while (line.length && line[line.length - 1].text === ' ') lw -= line.pop().w;
          push();
        }
        if (!isSpace && w > width) { // very long word: hard-break
          let chunk = '';
          for (const ch of text) {
            if (f.widthOfTextAtSize(chunk + ch, r.size) > width) { line.push({ text: chunk, st: r, w: f.widthOfTextAtSize(chunk, r.size) }); push(); chunk = ''; }
            chunk += ch;
          }
          w = f.widthOfTextAtSize(chunk, r.size);
          line.push({ text: chunk, st: r, w }); lw += w;
          continue;
        }
        line.push({ text, st: r, w });
        lw += w;
      }
    }
    if (line.length) push();
    return lines.filter((l) => l.words.some((w) => w.text.trim()));
  }

  const lineH = (l, fallback) => Math.max(fallback, ...l.words.map((w) => w.st.size)) * 1.32;

  function drawLines(lines, x, size, { color = rgb(0.07, 0.07, 0.07), bar = null } = {}) {
    for (const l of lines) {
      const h = lineH(l, size);
      ensure(h);
      y -= h;
      let cx = x;
      for (const w of l.words) {
        if (w.text !== ' ') page.drawText(w.text, { x: cx, y: y + h * 0.24, size: w.st.size, font: font(w.st), color });
        cx += w.w;
      }
      if (bar) page.drawRectangle({ x: x - 9, y, width: 2.5, height: h, color: bar });
    }
  }

  function paragraph(runs, { x = M, width = W, size = 9.5, gap = 5, bar = null } = {}) {
    const lines = wrap(runs, width);
    if (!lines.length) return;
    drawLines(lines, x, size, { bar });
    y -= gap;
  }

  function table(node, { x = M, width = W }) {
    const rows = [];
    const collect = (n) => (n.children || []).forEach((c) => { if (c.tag === 'tr') rows.push(c); else if (c.tag) collect(c); });
    collect(node);
    if (!rows.length) return;
    const cellsOf = (r) => (r.children || []).filter((c) => c.tag === 'td' || c.tag === 'th');
    const ncol = Math.max(...rows.map((r) => cellsOf(r).reduce((n, c) => n + (Number(c.attrs.colspan) || 1), 0)));
    // column widths: proportional to content length, with a floor
    const len = Array(ncol).fill(4);
    for (const r of rows) {
      let k = 0;
      for (const c of cellsOf(r)) {
        const span = Number(c.attrs.colspan) || 1;
        if (span === 1) len[k] = Math.max(len[k], Math.min(60, runsOf(c, { size: 9 }).map((x) => x.text || '').join('').trim().length));
        k += span;
      }
    }
    const total = len.reduce((a, b) => a + b, 0);
    const colW = len.map((l) => Math.max(48, (l / total) * width));
    const scale = width / colW.reduce((a, b) => a + b, 0);
    for (let i = 0; i < ncol; i += 1) colW[i] *= scale;
    const pad = 4;
    for (const r of rows) {
      const cells = cellsOf(r);
      const total = /total/.test(cls(r));
      let k = 0;
      const laid = cells.map((c) => {
        const span = Number(c.attrs.colspan) || 1;
        const w = colW.slice(k, k + span).reduce((a, b) => a + b, 0);
        const cx = x + colW.slice(0, k).reduce((a, b) => a + b, 0);
        k += span;
        const head = c.tag === 'th';
        const lines = wrap(runsOf(c, { size: 8.6, b: head || total }), w - 2 * pad);
        const right = /\bn\b/.test(cls(c));
        return { c, w, cx, head, lines, right };
      });
      const h = Math.max(14, ...laid.map((l) => l.lines.reduce((n, ln) => n + lineH(ln, 8.6), 0) + 2 * pad));
      ensure(h);
      y -= h;
      for (const l of laid) {
        if (l.head) page.drawRectangle({ x: l.cx, y, width: l.w, height: h, color: rgb(0.93, 0.94, 0.96) });
        let ty = y + h - pad;
        for (const ln of l.lines) {
          const lh = lineH(ln, 8.6);
          ty -= lh;
          let cx = l.right ? l.cx + l.w - pad - ln.width : l.cx + pad;
          for (const w of ln.words) {
            if (w.text !== ' ') page.drawText(w.text, { x: cx, y: ty + lh * 0.24, size: w.st.size, font: font(w.st), color: rgb(0.07, 0.07, 0.07) });
            cx += w.w;
          }
        }
      }
      page.drawLine({ start: { x, y }, end: { x: x + width, y }, thickness: total ? 1 : 0.4, color: rgb(0.75, 0.76, 0.78) });
    }
    y -= 8;
  }

  // Walk blocks
  function block(node, ctx) {
    let pending = [];
    const flush = () => { if (pending.length) { paragraph(pending, ctx); pending = []; } };
    let n = 0;
    for (const c of node.children || []) {
      if (c.text !== undefined || INLINE.has(c.tag) || c.tag === 'br') {
        if (c.text !== undefined) pending.push({ text: c.text.replace(/\s+/g, ' '), size: ctx.size, b: ctx.b, i: ctx.i });
        else if (c.tag === 'br') pending.push({ br: true });
        else pending.push(...runsOf({ children: [c] }, { size: ctx.size, b: ctx.b, i: ctx.i }));
        continue;
      }
      flush();
      const k = cls(c);
      if (['style', 'script', 'title', 'head', 'button'].includes(c.tag) || /noprint/.test(k)) continue;
      if (c.tag === 'h1') { y -= 2; paragraph(runsOf(c, { size: 16, b: true }), { ...ctx, size: 16, gap: 4 }); continue; }
      if (c.tag === 'h2') {
        y -= 6; ensure(30);
        paragraph(runsOf(c, { size: 11.5, b: true }), { ...ctx, size: 11.5, gap: 2 });
        page.drawLine({ start: { x: ctx.x, y: y + 1 }, end: { x: ctx.x + ctx.width, y: y + 1 }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });
        y -= 5; continue;
      }
      if (c.tag === 'h3') { y -= 3; paragraph(runsOf(c, { size: 10, b: true }), { ...ctx, size: 10, gap: 2 }); continue; }
      if (c.tag === 'table') { table(c, ctx); continue; }
      if (c.tag === 'ul' || c.tag === 'ol') {
        let i = 0;
        for (const li of (c.children || []).filter((x) => x.tag === 'li')) {
          i += 1;
          const marker = c.tag === 'ol' ? `${i}.` : '•';
          const before = y;
          paragraph(runsOf(li, { size: ctx.size }), { ...ctx, x: ctx.x + 18, width: ctx.width - 18, gap: 2 });
          if (y < before) page.drawText(marker, { x: ctx.x + 2, y: before - ctx.size * 1.32 + ctx.size * 1.32 * 0.24, size: ctx.size, font: fonts.r });
        }
        y -= 4; continue;
      }
      if (/\bhead\b/.test(k)) { // letterhead: title block then right-hand meta
        for (const part of (c.children || []).filter((x) => x.tag)) block({ children: [part] }, ctx);
        page.drawLine({ start: { x: ctx.x, y: y + 2 }, end: { x: ctx.x + ctx.width, y: y + 2 }, thickness: 1.6, color: rgb(0.12, 0.22, 0.39) });
        y -= 8; continue;
      }
      if (/\bsig\b/.test(k)) {
        y -= 30; ensure(20);
        const parts = (c.children || []).filter((x) => x.tag);
        const w = (ctx.width - 24 * (parts.length - 1)) / Math.max(1, parts.length);
        parts.forEach((p, idx) => {
          const x = ctx.x + idx * (w + 24);
          page.drawLine({ start: { x, y }, end: { x: x + w, y }, thickness: 0.6, color: rgb(0, 0, 0) });
          page.drawText(clean(runsOf(p, { size: 8.5 }).map((r) => r.text || '').join('').trim()), { x, y: y - 11, size: 8.5, font: fonts.r });
        });
        y -= 20; continue;
      }
      if (/\bbox\b/.test(k)) {
        y -= 3;
        const bar = /\bwarn\b/.test(k) ? rgb(0.75, 0.22, 0.17) : rgb(0.6, 0.65, 0.72);
        block(c, { ...ctx, x: ctx.x + 10, width: ctx.width - 10, bar });
        y -= 4; continue;
      }
      if (c.tag === 'p') { paragraph(runsOf(c, { size: /small/.test(k) ? ctx.size * 0.88 : ctx.size, i: ctx.i }), ctx); n += 1; continue; }
      block(c, ctx); // div, section, body…
    }
    flush();
    return n;
  }

  const body = find(parseHtml(html), 'body') || parseHtml(html);
  block(body, { x: M, width: W, size: 9.5 });

  // page numbers
  const pages = pdf.getPages();
  pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}`, { x: A4[0] - M - 60, y: 24, size: 7.5, font: fonts.r, color: rgb(0.45, 0.45, 0.45) }));
  return pdf.save();
}

/** Base64 for an email attachment. */
export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
