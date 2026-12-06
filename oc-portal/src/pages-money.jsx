// Levies & arrears, budget, cash book, financial statements, GST.
import React, { useMemo, useState } from 'react';
import {
  levyStatus, outstandingCents, lotBalance, planLevyRun, budgetFor, budgetTotals, currentFy, financialYear,
  financialStatement, gstSummary, fundBalances, lotLabel, ownerNames, fmtMoney, addDays, addMonths, docs, sum, tierOf,
  currentAnnualFeesCents, STATUTORY, noticeRecipients, readBankCsv, matchDeposits, allocateDeposits, effectiveDueDate, proceedingsResolutionType, interestCents, reconciliationStatus, taxSummary, delegationsFor,
} from '../../oc-core/src/index.js';
import { useOc } from './ctx.js';
import { usableResolutions, resolutionOptions } from './resolutions.js';
import {
  Button, Card, PageHeader, Badge, Money, D, Table, Empty, FormModal, Field, Input, Select, Tabs, Stat, Check, Textarea,
  openDocument, downloadCsv, Ref, confirmDialog } from './ui.jsx';

const isAdmin = (role) => role === 'admin';

// ============================================================ Bank statement import
const MATCH_LABEL = { matched: ['paid', 'Matched'], partial: ['due_soon', 'Part matched'], duplicate: ['withdrawn', 'Already recorded'], unmatched: ['draft', 'Choose lot'] };

function BankImportModal({ onClose }) {
  const { oc, run } = useOc();
  const [rows, setRows] = useState(null);
  const [info, setInfo] = useState('');
  const read = async (file) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { setInfo('That file is too large — export a shorter date range.'); return; }
    const parsed = readBankCsv(await file.text());
    if (parsed.error) { setInfo(parsed.error); setRows(null); return; }
    const deposits = parsed.rows.filter((r) => r.amountCents > 0);
    const matches = matchDeposits(oc, deposits);
    setInfo(`${parsed.rows.length} transactions read, ${deposits.length} deposits${parsed.skipped ? `, ${parsed.skipped} lines skipped` : ''}. Withdrawals are ignored — record expenses in Money.`);
    setRows(matches.map((m, i) => ({ key: i, ...m, include: m.status === 'matched' || m.status === 'partial', lotId: m.lotId || '' })));
  };
  const set = (key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const chosen = (rows || []).filter((r) => r.include && r.lotId);
  const plan = allocateDeposits(oc, chosen.map((r) => ({ lotId: r.lotId, amountCents: r.row.amountCents, date: r.row.date, ref: r.row.description.slice(0, 80) })));
  const [holdCredit, setHoldCredit] = useState(true);
  const credits = holdCredit ? plan.leftovers.map(({ index, leftoverCents }) => ({ lotId: chosen[index].lotId, amount: (leftoverCents / 100).toFixed(2), date: chosen[index].row.date, ref: chosen[index].row.description.slice(0, 80) })) : [];
  const submit = async () => {
    if (!plan.entries.length && !credits.length) throw new Error('Tick at least one deposit with a lot.');
    await run('recordPayments', { entries: plan.entries, credits });
  };
  return (
    <FormModal wide title="Import bank statement" submitLabel={`Record ${chosen.length} payment${chosen.length === 1 ? '' : 's'}`} onClose={onClose} onSubmit={submit}>
      <div className="field-wide">
        <p className="muted small">Export the OC account’s transactions as <strong>CSV</strong> from internet banking and choose the file. Deposits are matched by the lot reference on fee notices (e.g. <code>LOT2</code>) or by amount. Nothing is saved until you confirm.</p>
        <input type="file" accept=".csv,text/csv" aria-label="Bank statement CSV" onChange={(e) => read(e.target.files[0])} />
        {info && <p className="small" role="status">{info}</p>}
      </div>
      {rows && rows.length === 0 && <p className="field-wide">No deposits in this file.</p>}
      {rows && rows.length > 0 && <div className="field-wide table-wrap">
        <table className="tbl">
          <thead><tr><th>Use</th><th>Date</th><th>Description</th><th className="n">Amount</th><th>Lot</th><th>Match</th></tr></thead>
          <tbody>{rows.map((r) => {
            const [tone, text] = MATCH_LABEL[r.status];
            return (
              <tr key={r.key}>
                <td><input type="checkbox" aria-label={`Record deposit of ${fmtMoney(r.row.amountCents)} on ${r.row.date}`} checked={r.include} disabled={!r.lotId} onChange={(e) => set(r.key, { include: e.target.checked })} /></td>
                <td><D d={r.row.date} /></td>
                <td className="small">{r.row.description}</td>
                <td className="n"><Money cents={r.row.amountCents} /></td>
                <td><select className="inp inp-sm" aria-label="Lot" value={r.lotId} onChange={(e) => set(r.key, { lotId: e.target.value, include: Boolean(e.target.value) })}>
                  <option value="">— not a fee —</option>{oc.lots.map((l) => <option key={l.id} value={l.id}>{lotLabel(oc, l.id)}</option>)}
                </select></td>
                <td><Badge status={tone}>{text}</Badge><div className="muted small">{r.why}</div></td>
              </tr>
            );
          })}</tbody>
        </table>
        {plan.leftovers.length > 0 && <Check checked={holdCredit} onChange={setHoldCredit} label={`Hold the extra ${fmtMoney(sum(plan.leftovers, (l) => l.leftoverCents))} as a credit for the lot (applied to its next fees)`} />}
        <p className="small">To record: <strong>{fmtMoney(sum(plan.entries, (e) => Math.round(Number(e.amount) * 100)))}</strong> across {plan.entries.length} fee instalment{plan.entries.length === 1 ? '' : 's'}.</p>
      </div>}
    </FormModal>
  );
}

function CreditModal({ lotId, onClose }) {
  const { oc, run, today } = useOc();
  const [f, setF] = useState({ lotId, amount: '', date: today, ref: '' });
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title={`Money received in advance — ${lotLabel(oc, lotId)}`} onClose={onClose} onSubmit={() => run('recordCredit', f)}>
      <p className="field-wide muted small">Use this for money that is not for a fee already issued — an overpayment, or fees paid early. It is held as a credit for the lot and applied to its fees later.</p>
      <Field label="Amount ($)"><Input value={f.amount} onChange={set('amount')} inputMode="decimal" /></Field>
      <Field label="Date received"><Input type="date" value={f.date} onChange={set('date')} /></Field>
      <Field label="Reference" wide><Input value={f.ref} onChange={set('ref')} /></Field>
    </FormModal>
  );
}

function RefundModal({ lotId, onClose }) {
  const { oc, run, today } = useOc();
  const open = (oc.credits || []).filter((c) => c.lotId === lotId).map((c) => ({ ...c, left: c.amountCents - c.applied.reduce((n, a) => n + a.amountCents, 0) - c.refunded.reduce((n, r) => n + r.amountCents, 0) })).filter((c) => c.left > 0);
  const [f, setF] = useState({ creditId: open[0]?.id || '', amount: '', date: today });
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title={`Refund credit — ${lotLabel(oc, lotId)}`} onClose={onClose} submitLabel="Record refund" onSubmit={() => run('refundCredit', { ...f, amount: f.amount || undefined })}>
      <Field label="Credit" wide><Select value={f.creditId} onChange={set('creditId')} options={open.map((c) => [c.id, `${fmtMoney(c.left)} left — received ${c.date}${c.ref ? ` (${c.ref})` : ''}`])} /></Field>
      <Field label="Amount ($)" hint="Leave blank to refund all of it"><Input value={f.amount} onChange={set('amount')} inputMode="decimal" /></Field>
      <Field label="Date paid back"><Input type="date" value={f.date} onChange={set('date')} /></Field>
    </FormModal>
  );
}

// ============================================================ Levies
export function LeviesPage() {
  const { role } = useOc();
  return isAdmin(role) ? <AdminLevies /> : <OwnerLevies />;
}

