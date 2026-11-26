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
  final_notice: 'red', vcat_eligible: 'red', passed: 'green', failed: 'red', interim: 'amber', interim_special: 'amber', open: 'blue',
  withdrawn: 'grey', draft: 'grey', notice_sent: 'blue', held: 'amber', minuted: 'green', reported: 'amber', quoting: 'blue',
  approved: 'blue', in_progress: 'blue', cancelled: 'grey', complaint: 'amber', meeting: 'amber', notice_to_rectify: 'red',
  cav: 'red', vcat: 'red', resolved: 'green', admin: 'blue', owner: 'grey', urgent: 'red', high: 'amber', normal: 'grey', low: 'grey',
};
const LABEL = { due_soon: 'Due soon', vcat_eligible: 'VCAT available', final_notice: 'Final notice', interim_special: 'Interim special', notice_sent: 'Notice sent', in_progress: 'In progress', notice_to_rectify: 'Notice to rectify' };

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
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    ref.current?.querySelector('input,select,textarea,button')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('modal', wide && 'modal-wide')} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header className="modal-h"><h3>{title}</h3><button className="x" onClick={onClose} aria-label="Close">×</button></header>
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
      await onSubmit();
      onClose();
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
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([k, l]) => (
        <button key={k} role="tab" aria-selected={value === k} className={cx('tab', value === k && 'on')} onClick={() => onChange(k)}>{l}</button>
      ))}
    </div>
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
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), tone === 'err' ? 7000 : 3500);
  };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">{items.map((t) => <div key={t.id} className={`toast toast-${t.tone}`}>{t.text}</div>)}</div>
    </ToastCtx.Provider>
  );
}

/** Open a generated HTML document in a new tab for printing / saving as PDF. */
export function openDocument(html) {
  const blob = new Blob([html.replace('</body>', '<script>setTimeout(()=>window.print(),400)<\/script></body>')], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const w = window.open(url, '_blank');
  if (!w) {
    const a = document.createElement('a');
    a.href = url;
    a.download = 'document.html';
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function downloadCsv(name, rows) {
  const esc = (v) => {
    const s = String(v ?? '');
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
