// Small UI kit for the OC portal. Plain React + CSS (website/oc/styles.css).
import React, { useState, useEffect, useRef, createContext, useContext } from 'react';
import { fmtMoney, fmtDate } from '../../oc-core/src/util.js';

export const cx = (...a) => a.filter(Boolean).join(' ');

export function Button({ kind = 'secondary', size, className, ...p }) {
  return <button type="button" className={cx('btn', `btn-${kind}`, size && `btn-${size}`, className)} {...p} />;
}

export function Card({ title, action, children, className, pad = true }) {
  return (
    <section className={cx('card', className)}>
      {(title || action) && (
        <header className="card-h">
          {title && <h2>{title}</h2>}
          {action && <div className="card-a">{action}</div>}
        </header>
      )}
      <div className={pad ? 'card-b' : ''}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, sub, actions }) {
  return (
    <div className="ph">
      <div>
        <h1>{title}</h1>
        {sub && <p className="ph-sub">{sub}</p>}
      </div>
      {actions && <div className="ph-a">{actions}</div>}
    </div>
  );
}

const BADGE = {
  overdue: 'red', due_soon: 'amber', upcoming: 'blue', done: 'green', info: 'grey', paid: 'green', due: 'blue', scheduled: 'grey',
  option: 'blue', final_notice: 'red', vcat_eligible: 'red', passed: 'green', failed: 'red', interim: 'amber', interim_special: 'amber', open: 'blue',
  withdrawn: 'grey', draft: 'grey', notice_sent: 'blue', held: 'amber', minuted: 'green', reported: 'amber', quoting: 'blue',
  approved: 'blue', in_progress: 'blue', cancelled: 'grey', complaint: 'amber', meeting: 'amber', notice_to_rectify: 'red',
  cav: 'red', vcat: 'red', resolved: 'green', admin: 'blue', owner: 'grey', urgent: 'red', high: 'amber', normal: 'grey', low: 'grey',
};
const LABEL = { option: 'Option available', approved: 'Approved', draft: 'Draft', due_soon: 'Due soon', vcat_eligible: 'VCAT available', final_notice: 'Final notice', interim_special: 'Interim special', notice_sent: 'Notice sent', in_progress: 'In progress', notice_to_rectify: 'Notice to rectify' };

export function Badge({ status, children }) {
  const tone = BADGE[status] || 'grey';
  const text = children || LABEL[status] || (status ? status[0].toUpperCase() + status.slice(1).replace(/_/g, ' ') : '');
  return <span className={`badge badge-${tone}`}>{text}</span>;
}

export const Money = ({ cents, className }) => <span className={cx('num', cents < 0 && 'neg', className)}>{fmtMoney(cents)}</span>;
export const D = ({ d }) => <span className="nowrap">{fmtDate(d)}</span>;

export function Field({ label, hint, children, wide }) {
  return (
    <label className={cx('field', wide && 'field-wide')}>
      <span className="field-l">{label}</span>
      {children}
      {hint && <span className="field-h">{hint}</span>}
    </label>
  );
}

export function Input({ value, onChange, ...p }) {
  return <input className="inp" value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...p} />;
}
export function Textarea({ value, onChange, rows = 4, ...p }) {
  return <textarea className="inp" rows={rows} value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...p} />;
}
export function Select({ value, onChange, options, ...p }) {
  return (
    <select className="inp" value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...p}>
      {options.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>))}
    </select>
  );
}
export function Check({ checked, onChange, label }) {
  return (
    <label className="check">
      <input type="checkbox" checked={Boolean(checked)} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Modal({ title, onClose, children, footer, wide }) {
  const ref = useRef(null);
  const titleId = useRef(`m${Math.random().toString(36).slice(2, 8)}`).current;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onClose = () => closeRef.current();
    const opener = document.activeElement;
    const focusables = () => [...(ref.current?.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])') || [])].filter((el) => el.offsetParent !== null || el === document.activeElement);
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab') { // keep keyboard focus inside the dialog
        const els = focusables();
        if (!els.length) return;
        const first = els[0];
        const last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    // Focus the first field in the body (not the close button).
    (ref.current?.querySelector('.modal-b input:not([readonly]),.modal-b select,.modal-b textarea') || ref.current?.querySelector('.modal-f .btn-primary,.modal-f .btn-danger') || ref.current)?.focus();
    return () => { window.removeEventListener('keydown', onKey); if (opener && opener.focus) opener.focus(); };
  }, []); // run once when the dialog opens — not on every keystroke
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('modal', wide && 'modal-wide')} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref} tabIndex={-1}>
        <header className="modal-h"><h3 id={titleId}>{title}</h3><button className="x" onClick={onClose} aria-label="Close">×</button></header>
        <div className="modal-b">{children}</div>
        {footer && <footer className="modal-f">{footer}</footer>}
      </div>
    </div>
  );
}

/** A modal form wired to run(): shows server/domain errors inline. */
export function FormModal({ title, onClose, onSubmit, submitLabel = 'Save', children, wide, danger }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e?.preventDefault();
    setBusy(true);
    setErr('');
    try {
      // Returning false keeps the dialog open (multi-step forms).
      if ((await onSubmit()) !== false) onClose();
    } catch (ex) {
      setErr(ex.message || String(ex));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onClose} wide={wide}
      footer={<>
        {err && <div className="form-err" role="alert">{err}</div>}
        <Button onClick={onClose}>Cancel</Button>
        <Button kind={danger ? 'danger' : 'primary'} onClick={submit} disabled={busy}>{busy ? 'Saving…' : submitLabel}</Button>
      </>}>
      <form onSubmit={submit} className="form-grid">{children}<button type="submit" hidden /></form>
    </Modal>
  );
}

