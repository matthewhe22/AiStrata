// Register, insurance, repairs, certificates, disputes, documents, settings.
import React, { useState } from 'react';
import {
  totals, lotLabel, ownerNames, docs, currentInsurance, CERT_FEES, feeCapCents, addBusinessDays, addYears, STATUTORY,
  fmtMoney, tierOf, TIER_DEFS, requirements, financialYear, insuranceHealth, effectiveDueDate, addDays, FIRST_MEETING_HANDOVER, outstandingCents, DELEGATION_POWERS, delegationsFor,
} from '../../oc-core/src/index.js';
import { useOc } from './ctx.js';
import { usableResolutions, resolutionOptions } from './resolutions.js';
import {
  Button, Card, PageHeader, Badge, Money, D, Table, Empty, FormModal, Field, Input, Select, Textarea, Check, Tabs, openDocument, downloadCsv, downloadFile, Ref, confirmDialog,
} from './ui.jsx';

const isAdmin = (r) => r === 'admin';

// ============================================================ Register
export function RegisterPage() {
  const { oc, role } = useOc();
  const [edit, setEdit] = useState(null);
  const [tab, setTab] = useState('lots');
  const [sale, setSale] = useState(false);
  const t = totals(oc);
  return (
    <>
      <PageHeader title="Lots & register" sub={<>The owners corporation register <Ref>s 147, s 148</Ref></>}
        actions={<>
          <Button onClick={() => openDocument(docs.registerDoc(oc))}>Print register</Button>
          {isAdmin(role) && <Button onClick={() => downloadCsv('register.csv', [['Lot', 'Unit', 'Owner', 'Email', 'Address for service', 'Entitlement', 'Liability'], ...oc.lots.map((l) => [l.number, l.unit, ownerNames(l), (l.owners || []).map((o) => o.email).join('; '), (l.owners || []).map((o) => o.postalAddress).join('; '), l.entitlement, l.liability])])}>Export CSV</Button>}
          {isAdmin(role) && oc.lots.length > 0 && <Button onClick={() => setSale(true)}>Record a sale…</Button>}
          {isAdmin(role) && <Button kind="primary" onClick={() => setEdit({})}>Add lot</Button>}
        </>} />
      <Tabs value={tab} onChange={setTab} tabs={[['lots', 'Lots & owners'], ['contracts', `Contracts (${oc.contracts.length})`], ['orders', `Notices & orders (${oc.ordersNotices.length})`]]} />
      {tab === 'lots' && (
        <Card pad={false}>
          <Table rows={oc.lots} onRow={isAdmin(role) ? (l) => setEdit(l) : undefined} empty={<Empty title="No lots">Add each lot from the plan of subdivision.</Empty>} cols={[
            { h: 'Lot', r: (l) => <><strong>{l.number}</strong><div className="muted small">{l.unit}</div></> },
            { h: 'Owner(s)', r: (l) => <>{ownerNames(l)}<div className="muted small">{(l.owners || []).map((o) => o.email).filter(Boolean).join(', ')}</div></> },
            { h: 'Address for service', r: (l) => <span className="small">{(l.owners || []).map((o) => o.postalAddress).filter(Boolean).join('; ')}</span> },
            { h: 'Notices to', r: (l) => (l.noticeDelivery === 'agent' && l.agent ? `Agent: ${l.agent.name}` : (l.owners || []).some((o) => o.emailNotices) ? 'Owner — email' : 'Owner — post') },
            { h: 'Entitlement', n: true, r: (l) => l.entitlement },
            { h: 'Liability', n: true, r: (l) => l.liability },
          ]} />
          <div className="card-b muted small">Totals: entitlement {t.entitlement}, liability {t.liability}. Owners must tell the OC of a new address for service <Ref>s 134</Ref>; record a sale by updating the owner and its settlement date.</div>
        </Card>
      )}
      {tab === 'contracts' && <ContractsTab />}
      {tab === 'orders' && <OrdersTab />}
      {edit && <LotModal lot={edit.id ? edit : null} onClose={() => setEdit(null)} />}
      {sale && <SaleModal onClose={() => setSale(false)} />}
    </>
  );
}

/** Guided change of ownership after settlement (Notice of Acquisition received). */
function SaleModal({ onClose }) {
  const { oc, run, today, send, emailEnabled, toast } = useOc();
  const [step, setStep] = useState(1);
  const [f, setF] = useState({ lotId: oc.lots[0]?.id || '', settlementDate: today, name: '', email: '', phone: '', postalAddress: '', name2: '', email2: '', consent: false });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const lot = oc.lots.find((l) => l.id === f.lotId);
  const owing = oc.levies.filter((l) => l.lotId === f.lotId && !l.voided && l.issueDate <= today).reduce((n, l) => n + outstandingCents(l), 0);
  const certs = (oc.certificates || []).filter((c) => c.lotId === f.lotId).sort((a, b) => (a.requestedAt < b.requestedAt ? 1 : -1));
  const save = async () => {
    await run('upsertLot', {
      id: lot.id, number: lot.number, unit: lot.unit, entitlement: lot.entitlement, liability: lot.liability, occupiable: lot.occupiable, occupancy: 'owner', noticeDelivery: 'owner',
      owners: [{ name: f.name, email: f.email, phone: f.phone, postalAddress: f.postalAddress, emailNotices: f.consent }, ...(f.name2 ? [{ name: f.name2, email: f.email2, postalAddress: f.postalAddress, emailNotices: f.consent }] : [])],
      agent: null, ownPolicy: lot.ownPolicy, ownershipChange: { settlementDate: f.settlementDate, consentConfirmed: f.consent },
    });
    setStep(3);
    return false;
  };
  if (step === 3) {
    return (
      <FormModal title={`Sale recorded — ${lotLabel(oc, f.lotId)}`} onClose={onClose} submitLabel="Done" onSubmit={async () => {}}>
        <p className="field-wide">The register now shows the new owner. Next steps:</p>
        <ol className="field-wide">
          <li>{owing > 0 ? <>Fees of <strong>{fmtMoney(owing)}</strong> are still owing on the lot. Fees run with the lot — give the new owner a fee notice (Levies) before any recovery step.</> : 'No fees are owing on the lot.'}</li>
          <li>Invite the new owner to the portal{f.email ? <> — {emailEnabled ? <Button size="sm" onClick={async () => { try { await send('invite', { email: f.email, lotId: f.lotId, role: 'owner', label: f.name || f.email }); } catch (e) { toast(e.message, 'err'); } }}>Email invitation</Button> : 'Settings → Portal access → Invite'}</> : ' (add their email to invite them)'}.</li>
          <li>Keep the Notice of Acquisition in Documents.</li>
          <li>If the seller held an office (chairperson, secretary), elect a replacement.</li>
        </ol>
      </FormModal>
    );
  }
  return (
    <FormModal title="Record a sale" wide onClose={onClose} submitLabel={step === 1 ? 'Next' : 'Record the sale'} onSubmit={step === 1 ? async () => { setStep(2); return false; } : save}>
      {step === 1 && <>
        <Field label="Lot sold"><Select value={f.lotId} onChange={s('lotId')} options={oc.lots.map((l) => [l.id, `${lotLabel(oc, l.id)} — ${ownerNames(l)}`])} /></Field>
        <Field label="Settlement date" hint="From the Notice of Acquisition"><Input type="date" value={f.settlementDate} onChange={s('settlementDate')} /></Field>
        <div className="field-wide box-soft small">
          <strong>Before you continue</strong>
          <ul>
            <li>OC certificate: {certs.length ? `requested ${certs[0].requestedAt}${certs[0].issuedAt ? `, issued ${certs[0].issuedAt}` : ' — not yet issued'}` : 'none recorded for this lot'} <Ref>s 151</Ref></li>
            <li>Fees owing on the lot now: <strong>{fmtMoney(owing)}</strong></li>
            <li>You need the Notice of Acquisition (or a conveyancer's notice) showing the new owner and settlement date.</li>
          </ul>
        </div>
      </>}
      {step === 2 && <>
        <Field label="New owner's name"><Input value={f.name} onChange={s('name')} /></Field>
        <Field label="Email"><Input value={f.email} onChange={s('email')} type="email" /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={s('phone')} /></Field>
        <Field label="Address for service" hint="Where notices are posted"><Input value={f.postalAddress} onChange={s('postalAddress')} /></Field>
        <Field label="Second owner (optional)"><Input value={f.name2} onChange={s('name2')} /></Field>
        <Field label="Second owner's email"><Input value={f.email2} onChange={s('email2')} type="email" /></Field>
        <div className="field-wide"><Check checked={f.consent} onChange={s('consent')} label="The new owner has agreed in writing to receive notices by email" /></div>
        <p className="muted small field-wide">Saving removes the seller's portal access, ends any office or proxy they held for this lot, and keeps them in the lot's history.</p>
      </>}
    </FormModal>
  );
}

function LotModal({ lot, onClose }) {
  const { oc, run } = useOc();
  const o = lot?.owners?.[0] || {};
  const o2 = lot?.owners?.[1] || {};
  const [f, setF] = useState({
    number: lot?.number || String(oc.lots.length + 1), unit: lot?.unit || '', entitlement: lot?.entitlement ?? '', liability: lot?.liability ?? '',
    name: o.name || '', email: o.email || '', phone: o.phone || '', postalAddress: o.postalAddress || '',
    name2: o2.name || '', email2: o2.email || '', consent: Boolean(o.emailNotices), consent2: Boolean(o2.emailNotices),
    agentName: lot?.agent?.name || '', agentEmail: lot?.agent?.email || '', noticeDelivery: lot?.noticeDelivery || 'owner', occupancy: lot?.occupancy || 'owner',
    sale: false, settlementDate: '', buyerConsent: false, occupiable: lot ? lot.occupiable !== false : true,
    opInsurer: lot?.ownPolicy?.insurer || '', opTo: lot?.ownPolicy?.to || '', opShared: Boolean(lot?.ownPolicy?.coversShared),
  });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const submit = () => run('upsertLot', {
    id: lot?.id, number: f.number, unit: f.unit, entitlement: Number(f.entitlement), liability: Number(f.liability),
    owners: [{ name: f.name, email: f.email, phone: f.phone, postalAddress: f.postalAddress, emailNotices: f.consent }, ...(f.name2 || f.email2 ? [{ name: f.name2, email: f.email2, postalAddress: f.postalAddress, emailNotices: f.consent2 }] : [])],
    agent: f.agentName ? { name: f.agentName, email: f.agentEmail } : null, noticeDelivery: f.noticeDelivery, occupancy: f.occupancy, occupiable: f.occupiable,
    ownershipChange: f.sale ? { settlementDate: f.settlementDate, consentConfirmed: f.buyerConsent } : undefined,
    ownPolicy: f.opInsurer || f.opTo ? { insurer: f.opInsurer, to: f.opTo || undefined, coversShared: f.opShared } : null,
  });
  return (
    <FormModal title={lot ? `Lot ${lot.number}` : 'Add lot'} wide onClose={onClose} onSubmit={submit}>
      <Field label="Lot number"><Input value={f.number} onChange={s('number')} /></Field>
      <Field label="Unit / street address"><Input value={f.unit} onChange={s('unit')} /></Field>
      <Field label="Lot entitlement" hint="From the plan"><Input value={f.entitlement} onChange={s('entitlement')} inputMode="decimal" /></Field>
      <Field label="Lot liability" hint="Decides fee share"><Input value={f.liability} onChange={s('liability')} inputMode="decimal" /></Field>
      <Field label="Owner name"><Input value={f.name} onChange={s('name')} /></Field>
      <Field label="Owner email"><Input type="email" value={f.email} onChange={s('email')} /></Field>
      <Field label="Phone"><Input value={f.phone} onChange={s('phone')} /></Field>
      <Field label="Address for service of notices"><Input value={f.postalAddress} onChange={s('postalAddress')} /></Field>
      <div className="field-wide"><Check checked={f.consent} onChange={s('consent')} label="This owner has agreed in writing to receive notices by email (Electronic Transactions (Victoria) Act 2000)" /></div>
      <Field label="Joint owner (optional)"><Input value={f.name2} onChange={s('name2')} /></Field>
      <Field label="Joint owner email"><Input type="email" value={f.email2} onChange={s('email2')} /></Field>
      {(f.name2 || f.email2) && <div className="field-wide"><Check checked={f.consent2} onChange={s('consent2')} label="Joint owner agrees to receive notices by email" /></div>}
      <Field label="Managing agent (owner's property manager)"><Input value={f.agentName} onChange={s('agentName')} /></Field>
      <Field label="Agent email"><Input type="email" value={f.agentEmail} onChange={s('agentEmail')} /></Field>
      <Field label="Send fee notices to"><Select value={f.noticeDelivery} onChange={s('noticeDelivery')} options={[['owner', 'Owner'], ['agent', 'Agent (if the owner authorised it)']]} /></Field>
      <Field label="Occupied by"><Select value={f.occupancy} onChange={s('occupancy')} options={[['owner', 'Owner'], ['tenant', 'Tenant'], ['vacant', 'Vacant']]} /></Field>
      <div className="field-wide"><Check checked={!f.occupiable} onChange={(v) => s('occupiable')(!v)} label="Accessory lot (car space or storage — not counted for the OC's tier, s 7)" /></div>
      <p className="field-wide muted small" style={{ marginTop: 8 }}><strong>Owner's own building insurance</strong> — record it where each owner insures their own lot (two-lot OCs, or by resolution under s 61A / s 63). Used by the insurance health check.</p>
      <Field label="Owner's insurer"><Input value={f.opInsurer} onChange={s('opInsurer')} /></Field>
      <Field label="Policy expiry"><Input type="date" value={f.opTo} onChange={s('opTo')} /></Field>
      <div className="field-wide"><Check checked={f.opShared} onChange={s('opShared')} label="Insurer confirmed it covers shared walls, driveways and any common property" /></div>
      {lot && <div className="field-wide"><Check checked={f.sale} onChange={s('sale')} label="This is a change of owner (sale) — keep the previous owner in the lot history" />
        {f.sale && <>
          <Field label="Settlement date (from the Notice of Acquisition)"><Input type="date" value={f.settlementDate} onChange={s('settlementDate')} /></Field>
          <Check checked={f.buyerConsent} onChange={s('buyerConsent')} label="The new owner has agreed in writing to receive notices by email" />
          <p className="muted small">Enter the new owner's details above. Saving will remove the seller's portal access, end any office or proxy they held for this lot, and flag fees still owing — give the new owner a fee notice before any recovery step.</p>
        </>}</div>}
    </FormModal>
  );
}

function ContractsTab() {
  const { oc, role, run } = useOc();
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ supplier: '', service: '', start: '', end: '', amount: '', affectsCommonProperty: true, servicesToOwners: false });
  return (
    <Card title="Contracts, leases and licences" action={isAdmin(role) && <Button size="sm" onClick={() => setAdd(true)}>Add</Button>} pad={false}>
      <Table rows={oc.contracts} empty={<Empty title="None recorded">e.g. gardening, cleaning, a licence for a phone tower.</Empty>} cols={[
        { h: 'Supplier', r: (c) => c.supplier }, { h: 'Service', r: (c) => c.service },
        { h: 'Term', r: (c) => <><D d={c.start} /> – <D d={c.end} /></> }, { h: 'Amount', n: true, r: (c) => <Money cents={c.amountCents} /> },
      ]} />
      {add && <FormModal title="Add contract" onClose={() => setAdd(false)} onSubmit={() => run('addContract', f)}>
        {['supplier', 'service'].map((k) => <Field key={k} label={k[0].toUpperCase() + k.slice(1)}><Input value={f[k]} onChange={(v) => setF((x) => ({ ...x, [k]: v }))} /></Field>)}
        <Field label="Start"><Input type="date" value={f.start} onChange={(v) => setF((x) => ({ ...x, start: v }))} /></Field>
        <Field label="End"><Input type="date" value={f.end} onChange={(v) => setF((x) => ({ ...x, end: v }))} /></Field>
        <Field label="Annual amount ($)"><Input value={f.amount} onChange={(v) => setF((x) => ({ ...x, amount: v }))} /></Field>
        <div className="field-wide"><Check checked={f.affectsCommonProperty} onChange={(v) => setF((x) => ({ ...x, affectsCommonProperty: v }))} label="Affects the common property (e.g. gardening, cleaning, a lease or licence)" /></div>
        <div className="field-wide"><Check checked={f.servicesToOwners} onChange={(v) => setF((x) => ({ ...x, servicesToOwners: v }))} label="Provides services to lot owners, occupiers or the public (e.g. bins, internet, security)" /></div>
        <p className="field-wide muted small">Both are listed on OC certificates (Regs 2018, reg 16(j)–(k)).</p>
      </FormModal>}
    </Card>
  );
}

