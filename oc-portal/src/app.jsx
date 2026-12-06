// StrataFlow Portal — one-stop portal for self-managed owners corporations (Victoria).
import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import {
  buildObligations, complianceScore, checkInvariants, tierOf, reqsOf, totals, arrearsSummary, fundBalances, setupSteps, fmtDate,
  todayIso, fmtMoney, lotLabel, thresholds, TIER_DEFS, currentFy, lastAgm, addMonths, effectiveDueDate, daysBetween,
} from '../../oc-core/src/index.js';
import { live, demo } from './store.js';
import { Button, Card, PageHeader, Badge, Stat, Empty, ToastHost, ConfirmHost, useToast, Ref, D, cx, FormModal, Field, Input, Textarea } from './ui.jsx';
import { SetupWizard } from './setup.jsx';
import { LeviesPage, MoneyPage } from './pages-money.jsx';
import { MeetingsPage } from './pages-meetings.jsx';
import { RegisterPage, InsurancePage, RepairsPage, CertificatesPage, DisputesPage, DocumentsPage, SettingsPage } from './pages-records.jsx';
import { AssistantPage } from './assistant.jsx';
import { RulesPage, SafetyPage } from './pages-safety.jsx';

import { OcCtx, useOc, go } from './ctx.js';

const NAV = [
  ['dashboard', 'Home', 'M3 10.5 12 3l9 7.5V21H3z'],
  ['compliance', 'Compliance', 'M9 12l2 2 4-4M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z'],
  ['levies', 'Levies & arrears', 'M4 6h16v12H4zM4 10h16'],
  ['money', 'Money', 'M12 3v18M17 7.5C17 5.6 14.8 5 12 5s-5 .9-5 3 2.2 2.6 5 3.2 5 1.3 5 3.3-2.2 3-5 3-5-.8-5-2.6'],
  ['meetings', 'Meetings & votes', 'M4 5h16v11H8l-4 4z'],
  ['register', 'Lots & register', 'M5 4h14v16H5zM9 8h6M9 12h6M9 16h4'],
  ['insurance', 'Insurance', 'M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z'],
  ['safety', 'Fire safety', 'M12 3c3 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-5 3-7 1 2 1 3 3 4 0-3-1-5 0-8z'],
  ['rules', 'Rules', 'M6 3h12v18H6zM9 7h6M9 11h6M9 15h3'],
  ['repairs', 'Repairs', 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z'],
  ['certificates', 'Certificates', 'M6 3h9l3 3v15H6zM9 12h6M9 16h6'],
  ['disputes', 'Disputes', 'M12 3v18M5 7h14M5 7l-3 7h6zM19 7l-3 7h6z'],
  ['documents', 'Documents', 'M4 6h6l2 2h8v11H4z'],
  ['assistant', 'Ask StrataFlow', 'M12 3a9 9 0 1 0 4 17l4 1-1-4A9 9 0 0 0 12 3z'],
  ['settings', 'Settings', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15l1.6 1-2 3.4-1.8-.7a8 8 0 0 1-2.2 1.3L14.7 22h-4l-.3-2a8 8 0 0 1-2.2-1.3l-1.8.7-2-3.4 1.6-1a8 8 0 0 1 0-2.6L4.4 11l2-3.4 1.8.7a8 8 0 0 1 2.2-1.3L10.7 3h4l.3 2a8 8 0 0 1 2.2 1.3l1.8-.7 2 3.4-1.6 1a8 8 0 0 1 0 2.6z'],
];

const Icon = ({ d }) => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;

function useHashRoute() {
  const read = () => (window.location.hash.replace(/^#\/?/, '').split('?')[0] || 'dashboard');
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => { setRoute(read()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return [route, (r) => { window.location.hash = `#/${r}`; }];
}


// ------------------------------------------------------------ dashboard

function Dashboard() {
  const { oc, today, role, lotId } = useOc();
  const obligations = useMemo(() => buildObligations(oc, today), [oc, today]);
  const score = complianceScore(obligations);
  const mine = obligations.filter((o) => lotId && o.assignedLotId === lotId && !['done', 'info'].includes(o.status));
  const open = [...mine, ...obligations.filter((o) => ['overdue', 'due_soon'].includes(o.status) && !mine.includes(o))];
  const arrears = arrearsSummary(oc, today);
  const bal = fundBalances(oc, today);
  const issues = useMemo(() => checkInvariants(oc), [oc]);
  const tier = tierOf(oc);
  const last = lastAgm(oc);
  const th = thresholds(oc);
  const myLot = oc.lots.find((l) => l.id === lotId);
  const steps = useMemo(() => setupSteps(oc, today), [oc, today]);
  const stepsDone = steps.filter((x) => x.done).length;
  const settingUp = role === 'admin' && !oc.settings.onboardingDismissed && stepsDone < steps.length;

  return (
    <>
      <PageHeader title={oc.profile.name || 'Your owners corporation'}
        sub={<>{oc.profile.planNumber || 'Plan not set'} · {oc.lots.length} lots · Tier {tier} <Ref>s 7</Ref> · self-managed</>}
        actions={role === 'admin' && <Button kind="primary" onClick={() => go('assistant')}>Ask StrataFlow</Button>} />

      <div className="stats">
        {settingUp
          ? <Stat label="Getting set up" value={`${stepsDone} of ${steps.length}`} sub="Finish the checklist below" />
          : <Stat label="Compliance health" value={`${score}%`} sub={`${open.length} item${open.length === 1 ? '' : 's'} need attention`} tone={score >= 90 ? 'green' : score >= 70 ? 'amber' : 'red'} />}
        <Stat label="Cash at bank" value={fmtMoney(bal.total)} sub={`Admin ${fmtMoney(bal.admin)}${bal.maintenance ? ` · Maintenance ${fmtMoney(bal.maintenance)}` : ''}`} />
        <Stat label="Fees overdue" value={fmtMoney(arrears.cents)} sub={arrears.count ? `${arrears.count} instalment(s)` : 'Everyone is up to date'} tone={arrears.cents ? 'red' : 'green'} />
        <Stat label="Next AGM due by" value={tier === 5 ? 'Not required' : last ? <D d={addMonths(last.date, 15)} /> : 'Schedule one'} sub={last ? `Last held ${last.date}` : 'No AGM recorded'} />
      </div>

      {settingUp && <SetupChecklist steps={steps} />}
      <WhatsNew />

      <div className="grid2">
        <Card title="What needs doing" action={<Button size="sm" onClick={() => go('compliance')}>Full calendar</Button>} pad={false}>
          {open.length ? (
            <ul className="todo">
              {open.slice(0, 8).map((o) => (
                <li key={o.key}><a href={`#/${o.route || 'compliance'}`}>
                  <Badge status={o.status} />
                  <div><strong>{o.title}</strong><div className="muted small">{[o.due && `Due ${fmtDate(o.due)}`, o.ref, o.assignedLotId && (o.assignedLotId === lotId ? 'Assigned to you' : `Assigned to ${lotLabel(oc, o.assignedLotId)}`)].filter(Boolean).join(' · ')}</div></div>
                </a></li>
              ))}
            </ul>
          ) : <Empty title="You're all caught up">Nothing is overdue or due in the next 30 days.</Empty>}
        </Card>

        <div className="stack">
          {myLot && (
            <Card title={`Your lot — ${lotLabel(oc, myLot.id)}`}>
              <MyLot lot={myLot} />
            </Card>
          )}
          <Card title="How decisions work in your OC">
            <ul className="facts">
              <li><strong>{th.quorumLots} of {oc.lots.length}</strong> lots make a quorum <Ref>s 77</Ref></li>
              <li><strong>Majority</strong> of votes cast passes an ordinary resolution <Ref>s 89</Ref></li>
              <li><strong>{th.specialLots} of {oc.lots.length}</strong> lots for a special resolution (e.g. rule changes) <Ref>s 96</Ref></li>
              <li>Spending OC money needs an OC decision — the chairperson has no authority alone</li>
              <li>{TIER_DEFS[tier]}: {reqsOf(oc).committee} committee, {reqsOf(oc).audit} audit, maintenance plan {reqsOf(oc).maintenancePlan}</li>
            </ul>
          </Card>
          {issues.length > 0 && (
            <Card title="Data health">
              <ul className="facts">{issues.map((i) => <li key={i.code + i.message}><Badge status={i.severity === 'error' ? 'overdue' : 'due_soon'}>{i.severity}</Badge> {i.message}</li>)}</ul>
            </Card>
          )}
        </div>
      </div>

      <Card title="Recent activity" pad={false}>
        <ul className="activity">
          {[...oc.audit].reverse().slice(0, 8).map((a, i) => (
            <li key={i}><span className="muted small nowrap">{fmtDate(a.at.slice(0, 10))}</span><span>{a.summary}</span><span /></li>
          ))}
        </ul>
      </Card>
    </>
  );
}

function SetupChecklist({ steps }) {
  const { run } = useOc();
  const next = steps.find((x) => !x.done);
  return (
    <Card title="Getting started" action={<Button size="sm" onClick={() => run('dismissOnboarding', { dismissed: true })}>Hide checklist</Button>} pad={false}>
      <ol className="setup">
        {steps.map((x) => (
          <li key={x.key} className={cx(x.done && 'done', x === next && 'next')}>
            <span className="setup-mark" aria-hidden="true">{x.done ? '✓' : ''}</span>
            <div><strong>{x.title}</strong><div className="muted small">{x.why}</div></div>
            {!x.done && <a className={cx('btn', 'btn-sm', x === next ? 'btn-primary' : 'btn-secondary')} href={`#/${x.route}`}>{x === next ? 'Start' : 'Open'}<span className="sr-only"> — {x.title}</span></a>}
            {x.done && <span className="sr-only">done</span>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** Changes made by others since this browser last looked (kept per OC in localStorage). */
function WhatsNew() {
  const { oc, userId } = useOc();
  const key = `sf.seen.${oc.id}`;
  const [seen, setSeen] = useState(() => { try { return localStorage.getItem(key) || ''; } catch { return ''; } });
  const latest = (oc.audit || []).at(-1)?.at || '';
  useEffect(() => {
    // First visit: start from now rather than showing the whole history.
    if (!seen && latest) { try { localStorage.setItem(key, latest); } catch { /* ignore */ } setSeen(latest); }
  }, [seen, latest, key]);
  const fresh = seen ? (oc.audit || []).filter((a) => a.at > seen && a.by !== userId && a.summary).reverse() : [];
  if (!fresh.length) return null;
  const markSeen = () => { try { localStorage.setItem(key, latest); } catch { /* ignore */ } setSeen(latest); };
  return (
    <Card title={<>New since your last visit <Badge status="due_soon">{fresh.length}</Badge></>} action={<Button size="sm" onClick={markSeen}>Mark as seen</Button>}>
      <ul className="activity">{fresh.slice(0, 8).map((a, i) => (
        <li key={i}><span className="muted small nowrap">{fmtDate(a.at.slice(0, 10))}</span><span>{a.summary}</span><span /></li>))}
      </ul>
      {fresh.length > 8 && <p className="muted small">and {fresh.length - 8} more in the activity log.</p>}
    </Card>
  );
}

function MyLot({ lot }) {
  const { oc, today, toast } = useOc();
  const levies = oc.levies.filter((l) => l.lotId === lot.id && !l.voided && l.issueDate <= today);
  const owingOf = (l) => Math.max(0, l.amountCents - (l.payments || []).reduce((a, p) => a + p.amountCents, 0));
  const owing = levies.reduce((s, l) => s + owingOf(l), 0);
  // "Pay now": what is due — fees whose fee-notice due date has passed or falls within 30 days.
  const payable = levies.filter((l) => owingOf(l) > 0 && effectiveDueDate(l) && daysBetween(today, effectiveDueDate(l)) <= 30);
  const payNow = payable.reduce((s, l) => s + owingOf(l), 0);
  const overdue = payable.some((l) => effectiveDueDate(l) < today);
  const firstDue = payable.map((l) => effectiveDueDate(l)).sort()[0];
  const next = oc.levies.filter((l) => l.lotId === lot.id && !l.voided && owingOf(l) > 0 && (effectiveDueDate(l) || l.dueDate) >= today).sort((a, b) => ((effectiveDueDate(a) || a.dueDate) < (effectiveDueDate(b) || b.dueDate) ? -1 : 1))[0];
  const openBallots = oc.motions.filter((m) => m.via === 'ballot' && m.status === 'open');
  const bank = oc.profile.bank || {};
  const ref = `LOT${lot.number}`;
  const copy = (text, what) => { try { navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { /* ignore */ } };
  return (
    <>
      {payNow > 0 && (
        <div className={`paynow ${overdue ? 'paynow-late' : ''}`} role="region" aria-label="Pay now">
          <div className="row between wrap">
            <div><div className="muted small">{overdue ? 'Overdue — please pay now' : 'To pay'}</div><div className="paynow-amt">{fmtMoney(payNow)}</div>
              <div className="small muted">{overdue ? <>Was due <D d={firstDue} /></> : <>Due <D d={firstDue} /></>}</div></div>
            <a className="btn btn-sm" href="#/levies">See details</a>
          </div>
          {bank.account ? (
            <ul className="facts small">
              <li>Account name <strong>{bank.name || 'Owners corporation'}</strong></li>
              <li>BSB <strong>{bank.bsb}</strong> <button type="button" className="linkbtn" onClick={() => copy(bank.bsb, 'BSB')}>Copy</button> · Account <strong>{bank.account}</strong> <button type="button" className="linkbtn" onClick={() => copy(bank.account, 'Account number')}>Copy</button></li>
              <li>Reference <strong>{ref}</strong> <button type="button" className="linkbtn" onClick={() => copy(ref, 'Reference')}>Copy</button> — always include it so your payment is matched</li>
            </ul>
          ) : <p className="small">Payment details haven't been entered yet — ask your secretary.</p>}
          {overdue && <p className="small muted">Having trouble paying? Talk to your secretary about a payment plan.</p>}
        </div>
      )}
      <ul className="facts">
        <li>Balance owing: <strong>{fmtMoney(owing)}</strong></li>
        {next && <li>Next fee: <strong>{fmtMoney(owingOf(next))}</strong> {effectiveDueDate(next) ? <>due <D d={effectiveDueDate(next)} /></> : <>— fee notice to come (scheduled <D d={next.dueDate} />)</>}</li>}
        <li>Lot entitlement {lot.entitlement} · liability {lot.liability} of {totals(oc).liability}</li>
        {openBallots.length > 0 && <li><a href="#/meetings">{openBallots.length} ballot(s) open for your vote →</a></li>}
      </ul>
    </>
  );
}

// ------------------------------------------------------------ compliance

function CompliancePage() {
  const { oc, today, role, run, lotId } = useOc();
  const [filter, setFilter] = useState('open');
  const [completing, setCompleting] = useState(null);
  const [note, setNote] = useState('');
  const obligations = useMemo(() => buildObligations(oc, today), [oc, today]);
  const shown = obligations.filter((o) => (filter === 'all' ? true : filter === 'open' ? !['done', 'info'].includes(o.status) : o.status === filter));
  const tier = tierOf(oc);
  const req = reqsOf(oc);

  return (
    <>
      <PageHeader title="Compliance calendar" sub={<>Every obligation for a tier {tier} OC, worked out from your records. <Ref>Owners Corporations Act 2006 (Vic)</Ref></>} />
      <Card className="tierbox">
        <div className="tier-grid">
          {Object.entries({ AGM: req.agm, 'Financial statements': req.financialStatements, Audit: req.audit, Committee: req.committee, Insurance: req.insurance, 'Maintenance plan': req.maintenancePlan, Register: req.register }).map(([k, v]) => (
            <div key={k}><div className="muted small">{k}</div><strong className={cx('req', v)}>{v.replace(/_/g, ' ')}</strong></div>
          ))}
        </div>
      </Card>
      <div className="seg">
        {[['open', 'Needs action'], ['overdue', 'Overdue'], ['due_soon', 'Due soon'], ['upcoming', 'Upcoming'], ['done', 'Done'], ['all', 'All']].map(([k, l]) => (
          <button key={k} className={cx(filter === k && 'on')} onClick={() => setFilter(k)}>{l} <span className="muted">{obligations.filter((o) => (k === 'all' ? true : k === 'open' ? !['done', 'info'].includes(o.status) : o.status === k)).length}</span></button>
        ))}
      </div>
      <div className="oblist">
        {shown.length === 0 && <Empty title="Nothing here">No obligations match this filter.</Empty>}
        {shown.map((o) => (
          <article key={o.key} className={cx('ob', `ob-${o.status}`)}>
            <div className="ob-h">
              <Badge status={o.status} />
              <h3>{o.title}</h3>
              {!o.required && <span className="muted small">optional / good practice</span>}
              <span className="grow" />
              {o.due && <span className="muted small">Due <D d={o.due} /></span>}
            </div>
            <p>{o.why}</p>
            {o.how && <p className="muted">{o.how}</p>}
            <div className="ob-f">
              {o.ref && <Ref>{o.ref}</Ref>}
              <span className="grow" />
              {o.assignedLotId && <span className="assignee">{o.assignedLotId === lotId ? 'Assigned to you' : `Assigned to ${lotLabel(oc, o.assignedLotId)}`}</span>}
              {role === 'admin' && o.status !== 'done' && o.status !== 'info' && (
                <select className="inp inp-sm" aria-label={`Assign “${o.title}” to`} value={o.assignedLotId || ''} onChange={(e) => run('assignObligation', { key: o.key, lotId: e.target.value || null, title: o.title })}>
                  <option value="">Assign to…</option>{oc.lots.map((l) => <option key={l.id} value={l.id}>{lotLabel(oc, l.id)}</option>)}
                </select>
              )}
              {o.completion && <span className="muted small">Marked done {o.completion.at}: {o.completion.note}</span>}
              {o.route && o.route !== 'compliance' && <Button size="sm" onClick={() => go(o.route)}>Open</Button>}
              {o.status !== 'done' && o.status !== 'info' && (role === 'admin' ? /^(fs-|audit-|bas-|isr-notice-|first-meeting|bank-account)/.test(o.key) : o.assignedLotId && o.assignedLotId === lotId) && (
                <Button size="sm" onClick={() => { setCompleting(o); setNote(''); }}>Mark done</Button>
              )}
              {role === 'admin' && o.completion && <Button size="sm" onClick={() => run('reopenObligation', { key: o.key })}>Reopen</Button>}
            </div>
          </article>
        ))}
      </div>
      {completing && (
        <FormModal title="Mark as done" onClose={() => setCompleting(null)} submitLabel="Record"
          onSubmit={() => run('completeObligation', { key: completing.key, title: completing.title, note })}>
          <p className="muted">{completing.title}</p>
          <Field label="What was done? (kept as evidence in the audit trail)" wide><Textarea value={note} onChange={setNote} rows={3} placeholder="e.g. Statements prepared by treasurer, saved in Documents" /></Field>
        </FormModal>
      )}
    </>
  );
}

// ------------------------------------------------------------ shell

const ICON = Object.fromEntries(NAV.map(([k, , d]) => [k, d]));
const LABEL = Object.fromEntries(NAV.map(([k, l]) => [k, l]));
// Grouped navigation. Owners get a shorter menu focused on what they do.
const ADMIN_GROUPS = [
  [null, ['dashboard', 'compliance']],
  ['Money', ['levies', 'money']],
  ['Decisions', ['meetings']],
  ['Property', ['repairs', 'insurance', 'safety']],
  ['Records', ['register', 'rules', 'documents', 'certificates', 'disputes']],
  ['Help', ['assistant', 'settings']],
];
const OWNER_GROUPS = [
  [null, ['dashboard', 'levies', 'meetings']],
  ['Property', ['repairs', 'insurance', 'safety']],
  ['Records', ['register', 'rules', 'documents', 'disputes', 'compliance', 'money']],
  ['Help', ['assistant', 'settings']],
];
const OWNER_LABELS = { levies: 'My fees', money: 'OC accounts', compliance: 'OC obligations' };

function Shell({ store, session, onSwitch, onSignOut }) {
  const [route] = useHashRoute();
  const toast = useToast();
  const [state, setState] = useState(session);
  const [navOpen, setNavOpen] = useState(false);
  const today = todayIso();

  // Latest OC, so several actions in a row (bulk notices, invites) each build on the last.
  const ocRef = useRef(state.oc);
  ocRef.current = state.oc;
  const run = useCallback(async (type, payload) => {
    try {
      const out = await store.run(ocRef.current, type, payload);
      ocRef.current = out.oc;
      setState((s) => ({ ...s, oc: out.oc }));
      if (out.result?.summary) toast(out.result.warnings?.length ? `${out.result.summary}. ${out.result.warnings.join('. ')}.` : out.result.summary, out.result.warnings?.length ? 'warn' : 'ok');
      return out.result;
    } catch (err) {
      if (err.latest) { ocRef.current = err.latest; setState((s) => ({ ...s, oc: err.latest })); }
      throw err;
    }
  }, [state.oc, store, toast]);

  // Email a notice/invitation through the server, which validates, sends and records it.
  const send = useCallback(async (kind, payload) => {
    try {
      const out = await store.send(ocRef.current, kind, payload);
      ocRef.current = out.oc;
      setState((s) => ({ ...s, oc: out.oc }));
      const r = out.result || {};
      toast(`${r.summary}${r.postLots?.length ? ` — post a printed copy to ${r.postLots.join(', ')}` : ''}`, r.postLots?.length ? 'warn' : 'ok');
      return r;
    } catch (err) {
      if (err.latest) { ocRef.current = err.latest; setState((s) => ({ ...s, oc: err.latest })); }
      throw err;
    }
  }, [state.oc, store, toast]);

  useEffect(() => {
    if (!navOpen) return undefined;
    const onKey = (e) => e.key === 'Escape' && setNavOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navOpen]);

  const ctx = { ...state, today, run, send, store, toast, emailEnabled: Boolean(state.emailEnabled), setOc: (oc) => setState((s) => ({ ...s, oc })) };
  const pages = {
    dashboard: Dashboard, compliance: CompliancePage, levies: LeviesPage, money: MoneyPage, meetings: MeetingsPage,
    register: RegisterPage, insurance: InsurancePage, repairs: RepairsPage, certificates: CertificatesPage,
    disputes: DisputesPage, documents: DocumentsPage, rules: RulesPage, safety: SafetyPage, assistant: AssistantPage, settings: SettingsPage,
  };
  const Page = pages[route] || Dashboard;
  const admin = state.role === 'admin';
  const groups = admin ? ADMIN_GROUPS : OWNER_GROUPS;
  const label = (k) => (!admin && OWNER_LABELS[k]) || LABEL[k];
  const overdue = useMemo(() => buildObligations(state.oc, today).filter((o) => o.status === 'overdue').length, [state.oc, today]);
  useEffect(() => { document.title = `${label(route) || 'Home'} — ${state.oc.profile.name || 'StrataFlow Portal'}`; }, [route, state.oc.profile.name]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <OcCtx.Provider value={ctx}>
      <a className="skip" href="#main">Skip to content</a>
      <div className={cx('shell', navOpen && 'nav-open')}>
        <aside className="side" id="sidenav" aria-label="Portal navigation">
          <div className="brand"><img className="logo" src="/logo-180.png" alt="" width="28" height="28" /><span>Strata<span className="brand-accent">Flow</span> Portal</span></div>
          <button className="oc-switch" onClick={onSwitch} title="Switch owners corporation">
            <strong>{state.oc.profile.name || 'Untitled OC'}</strong>
            <span>{state.oc.profile.planNumber} · {admin ? 'administrator' : 'owner'}</span>
          </button>
          <nav>
            {groups.map(([title, keys]) => (
              <div key={title || 'main'} className="nav-group">
                {title && <div className="nav-h">{title}</div>}
                {keys.map((k) => (
                  <a key={k} href={`#/${k}`} aria-current={route === k ? 'page' : undefined} className={cx('nav', route === k && 'on')} onClick={() => setNavOpen(false)}>
                    <Icon d={ICON[k]} /><span>{label(k)}</span>
                    {k === 'compliance' && admin && overdue > 0 && <span className="dot" aria-label={`${overdue} overdue`}>{overdue}</span>}
                  </a>
                ))}
              </div>
            ))}
          </nav>
          <div className="side-f">
            {store.mode === 'demo'
              ? <><Badge status="due_soon">Demo mode</Badge><Button size="sm" onClick={() => { demo.reset(); window.location.reload(); }}>Reset demo</Button><a className="small" href="/login.html?next=/oc/">Sign in for real use →</a></>
              : <><span className="muted small">{state.email}</span><Button size="sm" onClick={onSignOut}>Sign out</Button></>}
          </div>
        </aside>
        {navOpen && <div className="scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />}
        <div className="main">
          <div className="topbar">
            <button className="burger" aria-label="Menu" aria-expanded={navOpen} aria-controls="sidenav" onClick={() => setNavOpen((x) => !x)}>☰</button>
            <span className="topbar-t">{label(route) || 'Home'}</span>
          </div>
          {store.mode === 'demo' && <div className="demo-banner">You're exploring a demo 3-lot OC. Changes stay in this browser. <a href="/login.html?mode=signup&next=/oc/">Create a free account</a> to manage your own.</div>}
          <main className="content" id="main" tabIndex={-1}><Page /></main>
          <footer className="foot muted small">General information based on the Owners Corporations Act 2006 (Vic) and Regulations 2018 — not legal advice. StrataFlow Portal is software your owners corporation uses itself: StrataFlow is not your OC manager and never holds OC money. Check current approved forms and fee units at consumer.vic.gov.au.</footer>
        </div>
      </div>
    </OcCtx.Provider>
  );
}

// ------------------------------------------------------------ entry: landing, picker, setup

function readJoin() {
  const j = new URLSearchParams(window.location.search).get('join') || '';
  const m = /^([\w-]{3,64})\.([0-9a-f]{48})$/.exec(j);
  return m ? { ocId: m[1], token: m[2], raw: j } : null;
}

function Landing({ onDemo, error, invite }) {
  const next = invite ? `/oc/?join=${invite.raw}` : '/oc/';
  return (
    <div className="landing">
      <div className="landing-card">
        <div className="brand big"><img className="logo" src="/logo-180.png" alt="" width="28" height="28" /><span>Strata<span className="brand-accent">Flow</span> Portal</span></div>
        {invite && <div className="callout" style={{ marginBottom: 16 }}><strong>You've been invited to your owners corporation's portal.</strong> Sign in or create a free account to accept the invitation.</div>}
        <h1>Run your owners corporation yourselves — properly.</h1>
        <p className="lead">The one-stop portal for small Victorian OCs without a manager. AGMs, fees and arrears, insurance, the register, certificates and disputes — every step checked against the Owners Corporations Act 2006.</p>
        <ul className="ticks">
          <li>Compliance calendar built from your own records</li>
          <li>Fee notices and final notices that follow s 31 and s 32</li>
          <li>AGM notice packs, ballots and minutes with quorum maths done for you</li>
          <li>OC certificates within the statutory fee cap</li>
        </ul>
        {error && <p className="form-err">{error}</p>}
        <div className="row">
          <a className="btn btn-primary" href={`/login.html?next=${encodeURIComponent(next)}`}>{invite ? 'Sign in to accept' : 'Sign in'}</a>
          {!invite && <a className="btn" href={`/login.html?mode=signup&next=${encodeURIComponent(next)}`}>Create a free account</a>}
          {invite && <a className="btn" href={`/login.html?mode=signup&next=${encodeURIComponent(next)}`}>New here? Create an account</a>}
          {!invite && <Button onClick={onDemo}>Explore the 3-lot demo</Button>}
        </div>
      </div>
    </div>
  );
}

function Picker({ ocs, user, onPick, onNew, onSignOut }) {
  return (
    <div className="landing">
      <div className="landing-card">
        <div className="brand big"><img className="logo" src="/logo-180.png" alt="" width="28" height="28" /><span>Strata<span className="brand-accent">Flow</span> Portal</span></div>
        <h1>Your owners corporations</h1>
        <p className="muted">Signed in as {user.email}</p>
        <div className="picker">
          {ocs.map((o) => (
            <button key={o.id} className="pick" onClick={() => onPick(o.id)}>
              <strong>{o.name || 'Untitled OC'}</strong>
              <span className="muted">{o.planNumber} · {o.lots} lots · {o.role}</span>
            </button>
          ))}
        </div>
        <div className="row">
          <Button kind="primary" onClick={onNew}>Set up a new owners corporation</Button>
          <Button onClick={onSignOut}>Sign out</Button>
        </div>
        <p className="muted small">Invited by your secretary? Open the invitation link they sent you while signed in, and the OC appears here.</p>
      </div>
    </div>
  );
}

function Root() {
  const [phase, setPhase] = useState('loading');
  const [store, setStore] = useState(() => (new URLSearchParams(window.location.search).get('demo') ? demo : live));
  const [list, setList] = useState(null);
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');

  const open = useCallback(async (s, id) => {
    setPhase('loading');
    try {
      const data = await s.get(id);
      try { localStorage.setItem('aistrata.lastOc', id); } catch { /* ignore */ }
      setSession(data);
      setPhase('app');
    } catch (err) {
      setError(err.message);
      setPhase('picker');
    }
  }, []);

  const boot = useCallback(async (s) => {
    setPhase('loading');
    try {
      const data = await s.list();
      setList(data);
      if (s.mode === 'demo') return open(s, data.ocs[0].id);
      const invite = readJoin();
      if (invite) {
        try {
          const j = await s.join(invite.ocId, invite.token);
          window.history.replaceState(null, '', '/oc/');
          return open(s, j.ocId);
        } catch (err) {
          window.history.replaceState(null, '', '/oc/');
          setError(err.message);
        }
      }
      if (!data.ocs.length) return setPhase('setup');
      let last = null;
      try { last = localStorage.getItem('aistrata.lastOc'); } catch { /* ignore */ }
      const pick = data.ocs.find((o) => o.id === last) || (data.ocs.length === 1 ? data.ocs[0] : null);
      if (pick) return open(s, pick.id);
      setPhase('picker');
    } catch (err) {
      if (err.status === 401) setPhase('landing');
      else { setError(err.status === 404 || err.status === 502 ? 'The portal service is not reachable from here. You can still explore the demo.' : err.message); setPhase('landing'); }
    }
  }, [open]);

  useEffect(() => { boot(store); }, [store, boot]);

  const startDemo = () => {
    const u = new URL(window.location.href);
    u.searchParams.set('demo', '1');
    window.history.replaceState(null, '', u.toString());
    setStore(demo);
  };
  const signOut = async () => {
    await store.logout();
    try { localStorage.removeItem('aistrata.lastOc'); } catch { /* ignore */ }
    window.location.href = '/oc/';
  };

  if (phase === 'loading') return <div className="loading"><span className="spinner" /> Loading…</div>;
  if (phase === 'landing') return <Landing onDemo={startDemo} error={error} invite={readJoin()} />;
  if (phase === 'picker') return <>{error && <div className="demo-banner">{error}</div>}<Picker ocs={list?.ocs || []} user={list?.user || {}} onPick={(id) => open(store, id)} onNew={() => setPhase('setup')} onSignOut={signOut} /></>;
  if (phase === 'setup') {
    return <SetupWizard user={list?.user} onCancel={list?.ocs?.length ? () => setPhase('picker') : null}
      onCreate={async (body) => { const r = await store.create(body); await boot(store); return r; }} />;
  }
  return <Shell key={session.oc.id} store={store} session={session} onSwitch={() => (store.mode === 'demo' ? null : setPhase('picker'))} onSignOut={signOut} />;
}

createRoot(document.getElementById('root')).render(<ToastHost><Root /><ConfirmHost /></ToastHost>);