export function Empty({ title, children, action }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Stat({ label, value, sub, tone }) {
  return (
    <div className={cx('stat', tone && `stat-${tone}`)}>
      <div className="stat-l">{label}</div>
      <div className="stat-v">{value}</div>
      {sub && <div className="stat-s">{sub}</div>}
    </div>
  );
}

export function Table({ cols, rows, empty, onRow, rowKey = (r) => r.id }) {
  if (!rows.length) return empty || null;
  return (
    <div className="tbl-wrap">
      <table className="tbl">
        <thead><tr>{cols.map((c) => <th key={c.k || c.h} className={c.n ? 'n' : ''}>{c.h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} onClick={onRow ? () => onRow(r) : undefined} className={onRow ? 'click' : ''}>
              {cols.map((c) => <td key={c.k || c.h} className={c.n ? 'n' : ''} data-h={c.h}>{c.r(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  const move = (e, i) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const j = (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    onChange(tabs[j][0]);
    e.currentTarget.parentElement.children[j]?.focus();
  };
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([k, l], i) => (
        <button key={k} role="tab" aria-selected={value === k} tabIndex={value === k ? 0 : -1} className={cx('tab', value === k && 'on')} onClick={() => onChange(k)} onKeyDown={(e) => move(e, i)}>{l}</button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------ confirmation dialog
/** An accessible replacement for window.confirm(): resolves true/false. Needs <ConfirmHost/> mounted once. */
export function confirmDialog(text, { confirmLabel = 'Confirm', danger = true, title = 'Please confirm' } = {}) {
  return new Promise((resolve) => {
    window.dispatchEvent(new CustomEvent('oc-confirm', { detail: { text, confirmLabel, danger, title, resolve } }));
  });
}

export function ConfirmHost() {
  const [req, setReq] = useState(null);
  useEffect(() => {
    const on = (e) => setReq((cur) => { cur?.resolve(false); return e.detail; });
    window.addEventListener('oc-confirm', on);
    return () => window.removeEventListener('oc-confirm', on);
  }, []);
  if (!req) return null;
  const done = (v) => { req.resolve(v); setReq(null); };
  return (
    <Modal title={req.title} onClose={() => done(false)}
      footer={<><Button onClick={() => done(false)}>Cancel</Button><Button kind={req.danger ? 'danger' : 'primary'} onClick={() => done(true)}>{req.confirmLabel}</Button></>}>
      <p>{req.text}</p>
    </Modal>
  );
}

// ------------------------------------------------------------ toasts
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastHost({ children }) {
  const [items, setItems] = useState([]);
  const push = (text, tone = 'ok') => {
    const id = Math.random();
    setItems((x) => [...x, { id, text, tone }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), tone === 'ok' ? 6000 : 12000);
  };
  const close = (id) => setItems((x) => x.filter((i) => i.id !== id));
  useEffect(() => {
    const on = (e) => push(e.detail, 'warn');
    window.addEventListener('oc-toast', on);
    return () => window.removeEventListener('oc-toast', on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">{items.map((t) => <div key={t.id} className={`toast toast-${t.tone}`}><span>{t.text}</span><button className="toast-x" aria-label="Dismiss" onClick={() => close(t.id)}>×</button></div>)}</div>
    </ToastCtx.Provider>
  );
}

/** Open a generated HTML document in a new tab for printing / saving as PDF. */
/** Open a generated document in a new tab with a Print / Save as PDF bar (no automatic printing). */
export function openDocument(html, name = 'document') {
  const bar = '<div class="noprint" style="position:sticky;top:0;background:#111418;color:#fff;padding:10px 16px;display:flex;gap:12px;align-items:center;font:14px system-ui,sans-serif;z-index:9">'
    + '<span style="flex:1">Check the document, then print it or choose “Save as PDF” in the print dialog.</span>'
    + '<button onclick="window.print()" style="font:inherit;font-weight:600;background:#2563EB;color:#fff;border:0;border-radius:8px;padding:8px 14px;cursor:pointer">Print / Save as PDF</button></div>';
  const doc = html.replace(/<body([^>]*)>/, `<body$1>${bar}`);
  const blob = new Blob([doc], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const w = window.open(url, '_blank');
  if (!w) {
    const a = document.createElement('a');
    a.href = url;
    a.download = `${String(name).replace(/[^\w.-]+/g, '-').slice(0, 60) || 'document'}.html`;
    a.click();
    window.dispatchEvent(new CustomEvent('oc-toast', { detail: 'Pop-ups are blocked, so the document was downloaded instead — open it from your downloads.' }));
  }
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

export function downloadFile(name, text, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
}

export function downloadCsv(name, rows) {
  const esc = (v) => {
    let s = String(v ?? '');
    // Stop spreadsheet formula injection from text fields (names, notes).
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = rows.map((r) => r.map(esc).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = name;
  a.click();
}

export function Ref({ children }) {
  return children ? <span className="ref" title="Owners Corporations Act 2006 (Vic)">{children}</span> : null;
}