function OrdersTab() {
  const { oc, role, run, today } = useOc();
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ date: today, issuer: '', description: '', status: 'open' });
  return (
    <Card title="Notices and orders served on the OC" action={isAdmin(role) && <Button size="sm" onClick={() => setAdd(true)}>Add</Button>} pad={false}>
      <Table rows={oc.ordersNotices} empty={<Empty title="None">Council building orders, VCAT orders, fire-safety notices and the like must be recorded (s 148(h)) and disclosed on certificates.</Empty>} cols={[
        { h: 'Date', r: (n) => <D d={n.date} /> }, { h: 'Issuer', r: (n) => n.issuer }, { h: 'Details', r: (n) => n.description }, { h: 'Status', r: (n) => n.status },
      ]} />
      {add && <FormModal title="Record notice or order" onClose={() => setAdd(false)} onSubmit={() => run('addOrderNotice', f)}>
        <Field label="Date served"><Input type="date" value={f.date} onChange={(v) => setF((x) => ({ ...x, date: v }))} /></Field>
        <Field label="Issued by"><Input value={f.issuer} onChange={(v) => setF((x) => ({ ...x, issuer: v }))} /></Field>
        <Field label="Details" wide><Textarea value={f.description} onChange={(v) => setF((x) => ({ ...x, description: v }))} /></Field>
      </FormModal>}
    </Card>
  );
}

// ============================================================ Insurance
export function InsurancePage() {
  const { oc, role, today, run } = useOc();
  const [edit, setEdit] = useState(null);
  const [val, setVal] = useState(null);
  const t5 = tierOf(oc) === 5;
  const b = currentInsurance(oc, 'building', today);
  const plOwn = currentInsurance(oc, 'public_liability', today);
  const bldPl = currentInsurance(oc, 'building', today);
  // Public liability included in the building (strata) policy counts too.
  const pl = plOwn || (bldPl?.publicLiabilityCents ? { ...bldPl, sumInsuredCents: bldPl.publicLiabilityCents } : null);
  const lastVal = [...oc.valuations].sort((a, c) => (a.date < c.date ? 1 : -1))[0];
  return (
    <>
      <PageHeader title="Insurance" sub={<>Reinstatement & replacement <Ref>s 59</Ref> · public liability ≥ $20m <Ref>s 60</Ref> · valuation every 5 years <Ref>s 65</Ref></>}
        actions={isAdmin(role) && <><Button onClick={() => setVal({ date: today, valuer: '', amount: '' })}>Add valuation</Button><Button kind="primary" onClick={() => setEdit({ kind: 'building' })}>Add policy</Button></>} />
      {t5 && <div className="callout">Two-lot OCs are exempt from compulsory OC insurance <Ref>s 7A</Ref>, but shared structures should still be insured — confirm each owner's policy covers them.</div>}
      {isAdmin(role) && <HealthCard checks={insuranceHealth(oc, today)} />}
      <div className="stats">
        <div className="stat"><div className="stat-l">Building cover</div><div className="stat-v">{b ? fmtMoney(b.sumInsuredCents) : '—'}</div><div className="stat-s">{b ? <>to <D d={b.to} /> · {b.insurer}</> : 'No current policy'}</div></div>
        <div className={`stat ${pl && pl.sumInsuredCents < STATUTORY.publicLiabilityMinCents ? 'stat-red' : ''}`}><div className="stat-l">Public liability</div><div className="stat-v">{pl ? fmtMoney(pl.sumInsuredCents) : '—'}</div><div className="stat-s">{pl ? <>to <D d={pl.to} /></> : 'No current policy'}</div></div>
        <div className="stat"><div className="stat-l">Last valuation</div><div className="stat-v">{lastVal ? <D d={lastVal.date} /> : '—'}</div><div className="stat-s">{lastVal ? <>next due <D d={addYears(lastVal.date, 5)} /></> : 'Required every 5 years'}</div></div>
      </div>
      <Card title="Policies" pad={false}>
        <Table rows={[...oc.insurance].sort((a, c) => (a.to < c.to ? 1 : -1))} onRow={isAdmin(role) ? (p) => setEdit(p) : undefined} empty={<Empty title="No policies">Record the OC's strata policy. A combined residential strata policy usually covers building and public liability.</Empty>} cols={[
          { h: 'Type', r: (p) => p.kind.replace('_', ' ') },
          { h: 'Insurer / policy', r: (p) => <>{p.insurer}<div className="muted small">{p.policyNo}</div></> },
          { h: 'Period', r: (p) => <><D d={p.from} /> – <D d={p.to} /></> },
          { h: 'Sum insured', n: true, r: (p) => <Money cents={p.sumInsuredCents} /> },
          { h: 'Premium', n: true, r: (p) => <Money cents={p.premiumCents} /> },
          { h: 'Status', r: (p) => <Badge status={p.to < today ? 'withdrawn' : p.from > today ? 'upcoming' : 'passed'}>{p.to < today ? 'Expired' : p.from > today ? 'Future' : 'Current'}</Badge> },
          ...(isAdmin(role) ? [{ h: '', r: (p) => !oc.insurance.some((x) => x.kind === p.kind && x.from > p.to) && <Button size="sm" onClick={(e) => { e.stopPropagation(); setEdit(renewalOf(p)); }}>Renew…</Button> }] : []),
        ]} />
      </Card>
      {oc.valuations.length > 0 && <Card title="Valuations" pad={false}><Table rows={oc.valuations} cols={[{ h: 'Date', r: (v) => <D d={v.date} /> }, { h: 'Valuer', r: (v) => v.valuer }, { h: 'Replacement value', n: true, r: (v) => <Money cents={v.amountCents} /> }]} /></Card>}
      {edit && <PolicyModal p={edit} onClose={() => setEdit(null)} />}
      {val && <FormModal title="Building valuation" onClose={() => setVal(null)} onSubmit={() => run('addValuation', val)}>
        <Field label="Date"><Input type="date" value={val.date} onChange={(v) => setVal((x) => ({ ...x, date: v }))} /></Field>
        <Field label="Valuer"><Input value={val.valuer} onChange={(v) => setVal((x) => ({ ...x, valuer: v }))} /></Field>
        <Field label="Replacement value ($)"><Input value={val.amount} onChange={(v) => setVal((x) => ({ ...x, amount: v }))} /></Field>
        <p className="muted small field-wide">Table the valuer's report at the next general meeting (s 65(3)) — it is added to the AGM agenda automatically.</p>
      </FormModal>}
    </>
  );
}