function AdminLevies() {
  const { oc, today, role, run, toast } = useOc();
  const [filter, setFilter] = useState('attention');
  const [modal, setModal] = useState(null);
  const fy = currentFy(oc, today);
  const budget = budgetFor(oc, fy.label);
  const live = oc.levies.filter((l) => !l.voided);
  const rows = live.map((l) => ({ ...l, st: levyStatus(oc, l, today) }))
    .filter((l) => (filter === 'all' ? true : filter === 'attention' ? ['due', 'overdue', 'final_notice', 'vcat_eligible'].includes(l.st.stage) : filter === 'fy' ? l.fy === fy.label : l.st.stage === filter))
    .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : String(a.lotId).localeCompare(b.lotId)));
  const raised = live.some((l) => l.fy === fy.label && !l.special);

  return (
    <>
      <PageHeader title="Levies & arrears" sub={<>Fees are shared by lot liability <Ref>s 28</Ref>. Fee notice → 28 days <Ref>s 31</Ref> → final notice <Ref>s 32</Ref> → VCAT <Ref>s 163</Ref>.</>}
        actions={isAdmin(role) && <>
          {budget?.status === 'approved' && !raised && <Button kind="primary" onClick={() => setModal({ type: 'raise' })}>Raise FY {fy.label} fees</Button>}
          {live.some((l) => !l.interest && l.issueDate <= today && outstandingCents(l) > 0 && !(l.notices || []).some((n) => n.type === 'fee')) && <Button kind="primary" onClick={() => setModal({ type: 'bulknotice' })}>Fee notices for all lots…</Button>}
          {live.length > 0 && <Button onClick={() => setModal({ type: 'bank' })}>Import bank statement</Button>}
          <Button onClick={() => setModal({ type: 'special' })}>Special levy</Button>
        </>} />

      {!budget && <div className="callout">No budget for FY {fy.label} yet. <a href="#/money">Prepare the budget</a>, approve it by resolution, then raise fees here.</div>}
      {budget && budget.status !== 'approved' && <div className="callout">The FY {fy.label} budget is a draft. Fees can only be raised once the OC approves it <Ref>s 23</Ref>. <a href="#/money">Open budget</a></div>}

      <div className="lotcards">
        {oc.lots.map((lot) => {
          const b = lotBalance(oc, lot.id, today);
          return (
            <div key={lot.id} className="lotcard">
              <div className="row between"><strong>{lotLabel(oc, lot.id)}</strong>{b.overdueCents > 0 ? <Badge status="overdue">Overdue</Badge> : <Badge status="paid">Up to date</Badge>}</div>
              <div className="muted small">{ownerNames(lot)}</div>
              <div className="lotcard-n"><span>Balance</span><Money cents={b.balanceCents} /></div>
              {b.overdueCents > 0 && <div className="lotcard-n red"><span>Overdue</span><Money cents={b.overdueCents} /></div>}
              {b.interestCents > 0 && <div className="lotcard-n"><span>Interest accrued</span><Money cents={b.interestCents} /></div>}
              <div className="lotcard-n muted"><span>Paid to date</span><Money cents={b.paidCents} /></div>
              {b.creditCents > 0 && <div className="lotcard-n"><span>Credit held</span><Money cents={b.creditCents} /></div>}
              {isAdmin(role) && <div className="row wrap" style={{ marginTop: 8 }}>
                {b.creditCents > 0 && b.balanceCents > 0 && <Button size="sm" kind="primary" onClick={() => run('applyCredit', { lotId: lot.id }).catch((e) => toast(e.message, 'err'))}>Apply credit</Button>}
                {b.balanceCents > 0 && <Button size="sm" kind="primary" onClick={() => setModal({ type: 'lotpay', lotId: lot.id })}>Record payment…</Button>}
                <Button size="sm" onClick={() => setModal({ type: 'credit', lotId: lot.id })}>Paid in advance…</Button>
                {(oc.credits || []).some((c) => c.lotId === lot.id && c.amountCents - c.applied.reduce((n, a) => n + a.amountCents, 0) - c.refunded.reduce((n, r) => n + r.amountCents, 0) > 0) && <Button size="sm" onClick={() => setModal({ type: 'refund', lotId: lot.id })}>Refund credit</Button>}
              </div>}
            </div>
          );
        })}
      </div>

      <Card title="Fee instalments" action={
        <select className="inp inp-sm" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter">
          <option value="attention">Due or overdue</option><option value="overdue">Overdue</option><option value="final_notice">Final notice served</option>
          <option value="vcat_eligible">VCAT available</option><option value="fy">This financial year</option><option value="paid">Paid</option><option value="all">All</option>
        </select>} pad={false}>
        <Table rows={rows} empty={<Empty title="Nothing to show">No fee instalments match this filter.</Empty>} cols={[
          { h: 'Lot', r: (l) => lotLabel(oc, l.lotId) },
          { h: 'Description', r: (l) => <>{l.description}<div className="muted small">Notice <D d={(l.notices || []).find((n) => n.type === 'fee')?.date || l.issueDate} /></div></> },
          { h: 'Due', r: (l) => (effectiveDueDate(l) ? <D d={effectiveDueDate(l)} /> : <span className="muted small">Scheduled <D d={l.dueDate} /></span>) },
          { h: 'Amount', n: true, r: (l) => <Money cents={l.amountCents} /> },
          { h: 'Owing', n: true, r: (l) => <Money cents={l.st.owingCents} /> },
          { h: 'Status', r: (l) => <Badge status={l.st.stage}>{l.st.label}</Badge> },
          { h: '', r: (l) => isAdmin(role) && (
            <div className="row-actions">
              {l.st.owingCents > 0 && <Button size="sm" onClick={() => setModal({ type: 'pay', levy: l })}>Payment</Button>}
              {l.st.owingCents > 0 && l.issueDate <= today && <Button size="sm" onClick={() => setModal({ type: 'notice', levy: l, kind: 'fee' })}>Fee notice</Button>}
              {l.st.finalNoticeAvailable && <Button size="sm" kind="danger" onClick={() => setModal({ type: 'notice', levy: l, kind: 'final' })}>Final notice</Button>}
              {l.st.stage === 'vcat_eligible' && !l.recovery && <Button size="sm" onClick={() => setModal({ type: 'recovery', lotId: l.lotId })}>VCAT application…</Button>}
              {l.recovery && <span className="muted small">VCAT applied <D d={l.recovery.at} /></span>}
              {l.payments?.length > 0 && <Button size="sm" onClick={() => setModal({ type: 'payments', levy: l })}>Receipts</Button>}
              {l.st.interestCents > 0 && !l.interestWaiver && <Button size="sm" onClick={() => setModal({ type: 'waiver', levy: l })}>Interest…</Button>}
              {l.st.interestCents > 0 && l.interestWaiver?.decision !== 'waive' && <Button size="sm" onClick={async () => { if (await confirmDialog(`Post ${fmtMoney(l.st.interestCents)} of interest as a charge on ${lotLabel(oc, l.lotId)}'s account? It then appears on statements and fee notices and can be paid or recovered.`, { confirmLabel: 'Charge interest' })) run('chargeInterest', { levyId: l.id }).catch((e) => toast(e.message, 'err')); }}>Charge interest</Button>}
            </div>) },
        ]} />
      </Card>

      {modal?.type === 'pay' && <PaymentModal levy={modal.levy} onClose={() => setModal(null)} />}
      {modal?.type === 'notice' && <NoticeModal levy={modal.levy} kind={modal.kind} onClose={() => setModal(null)} />}
      {modal?.type === 'raise' && <RaiseModal budget={budget} onClose={() => setModal(null)} />}
      {modal?.type === 'credit' && <CreditModal lotId={modal.lotId} onClose={() => setModal(null)} />}
      {modal?.type === 'refund' && <RefundModal lotId={modal.lotId} onClose={() => setModal(null)} />}
      {modal?.type === 'bank' && <BankImportModal onClose={() => setModal(null)} />}
      {modal?.type === 'special' && <SpecialLevyModal onClose={() => setModal(null)} />}
      {modal?.type === 'waiver' && <WaiverModal levy={modal.levy} onClose={() => setModal(null)} />}
      {modal?.type === 'bulknotice' && <BulkNoticeModal onClose={() => setModal(null)} />}
      {modal?.type === 'lotpay' && <LotPaymentModal lotId={modal.lotId} onClose={() => setModal(null)} />}
      {modal?.type === 'recovery' && <RecoveryModal lotId={modal.lotId} onClose={() => setModal(null)} />}
      {modal?.type === 'payments' && (
        <FormModal title="Payments received" submitLabel="Close" onClose={() => setModal(null)} onSubmit={async () => {}}>
          <ul className="facts field-wide">{modal.levy.payments.map((p) => (
            <li key={p.id} className="row between"><span><D d={p.date} /> · {p.method} {p.ref && `· ${p.ref}`}</span><span className="row"><Money cents={p.amountCents} />
              <Button size="sm" onClick={async () => { if (await confirmDialog('Reverse this payment? The cash book entry is removed too.', { confirmLabel: 'Reverse payment' })) { await run('reversePayment', { levyId: modal.levy.id, paymentId: p.id }); setModal(null); } }}>Reverse</Button></span></li>))}
          </ul>
        </FormModal>
      )}
    </>
  );
}