/** A new policy period following `p`: same cover and insurer, next 12 months, premium to fill in. */
function renewalOf(p) {
  const from = addDays(p.to, 1);
  const { id, premiumCents, premiumDue, premiumPaidDate, policyNo, ...rest } = p;
  return { ...rest, policyNo: '', from, to: addDays(addYears(from, 1), -1), renewalOf: id };
}

function HealthCard({ checks }) {
  if (!checks.length) return null;
  const bad = checks.filter((c) => c.ok === false).length;
  return (
    <Card title={<>Insurance health check {bad ? <Badge status="overdue">{bad} to fix</Badge> : <Badge status="passed">All good</Badge>}</>}>
      <ul className="health">{checks.map((c, i) => (
        <li key={i} className={c.ok === true ? 'ok' : c.ok === false ? 'bad' : 'unk'}>
          <span aria-hidden="true">{c.ok === true ? '✓' : c.ok === false ? '!' : '?'}</span>
          <div><strong>{c.label}</strong><div className="muted small">{c.detail}{c.ref ? <> · <Ref>{c.ref}</Ref></> : null}</div></div>
          <span className="sr-only">{c.ok === true ? 'OK' : c.ok === false ? 'Needs attention' : 'Unknown'}</span>
        </li>))}
      </ul>
      <p className="muted small">The most common gap in small OCs: each owner assumes someone else insured the shared parts.</p>
    </Card>
  );
}