function RecoveryModal({ lotId, onClose }) {
  const { oc, run, today } = useOc();
  const levies = oc.levies.filter((l) => l.lotId === lotId && !l.voided && !l.recovery && levyStatus(oc, l, today).stage === 'vcat_eligible');
  const claim = sum(levies, (l) => outstandingCents(l) + interestCents(oc, l, today));
  const type = proceedingsResolutionType(oc, claim, today);
  const options = type ? usableResolutions(oc, today, { purposes: ['legal'], type }) : [];
  const [f, setF] = useState({ resolutionId: '', date: today, ref: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title={`VCAT fee recovery — ${lotLabel(oc, lotId)}`} submitLabel="Record application" onClose={onClose}
      onSubmit={() => run('recordRecoveryApplication', { lotId, ...f, resolutionId: f.resolutionId || undefined })}>
      <p className="field-wide">Claim: <strong>{fmtMoney(claim)}</strong> ({levies.length} fee{levies.length === 1 ? '' : 's'} plus interest). {type
        ? <>Starting a VCAT proceeding needs {type === 'ordinary' ? 'an ordinary' : 'a special'} resolution — the claim is {type === 'ordinary' ? 'no more' : 'more'} than twice the current annual fees <Ref>s 18</Ref>.</>
        : <>Two-lot OCs do not need a resolution to start proceedings <Ref>s 7A</Ref>.</>} Consider a payment plan first.</p>
      {type && <Field label="Resolution" wide><Select value={f.resolutionId} onChange={s('resolutionId')} options={resolutionOptions(options)} /></Field>}
      {type && !options.length && <p className="callout field-wide">No {type} “legal” resolution is in force yet. Create one in Meetings &amp; votes (template: “Apply to VCAT to recover fees”).</p>}
      <Field label="Date lodged with VCAT"><Input type="date" value={f.date} onChange={s('date')} /></Field>
      <Field label="VCAT reference (optional)"><Input value={f.ref} onChange={s('ref')} /></Field>
    </FormModal>
  );
}

/** Give fee notices for every lot with fees issued but not yet noticed: email where agreed, print the rest. */
function BulkNoticeModal({ onClose }) {
  const { oc, run, send, today, emailEnabled, toast } = useOc();
  const groups = oc.lots.map((lot) => {
    const levies = oc.levies.filter((l) => l.lotId === lot.id && !l.voided && !l.interest && l.issueDate <= today && outstandingCents(l) > 0 && !(l.notices || []).some((n) => n.type === 'fee'));
    return { lot, levies, rec: noticeRecipients(oc, lot.id), cents: levies.reduce((n, l) => n + outstandingCents(l), 0) };
  }).filter((g) => g.levies.length);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState({});
  const emailable = groups.filter((g) => !g.rec.needsPost && g.rec.emails.length && emailEnabled);
  const postal = groups.filter((g) => !emailable.includes(g));
  const emailAll = async () => {
    setBusy(true);
    for (const g of emailable) {
      if (done[g.lot.id]) continue;
      try { await send('fee', { lotId: g.lot.id, levyIds: g.levies.map((l) => l.id) }); setDone((x) => ({ ...x, [g.lot.id]: 'emailed' })); } catch (e) { toast(`${lotLabel(oc, g.lot.id)}: ${e.message}`, 'err'); }
    }
    setBusy(false);
  };
  const recordPosted = async () => {
    setBusy(true);
    for (const g of postal) {
      if (done[g.lot.id]) continue;
      try { await run('recordNotice', { type: 'fee', levyIds: g.levies.map((l) => l.id), date: today, method: 'post' }); setDone((x) => ({ ...x, [g.lot.id]: 'posted' })); } catch (e) { toast(`${lotLabel(oc, g.lot.id)}: ${e.message}`, 'err'); }
    }
    setBusy(false);
  };
  return (
    <FormModal title="Fee notices for all lots" wide onClose={onClose} submitLabel="Close" onSubmit={async () => {}}>
      <p className="field-wide">Each lot gets a fee notice in the approved form with at least 28 days to pay <Ref>s 31</Ref>. Owners who agreed to email notices can be emailed now; the others need a printed copy posted or handed to them.</p>
      <div className="field-wide">
        <Table rows={groups} cols={[
          { h: 'Lot', r: (g) => lotLabel(oc, g.lot.id) },
          { h: 'Fees', n: true, r: (g) => fmtMoney(g.cents) },
          { h: 'How', r: (g) => (emailable.includes(g) ? `Email (${g.rec.emails.length})` : 'Post / by hand') },
          { h: '', r: (g) => (done[g.lot.id] ? <Badge status="paid">{done[g.lot.id] === 'emailed' ? 'Emailed' : 'Recorded'}</Badge>
            : !emailable.includes(g) && <Button size="sm" onClick={() => openDocument(docs.feeNotice(oc, g.lot.id, g.levies.map((l) => l.id), { date: today }), `fee-notice-lot-${g.lot.number}`)}>Print</Button>) },
        ]} />
      </div>
      <div className="row wrap field-wide">
        {emailable.length > 0 && <Button kind="primary" disabled={busy} onClick={emailAll}>{busy ? 'Working…' : `Email ${emailable.length} notice${emailable.length === 1 ? '' : 's'} now`}</Button>}
        {postal.length > 0 && <Button disabled={busy} onClick={recordPosted}>Record {postal.length} printed notice{postal.length === 1 ? '' : 's'} as posted today</Button>}
      </div>
      {!emailEnabled && <p className="muted small field-wide">Email sending isn't switched on for this portal yet — print each notice and send it yourself.</p>}
    </FormModal>
  );
}

function LotPaymentModal({ lotId, onClose }) {
  const { oc, run, today } = useOc();
  const owing = oc.levies.filter((l) => l.lotId === lotId && !l.voided && l.issueDate <= today).reduce((n, l) => n + outstandingCents(l), 0);
  const [f, setF] = useState({ amount: (owing / 100).toFixed(2), date: today, method: 'bank transfer', ref: `LOT${oc.lots.find((l) => l.id === lotId)?.number || ''}` });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title={`Record payment — ${lotLabel(oc, lotId)}`} onClose={onClose} submitLabel="Record payment" onSubmit={() => run('recordLotPayment', { lotId, ...f })}>
      <p className="muted field-wide">Owing now {fmtMoney(owing)}. The payment is applied to the oldest unpaid fees first; anything extra is held as a credit for the next fees. Each part is added to the cash book.</p>
      <Field label="Amount ($)"><Input value={f.amount} onChange={s('amount')} inputMode="decimal" /></Field>
      <Field label="Date received"><Input type="date" value={f.date} onChange={s('date')} /></Field>
      <Field label="Method"><Select value={f.method} onChange={s('method')} options={['bank transfer', 'BPAY', 'cheque', 'cash']} /></Field>
      <Field label="Bank reference"><Input value={f.ref} onChange={s('ref')} /></Field>
    </FormModal>
  );
}

function PaymentModal({ levy, onClose }) {
  const { oc, run, today } = useOc();
  const [f, setF] = useState({ amount: (outstandingCents(levy) / 100).toFixed(2), date: today, method: 'bank transfer', ref: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title={`Record payment — ${lotLabel(oc, levy.lotId)}`} onClose={onClose} submitLabel="Record payment" onSubmit={() => run('recordPayment', { levyId: levy.id, ...f })}>
      <p className="muted field-wide">{levy.description} · owing {fmtMoney(outstandingCents(levy))}. The payment is also added to the cash book.</p>
      <Field label="Amount ($)"><Input value={f.amount} onChange={s('amount')} inputMode="decimal" /></Field>
      <Field label="Date received"><Input type="date" value={f.date} onChange={s('date')} /></Field>
      <Field label="Method"><Select value={f.method} onChange={s('method')} options={['bank transfer', 'BPAY', 'cheque', 'cash']} /></Field>
      <Field label="Bank reference"><Input value={f.ref} onChange={s('ref')} /></Field>
    </FormModal>
  );
}

function NoticeModal({ levy, kind, onClose }) {
  const { oc, run, send, today, emailEnabled } = useOc();
  const [method, setMethod] = useState('post');
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState('');
  const rec = noticeRecipients(oc, levy.lotId);
  const lotLevies = oc.levies.filter((l) => l.lotId === levy.lotId && !l.voided && outstandingCents(l) > 0 && l.issueDate <= today);
  const eligible = kind === 'final' ? lotLevies.filter((l) => levyStatus(oc, l, today).finalNoticeAvailable) : lotLevies;
  const [ids, setIds] = useState(eligible.map((l) => l.id));
  const [date, setDate] = useState(today);
  const doc = () => (kind === 'final' ? docs.finalNotice(oc, levy.lotId, ids, { date }) : docs.feeNotice(oc, levy.lotId, ids, { date }));
  const t5 = tierOf(oc) === 5;
  return (
    <FormModal title={`${kind === 'final' ? 'Final notice' : 'Fee notice'} — ${lotLabel(oc, levy.lotId)}`} onClose={onClose}
      submitLabel={`Record ${kind} notice as given`} danger={kind === 'final'}
      onSubmit={() => run('recordNotice', { type: kind, levyIds: ids, date, method })}>
      <div className="field-wide">
        {kind === 'final'
          ? <p>A final notice tells the owner the OC intends to apply to VCAT if the amount is not paid within 28 days <Ref>s 32</Ref>. Speak to the owner first — a payment plan is usually faster and cheaper.</p>
          : <p>The fee notice gives the owner 28 days to pay and must state the interest rate (if any) and the dispute process <Ref>s 31</Ref>.{t5 ? ' Two-lot OCs need not use the approved form.' : ''}</p>}
        {delegationsFor(oc, 'feeNotices', today).length
          ? <p className="muted small">Given on behalf of the OC under a delegation recorded in Settings <Ref>s 11</Ref>.</p>
          : <p className="muted small">Tip: record who the OC has authorised to give notices (Settings → Delegations, <Ref>s 11</Ref>) — it helps if a notice is ever challenged.</p>}
        {eligible.map((l) => (
          <label key={l.id} className="check"><input type="checkbox" checked={ids.includes(l.id)} onChange={(e) => setIds((x) => (e.target.checked ? [...x, l.id] : x.filter((i) => i !== l.id)))} />
            <span>{l.description} — {fmtMoney(outstandingCents(l))}</span></label>
        ))}
      </div>
      <div className="field-wide box-soft">
        <strong>Send it by email</strong>
        {rec.emails.length
          ? <p className="small">{rec.via === 'agent' ? 'To the owner’s managing agent' : 'The owner has agreed to email notices'}: {rec.emails.join(', ')}.</p>
          : <p className="small">This owner has not agreed to receive notices by email — post a printed copy to their address for service (Lots & register → owner → “agrees to email notices”).</p>}
        {rec.emails.length > 0 && (emailEnabled
          ? <Button kind={kind === 'final' ? 'danger' : 'primary'} disabled={!ids.length || sending} onClick={async () => { setSending(true); setSendErr(''); try { await send(kind, { lotId: levy.lotId, levyIds: ids }); onClose(); } catch (e) { setSendErr(e.message); setSending(false); } }}>{sending ? 'Sending…' : `Email ${kind === 'final' ? 'final' : 'fee'} notice now`}</Button>
          : <p className="muted small">Email sending isn't switched on for this portal yet — print it and send it yourself.</p>)}
        {sendErr && <p className="form-err" role="alert">{sendErr}</p>}
      </div>
      <div className="field"><span className="field-l">Or print it</span><Button onClick={() => openDocument(doc(), `${kind}-notice-lot-${levy.lotId}`)} disabled={!ids.length}>Preview / print</Button></div>
      <Field label="Date given"><Input type="date" value={date} onChange={setDate} /></Field>
      <Field label="How it was given"><Select value={method} onChange={setMethod} options={[['post', 'Post'], ['hand delivery', 'Hand delivery'], ['email', 'Email (sent yourself)']]} /></Field>
      <p className="muted small field-wide">If you send it yourself, record it here so the 28-day clocks start from the right date. Check consumer.vic.gov.au for the current approved form.</p>
    </FormModal>
  );
}

function RaiseModal({ budget, onClose }) {
  const { oc, run } = useOc();
  const [freq, setFreq] = useState(oc.settings.feeFrequency);
  const plan = useMemo(() => { try { return planLevyRun(oc, budget, { frequency: freq }); } catch (e) { return { error: e.message }; } }, [oc, budget, freq]);
  return (
    <FormModal title={`Raise fees — FY ${budget.fy}`} wide onClose={onClose} submitLabel="Raise fees" onSubmit={() => run('raiseFees', { budgetId: budget.id, frequency: freq })}>
      <Field label="Instalments"><Select value={freq} onChange={setFreq} options={[['quarterly', 'Quarterly'], ['half-yearly', 'Half-yearly'], ['annual', 'Annually'], ['monthly', 'Monthly']]} /></Field>
      {plan.error ? <p className="form-err field-wide">{plan.error}</p> : (
        <div className="field-wide">
          <Table rowKey={(r) => r.id} rows={oc.lots} cols={[
            { h: 'Lot', r: (l) => lotLabel(oc, l.id) },
            { h: 'Liability', n: true, r: (l) => l.liability },
            { h: `Annual${oc.profile.gstRegistered ? ' (incl GST)' : ''}`, n: true, r: (l) => <Money cents={plan.annualByLot[l.id]} /> },
            { h: 'Per instalment', n: true, r: (l) => <Money cents={sum(plan.lines.filter((x) => x.lotId === l.id && x.period.index === 1), (x) => x.amountCents)} /> },
          ]} />
          <p className="muted small">Total {fmtMoney(plan.check.actualCents)} — reconciles to the approved budget{oc.profile.gstRegistered ? ' plus GST' : ''}: {plan.check.reconciles ? 'yes ✓' : 'NO'}. Each instalment's fee notice is dated 28 days before it falls due.</p>
        </div>
      )}
    </FormModal>
  );
}

function SpecialLevyModal({ onClose }) {
  const { oc, run, today } = useOc();
  const annual = currentAnnualFeesCents(oc, today);
  const [f, setF] = useState({ amount: '', purpose: '', dueDate: addDays(today, 30), fund: 'admin', resolutionId: '', basis: 'liability', lotId: oc.lots[0]?.id, shares: {}, benefitReason: '', urgentSafety: false, urgentReason: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  let cents = 0;
  try { cents = Math.round(Number(f.amount || 0) * 100); } catch { /* ignore */ }
  const needsSpecial = cents > STATUTORY.specialLevyMultiple * annual && !f.urgentSafety;
  const options = usableResolutions(oc, today, { purposes: ['levy', 'expenditure'], type: needsSpecial ? 'special' : 'ordinary' });
  return (
    <FormModal title="Special levy" wide onClose={onClose} submitLabel="Raise special levy" onSubmit={() => run('raiseSpecialLevy', f)}>
      <p className="muted field-wide">For a cost outside the budget (e.g. a driveway reseal). Needs an OC resolution <Ref>s 24</Ref>. Current annual fees: {fmtMoney(annual)} — a levy above {fmtMoney(annual * 2)} needs a <strong>special</strong> resolution <Ref>s 24(4)</Ref>.</p>
      <Field label="Total amount ($)"><Input value={f.amount} onChange={s('amount')} inputMode="decimal" /></Field>
      <Field label="Due date" hint="At least 28 days away"><Input type="date" value={f.dueDate} onChange={s('dueDate')} /></Field>
      <Field label="Purpose" wide><Input value={f.purpose} onChange={s('purpose')} /></Field>
      <Field label="Shared by" wide><Select value={f.basis} onChange={s('basis')} options={[['liability', 'Lot liability (usual, s 24(2))'], ['benefit', 'Benefit — works mainly for some lots (s 24(2A))'], ['particular_use', 'One lot — works arising from its particular use (s 24(2B))']]} /></Field>
      {f.basis === 'particular_use' && <Field label="Lot"><Select value={f.lotId} onChange={s('lotId')} options={oc.lots.map((l) => [l.id, lotLabel(oc, l.id)])} /></Field>}
      {f.basis === 'benefit' && <div className="field-wide">
        <span className="field-l">Share of the benefit for each lot (any numbers — e.g. 2, 1, 0)</span>
        <div className="row wrap">{oc.lots.map((l) => <label key={l.id} className="field" style={{ width: 120 }}><span className="field-h">{lotLabel(oc, l.id)}</span><input className="inp" inputMode="decimal" value={f.shares[l.id] ?? ''} onChange={(e) => setF((x) => ({ ...x, shares: { ...x.shares, [l.id]: e.target.value } }))} /></label>)}</div>
        <Field label="Which lots benefit, and why"><Input value={f.benefitReason} onChange={s('benefitReason')} /></Field>
      </div>}
      <Field label="Fund"><Select value={f.fund} onChange={s('fund')} options={[['admin', 'Administrative fund'], ['maintenance', 'Maintenance fund']]} /></Field>
      <Field label={`Approving ${needsSpecial ? 'special ' : ''}resolution`}><Select value={f.resolutionId} onChange={s('resolutionId')} options={resolutionOptions(options, options.length ? '— select —' : '— none available: create the motion first —')} /></Field>
      <div className="field-wide"><Check checked={f.urgentSafety} onChange={s('urgentSafety')} label="Urgent repairs needed for safety or to prevent significant loss or damage (s 24(5))" /></div>
      {f.urgentSafety && <Field label="Why the work was urgent" wide><Input value={f.urgentReason} onChange={s('urgentReason')} /></Field>}
    </FormModal>
  );
}

function WaiverModal({ levy, onClose }) {
  const { oc, run } = useOc();
  const [f, setF] = useState({ decision: 'waive', reason: '' });
  return (
    <FormModal title={`Interest on ${lotLabel(oc, levy.lotId)}'s overdue fee`} onClose={onClose} submitLabel="Record decision" onSubmit={() => run('decideInterestWaiver', { levyId: levy.id, ...f })}>
      <p className="field-wide muted">The OC may waive interest in a particular case. Every decision to waive or not to waive, with reasons, must be reported to the next AGM <Ref>s 29(3)–(4)</Ref> — it is added to the agenda automatically.</p>
      <Field label="Decision"><Select value={f.decision} onChange={(v) => setF((x) => ({ ...x, decision: v }))} options={[['waive', 'Waive the interest'], ['not_waive', 'Do not waive']]} /></Field>
      <Field label="Reasons" wide><Textarea value={f.reason} onChange={(v) => setF((x) => ({ ...x, reason: v }))} rows={3} /></Field>
    </FormModal>
  );
}

/** What an ordinary lot owner sees: their own fees, how to pay, notices and receipts. */
function OwnerLevies() {
  const { oc, today, lotId } = useOc();
  const lot = oc.lots.find((l) => l.id === lotId);
  const b = oc.profile.bank || {};
  if (!lot) return <><PageHeader title="My fees" /><Empty title="No lot linked to your account">Ask your secretary to link your portal access to your lot.</Empty></>;
  const mine = oc.levies.filter((l) => l.lotId === lot.id && !l.voided).map((l) => ({ ...l, st: levyStatus(oc, l, today) })).sort((a, c) => (a.dueDate < c.dueDate ? 1 : -1));
  const bal = lotBalance(oc, lot.id, today);
  return (
    <>
      <PageHeader title="My fees" sub={<>Fees for {lotLabel(oc, lot.id)} are shared by lot liability ({lot.liability} of {sum(oc.lots, (l) => Number(l.liability))}) <Ref>s 28</Ref>.</>} />
      <div className="stats">
        <Stat label="Balance owing" value={fmtMoney(Math.max(0, bal.balanceCents))} tone={bal.overdueCents ? 'red' : 'green'} sub={bal.overdueCents ? `${fmtMoney(bal.overdueCents)} overdue` : 'Nothing overdue'} />
        <Stat label="Paid to date" value={fmtMoney(bal.paidCents)} />
        {bal.interestCents > 0 && <Stat label="Interest accrued" value={fmtMoney(bal.interestCents)} sub="On overdue fees (s 29)" />}
        {bal.creditCents > 0 && <Stat label="Credit held" value={fmtMoney(bal.creditCents)} sub="Paid in advance — applied to your next fees" />}
      </div>
      <Card title="How to pay">
        {b.account ? (
          <ul className="facts">
            <li>Account name: <strong>{b.name || 'Owners corporation'}</strong></li>
            <li>BSB <strong>{b.bsb}</strong> · Account <strong>{b.account}</strong></li>
            <li>Reference: <strong>LOT{lot.number}</strong> — please always include it</li>
          </ul>
        ) : <p>The OC's bank details have not been entered yet — ask your secretary.</p>}
      </Card>
      <Card title="My fee instalments" action={mine.length > 0 && <Button size="sm" onClick={() => openDocument(docs.statementOfAccount(oc, lot.id, { date: today }), `statement-lot-${lot.number}`)}>Download statement</Button>} pad={false}>
        <Table rows={mine} empty={<Empty title="No fees yet">Fees appear here once the OC has approved its budget and raised fees.</Empty>} cols={[
          { h: 'Description', r: (l) => l.description },
          { h: 'Due', r: (l) => (effectiveDueDate(l) ? <D d={effectiveDueDate(l)} /> : <span className="muted small">After fee notice</span>) },
          { h: 'Amount', n: true, r: (l) => <Money cents={l.amountCents} /> },
          { h: 'Owing', n: true, r: (l) => <Money cents={l.st.owingCents} /> },
          { h: 'Status', r: (l) => <Badge status={l.st.stage}>{l.st.label}</Badge> },
          { h: 'Receipts', r: (l) => (l.payments || []).map((p) => <div key={p.id} className="small"><D d={p.date} /> · {fmtMoney(p.amountCents)}{p.ref ? ` · ${p.ref}` : ''}</div>) },
        ]} />
      </Card>
      <p className="muted small">If you dispute a fee, raise it in Disputes — the dispute process in the rules applies, and the OC must follow it before taking recovery action.</p>
    </>
  );
}

// ============================================================ Money
export function MoneyPage() {
  const [tab, setTab] = useState('budget');
  const { oc } = useOc();
  return (
    <>
      <PageHeader title="Money" sub={<>Budget, cash book and financial statements <Ref>s 23, s 33, s 34</Ref></>} />
      <Tabs value={tab} onChange={setTab} tabs={[['budget', 'Budget'], ['cashbook', 'Cash book'], ['statements', 'Financial statements'], ...(oc.profile.gstRegistered ? [['gst', 'GST']] : []), ['tax', 'Tax summary']]} />
      {tab === 'budget' && <BudgetTab />}
      {tab === 'cashbook' && <CashbookTab />}
      {tab === 'statements' && <StatementsTab />}
      {tab === 'gst' && <GstTab />}
      {tab === 'tax' && <TaxTab />}
    </>
  );
}

const CATEGORIES = ['Insurance', 'Gardening & grounds', 'Cleaning', 'Common electricity', 'Water', 'Repairs & maintenance', 'Bank & admin', 'Valuation', 'Audit', 'Legal', 'Maintenance fund', 'Other'];

function BudgetTab() {
  const { oc, today, role, run } = useOc();
  const fyNow = currentFy(oc, today);
  const fyNext = financialYear(addDays(fyNow.end, 1), oc.settings.fyEnd);
  const [fy, setFy] = useState(fyNow.label);
  const fyObj = fy === fyNow.label ? fyNow : fyNext;
  const budget = budgetFor(oc, fy);
  const prev = oc.budgets.filter((b) => b.fy < fy).slice(-1)[0];
  const [lines, setLines] = useState(null);
  const [approve, setApprove] = useState(false);
  const editing = lines !== null;
  const view = editing ? lines : (budget?.lines || []).map((l) => ({ ...l, amount: (l.amountCents / 100).toFixed(2) }));
  const startEdit = () => setLines((budget?.lines || prev?.lines || [{ fund: 'admin', category: 'Insurance', description: '', amountCents: 0 }]).map((l) => ({ ...l, id: budget ? l.id : undefined, amount: (l.amountCents / 100).toFixed(2) })));
  const totalCents = sum(view, (l) => Math.round(Number(l.amount || 0) * 100));
  const budgetResolutions = usableResolutions(oc, today, { purposes: ['budget'] });
  const [resolutionId, setRes] = useState('');

  return (
    <>
      <div className="row between wrap">
        <select className="inp inp-sm" value={fy} onChange={(e) => { setFy(e.target.value); setLines(null); }} aria-label="Financial year">
          <option value={fyNow.label}>FY {fyNow.label} (current)</option><option value={fyNext.label}>FY {fyNext.label} (next)</option>
        </select>
        {isAdmin(role) && budget?.status !== 'approved' && !editing && <div className="row"><Button onClick={startEdit}>{budget ? 'Edit draft' : prev ? `Start from FY ${prev.fy}` : 'Create budget'}</Button>{budget && <Button kind="primary" onClick={() => setApprove(true)}>Approve budget…</Button>}</div>}
      </div>
      <Card title={`Budget FY ${fy}`} action={budget && <Badge status={budget.status === 'approved' ? 'passed' : 'draft'}>{budget.status}</Badge>} pad={false}>
        {!view.length && !editing ? <Empty title="No budget yet">Budget lines are entered ex GST. Approve the budget by OC resolution (at the AGM or by ballot) before raising fees.</Empty> : (
          <div className="tbl-wrap"><table className="tbl">
            <thead><tr><th>Fund</th><th>Category</th><th>Description</th><th className="n">Amount (ex GST)</th>{editing && <th />}</tr></thead>
            <tbody>
              {view.map((l, i) => (
                <tr key={l.id || i}>
                  <td>{editing ? <select className="inp inp-sm" value={l.fund} onChange={(e) => setLines((x) => x.map((y, j) => (j === i ? { ...y, fund: e.target.value } : y)))}><option value="admin">Admin</option><option value="maintenance">Maintenance</option></select> : l.fund === 'maintenance' ? 'Maintenance' : 'Admin'}</td>
                  <td>{editing ? <select className="inp inp-sm" value={l.category} onChange={(e) => setLines((x) => x.map((y, j) => (j === i ? { ...y, category: e.target.value } : y)))}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select> : l.category}</td>
                  <td>{editing ? <input className="inp inp-sm" value={l.description || ''} onChange={(e) => setLines((x) => x.map((y, j) => (j === i ? { ...y, description: e.target.value } : y)))} /> : l.description}</td>
                  <td className="n">{editing ? <input className="inp inp-sm n" value={l.amount} inputMode="decimal" onChange={(e) => setLines((x) => x.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))} /> : fmtMoney(l.amountCents)}</td>
                  {editing && <td><Button size="sm" onClick={() => setLines((x) => x.filter((_, j) => j !== i))}>✕</Button></td>}
                </tr>
              ))}
              <tr className="total"><td colSpan={3}>Total</td><td className="n">{fmtMoney(totalCents)}</td>{editing && <td />}</tr>
            </tbody>
          </table></div>
        )}
        {editing && (
          <div className="card-b row between">
            <Button onClick={() => setLines((x) => [...x, { fund: 'admin', category: 'Other', description: '', amount: '' }])}>+ Line</Button>
            <div className="row"><Button onClick={() => setLines(null)}>Cancel</Button>
              <Button kind="primary" onClick={async () => { await run('saveBudget', { fyStart: fyObj.start, lines }); setLines(null); }}>Save draft</Button></div>
          </div>
        )}
      </Card>
      {view.length > 0 && !editing && <BudgetShares budget={budget} />}
      {approve && (
        <FormModal title={`Approve budget FY ${fy}`} onClose={() => setApprove(false)} submitLabel="Approve" onSubmit={() => run('approveBudget', { id: budget.id, resolutionId })}>
          <p className="field-wide">Fees are fixed by OC resolution <Ref>s 23</Ref>. Select the resolution that approved this budget (passed at the AGM or by ballot). No resolution yet? Create a motion in <a href="#/meetings">Meetings & votes</a>.</p>
          <Field label="Resolution approving this budget" wide hint={tierOf(oc) === 5 ? 'Two-lot OC: record the decision as a ballot both owners vote on.' : 'Only resolutions about the budget that are in force and not already used are listed.'}><Select value={resolutionId} onChange={setRes} options={resolutionOptions(budgetResolutions, budgetResolutions.length ? '— select —' : '— none yet: create a “budget” motion first —')} /></Field>
        </FormModal>
      )}
    </>
  );
}

function BudgetShares({ budget }) {
  const { oc } = useOc();
  let plan;
  try { plan = planLevyRun(oc, budget); } catch { return null; }
  return (
    <Card title="What each lot pays" pad={false}>
      <Table rows={oc.lots} cols={[
        { h: 'Lot', r: (l) => lotLabel(oc, l.id) },
        { h: 'Liability', n: true, r: (l) => `${l.liability} / ${sum(oc.lots, (x) => Number(x.liability))}` },
        { h: 'Per year', n: true, r: (l) => <Money cents={plan.annualByLot[l.id]} /> },
        { h: `Per ${{ quarterly: 'quarter', 'half-yearly': 'half-year', annual: 'year', monthly: 'month' }[oc.settings.feeFrequency]}`, n: true, r: (l) => <Money cents={sum(plan.lines.filter((x) => x.lotId === l.id && x.period.index === 1), (x) => x.amountCents)} /> },
      ]} />
    </Card>
  );
}

function CashbookTab() {
  const { oc, today, role, run } = useOc();
  const [add, setAdd] = useState(null);
  const fy = currentFy(oc, today);
  const [range, setRange] = useState('fy');
  const rows = [...oc.transactions].filter((t) => range === 'all' || (t.date >= fy.start && t.date <= fy.end)).sort((a, b) => (a.date < b.date ? 1 : -1));
  const bal = fundBalances(oc, today);
  const rec = reconciliationStatus(oc, today);
  const [recon, setRecon] = useState(false);
  return (
    <>
      <div className="stats">
        <Stat label="Administrative fund" value={fmtMoney(bal.admin)} />
        <Stat label="Maintenance fund" value={fmtMoney(bal.maintenance)} />
        <Stat label="Total cash" value={fmtMoney(bal.total)} sub="Should match your bank statement" />
        <Stat label="Last bank check" value={rec.last ? <D d={rec.last.date} /> : 'Never'} sub={rec.last ? (rec.last.diffCents ? `Difference ${fmtMoney(rec.last.diffCents)}` : 'Agreed with the bank') : 'Reconcile at least quarterly'} tone={!rec.last || rec.daysSince > 92 ? 'amber' : rec.last.diffCents ? 'amber' : 'green'} />
      </div>
      <div className="row between wrap">
        <select className="inp inp-sm" value={range} onChange={(e) => setRange(e.target.value)} aria-label="Range"><option value="fy">FY {fy.label}</option><option value="all">All entries</option></select>
        <div className="row">
          <Button onClick={() => downloadCsv(`cashbook-${oc.profile.planNumber || 'oc'}.csv`, [['Date', 'Type', 'Fund', 'Category', 'Payee', 'Description', 'Amount', 'GST', 'Invoice', 'Approval'], ...rows.map((t) => [t.date, t.type, t.fund, t.category, t.payee, t.description, (t.amountCents / 100).toFixed(2), (t.gstCents / 100).toFixed(2), t.invoiceNo || '', t.approval || ''])])}>Export CSV</Button>
          {isAdmin(role) && <Button onClick={() => setRecon(true)}>Reconcile with bank…</Button>}
          {isAdmin(role) && <><Button onClick={() => setAdd('income')}>+ Income</Button><Button kind="primary" onClick={() => setAdd('expense')}>+ Expense</Button></>}
        </div>
      </div>
      <Card pad={false}>
        <Table rows={rows} empty={<Empty title="No entries">Record every payment in or out of the OC bank account. Levy payments are added automatically.</Empty>} cols={[
          { h: 'Date', r: (t) => <D d={t.date} /> },
          { h: 'Category', r: (t) => <>{t.category}<div className="muted small">{t.fund === 'maintenance' ? 'Maintenance fund' : 'Admin fund'}</div></> },
          { h: 'Payee / description', r: (t) => <>{t.payee}<div className="muted small">{t.description}{t.invoiceNo ? ` · inv ${t.invoiceNo}` : ''}</div></> },
          { h: 'Approval', r: (t) => <span className="small muted">{t.approval || (t.levyId ? 'Levy receipt' : t.resolutionId ? 'Resolution' : '')}</span> },
          { h: 'In', n: true, r: (t) => (t.type === 'income' ? <Money cents={t.amountCents} /> : '') },
          { h: 'Out', n: true, r: (t) => (t.type === 'expense' ? <Money cents={t.amountCents} /> : '') },
          { h: '', r: (t) => isAdmin(role) && !t.levyId && <Button size="sm" onClick={async () => { if (await confirmDialog('Delete this cash book entry?', { confirmLabel: 'Delete' })) await run('deleteTransaction', { id: t.id }); }}>Delete</Button> },
        ]} />
      </Card>
      {add && <TxModal type={add} onClose={() => setAdd(null)} />}
      {recon && <ReconcileModal onClose={() => setRecon(false)} />}
    </>
  );
}

function ReconcileModal({ onClose }) {
  const { oc, run, today } = useOc();
  const [f, setF] = useState({ date: today, bankBalance: '', note: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const book = fundBalances(oc, f.date || today).total;
  let diff = null;
  try { diff = f.bankBalance.trim() ? Math.round(Number(f.bankBalance.replace(/[$,\s]/g, '')) * 100) - book : null; } catch { diff = null; }
  return (
    <FormModal title="Reconcile with the bank statement" onClose={onClose} submitLabel="Record reconciliation" onSubmit={() => run('recordReconciliation', f)}>
      <p className="field-wide">Enter the closing balance shown on the OC's bank statement. The cash book (all funds) should show the same amount on that date.</p>
      <Field label="Statement date"><Input type="date" value={f.date} onChange={s('date')} /></Field>
      <Field label="Bank statement closing balance ($)"><Input value={f.bankBalance} onChange={s('bankBalance')} inputMode="decimal" /></Field>
      <p className="field-wide">Cash book on that date: <strong>{fmtMoney(book)}</strong>{diff !== null && !Number.isNaN(diff) && <> · {diff === 0 ? <span className="ok">agrees ✓</span> : <span className="red">difference {fmtMoney(diff)}</span>}</>}</p>
      {diff !== 0 && diff !== null && <Field label="Explain the difference" wide hint="e.g. a cheque not yet presented, bank fees not yet entered"><Textarea value={f.note} onChange={s('note')} rows={2} /></Field>}
    </FormModal>
  );
}

function TaxTab() {
  const { oc, today, role, run, toast } = useOc();
  const [fyLabel, setFy] = useState(currentFy(oc, today).label);
  const fys = [...new Set([currentFy(oc, today).label, ...oc.budgets.map((b) => b.fy)])].sort().reverse();
  // The FY starting in the label's first year: the day after that year's FY end date.
  const period = financialYear(fyLabel.includes('-') ? addDays(`${fyLabel.slice(0, 4)}-${oc.settings.fyEnd}`, 1) : `${fyLabel}-01-01`, oc.settings.fyEnd);
  const t = taxSummary(oc, period);
  const classify = (category, kind) => run('updateSettings', { taxCategory: { category, kind } }).catch((e) => toast(e.message, 'err'));
  const kindSelect = (r, kind) => isAdmin(role) && (
    <select className="inp inp-sm" aria-label={`Treat ${r.category} as`} value={kind} onChange={(e) => classify(r.category, e.target.value)}>
      <option value="mutual">Member income</option><option value="nonMutual">Outside income</option><option value="check">Not sure</option>
    </select>);
  const rows = (list, kind) => (list.length ? list.map((r) => <li key={r.category} className="row between wrap"><span>{r.category}</span><span className="row"><Money cents={r.amountCents} />{kindSelect(r, kind)}</span></li>) : <li className="muted">None</li>);
  return (
    <>
      <div className="row between wrap"><p className="muted small">A summary for your treasurer or accountant — general information, not tax advice.</p>
        <select className="inp inp-sm" value={fyLabel} onChange={(e) => setFy(e.target.value)} aria-label="Financial year">{fys.map((f) => <option key={f} value={f}>FY {f}</option>)}</select></div>
      <div className="stats">
        <Stat label="Member income (mutual)" value={fmtMoney(t.mutualCents)} sub="Fees and levies — generally not taxable" />
        <Stat label="Outside income" value={fmtMoney(t.nonMutualCents)} sub="e.g. bank interest — generally taxable" tone={t.nonMutualCents ? 'amber' : undefined} />
        <Stat label="Income to check" value={fmtMoney(t.checkCents)} sub="Ask your accountant how to treat it" />
        <Stat label="GST turnover" value={fmtMoney(t.gst.turnoverCents)} sub={t.gst.registered ? 'Registered for GST' : `Registration needed from ${fmtMoney(t.gst.thresholdCents)}`} tone={t.gst.near ? 'amber' : undefined} />
      </div>
      <div className="grid2">
        <Card title="Outside (non-mutual) income"><ul className="facts">{rows(t.nonMutual, 'nonMutual')}</ul></Card>
        <Card title="Income to check"><ul className="facts">{rows(t.check, 'check')}</ul>{t.check.length > 0 && isAdmin(role) && <p className="muted small">Once you (or your accountant) decide how a category is treated, choose it here — the portal remembers it.</p>}</Card>
      </div>
      {t.mutual.length > 0 && <Card title="Member (mutual) income"><ul className="facts">{rows(t.mutual, 'mutual')}</ul></Card>}
      <Card title="What this means">
        <ul className="facts">
          <li>An owners corporation is generally taxed like a company, but money from its own members (fees and levies) is usually <strong>mutual income</strong> and not taxable.</li>
          <li>Income from outsiders — most commonly <strong>interest on the OC's bank account</strong> — is usually taxable. If the OC has taxable income it may need to lodge a tax return, or a non-lodgment advice; check with your accountant or the ATO.</li>
          <li>{t.gst.registered ? 'The OC is registered for GST: lodge activity statements as required (see the GST tab).' : t.gst.near ? <strong>GST turnover is approaching the registration threshold — talk to your accountant.</strong> : 'Below the GST registration threshold — registration is optional.'}</li>
        </ul>
      </Card>
    </>
  );
}

function TxModal({ type, onClose }) {
  const { oc, run, today } = useOc();
  const passed = usableResolutions(oc, today, { unused: false });
  const [f, setF] = useState({ type, date: today, fund: 'admin', category: type === 'income' ? 'Other income' : 'Repairs & maintenance', payee: '', description: '', amount: '', gst: '', invoiceNo: '', approval: '', resolutionId: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title={type === 'income' ? 'Record income' : 'Record expense'} onClose={onClose} onSubmit={() => run('addTransaction', f)}>
      <Field label="Date"><Input type="date" value={f.date} onChange={s('date')} /></Field>
      <Field label="Fund"><Select value={f.fund} onChange={s('fund')} options={[['admin', 'Administrative fund'], ['maintenance', 'Maintenance fund']]} /></Field>
      <Field label="Category"><Select value={f.category} onChange={s('category')} options={type === 'income' ? ['Other income', 'Interest', 'Certificate fees', 'Insurance claim', 'Levies (fees)'] : CATEGORIES} /></Field>
      <Field label={type === 'income' ? 'From' : 'Paid to'}><Input value={f.payee} onChange={s('payee')} /></Field>
      <Field label="Amount incl. GST ($)"><Input value={f.amount} onChange={s('amount')} inputMode="decimal" /></Field>
      <Field label="GST included ($)" hint="Leave blank if none"><Input value={f.gst} onChange={s('gst')} inputMode="decimal" /></Field>
      <Field label="Description" wide><Input value={f.description} onChange={s('description')} /></Field>
      {type === 'expense' && <>
        <Field label="Invoice number"><Input value={f.invoiceNo} onChange={s('invoiceNo')} /></Field>
        <Field label="Approved by" hint="Who authorised this payment (e.g. 'AGM budget', 'chair + secretary 3 Nov')"><Input value={f.approval} onChange={s('approval')} /></Field>
        <Field label="…or link a resolution" wide><Select value={f.resolutionId} onChange={s('resolutionId')} options={[['', '— none —'], ...passed.map((m) => [m.id, m.title])]} /></Field>
      </>}
    </FormModal>
  );
}

function StatementsTab() {
  const { oc, today, role, run } = useOc();
  const fyNow = currentFy(oc, today);
  const fyPrev = financialYear(addDays(fyNow.start, -1), oc.settings.fyEnd);
  const [which, setWhich] = useState('prev');
  const fy = which === 'prev' ? fyPrev : fyNow;
  const fs = useMemo(() => financialStatement(oc, fy), [oc, fy.label]); // eslint-disable-line react-hooks/exhaustive-deps
  const [ob, setOb] = useState(null);
  return (
    <>
      <div className="row between wrap">
        <select className="inp inp-sm" value={which} onChange={(e) => setWhich(e.target.value)} aria-label="Year"><option value="prev">FY {fyPrev.label} (last year)</option><option value="now">FY {fyNow.label} (year to date)</option></select>
        <div className="row">
          {isAdmin(role) && <Button onClick={() => setOb({ date: oc.settings.openingBalance?.date || fyPrev.start, admin: ((oc.settings.openingBalance?.adminCents || 0) / 100).toFixed(2), maintenance: ((oc.settings.openingBalance?.maintenanceCents || 0) / 100).toFixed(2) })}>Opening balances</Button>}
          <Button kind="primary" onClick={() => openDocument(docs.financialStatementDoc(oc, fy))}>Print statements</Button>
        </div>
      </div>
      <p className="muted">A tier 4 OC that levies fees must prepare annual financial statements and send them with the AGM notice <Ref>s 34, s 72(2)(d)</Ref>. These are generated from your cash book on a cash basis.</p>
      <div className="grid2">
        {fs.funds.map((f) => (
          <Card key={f.fund} title={f.label}>
            <ul className="facts">
              <li className="row between"><span>Opening balance</span><Money cents={f.openingCents} /></li>
              {f.income.map((i) => <li key={i.category} className="row between"><span>{i.category}</span><Money cents={i.amountCents} /></li>)}
              {f.expenses.map((i) => <li key={i.category} className="row between"><span>{i.category}</span><Money cents={-i.amountCents} /></li>)}
              <li className="row between strong"><span>Closing balance</span><Money cents={f.closingCents} /></li>
            </ul>
          </Card>
        ))}
      </div>
      <div className="stats">
        <Stat label="Total income" value={fmtMoney(fs.totals.incomeCents)} />
        <Stat label="Total expenditure" value={fmtMoney(fs.totals.expenseCents)} />
        <Stat label="Fees receivable at year end" value={fmtMoney(fs.receivablesCents)} />
        {fs.prepaidCents > 0 && <Stat label="Fees paid in advance" value={fmtMoney(fs.prepaidCents)} sub="Held for owners — a liability" />}
        <Stat label="Reconciles" value={fs.reconciles ? 'Yes' : 'No'} tone={fs.reconciles ? 'green' : 'red'} />
      </div>
      {ob && (
        <FormModal title="Opening balances" onClose={() => setOb(null)} onSubmit={() => run('updateSettings', { openingBalance: ob })}>
          <p className="muted field-wide">Cash in the OC bank account on the day you started using the portal.</p>
          <Field label="As at"><Input type="date" value={ob.date} onChange={(v) => setOb((x) => ({ ...x, date: v }))} /></Field>
          <Field label="Administrative fund ($)"><Input value={ob.admin} onChange={(v) => setOb((x) => ({ ...x, admin: v }))} /></Field>
          <Field label="Maintenance fund ($)"><Input value={ob.maintenance} onChange={(v) => setOb((x) => ({ ...x, maintenance: v }))} /></Field>
        </FormModal>
      )}
    </>
  );
}

function GstTab() {
  const { oc, today } = useOc();
  const fy = currentFy(oc, today);
  const quarters = [0, 1, 2, 3].map((i) => ({ start: addMonths(fy.start, i * 3), end: addDays(addMonths(fy.start, (i + 1) * 3), -1), label: `Q${i + 1}` }));
  return (
    <Card title={`GST summary FY ${fy.label} (cash basis)`} pad={false}>
      <Table rowKey={(q) => q.label} rows={quarters.map((q) => ({ ...q, ...gstSummary(oc, q) }))} cols={[
        { h: 'Quarter', r: (q) => <>{q.label} <span className="muted small"><D d={q.start} /> – <D d={q.end} /></span></> },
        { h: 'G1 sales', n: true, r: (q) => <Money cents={q.g1} /> },
        { h: '1A GST on sales', n: true, r: (q) => <Money cents={q.gstOnSales} /> },
        { h: 'G11 purchases', n: true, r: (q) => <Money cents={q.g11} /> },
        { h: '1B GST credits', n: true, r: (q) => <Money cents={q.gstOnPurchases} /> },
        { h: 'Net payable', n: true, r: (q) => <Money cents={q.net} /> },
      ]} />
      <p className="card-b muted small">Give these figures to your accountant to lodge the BAS. The portal does not lodge with the ATO.</p>
    </Card>
  );
}