function PolicyModal({ p, onClose }) {
  const { run, today } = useOc();
  const cents = (c) => (c ? (c / 100).toFixed(2) : '');
  const [f, setF] = useState({ id: p.id, kind: p.kind || 'building', insurer: p.insurer || '', policyNo: p.policyNo || '', broker: p.broker || '', from: p.from || today, to: p.to || addYears(today, 1), sumInsured: cents(p.sumInsuredCents), premium: cents(p.premiumCents), premiumDue: p.premiumDue || '', premiumPaidDate: p.premiumPaidDate || '', excess: cents(p.excessCents), acknowledgeBelowMinimum: false, coversAllLots: Boolean(p.coversAllLots), buildingsCovered: p.buildingsCovered || '', publicLiability: cents(p.publicLiabilityCents), insuredName: p.insuredName || '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title={p.id ? 'Edit policy' : p.renewalOf ? 'Renew policy' : 'Add policy'} wide onClose={onClose} onSubmit={() => run('upsertInsurance', f)}>
      <Field label="Cover"><Select value={f.kind} onChange={s('kind')} options={[['building', 'Building — reinstatement & replacement'], ['public_liability', 'Public liability'], ['office_bearers', "Office bearers' liability"], ['fidelity', 'Fidelity guarantee'], ['other', 'Other']]} /></Field>
      <Field label="Insurer"><Input value={f.insurer} onChange={s('insurer')} /></Field>
      <Field label="Policy number"><Input value={f.policyNo} onChange={s('policyNo')} /></Field>
      <Field label="Broker (if any)"><Input value={f.broker} onChange={s('broker')} /></Field>
      <Field label="From"><Input type="date" value={f.from} onChange={s('from')} /></Field>
      <Field label="To"><Input type="date" value={f.to} onChange={s('to')} /></Field>
      <Field label="Sum insured ($)"><Input value={f.sumInsured} onChange={s('sumInsured')} inputMode="decimal" /></Field>
      <Field label="Premium ($)"><Input value={f.premium} onChange={s('premium')} inputMode="decimal" /></Field>
      <Field label="Premium due"><Input type="date" value={f.premiumDue} onChange={s('premiumDue')} /></Field>
      <Field label="Premium last paid"><Input type="date" value={f.premiumPaidDate} onChange={s('premiumPaidDate')} /></Field>
      <Field label="Excess ($)"><Input value={f.excess} onChange={s('excess')} inputMode="decimal" /></Field>
      {f.kind === 'building' && <Field label="Insured name (from the policy schedule)" wide hint="Should be the owners corporation, e.g. “Owners Corporation 1 PS812345X”"><Input value={f.insuredName} onChange={s('insuredName')} /></Field>}
      {f.kind === 'building' && <Field label="Buildings covered" wide hint="Shown on OC certificates, e.g. “3 townhouses and the carport at 14 Wattle Grove”"><Input value={f.buildingsCovered} onChange={s('buildingsCovered')} /></Field>}
      {f.kind === 'building' && <Field label="Public liability in this policy ($)" hint="If the same policy also includes public liability"><Input value={f.publicLiability} onChange={s('publicLiability')} inputMode="decimal" /></Field>}
      {f.kind === 'building' && <div className="field-wide"><Check checked={f.coversAllLots} onChange={s('coversAllLots')} label="Policy covers all lots on the plan (required for multi-level plans, s 61)" /></div>}
      {f.kind === 'public_liability' && <div className="field-wide"><Check checked={f.acknowledgeBelowMinimum} onChange={s('acknowledgeBelowMinimum')} label="Record even if below the $20m minimum (it will be flagged)" /></div>}
    </FormModal>
  );
}

// ============================================================ Repairs
export function RepairsPage() {
  const { oc, role, run } = useOc();
  const [add, setAdd] = useState(false);
  const [upd, setUpd] = useState(null);
  const open = oc.maintenance.filter((w) => !['done', 'cancelled'].includes(w.status));
  const closed = oc.maintenance.filter((w) => ['done', 'cancelled'].includes(w.status));
  return (
    <>
      <PageHeader title="Repairs & maintenance" sub={<>The OC must repair and maintain common property <Ref>s 46</Ref>. Any owner can report a problem.</>}
        actions={<Button kind="primary" onClick={() => setAdd(true)}>Report a problem</Button>} />
      {open.length === 0 && <Empty title="No open repairs">Report anything on common property: driveway, fences, shared pipes, lighting, gardens.</Empty>}
      {open.map((w) => (
        <Card key={w.id} title={<>{w.title} <span className="muted small">· {w.location}</span></>} action={<span className="row"><Badge status={w.priority} /><Badge status={w.status} /></span>}>
          <p>{w.description}</p>
          <p className="muted small">Reported <D d={w.reportedAt} />{w.reportedLotId ? ` by ${lotLabel(oc, w.reportedLotId)}` : ''}{w.approval ? ` · approved: ${w.approval}` : ''}</p>
          {w.quotes.length > 0 && <ul className="facts">{w.quotes.map((q) => <li key={q.id} className="row between"><span>Quote — {q.supplier} <span className="muted small"><D d={q.at} /></span></span><Money cents={q.amountCents} /></li>)}</ul>}
          {isAdmin(role) && <div className="row wrap">
            <Button size="sm" onClick={() => setUpd({ w, mode: 'quote' })}>Add quote</Button>
            {w.status !== 'approved' && w.status !== 'in_progress' && <Button size="sm" kind="primary" onClick={() => setUpd({ w, mode: 'approve' })}>Approve work</Button>}
            {w.status === 'approved' && <Button size="sm" onClick={() => run('updateMaintenance', { id: w.id, status: 'in_progress' })}>Mark in progress</Button>}
            {['approved', 'in_progress'].includes(w.status) && <Button size="sm" kind="primary" onClick={() => run('updateMaintenance', { id: w.id, status: 'done', note: 'Completed' })}>Mark done</Button>}
            <Button size="sm" onClick={() => setUpd({ w, mode: 'note' })}>Add note</Button>
            <Button size="sm" onClick={() => run('updateMaintenance', { id: w.id, status: 'cancelled' })}>Cancel</Button>
          </div>}
          <Photos w={w} />
          <details><summary className="small">History ({w.log.length})</summary><ul className="facts small">{w.log.map((l, i) => <li key={i}><D d={l.at} /> — {l.note}</li>)}</ul></details>
        </Card>
      ))}
      {closed.length > 0 && <Card title="Completed" pad={false}><Table rows={closed} cols={[{ h: 'Job', r: (w) => w.title }, { h: 'Status', r: (w) => <Badge status={w.status} /> }, { h: 'Completed', r: (w) => <D d={w.completedAt} /> }]} /></Card>}
      {add && <ReportModal onClose={() => setAdd(false)} />}
      {upd && <UpdateRepair {...upd} onClose={() => setUpd(null)} />}
    </>
  );
}

function Photos({ w }) {
  const { oc, role, run, store, toast } = useOc();
  const [busy, setBusy] = useState(false);
  const canAdd = (isAdmin(role) || w.mine) && (w.photos || []).length < 8;
  const add = async (file) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { toast('Choose a PNG, JPEG or WebP photo', 'err'); return; }
    if (file.size > 3 * 1024 * 1024) { toast('Photos must be 3 MB or smaller', 'err'); return; }
    setBusy(true);
    try {
      const up = await store.upload(oc, file, 'repair');
      await run('addRepairPhoto', { id: w.id, fileId: up.fileId, caption: file.name });
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  if (!(w.photos || []).length && !canAdd) return null;
  return (
    <div className="photos">
      {(w.photos || []).map((p) => (
        <a key={p.fileId} href={`${store.fileUrl(oc, p.fileId)}&inline=1`} target="_blank" rel="noreferrer">
          <img src={`${store.fileUrl(oc, p.fileId)}&inline=1`} alt={p.caption || 'Repair photo'} loading="lazy" />
        </a>
      ))}
      {canAdd && <label className="btn btn-secondary btn-sm">{busy ? 'Uploading…' : 'Add photo'}<input type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={busy} onChange={(e) => add(e.target.files[0])} /></label>}
    </div>
  );
}

function ReportModal({ onClose }) {
  const { run, lotId } = useOc();
  const [f, setF] = useState({ title: '', description: '', location: '', priority: 'normal', lotId });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title="Report a problem" onClose={onClose} submitLabel="Report" onSubmit={() => run('reportMaintenance', f)}>
      <Field label="What's wrong?" wide><Input value={f.title} onChange={s('title')} placeholder="Driveway light not working" /></Field>
      <Field label="Where?"><Input value={f.location} onChange={s('location')} /></Field>
      <Field label="Priority"><Select value={f.priority} onChange={s('priority')} options={[['urgent', 'Urgent — safety risk or damage now'], ['high', 'High'], ['normal', 'Normal'], ['low', 'Low']]} /></Field>
      <Field label="Details" wide><Textarea value={f.description} onChange={s('description')} /></Field>
    </FormModal>
  );
}

function UpdateRepair({ w, mode, onClose }) {
  const { oc, run, today } = useOc();
  const passed = usableResolutions(oc, today, { purposes: ['expenditure', 'budget'], unused: false });
  const [f, setF] = useState({ supplier: '', amount: '', approval: '', resolutionId: '', quoteId: w.quotes[w.quotes.length - 1]?.id || '', note: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const submit = () => (mode === 'quote' ? run('updateMaintenance', { id: w.id, quote: { supplier: f.supplier, amount: f.amount } })
    : mode === 'approve' ? run('updateMaintenance', { id: w.id, status: 'approved', approval: f.approval, resolutionId: f.resolutionId || null, quoteId: f.quoteId })
      : run('updateMaintenance', { id: w.id, note: f.note }));
  return (
    <FormModal title={mode === 'quote' ? 'Add quote' : mode === 'approve' ? 'Approve work' : 'Add note'} onClose={onClose} onSubmit={submit}>
      {mode === 'quote' && <><Field label="Supplier"><Input value={f.supplier} onChange={s('supplier')} /></Field><Field label="Amount incl. GST ($)"><Input value={f.amount} onChange={s('amount')} /></Field></>}
      {mode === 'approve' && <>
        <p className="field-wide muted">Spending OC money needs an OC decision: a resolution, or a committee decision within a delegation. Routine items already in the approved budget can be approved by the office holders the OC authorised.</p>
        {w.quotes.length > 0 && <Field label="Quote"><Select value={f.quoteId} onChange={s('quoteId')} options={w.quotes.map((q) => [q.id, `${q.supplier} — ${fmtMoney(q.amountCents)}`])} /></Field>}
        <Field label="Resolution"><Select value={f.resolutionId} onChange={s('resolutionId')} options={[['', '— none —'], ...passed.map((m) => [m.id, m.title])]} /></Field>
        <Field label="…or approval note" wide><Input value={f.approval} onChange={s('approval')} placeholder="Within FY budget — approved by chair & secretary" /></Field>
      </>}
      {mode === 'note' && <Field label="Note" wide><Textarea value={f.note} onChange={s('note')} /></Field>}
    </FormModal>
  );
}

// ============================================================ Certificates (s 151)
export function CertificatesPage() {
  const { oc, role, run, today, toast } = useOc();
  const [add, setAdd] = useState(false);
  const fu = oc.settings.feeUnit;
  return (
    <>
      <PageHeader title="OC certificates" sub={<>Issue within 10 business days of application and fee <Ref>s 151</Ref>. Fees capped by the Regulations.</>}
        actions={isAdmin(role) && <Button kind="primary" onClick={() => setAdd(true)}>New request</Button>} />
      <div className="stats">
        {Object.entries(CERT_FEES).map(([k, c]) => <div key={k} className="stat"><div className="stat-l">{c.label}</div><div className="stat-v">{fmtMoney(feeCapCents(c.units, fu.value))}</div><div className="stat-s">max fee · {c.units} fee units</div></div>)}
      </div>
      <p className="muted small">Fee unit {fmtMoney(Math.round(fu.value * 100))} ({fu.year}). Fee units are re-indexed every 1 July — update in Settings.</p>
      <Card pad={false}>
        <Table rows={[...oc.certificates].reverse()} empty={<Empty title="No requests">A conveyancer requests a certificate when a lot is sold.</Empty>} cols={[
          { h: 'Lot', r: (c) => lotLabel(oc, c.lotId) },
          { h: 'Applicant', r: (c) => <>{c.applicant}<div className="muted small">{c.applicantEmail}</div></> },
          { h: 'Requested', r: (c) => <D d={c.requestedAt} /> },
          { h: 'Fee', n: true, r: (c) => <>{fmtMoney(c.feeCents)}<div className="muted small">{c.feePaidAt ? <>paid <D d={c.feePaidAt} /></> : 'unpaid'}</div></> },
          { h: 'Due', r: (c) => (c.feePaidAt ? <D d={addBusinessDays(c.feePaidAt, (CERT_FEES[c.turnaround] || CERT_FEES.standard).businessDays)} /> : '—') },
          { h: 'Status', r: (c) => <Badge status={c.issuedAt ? 'passed' : c.feePaidAt ? 'due_soon' : 'draft'}>{c.issuedAt ? 'Issued' : c.feePaidAt ? 'To issue' : 'Awaiting fee'}</Badge> },
          { h: '', r: (c) => isAdmin(role) && <div className="row-actions">
            <Button size="sm" onClick={() => openDocument(docs.certificateDoc(oc, c.id, { today }))}>Certificate</Button>
            {!c.feePaidAt && <Button size="sm" onClick={() => run('updateCertificate', { id: c.id, feePaidAt: today })}>Fee paid</Button>}
            {c.feePaidAt && !c.issuedAt && <Button size="sm" kind="primary" onClick={async () => {
              const needsRules = oc.profile.rules === 'registered' && !(oc.rulesChanges || []).some((r) => r.status === 'recorded');
              if (needsRules && !(await confirmDialog('This OC has registered rules that are not recorded in the portal, so the certificate cannot print them. Confirm you are attaching a copy of the consolidated rules from Land Use Victoria.', { confirmLabel: 'Rules attached — issue' }))) return;
              run('updateCertificate', { id: c.id, issue: true, rulesAttached: needsRules || undefined }).catch((e) => toast(e.message, 'err'));
            }}>Mark issued</Button>}
          </div> },
        ]} />
      </Card>
      {add && <CertModal onClose={() => setAdd(false)} />}
    </>
  );
}

function CertModal({ onClose }) {
  const { oc, run, today } = useOc();
  const [f, setF] = useState({ lotId: oc.lots[0]?.id, applicant: '', applicantEmail: '', turnaround: 'standard', fee: '', requestedAt: today, feePaidAt: '', additional: false });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const cap = feeCapCents(f.additional ? CERT_FEES[f.turnaround].additionalUnits : CERT_FEES[f.turnaround].units, oc.settings.feeUnit.value);
  return (
    <FormModal title="Certificate request" onClose={onClose} onSubmit={() => run('addCertificateRequest', f)}>
      <Field label="Lot"><Select value={f.lotId} onChange={s('lotId')} options={oc.lots.map((l) => [l.id, lotLabel(oc, l.id)])} /></Field>
      <Field label="Turnaround"><Select value={f.turnaround} onChange={s('turnaround')} options={Object.entries(CERT_FEES).map(([k, c]) => [k, c.label])} /></Field>
      <Field label="Applicant (conveyancer / purchaser)"><Input value={f.applicant} onChange={s('applicant')} /></Field>
      <Field label="Applicant email"><Input type="email" value={f.applicantEmail} onChange={s('applicantEmail')} /></Field>
      <Field label="Fee ($)" hint={`Maximum ${fmtMoney(cap)}`}><Input value={f.fee} onChange={s('fee')} placeholder={(cap / 100).toFixed(2)} /></Field>
      <Field label="Request received"><Input type="date" value={f.requestedAt} onChange={s('requestedAt')} /></Field>
      <Field label="Fee paid on" hint="The 10-day clock starts on payment"><Input type="date" value={f.feePaidAt} onChange={s('feePaidAt')} /></Field>
      <div className="field-wide"><Check checked={f.additional} onChange={s('additional')} label="Additional certificate — lower fee cap (reg 14(1)(b))" /></div>
      <p className="field-wide muted small">The lower cap applies to an additional application by the same applicant where the owners corporations are managed by the same owners corporation manager. A self-managed OC can always choose to charge less than the maximum.</p>
    </FormModal>
  );
}

// ============================================================ Disputes (Part 10)
const STAGE_LABEL = {
  complaint: 'Complaint lodged', meeting: 'Parties met (grievance process)', decision: 'OC decision (s 153)', no_action: 'Notice of no action (s 154)',
  notice_to_rectify: 'Notice to rectify (s 155)', final_notice: 'Final notice (s 157)', final_decision: 'Decision after final notice (s 157)',
  cav: 'Referred to Consumer Affairs Victoria', vcat: 'Application to VCAT', resolved: 'Resolved', withdrawn: 'Withdrawn',
};
const NOTICE_DOCS = { no_action: 'Notice with reasons (s 154)', notice_to_rectify: 'Notice to rectify (s 155)', final_notice: 'Final notice (s 157)', final_decision: 'Decision notice (s 157(3))' };

/** The steps that can sensibly follow the current one (the engine enforces the rules). */
function nextStages(d) {
  const last = [...d.events].reverse().find((e) => e.stage === d.stage) || {};
  const close = ['resolved', 'withdrawn'];
  switch (d.stage) {
    case 'complaint': return ['meeting', 'decision', 'cav', ...close];
    case 'meeting': return ['decision', 'meeting', 'cav', ...close];
    case 'decision': return last.decision === 'no_action' ? ['no_action', ...close] : last.decision === 'vcat' ? ['vcat', ...close] : ['notice_to_rectify', ...close];
    case 'no_action': return ['cav', ...close];
    case 'notice_to_rectify': return ['final_notice', ...close];
    case 'final_notice': return ['final_decision', ...close];
    case 'final_decision': return last.decision === 'vcat' ? ['vcat', ...close] : close;
    case 'cav': return ['meeting', 'decision', 'vcat', ...close];
    case 'vcat': return close;
    default: return close;
  }
}

export function DisputesPage() {
  const { oc, role } = useOc();
  const [add, setAdd] = useState(false);
  const [adv, setAdv] = useState(null);
  return (
    <>
      <PageHeader title="Disputes & complaints" sub={<>Grievance process first, then the OC decides <Ref>s 152–157</Ref>. Disputes are reported to the next AGM <Ref>s 159</Ref>.</>}
        actions={<Button kind="primary" onClick={() => setAdd(true)}>Raise a complaint</Button>} />
      {oc.disputes.length === 0 && <Empty title="No disputes">Most disputes in small OCs settle with a conversation. If not, follow the steps here — Consumer Affairs Victoria offers free help before VCAT.</Empty>}
      {[...oc.disputes].reverse().map((d) => (
        <Card key={d.id} title={d.subject} action={<Badge status={d.stage}>{STAGE_LABEL[d.stage]}</Badge>}>
          <p>{d.description}</p>
          <p className="muted small">{d.raisedByLotId ? `Raised by ${lotLabel(oc, d.raisedByLotId)}` : ''}{d.againstLotId ? ` about ${lotLabel(oc, d.againstLotId)}${d.respondent?.kind === 'occupier' ? ` (occupier${d.respondent.name ? `: ${d.respondent.name}` : ''})` : ''}` : ''} · <D d={d.raisedAt} />{d.nextStepDue ? <> · next step by <D d={d.nextStepDue} /></> : ''}</p>
          <ol className="timeline">{d.events.map((e, i) => (
            <li key={i}><D d={e.at} /> — <strong>{STAGE_LABEL[e.stage] || e.stage}</strong>
              {e.outcome && ` — ${e.outcome === 'resolved' ? 'resolved' : 'not resolved'}`}
              {e.decision && ` — ${{ act: 'take action', vcat: 'apply to VCAT', no_action: 'no action', no_further_action: 'no further action' }[e.decision]}`}
              {e.rectifyBy && <> — rectify by <D d={e.rectifyBy} /></>}
              {(e.reasons || e.note) && `: ${e.reasons || e.note}`}
              {e.grounds && <div className="small muted">Grounds: {e.grounds}</div>}
              {e.breach && <div className="small muted">Breach: {e.breach}</div>}
              {isAdmin(role) && NOTICE_DOCS[e.stage] && <div><Button size="sm" onClick={() => openDocument(docs.disputeNotice(oc, d.id, e.stage, { date: e.at }), e.stage)}>{NOTICE_DOCS[e.stage]}</Button></div>}
            </li>))}
          </ol>
          {isAdmin(role) && !['resolved', 'withdrawn'].includes(d.stage) && <Button size="sm" onClick={() => setAdv(d)}>Next step…</Button>}
        </Card>
      ))}
      {add && <DisputeModal onClose={() => setAdd(false)} />}
      {adv && <AdvanceModal d={adv} onClose={() => setAdv(null)} />}
    </>
  );
}

function DisputeModal({ onClose }) {
  const { oc, run, lotId } = useOc();
  const [f, setF] = useState({ subject: '', description: '', kind: 'rules', raisedByLotId: lotId || '', againstLotId: '', respondentKind: 'owner', respondentName: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const lots = [['', '—'], ...oc.lots.map((l) => [l.id, lotLabel(oc, l.id)])];
  return (
    <FormModal title="Raise a complaint" onClose={onClose} submitLabel="Lodge complaint" onSubmit={() => run('raiseDispute', f)}>
      <Field label="Subject" wide><Input value={f.subject} onChange={s('subject')} /></Field>
      <Field label="Type"><Select value={f.kind} onChange={s('kind')} options={[['rules', 'Breach of rules'], ['fees', 'Disputed fees'], ['common_property', 'Common property'], ['other', 'Other']]} /></Field>
      <Field label="Raised by"><Select value={f.raisedByLotId} onChange={s('raisedByLotId')} options={lots} /></Field>
      <Field label="About lot"><Select value={f.againstLotId} onChange={s('againstLotId')} options={lots} /></Field>
      {f.againstLotId && <Field label="Who"><Select value={f.respondentKind} onChange={s('respondentKind')} options={[['owner', 'The lot owner'], ['occupier', 'A tenant / occupier']]} /></Field>}
      {f.againstLotId && f.respondentKind === 'occupier' && <Field label="Occupier's name"><Input value={f.respondentName} onChange={s('respondentName')} /></Field>}
      <Field label="What happened?" wide><Textarea value={f.description} onChange={s('description')} rows={5} /></Field>
    </FormModal>
  );
}

function AdvanceModal({ d, onClose }) {
  const { oc, run, today } = useOc();
  const options = nextStages(d);
  const [f, setF] = useState({ stage: options[0], outcome: 'not_resolved', decision: 'act', finalDecision: 'vcat', grounds: '', breach: '', breachRef: '', breachDate: '', action: '', note: '', resolutionId: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const resolutions = usableResolutions(oc, today, { purposes: ['legal', 'general'], unused: false });
  const submit = () => run('advanceDispute', {
    id: d.id, stage: f.stage, note: f.note,
    ...(f.stage === 'meeting' && { outcome: f.outcome }),
    ...(f.stage === 'decision' && { decision: f.decision, grounds: f.grounds, resolutionId: f.resolutionId || undefined }),
    ...(f.stage === 'notice_to_rectify' && { breach: f.breach, breachRef: f.breachRef, breachDate: f.breachDate || undefined, action: f.action }),
    ...(f.stage === 'final_notice' && f.action && { action: f.action }),
    ...(f.stage === 'final_decision' && { decision: f.finalDecision }),
    ...(f.stage === 'vcat' && { resolutionId: f.resolutionId || undefined }),
  });
  return (
    <FormModal wide title={`Next step — ${d.subject}`} onClose={onClose} onSubmit={submit}>
      <Field label="Step" wide><Select value={f.stage} onChange={s('stage')} options={options.map((k) => [k, STAGE_LABEL[k]])} /></Field>
      {f.stage === 'meeting' && <>
        <Field label="Outcome"><Select value={f.outcome} onChange={s('outcome')} options={[['not_resolved', 'Not resolved'], ['resolved', 'Resolved']]} /></Field>
        <p className="field-wide muted small">Under the model rules (rule 7) the parties meet within 28 days to try to settle it — in person or by video. Keep notes of what was agreed.</p>
      </>}
      {f.stage === 'decision' && <>
        <Field label="The OC decides to"><Select value={f.decision} onChange={s('decision')} options={[['act', 'Take action — give a notice to rectify'], ['vcat', 'Apply to VCAT'], ['no_action', 'Take no action']]} /></Field>
        {f.decision !== 'no_action' && <Field label="Reasonable grounds for believing there was a breach" wide hint="s 153(4) — e.g. photos, dates, what was seen"><Textarea value={f.grounds} onChange={s('grounds')} rows={3} /></Field>}
        <Field label="Resolution (optional)" wide><Select value={f.resolutionId} onChange={s('resolutionId')} options={resolutionOptions(resolutions, '— decided by the committee/office holders —')} /></Field>
      </>}
      {f.stage === 'no_action' && <p className="field-wide muted small">The complainant must be told why the OC will not act (s 154). The reasons go in the note below and on the notice.</p>}
      {f.stage === 'notice_to_rectify' && <>
        <Field label="Rule no. or section (if known)"><Input value={f.breachRef} onChange={s('breachRef')} placeholder="Model rule 2.2" /></Field>
        <Field label="Date of breach (if known)"><Input type="date" value={f.breachDate} onChange={s('breachDate')} /></Field>
        <Field label="Description of the breach" wide hint="s 155(2)"><Textarea value={f.breach} onChange={s('breach')} rows={3} /></Field>
        <Field label="What must be done to rectify it" wide><Textarea value={f.action} onChange={s('action')} rows={2} placeholder="Stop parking on the common driveway" /></Field>
      </>}
      {['notice_to_rectify', 'final_notice'].includes(f.stage) && <>
        {f.stage === 'final_notice' && <Field label="What must be done to rectify it (leave blank to repeat the first notice)" wide><Textarea value={f.action} onChange={s('action')} rows={2} /></Field>}
        <p className="field-wide muted small">The person has 28 days to fix it. {d.respondent?.kind === 'occupier' && f.stage === 'notice_to_rectify' ? 'Give a copy to the lot owner too (s 155(4)). ' : ''}<strong>Give breach notices by post, by hand, in the lot's letterbox or to an occupier over 16 (s 158)</strong> — print the notice from the timeline once saved; it follows the approved form. Email is possible only to someone who has agreed to receive notices that way.</p>
      </>}
      {f.stage === 'final_decision' && <Field label="Decision"><Select value={f.finalDecision} onChange={s('finalDecision')} options={[['vcat', 'Apply to VCAT'], ['no_further_action', 'Take no further action']]} /></Field>}
      {f.stage === 'final_decision' && <p className="field-wide muted small">Give notice of the decision to the person in breach and to the complainant (s 157(3)).</p>}
      {f.stage === 'vcat' && <Field label={tierOf(oc) === 5 ? 'Resolution (optional)' : 'Resolution authorising the application (s 18)'} hint={tierOf(oc) === 5 ? undefined : 'An ordinary “legal” resolution in force is needed before the OC starts a VCAT proceeding.'} wide><Select value={f.resolutionId} onChange={s('resolutionId')} options={resolutionOptions(tierOf(oc) === 5 ? resolutions : usableResolutions(oc, today, { purposes: ['legal'] }), tierOf(oc) === 5 ? '— none —' : '— select a resolution —')} /></Field>}
      <Field label={f.stage === 'no_action' ? 'Reasons' : 'Note'} wide><Textarea value={f.note} onChange={s('note')} rows={3} /></Field>
    </FormModal>
  );
}

// ============================================================ Documents
export function DocumentsPage() {
  const { oc, role, run, store } = useOc();
  const [add, setAdd] = useState(false);
  const cats = [...new Set(oc.documents.map((d) => d.category))];
  return (
    <>
      <PageHeader title="Documents" sub={<>Records are kept 7 years and open to owners free of charge <Ref>s 144–146</Ref></>}
        actions={isAdmin(role) && <Button kind="primary" onClick={() => setAdd(true)}>Add document</Button>} />
      {isAdmin(role) && <HandoverCard />}
      {oc.documents.length === 0 && <Empty title="No documents yet">Start with the plan of subdivision, rules, insurance certificate of currency and the last AGM minutes.</Empty>}
      {cats.map((c) => (
        <Card key={c} title={c} pad={false}>
          <Table rows={oc.documents.filter((d) => d.category === c).sort((a, b) => (a.date < b.date ? 1 : -1))} cols={[
            { h: 'Title', r: (d) => (d.fileId ? <a href={store.fileUrl(oc, d.fileId)}>{d.title}</a> : /^https?:\/\//i.test(d.url || '') ? <a href={d.url} target="_blank" rel="noreferrer noopener">{d.title}</a> : d.title) },
            { h: 'Date', r: (d) => <D d={d.date} /> },
            { h: 'File', r: (d) => <span className="muted small">{d.fileName || (d.url ? 'link' : 'record only')}</span> },
            { h: '', r: (d) => isAdmin(role) && <Button size="sm" onClick={async () => { if (await confirmDialog(`Remove “${d.title}”? Records must normally be kept for 7 years (s 145).`, { confirmLabel: 'Remove' })) await run('removeDocument', { id: d.id, confirm: true }); }}>Remove</Button> },
          ]} />
        </Card>
      ))}
      {add && <DocModal onClose={() => setAdd(false)} />}
    </>
  );
}

/** s 67 / s 67A: what the developer must hand over at the first meeting. */
function HandoverCard() {
  const { oc, run, today, toast } = useOc();
  const [open, setOpen] = useState(false);
  const done = FIRST_MEETING_HANDOVER.filter(([k]) => oc.completions?.[`handover-${k}`]);
  // Shown for every OC (an older OC may never have received the developer's documents);
  // hidden once everything is ticked.
  if (done.length === FIRST_MEETING_HANDOVER.length && !open) return null;
  const mark = async (k, title) => {
    try { await run('completeObligation', { key: `handover-${k}`, title, note: `Received from the developer ${today}` }); } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Card title={<>Developer handover <Ref>s 67, s 67A</Ref> <Badge status={done.length === FIRST_MEETING_HANDOVER.length ? 'passed' : 'due_soon'}>{done.length} of {FIRST_MEETING_HANDOVER.length}</Badge></>}
      action={<Button size="sm" onClick={() => setOpen((x) => !x)}>{open ? 'Hide' : 'Show checklist'}</Button>}>
      <p className="muted small">At the first meeting the developer (applicant for registration of the plan) must hand these over{oc.profile.registeredDate ? ` — the first meeting is due within 6 months of registration (${oc.profile.registeredDate})` : ''}. Tick each item as you receive it and add the file under Documents.</p>
      {open && <ul className="facts">{FIRST_MEETING_HANDOVER.map(([k, ref, text]) => {
        const c = oc.completions?.[`handover-${k}`];
        return (
          <li key={k} className="row between">
            <span>{c ? '✓ ' : ''}{text} <span className="muted small">{ref}</span></span>
            {c ? <span className="muted small">Received <D d={c.at} /></span> : <Button size="sm" onClick={() => mark(k, text)}>Received</Button>}
          </li>
        );
      })}</ul>}
    </Card>
  );
}

function DocModal({ onClose }) {
  const { oc, run, store, today } = useOc();
  const [f, setF] = useState({ title: '', category: 'Meetings', date: today, url: '' });
  const [file, setFile] = useState(null);
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const submit = async () => {
    let meta = {};
    if (file) {
      const up = await store.upload(oc, file);
      meta = { fileId: up.fileId, fileName: file.name, size: up.size, mime: file.type };
    }
    await run('addDocument', { ...f, title: f.title || file?.name || '', ...meta });
  };
  return (
    <FormModal title="Add document" onClose={onClose} onSubmit={submit}>
      <Field label="Title" wide><Input value={f.title} onChange={s('title')} /></Field>
      <Field label="Category"><Select value={f.category} onChange={s('category')} options={['Plan & rules', 'Meetings', 'Financial', 'Insurance', 'Contracts', 'Correspondence', 'Certificates', 'Other']} /></Field>
      <Field label="Date"><Input type="date" value={f.date} onChange={s('date')} /></Field>
      <Field label="File (PDF, image, Word, Excel — max 5 MB)" wide><input className="inp" type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.doc,.xlsx,.xls,.csv,.txt" /></Field>
      <Field label="…or a link (e.g. shared drive)" wide><Input value={f.url} onChange={s('url')} placeholder="https://" /></Field>
    </FormModal>
  );
}

// ============================================================ Settings
export function SettingsPage() {
  const { oc, role, run, send, userId, today, store, emailEnabled } = useOc();
  const [link, setLink] = useState(null);
  const [arr, setArr] = useState(null);
  const admin = isAdmin(role);
  const tier = tierOf(oc);
  const req = requirements(tier);
  const [prof, setProf] = useState(null);
  const [oh, setOh] = useState(null);
  const [mem, setMem] = useState(null);
  const [set, setSet] = useState(null);
  const lotOpts = [['', '—'], ...oc.lots.map((l) => [l.id, `${lotLabel(oc, l.id)} — ${ownerNames(l)}`])];
  const o = oc.officeHolders;
  const [bulk, setBulk] = useState(false);
  // Owners with an email on the register whose lot has no portal member yet.
  const uninvited = oc.lots.filter((l) => !oc.members.some((m) => m.lotId === l.id)).map((l) => ({ lot: l, owner: (l.owners || []).find((x) => x.email) })).filter((x) => x.owner);
  return (
    <>
      <PageHeader title="Settings" sub={`Tier ${tier}: ${TIER_DEFS[tier]}`} />
      <div className="grid2">
        <Card title="Owners corporation" action={admin && <Button size="sm" onClick={() => setProf({ ...oc.profile, ...oc.profile.address, bankName: oc.profile.bank?.name, bsb: oc.profile.bank?.bsb, account: oc.profile.bank?.account })}>Edit</Button>}>
          <ul className="facts">
            <li>{oc.profile.name || '—'} · {oc.profile.ocNumber} · Plan {oc.profile.planNumber}</li>
            <li>{[oc.profile.address.street, oc.profile.address.suburb, oc.profile.address.state, oc.profile.address.postcode].filter(Boolean).join(' ')}</li>
            <li>Rules: {oc.profile.rules === 'registered' ? 'registered rules' : 'model rules'} · GST {oc.profile.gstRegistered ? 'registered' : 'not registered'}{oc.profile.abn ? ` · ABN ${oc.profile.abn}` : ''}</li>
            <li>Bank: {oc.profile.bank?.name || '—'} {oc.profile.bank?.bsb} {oc.profile.bank?.account}</li>
          </ul>
        </Card>
        <Card title="Office holders" action={admin && <Button size="sm" onClick={() => setOh({ ...o, committeeLotIds: o.committeeLotIds || [] })}>Edit</Button>}>
          <ul className="facts">
            <li>Chairperson <Ref>s 98</Ref>: {o.chairpersonLotId ? lotLabel(oc, o.chairpersonLotId) : 'not recorded'}</li>
            <li>Secretary <Ref>s 99</Ref>: {o.secretaryLotId ? lotLabel(oc, o.secretaryLotId) : 'not recorded'}</li>
            <li>Treasurer: {o.treasurerLotId ? lotLabel(oc, o.treasurerLotId) : '—'}</li>
            <li>Committee <Ref>s 100</Ref>: {o.committeeLotIds?.length ? o.committeeLotIds.map((id) => lotLabel(oc, id)).join(', ') : `none (${req.committee})`}</li>
          </ul>
        </Card>
        <Card title="Fees & compliance settings" action={admin && <Button size="sm" onClick={() => setSet({ fyEnd: oc.settings.fyEnd, feeFrequency: oc.settings.feeFrequency, rate: oc.settings.penaltyInterest?.rate ?? 10, enabled: Boolean(oc.settings.penaltyInterest?.enabled), resolutionId: oc.settings.penaltyInterest?.resolutionId || '', feeUnitValue: oc.settings.feeUnit.value, feeUnitYear: oc.settings.feeUnit.year, insuranceReminderDays: oc.settings.insuranceReminderDays, auditOptIn: oc.settings.auditOptIn, maintenancePlanOptIn: oc.settings.maintenancePlanOptIn, remindersEnabled: oc.settings.remindersEnabled !== false, ownerPaymentReminders: Boolean(oc.settings.ownerPaymentReminders) })}>Edit</Button>}>
          <ul className="facts">
            <li>Financial year ends {oc.settings.fyEnd.split('-').reverse().join('/')} (FY {financialYear(new Date().toISOString().slice(0, 10), oc.settings.fyEnd).label})</li>
            <li>Fees paid {oc.settings.feeFrequency}</li>
            <li>Penalty interest <Ref>s 29</Ref>: {oc.settings.penaltyInterest?.enabled ? `${oc.settings.penaltyInterest.rate}% p.a.` : 'not adopted'}</li>
            <li>Fee unit {fmtMoney(Math.round(oc.settings.feeUnit.value * 100))} ({oc.settings.feeUnit.year})</li>
            <li>Optional audit: {oc.settings.auditOptIn ? 'yes' : 'no'} · maintenance plan: {oc.settings.maintenancePlanOptIn ? 'yes' : 'no'}</li>
          </ul>
        </Card>
        <Card title="Portal access" action={admin && <span className="row">{uninvited.length > 0 && <Button size="sm" kind="primary" onClick={() => setBulk(true)}>Invite all owners ({uninvited.length})</Button>}<Button size="sm" onClick={() => setMem({ label: '', role: 'owner', lotId: '' })}>Invite</Button></span>}>
          <ul className="facts">
            {oc.members.map((m) => {
              const you = m.you || (m.userId && m.userId === userId);
              const joined = m.joined || Boolean(m.userId);
              return (
                <li key={m.id} className="row between">
                  <span>{m.label || (you ? 'You' : 'An owner')}{you && !/\(you\)/.test(m.label || '') && ' (you)'} {m.lotId && <span className="muted small">· {lotLabel(oc, m.lotId)}</span>} <Badge status={joined ? 'passed' : 'draft'}>{joined ? 'Active' : 'Invited'}</Badge></span>
                  <span className="row"><Badge status={m.role} />
                    {admin && !joined && <Button size="sm" onClick={async () => { const r = await run('setMember', { memberId: m.id, role: m.role, lotId: m.lotId, reissue: true }); if (r?.inviteToken) setLink(`${window.location.origin}/oc/?join=${oc.id}.${r.inviteToken}`); }}>New link</Button>}
                    {admin && !you && <Button size="sm" onClick={async () => { if (await confirmDialog(`Remove ${m.label || 'this member'}'s access to the portal?`, { confirmLabel: 'Remove access' })) await run('removeMember', { memberId: m.id }); }}>Remove</Button>}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="muted small">People join with a private invitation link that works once and expires after 14 days. Administrators (office holders) can change records. Owners can view records, vote in ballots for their own lot, report repairs and raise complaints.</p>
        </Card>
        <Card title="Insurance arrangements" action={admin && <Button size="sm" onClick={() => setArr({ s61AResolutionId: oc.profile.insuranceArrangements?.s61AResolutionId || '', s63ResolutionId: oc.profile.insuranceArrangements?.s63ResolutionId || '' })}>Edit</Button>}>
          <ul className="facts">
            <li>Common property: {oc.profile.hasCommonProperty ? 'yes' : 'none'} · OC insures buildings: {oc.profile.hasCommonPropertyBuildings ? 'yes' : 'no'}</li>
            <li>Multi-level (a building above/below a lot or common property): {oc.profile.multiLevel ? <>yes — the OC insures <strong>all lots</strong> <Ref>s 61</Ref></> : 'no'}</li>
            <li>Plan of single dwellings: {oc.profile.singleDwellings ? 'yes' : 'no'}{oc.profile.insuranceArrangements?.s61AResolutionId ? ' — owners insure their own dwellings by unanimous resolution (s 61A)' : ''}</li>
            {oc.profile.insuranceArrangements?.s63ResolutionId && <li>No common property — owners arrange their own insurance (s 63)</li>}
          </ul>
        </Card>
      </div>
      <DelegationsCard />
      {admin && <ExportCard />}
      {bulk && <BulkInvite rows={uninvited} onClose={() => setBulk(false)} />}
      {admin && (oc.emailLog || []).length > 0 && (
        <Card title="Emails sent by the portal" pad={false}>
          <Table rowKey={(e) => e.at + e.to + e.subject} rows={[...oc.emailLog].reverse().slice(0, 30)} cols={[
            { h: 'When', r: (e) => <D d={e.at.slice(0, 10)} /> },
            { h: 'What', r: (e) => e.subject },
            { h: 'To', r: (e) => (e.status === 'post' ? `${lotLabel(oc, e.lotId)} — needs a printed copy` : e.to) },
            { h: 'Status', r: (e) => <Badge status={e.status === 'sent' ? 'passed' : e.status === 'post' ? 'due_soon' : 'failed'}>{e.status === 'post' ? 'Post it' : e.status}</Badge> },
          ]} />
        </Card>
      )}
      <AuditTrail audit={oc.audit} />
      {link && <FormModal title="Invitation link" submitLabel="Done" onClose={() => setLink(null)} onSubmit={async () => {}}>
        <p className="field-wide">Send this private link to the person you invited (email, text message). It works <strong>once</strong> and expires in 14 days. Anyone with the link can join as this member, so don't post it publicly.</p>
        <div className="field-wide row"><input className="inp" readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Invitation link" />
          <Button onClick={() => { try { navigator.clipboard.writeText(link); } catch { /* ignore */ } }}>Copy</Button></div>
        {store.mode === 'demo' && <p className="muted small field-wide">Demo mode: links don't work outside the live portal.</p>}
      </FormModal>}
      {arr && <FormModal title="Insurance arrangements" onClose={() => setArr(null)} onSubmit={() => run('setInsuranceArrangement', { s61AResolutionId: arr.s61AResolutionId || null, s63ResolutionId: arr.s63ResolutionId || null })}>
        <p className="field-wide muted">These exceptions need a <strong>unanimous</strong> resolution about insurance. Without one, the OC must insure buildings it is liable for (s 59) and hold public liability cover (s 60).</p>
        {oc.profile.singleDwellings && !oc.profile.multiLevel && <Field label="Owners insure their own dwellings (s 61A)" wide><Select value={arr.s61AResolutionId} onChange={(v) => setArr((x) => ({ ...x, s61AResolutionId: v }))} options={resolutionOptions(usableResolutions(oc, today, { purposes: ['insurance'], type: 'unanimous', unused: false }), '— none —')} /></Field>}
        {!oc.profile.hasCommonProperty && <Field label="No common property — owners arrange their own insurance (s 63)" wide><Select value={arr.s63ResolutionId} onChange={(v) => setArr((x) => ({ ...x, s63ResolutionId: v }))} options={resolutionOptions(usableResolutions(oc, today, { purposes: ['insurance'], type: 'unanimous', unused: false }), '— none —')} /></Field>}
        {!(oc.profile.singleDwellings && !oc.profile.multiLevel) && oc.profile.hasCommonProperty && <p className="field-wide">No exception applies to this plan. Mark it as a plan of single dwellings (s 61A) or as having no common property (s 63) in the OC details first.</p>}
      </FormModal>}

      {prof && <FormModal title="Owners corporation details" wide onClose={() => setProf(null)} onSubmit={() => run('updateProfile', { name: prof.name, planNumber: prof.planNumber, ocNumber: prof.ocNumber, abn: prof.abn, contactEmail: prof.contactEmail, contactName: prof.contactName, contactPhone: prof.contactPhone, rules: prof.rules, rulesRecordedDate: prof.rulesRecordedDate, registeredDate: prof.registeredDate, gstRegistered: prof.gstRegistered, hasCommonProperty: prof.hasCommonProperty, hasCommonPropertyBuildings: prof.hasCommonPropertyBuildings, multiLevel: prof.multiLevel, singleDwellings: prof.singleDwellings, servicesOnly: prof.servicesOnly, address: { street: prof.street, suburb: prof.suburb, postcode: prof.postcode }, bank: { name: prof.bankName, bsb: prof.bsb, account: prof.account } })}>
        {[['name', 'Name'], ['planNumber', 'Plan number'], ['ocNumber', 'OC number'], ['abn', 'ABN'], ['street', 'Street'], ['suburb', 'Suburb'], ['postcode', 'Postcode'], ['contactEmail', 'Contact email'], ['contactName', 'Contact person (on notices)'], ['contactPhone', 'Contact phone (on notices)'], ['bankName', 'Bank account name'], ['bsb', 'BSB'], ['account', 'Account number']].map(([k, l]) => <Field key={k} label={l}><Input value={prof[k]} onChange={(v) => setProf((x) => ({ ...x, [k]: v }))} /></Field>)}
        <div className="field-wide box-soft small">
          <strong>Opening the OC bank account</strong> <Ref>s 27</Ref>
          <ul>
            <li>The owners corporation can open its own account — no manager is needed. The account must be in the OC's name, e.g. “Owners Corporation 1 {prof.planNumber || 'PS123456A'}”. Fees must be paid into it (or into a manager's account, if the OC has one).</li>
            <li>Banks usually ask for the plan of subdivision, the OC's ABN (if any), and the minutes of the general meeting that authorised the signatories. Record that authority in Settings → Delegations (s 11).</li>
            <li>Good practice: two signatories, with two required to approve payments.</li>
          </ul>
        </div>
        <Field label="Rules"><Select value={prof.rules} onChange={(v) => setProf((x) => ({ ...x, rules: v }))} options={[['model', 'Model rules'], ['registered', 'Registered rules']]} /></Field>
        <Field label="Rules recorded on"><Input type="date" value={prof.rulesRecordedDate} onChange={(v) => setProf((x) => ({ ...x, rulesRecordedDate: v }))} /></Field>
        <Field label="Plan registered on"><Input type="date" value={prof.registeredDate} onChange={(v) => setProf((x) => ({ ...x, registeredDate: v }))} /></Field>
        <div className="field-wide">
          <Check checked={prof.gstRegistered} onChange={(v) => setProf((x) => ({ ...x, gstRegistered: v }))} label="Registered for GST" />
          <Check checked={prof.hasCommonProperty} onChange={(v) => setProf((x) => ({ ...x, hasCommonProperty: v }))} label="There is common property (driveway, garden, shared walls, etc.)" />
          <Check checked={prof.hasCommonPropertyBuildings} onChange={(v) => setProf((x) => ({ ...x, hasCommonPropertyBuildings: v }))} label="The OC is liable to insure buildings or structures" />
          <Check checked={prof.multiLevel} onChange={(v) => setProf((x) => ({ ...x, multiLevel: v }))} label="A building is above or below another lot or common property (multi-level, s 61)" />
          <Check checked={prof.singleDwellings} onChange={(v) => setProf((x) => ({ ...x, singleDwellings: v }))} label="Plan of separate single dwellings (s 61A)" />
          <Check checked={prof.servicesOnly} onChange={(v) => setProf((x) => ({ ...x, servicesOnly: v }))} label="Services-only OC" />
        </div>
      </FormModal>}
      {oh && <FormModal title="Office holders" onClose={() => setOh(null)} onSubmit={() => run('setOfficeHolders', oh)}>
        <Field label="Chairperson"><Select value={oh.chairpersonLotId || ''} onChange={(v) => setOh((x) => ({ ...x, chairpersonLotId: v }))} options={lotOpts} /></Field>
        <Field label="Secretary"><Select value={oh.secretaryLotId || ''} onChange={(v) => setOh((x) => ({ ...x, secretaryLotId: v }))} options={lotOpts} /></Field>
        <Field label="Treasurer (optional)"><Select value={oh.treasurerLotId || ''} onChange={(v) => setOh((x) => ({ ...x, treasurerLotId: v }))} options={lotOpts} /></Field>
        <Field label="Elected on"><Input type="date" value={oh.electedAt} onChange={(v) => setOh((x) => ({ ...x, electedAt: v }))} /></Field>
        <div className="field-wide"><span className="field-l">Committee members (optional for tier 4/5)</span>{oc.lots.map((l) => <Check key={l.id} checked={oh.committeeLotIds.includes(l.id)} onChange={(c) => setOh((x) => ({ ...x, committeeLotIds: c ? [...x.committeeLotIds, l.id] : x.committeeLotIds.filter((i) => i !== l.id) }))} label={lotLabel(oc, l.id)} />)}</div>
      </FormModal>}
      {mem && <FormModal title="Invite to the portal" onClose={() => setMem(null)} submitLabel={emailEnabled && mem.email ? 'Email the invitation' : 'Create invitation link'}
        onSubmit={async () => {
          if (emailEnabled && mem.email) { await send('invite', { email: mem.email, label: mem.label || mem.email, role: mem.role, lotId: mem.lotId || null }); return; }
          const r = await run('setMember', mem);
          if (r?.inviteToken) setLink(`${window.location.origin}/oc/?join=${oc.id}.${r.inviteToken}`);
        }}>
        <Field label="Name (so you recognise them)" wide hint="Only administrators see this. No email is sent — you'll get a link to send them."><Input value={mem.label} onChange={(v) => setMem((x) => ({ ...x, label: v }))} /></Field>
        <Field label="Email (optional)" wide hint={emailEnabled ? 'We email them a private link. Leave blank to get a link you send yourself.' : 'Email sending is not switched on — you will get a link to send yourself.'}><Input type="email" value={mem.email || ''} onChange={(v) => setMem((x) => ({ ...x, email: v }))} /></Field>
        <Field label="Role"><Select value={mem.role} onChange={(v) => setMem((x) => ({ ...x, role: v }))} options={[['owner', 'Owner (view, vote, report)'], ['admin', 'Administrator (office holder)']]} /></Field>
        <Field label="Lot"><Select value={mem.lotId} onChange={(v) => setMem((x) => ({ ...x, lotId: v }))} options={lotOpts} /></Field>
      </FormModal>}
      {set && <FormModal title="Fees & compliance settings" onClose={() => setSet(null)} onSubmit={() => run('updateSettings', { fyEnd: set.fyEnd, feeFrequency: set.feeFrequency, insuranceReminderDays: set.insuranceReminderDays, auditOptIn: set.auditOptIn, maintenancePlanOptIn: set.maintenancePlanOptIn, remindersEnabled: set.remindersEnabled, ownerPaymentReminders: set.ownerPaymentReminders, feeUnit: { value: set.feeUnitValue, year: set.feeUnitYear }, penaltyInterest: { enabled: set.enabled, rate: set.rate, resolutionId: set.resolutionId || null } })}>
        <Field label="Financial year ends"><Select value={set.fyEnd} onChange={(v) => setSet((x) => ({ ...x, fyEnd: v }))} options={[['06-30', '30 June'], ['12-31', '31 December'], ['03-31', '31 March'], ['09-30', '30 September']]} /></Field>
        <Field label="Fee instalments"><Select value={set.feeFrequency} onChange={(v) => setSet((x) => ({ ...x, feeFrequency: v }))} options={[['quarterly', 'Quarterly'], ['half-yearly', 'Half-yearly'], ['annual', 'Annually'], ['monthly', 'Monthly']]} /></Field>
        <div className="field-wide"><Check checked={set.enabled} onChange={(v) => setSet((x) => ({ ...x, enabled: v }))} label="Charge interest on overdue fees (needs an OC resolution, s 29)" /></div>
        {set.enabled && <><Field label="Rate % p.a." hint="Max 10% (Penalty Interest Rates Act)"><Input value={set.rate} onChange={(v) => setSet((x) => ({ ...x, rate: v }))} /></Field>
          <Field label="Resolution"><Select value={set.resolutionId} onChange={(v) => setSet((x) => ({ ...x, resolutionId: v }))} options={resolutionOptions(usableResolutions(oc, today, { purposes: ['interest'], generalMeeting: true, unused: false }))} /></Field></>}
        <Field label="Fee unit value ($)" hint="consumer.vic.gov.au — changes 1 July"><Input value={set.feeUnitValue} onChange={(v) => setSet((x) => ({ ...x, feeUnitValue: v }))} /></Field>
        <Field label="Fee unit year"><Input value={set.feeUnitYear} onChange={(v) => setSet((x) => ({ ...x, feeUnitYear: v }))} /></Field>
        <Field label="Insurance reminder (days before expiry)"><Input value={set.insuranceReminderDays} onChange={(v) => setSet((x) => ({ ...x, insuranceReminderDays: v }))} /></Field>
        <div className="field-wide">
          <Check checked={set.auditOptIn} onChange={(v) => setSet((x) => ({ ...x, auditOptIn: v }))} label="The AGM resolved to have our financial statements audited or independently reviewed (optional for tiers 4–5, s 35(5))" />
          <Check checked={set.maintenancePlanOptIn} onChange={(v) => setSet((x) => ({ ...x, maintenancePlanOptIn: v }))} label="We keep a maintenance plan (optional, s 36)" />
          <Check checked={set.remindersEnabled} onChange={(v) => setSet((x) => ({ ...x, remindersEnabled: v }))} label="Email administrators reminders when something is overdue or due within a week" />
          <Check checked={set.ownerPaymentReminders} onChange={(v) => setSet((x) => ({ ...x, ownerPaymentReminders: v }))} label="Email owners a friendly payment reminder a week before fees are due, and once if they are 3 days overdue (only owners who agreed to email notices)" />
        </div>
      </FormModal>}
    </>
  );
}

const DELEGATE_TO = { secretary: 'The secretary', chairperson: 'The chairperson', committee: 'The committee', lotOwner: 'A lot owner' };

/** s 11: who the OC has authorised to act for it (notices, bank account, payments …). */
function DelegationsCard() {
  const { oc, role, run, today, toast } = useOc();
  const admin = isAdmin(role);
  const [add, setAdd] = useState(false);
  const list = [...(oc.delegations || [])].sort((a, b) => (a.from < b.from ? 1 : -1));
  const label = (d) => (d.toKind === 'lotOwner' ? lotLabel(oc, d.lotId) : DELEGATE_TO[d.toKind]);
  const powerText = (k) => DELEGATION_POWERS.find(([x]) => x === k)?.[1] || k;
  return (
    <Card title={<>Delegations <Ref>s 11</Ref></>} action={admin && <Button size="sm" onClick={() => setAdd(true)}>Record a delegation</Button>}>
      <p className="muted small">An owners corporation without a manager acts through the people it authorises — by resolution at a general meeting (recorded in the minutes) or by written instrument. Powers that need a special or unanimous resolution, or a general meeting, cannot be delegated.</p>
      {list.length ? (
        <ul className="facts">{list.map((d) => {
          const m = d.resolutionId ? oc.motions.find((x) => x.id === d.resolutionId) : null;
          const active = !(d.revokedAt && d.revokedAt <= today);
          return (
            <li key={d.id} className="row between wrap">
              <span><strong>{label(d)}</strong> — {d.powers.map(powerText).join('; ')}
                <div className="muted small">{d.source === 'resolution' ? `Resolution: ${m?.title || 'recorded'}${m?.decidedAt ? ` (${m.decidedAt})` : ''}` : `Instrument dated ${d.instrumentDate}: ${d.instrumentNote}`} · from <D d={d.from} />{d.revokedAt ? <> · revoked <D d={d.revokedAt} /></> : ''}</div></span>
              <span className="row"><Badge status={active ? 'passed' : 'withdrawn'}>{active ? 'In force' : 'Revoked'}</Badge>
                {admin && active && <Button size="sm" onClick={async () => { if (await confirmDialog('Revoke this delegation from today?', { confirmLabel: 'Revoke' })) run('revokeDelegation', { id: d.id }).catch((e) => toast(e.message, 'err')); }}>Revoke</Button>}</span>
            </li>
          );
        })}</ul>
      ) : <p className="small">No delegations recorded yet. Use the “Delegate notices and bank account” motion template in Meetings & votes, then record it here.</p>}
      {add && <DelegationModal onClose={() => setAdd(false)} />}
    </Card>
  );
}

function DelegationModal({ onClose }) {
  const { oc, run, today } = useOc();
  const t5 = tierOf(oc) === 5;
  const resolutions = usableResolutions(oc, today, { purposes: ['delegation', 'officers', 'general'], generalMeeting: !t5, unused: false });
  const [f, setF] = useState({ toKind: 'secretary', lotId: oc.lots[0]?.id || '', powers: ['feeNotices'], source: resolutions.length ? 'resolution' : 'instrument', resolutionId: '', instrumentDate: today, instrumentNote: '', from: today });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const toggle = (k) => setF((x) => ({ ...x, powers: x.powers.includes(k) ? x.powers.filter((y) => y !== k) : [...x.powers, k] }));
  return (
    <FormModal title="Record a delegation (s 11)" wide onClose={onClose} submitLabel="Record delegation" onSubmit={() => run('addDelegation', { ...f, resolutionId: f.resolutionId || undefined })}>
      <Field label="Delegated to"><Select value={f.toKind} onChange={s('toKind')} options={Object.entries(DELEGATE_TO)} /></Field>
      {f.toKind === 'lotOwner' && <Field label="Lot owner"><Select value={f.lotId} onChange={s('lotId')} options={oc.lots.map((l) => [l.id, `${lotLabel(oc, l.id)} — ${ownerNames(l)}`])} /></Field>}
      <div className="field-wide">{DELEGATION_POWERS.map(([k, text]) => <Check key={k} checked={f.powers.includes(k)} onChange={() => toggle(k)} label={text} />)}</div>
      <Field label="Made by"><Select value={f.source} onChange={s('source')} options={[['resolution', t5 ? 'Resolution (decision of both lots)' : 'Resolution at a general meeting'], ['instrument', 'Written instrument']]} /></Field>
      <Field label="In force from"><Input type="date" value={f.from} onChange={s('from')} /></Field>
      {f.source === 'resolution'
        ? <Field label="Resolution" wide hint={t5 ? undefined : 'Must have been passed at a general meeting and recorded in its minutes (s 11(4)).'}><Select value={f.resolutionId} onChange={s('resolutionId')} options={resolutionOptions(resolutions, resolutions.length ? '— select —' : '— none yet: pass the “Delegate notices and bank account” motion first —')} /></Field>
        : <>
          <Field label="Date of the instrument"><Input type="date" value={f.instrumentDate} onChange={s('instrumentDate')} /></Field>
          <Field label="Describe the instrument" wide hint="e.g. “Written delegation signed by the owners of all three lots” — add a copy in Documents"><Input value={f.instrumentNote} onChange={s('instrumentNote')} /></Field>
        </>}
    </FormModal>
  );
}

function BulkInvite({ rows, onClose }) {
  const { oc, run, send, emailEnabled, toast } = useOc();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState({});
  const go = async () => {
    setBusy(true);
    for (const { lot, owner } of rows) {
      if (done[lot.id]) continue;
      try {
        if (emailEnabled) {
          await send('invite', { email: owner.email, lotId: lot.id, role: 'owner', label: owner.name || owner.email });
          setDone((x) => ({ ...x, [lot.id]: { sent: true } }));
        } else {
          const r = await run('setMember', { label: owner.name || owner.email, role: 'owner', lotId: lot.id });
          setDone((x) => ({ ...x, [lot.id]: { link: `${window.location.origin}/oc/?join=${oc.id}.${r.inviteToken}` } }));
        }
      } catch (e) { toast(`${lotLabel(oc, lot.id)}: ${e.message}`, 'err'); }
    }
    setBusy(false);
  };
  return (
    <FormModal title="Invite all owners" wide onClose={onClose} submitLabel="Close" onSubmit={async () => {}}>
      <p className="field-wide">{emailEnabled ? 'Each owner below gets an email with a private link to join the portal for their lot.' : 'Email sending is not switched on, so the portal creates a private link for each owner — copy each link and send it to them yourself.'} Links work once and expire after 14 days.</p>
      <ul className="facts field-wide">{rows.map(({ lot, owner }) => (
        <li key={lot.id} className="row between wrap"><span>{lotLabel(oc, lot.id)} — {owner.name || ''} <span className="muted small">{owner.email}</span></span>
          {done[lot.id]?.sent && <Badge status="passed">Invited</Badge>}
          {done[lot.id]?.link && <Button size="sm" onClick={() => { navigator.clipboard?.writeText(done[lot.id].link); toast('Link copied'); }}>Copy link</Button>}
        </li>))}
      </ul>
      <div className="field-wide"><Button kind="primary" disabled={busy || rows.every(({ lot }) => done[lot.id])} onClick={go}>{busy ? 'Working…' : emailEnabled ? `Email ${rows.length} invitation${rows.length === 1 ? '' : 's'}` : `Create ${rows.length} link${rows.length === 1 ? '' : 's'}`}</Button></div>
    </FormModal>
  );
}

/** Download the OC's records: a full backup (JSON) and spreadsheets of the main registers. */
function ExportCard() {
  const { oc, today } = useOc();
  const slug = (oc.profile.planNumber || oc.profile.name || 'oc').replace(/[^\w]+/g, '-').toLowerCase();
  const register = () => downloadCsv(`${slug}-register-${today}.csv`, [
    ['Lot', 'Unit', 'Entitlement', 'Liability', 'Owner', 'Postal address', 'Email', 'Phone', 'Email notices', 'Occupancy'],
    ...oc.lots.flatMap((l) => (l.owners?.length ? l.owners : [{}]).map((o) => [l.number, l.unit, l.entitlement, l.liability, o.name, o.postalAddress, o.email, o.phone, o.emailNotices ? 'yes' : 'no', l.occupancy])),
  ]);
  const fees = () => downloadCsv(`${slug}-fees-${today}.csv`, [
    ['Lot', 'Description', 'Fund', 'Issued', 'Due (fee notice)', 'Amount', 'Paid', 'Owing', 'Fee notice given', 'Final notice given', 'Voided'],
    ...oc.levies.map((l) => {
      const paid = (l.payments || []).reduce((n, p) => n + p.amountCents, 0);
      return [lotLabel(oc, l.lotId), l.description, l.fund, l.issueDate, effectiveDueDate(l) || '', (l.amountCents / 100).toFixed(2), (paid / 100).toFixed(2), (Math.max(0, l.amountCents - paid) / 100).toFixed(2),
        (l.notices || []).find((n) => n.type === 'fee')?.date || '', (l.notices || []).find((n) => n.type === 'final')?.date || '', l.voided ? 'yes' : ''];
    }),
  ]);
  const cash = () => downloadCsv(`${slug}-cash-book-${today}.csv`, [
    ['Date', 'Type', 'Fund', 'Category', 'Payee', 'Description', 'Amount', 'GST', 'Reference'],
    ...[...oc.transactions].sort((a, b) => (a.date < b.date ? -1 : 1)).map((t) => [t.date, t.type, t.fund, t.category, t.payee, t.description, (t.amountCents / 100).toFixed(2), ((t.gstCents || 0) / 100).toFixed(2), t.ref]),
  ]);
  const backup = () => downloadFile(`${slug}-backup-${today}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), format: 'strataflow-oc-v1', oc }, null, 2));
  return (
    <Card title="Export records">
      <p className="muted small">Keep your own copy. Owners corporations must keep records for at least 7 years <Ref>s 147</Ref>. Uploaded files (documents and photos) are downloaded from Documents.</p>
      <div className="row wrap">
        <Button size="sm" onClick={register}>Lots & owners register (CSV)</Button>
        <Button size="sm" onClick={fees}>Fees & payments (CSV)</Button>
        <Button size="sm" onClick={cash}>Cash book (CSV)</Button>
        <Button size="sm" kind="primary" onClick={backup}>Full backup (JSON)</Button>
      </div>
    </Card>
  );
}

function AuditTrail({ audit }) {
  const [n, setN] = useState(20);
  const rows = [...audit].sort((a, b) => (a.at < b.at ? 1 : -1));
  return (
    <Card title="Activity log" pad={false}>
      <ul className="activity">{rows.slice(0, n).map((a, i) => <li key={i}><span className="muted small nowrap"><D d={a.at.slice(0, 10)} /></span><span>{a.summary}</span><span /></li>)}</ul>
      {rows.length > n && <div className="card-b"><Button size="sm" onClick={() => setN((x) => x + 30)}>Show more</Button></div>}
    </Card>
  );
}
