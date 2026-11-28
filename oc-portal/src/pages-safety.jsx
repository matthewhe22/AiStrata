// Rules (s 138–142) and essential safety measures (Building Regulations 2018 Pt 15).
import React, { useState } from 'react';
import { docs, esmStatus, tierOf, addDays, lotLabel } from '../../oc-core/src/index.js';
import { useOc } from './ctx.js';
import { usableResolutions, resolutionOptions } from './resolutions.js';
import { Button, Card, PageHeader, Badge, D, Table, Empty, FormModal, Field, Input, Select, Textarea, Check, openDocument, Ref } from './ui.jsx';

const RULE_STATUS = { proposed: ['draft', 'Proposed'], passed: ['due_soon', 'Passed — lodge it'], lodged: ['in_progress', 'Lodged'], recorded: ['passed', 'In force'] };

// ============================================================ Rules
export function RulesPage() {
  const { oc, role, today } = useOc();
  const admin = role === 'admin';
  const [modal, setModal] = useState(null);
  const list = [...(oc.rulesChanges || [])].reverse();
  return (
    <>
      <PageHeader title="Rules" sub={<>Rules are made or changed by special resolution <Ref>s 138</Ref> and take effect only once Land Use Victoria records them <Ref>s 142</Ref>.</>}
        actions={admin && <Button kind="primary" onClick={() => setModal({ kind: 'propose' })}>Propose a rules change</Button>} />
      <div className="callout">
        {oc.profile.rules === 'registered'
          ? <>This OC has its own recorded rules{oc.profile.rulesRecordedDate ? <> (last recorded <D d={oc.profile.rulesRecordedDate} />)</> : ''}. Anything they do not cover falls back to the model rules.</>
          : <>This OC uses the <strong>model rules</strong> in Schedule 2 of the Owners Corporations Regulations 2018. They cover health and safety, common property, lots and appearance, behaviour, and dispute resolution.</>}
        {tierOf(oc) === 5 && <> A special resolution in a two-lot OC needs both lots to agree <Ref>s 7A</Ref>.</>}
      </div>
      <ApprovalRequests />
      {list.length === 0 && <Empty title="No rules changes">Common changes in small OCs: pets, parking on common property, bins, and short-stay letting. Draft the rule, put it to a special resolution, then lodge the certified rules.</Empty>}
      {list.map((r) => {
        const [tone, text] = RULE_STATUS[r.status] || ['draft', r.status];
        const res = oc.motions.find((m) => m.id === r.resolutionId);
        return (
          <Card key={r.id} title={r.title} action={<Badge status={tone}>{text}</Badge>}>
            <p style={{ whiteSpace: 'pre-wrap' }}>{r.change}</p>
            <ul className="facts small">
              <li>Proposed <D d={r.proposedAt} /></li>
              {res && <li>Special resolution “{res.title}” passed <D d={res.decidedAt} /></li>}
              {r.lodgedAt && <li>Lodged <D d={r.lodgedAt} />{r.lodgementRef ? ` — ref ${r.lodgementRef}` : ''}</li>}
              {r.recordedAt && <li>Recorded <D d={r.recordedAt} /> · in force from <D d={r.effectiveFrom} /></li>}
            </ul>
            <details><summary className="small">Consolidated rules as they will read</summary><pre className="pre-wrap small">{r.consolidated}</pre></details>
            {admin && <div className="row wrap">
              {r.status === 'proposed' && <Button size="sm" kind="primary" onClick={() => setModal({ kind: 'pass', r })}>Link the special resolution</Button>}
              {r.status !== 'proposed' && <Button size="sm" onClick={() => openDocument(docs.certifiedRulesDoc(oc, r.id), 'rules')}>Certified copy (s 142)</Button>}
              {r.status === 'passed' && <Button size="sm" kind="primary" onClick={() => setModal({ kind: 'lodge', r })}>Record lodgement</Button>}
              {r.status === 'lodged' && <Button size="sm" kind="primary" onClick={() => setModal({ kind: 'recorded', r })}>Recorded by Land Use Victoria</Button>}
            </div>}
          </Card>
        );
      })}
      {modal?.kind === 'propose' && <ProposeRules onClose={() => setModal(null)} />}
      {modal?.kind === 'pass' && <PassRules r={modal.r} today={today} onClose={() => setModal(null)} />}
      {modal?.kind === 'lodge' && <DateModal title="Lodged with Land Use Victoria" withRef onClose={() => setModal(null)} submit={(f) => ({ type: 'lodgeRules', payload: { id: modal.r.id, date: f.date, ref: f.ref } })} />}
      {modal?.kind === 'recorded' && <DateModal title="Rules recorded" withEffective onClose={() => setModal(null)} submit={(f) => ({ type: 'recordRulesRecorded', payload: { id: modal.r.id, date: f.date, effectiveFrom: f.effectiveFrom || undefined } })} />}
    </>
  );
}

function ProposeRules({ onClose }) {
  const { run } = useOc();
  const [f, setF] = useState({ title: '', change: '', consolidated: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal wide title="Propose a rules change" onClose={onClose} submitLabel="Save proposal" onSubmit={() => run('proposeRules', f)}>
      <Field label="Name of the change" wide><Input value={f.title} onChange={s('title')} placeholder="Pets rule" /></Field>
      <Field label="What changes" wide hint="This is the wording for the special resolution."><Textarea value={f.change} onChange={s('change')} rows={4} placeholder="Insert new rule 4.3: An owner or occupier may keep a pet with the written consent of the owners corporation…" /></Field>
      <Field label="Full rules after the change" wide hint="Lodgement needs the whole set of rules as amended (a consolidated copy), not just the change."><Textarea value={f.consolidated} onChange={s('consolidated')} rows={10} /></Field>
      <p className="muted small field-wide">Rules cannot be unfair, discriminatory or inconsistent with any law, and some topics are off limits (s 139–140). Next: add a special-resolution motion in Meetings &amp; votes with purpose “Rules”.</p>
    </FormModal>
  );
}

function PassRules({ r, today, onClose }) {
  const { oc, run } = useOc();
  const list = usableResolutions(oc, today, { purposes: ['rules'], type: 'special' });
  const [id, setId] = useState('');
  return (
    <FormModal title={`Special resolution — ${r.title}`} onClose={onClose} onSubmit={() => run('passRules', { id: r.id, resolutionId: id })}>
      {list.length === 0
        ? <p className="field-wide">No special resolution with purpose “Rules” has passed yet. Put a motion to a meeting or ballot first.</p>
        : <Field label="Resolution" wide><Select value={id} onChange={setId} options={resolutionOptions(list)} /></Field>}
    </FormModal>
  );
}

function DateModal({ title, submit, onClose, withRef, withEffective }) {
  const { run, today } = useOc();
  const [f, setF] = useState({ date: today, ref: '', effectiveFrom: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title={title} onClose={onClose} onSubmit={() => { const c = submit(f); return run(c.type, c.payload); }}>
      <Field label="Date"><Input type="date" value={f.date} onChange={s('date')} /></Field>
      {withRef && <Field label="Dealing / reference number"><Input value={f.ref} onChange={s('ref')} /></Field>}
      {withEffective && <Field label="In force from (if later)" hint="Leave blank if the rules start when recorded"><Input type="date" value={f.effectiveFrom} onChange={s('effectiveFrom')} /></Field>}
    </FormModal>
  );
}

// ============================================================ Approval requests (model rules 4.1–4.3, 5.2)
const KIND_LABEL = { external_change: 'Change to the outside of my lot', common_property_alteration: 'Alteration to common property', common_property_use: 'Use of common property (e.g. a garden)', other: 'Something else' };
const APPROVAL_TONE = { pending: ['due_soon', 'Waiting for decision'], approved: ['passed', 'Approved'], refused: ['overdue', 'Refused'] };

function ApprovalRequests() {
  const { oc, role } = useOc();
  const admin = role === 'admin';
  const [modal, setModal] = useState(null);
  const list = [...(oc.approvals || [])].reverse();
  return (
    <Card title="Approval requests" action={<Button size="sm" kind="primary" onClick={() => setModal({ kind: 'request' })}>Ask for approval</Button>}>
      <p className="muted small">Changing the outside of a lot, altering common property or using it as a garden needs the OC’s <strong>written</strong> approval (model rules 4.1, 4.3, 5.2). Approval can’t be unreasonably withheld; conditions can be set.</p>
      {list.length === 0 ? <p className="muted">No requests yet.</p> : (
        <ul className="facts">{list.map((a) => {
          const [tone, label] = APPROVAL_TONE[a.status];
          return (
            <li key={a.id} className="row between wrap" style={{ gap: 8 }}>
              <div style={{ flex: 1, minWidth: 220 }}>
                <strong>{lotLabel(oc, a.lotId)}</strong> · {KIND_LABEL[a.kind]}<div>{a.description}</div>
                <div className="muted small">Requested <D d={a.requestedAt} />{a.decidedAt ? <> · decided <D d={a.decidedAt} /></> : ''}{a.conditions ? ` · Conditions: ${a.conditions}` : ''}{a.reasons ? ` · Reasons: ${a.reasons}` : ''}</div>
              </div>
              <span className="row" style={{ gap: 6 }}>
                <Badge status={tone}>{label}</Badge>
                {admin && a.status === 'pending' && <Button size="sm" kind="primary" onClick={() => setModal({ kind: 'decide', a })}>Decide</Button>}
                {a.status !== 'pending' && (admin || a.mine) && <Button size="sm" onClick={() => openDocument(docs.approvalDecisionDoc(oc, a.id), 'approval')}>Letter</Button>}
              </span>
            </li>);
        })}</ul>)}
      {modal?.kind === 'request' && <RequestApproval onClose={() => setModal(null)} />}
      {modal?.kind === 'decide' && <DecideApproval a={modal.a} onClose={() => setModal(null)} />}
    </Card>
  );
}

function RequestApproval({ onClose }) {
  const { oc, run, lotId, role } = useOc();
  const [f, setF] = useState({ kind: 'external_change', description: '', location: '', lotId: lotId || oc.lots[0]?.id });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title="Ask the OC for approval" onClose={onClose} submitLabel="Send request" onSubmit={() => run('requestApproval', f)}>
      {role === 'admin' && <Field label="For lot"><Select value={f.lotId} onChange={s('lotId')} options={oc.lots.map((l) => [l.id, lotLabel(oc, l.id)])} /></Field>}
      <Field label="What kind of change"><Select value={f.kind} onChange={s('kind')} options={Object.entries(KIND_LABEL)} /></Field>
      <Field label="Where (optional)"><Input value={f.location} onChange={s('location')} placeholder="e.g. rear fence, driveway" /></Field>
      <Field label="What you would like to do" wide><Textarea value={f.description} onChange={s('description')} rows={4} placeholder="e.g. Install solar panels on the roof of Lot 2, flat-mounted, by a licensed installer" /></Field>
    </FormModal>
  );
}

function DecideApproval({ a, onClose }) {
  const { run, today } = useOc();
  const [f, setF] = useState({ id: a.id, decision: 'approved', conditions: '', reasons: '', date: today });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title="Decide the request" onClose={onClose} submitLabel="Record decision" onSubmit={() => run('decideApproval', f)}>
      <p className="field-wide">{a.description}</p>
      <Field label="Decision"><Select value={f.decision} onChange={s('decision')} options={[['approved', 'Approve'], ['refused', 'Refuse']]} /></Field>
      <Field label="Date"><Input type="date" value={f.date} onChange={s('date')} /></Field>
      {f.decision === 'approved'
        ? <Field label="Conditions (optional)" wide><Textarea value={f.conditions} onChange={s('conditions')} rows={3} placeholder="e.g. colour to match the building; licensed installer" /></Field>
        : <Field label="Reasons" wide hint="Approval can't be unreasonably withheld (model rule 5.2(2))"><Textarea value={f.reasons} onChange={s('reasons')} rows={3} /></Field>}
      <p className="field-wide muted small">The decision is kept on record, and you can print it as a letter for the owner.</p>
    </FormModal>
  );
}

// ============================================================ Essential safety measures
const CLASSES = [
  ['', '— choose —'],
  ['1a', 'Class 1a — houses / townhouses'],
  ['1b', 'Class 1b — boarding house, small guest house'],
  ['2', 'Class 2 — apartments (sole-occupancy units)'],
  ['3', 'Class 3 — residential (hostel, motel)'],
  ['5', 'Class 5 — offices'],
  ['6', 'Class 6 — shops'],
  ['7', 'Class 7 — car park / warehouse'],
  ['8', 'Class 8 — factory'],
  ['9', 'Class 9 — public building'],
  ['10', 'Class 10 — outbuildings (garages, sheds)'],
];

export function SafetyPage() {
  const { oc, role, today } = useOc();
  const admin = role === 'admin';
  const [modal, setModal] = useState(null);
  const e = oc.esm || { items: [], reports: [] };
  const st = esmStatus(oc, today);
  return (
    <>
      <PageHeader title="Essential safety measures" sub={<>Fire and life-safety equipment must be maintained and an annual report prepared <Ref>Building Regulations 2018 Pt 15</Ref></>}
        actions={admin && <><Button onClick={() => setModal({ kind: 'class' })}>Building details</Button>{st.applies && <Button kind="primary" onClick={() => setModal({ kind: 'item' })}>Add safety measure</Button>}</>} />
      {!e.buildingClass && <div className="callout">Check the occupancy permit (or ask the council) for the <strong>building class</strong>. Townhouses and houses (class 1a) usually have no essential safety measures for the OC to maintain; apartment buildings (class 2) do — such as exit signs, emergency lighting, fire doors, extinguishers and smoke alarms in common areas.</div>}
      {e.buildingClass && !st.applies && <div className="callout">Class {e.buildingClass} buildings are not covered by Part 15 — no annual report is needed. Smoke alarms in each dwelling are still the owner’s responsibility.</div>}
      {st.applies && <>
        <div className="stats">
          <div className="stat"><div className="stat-l">Building class</div><div className="stat-v">{e.buildingClass}</div><div className="stat-s">{e.builtBefore1994 ? 'Built before 1994' : 'From the occupancy permit'}</div></div>
          <div className={`stat ${!st.reportDoneForCycle && st.nextAnniversary <= addDays(today, 60) ? 'stat-red' : ''}`}><div className="stat-l">Annual report due</div><div className="stat-v"><D d={st.nextAnniversary} /></div><div className="stat-s">{st.reportDoneForCycle ? <>prepared <D d={st.lastReport} /></> : st.lastReport ? <>last <D d={st.lastReport} /></> : 'none recorded'}</div></div>
          <div className="stat"><div className="stat-l">Measures</div><div className="stat-v">{st.items.length}</div><div className="stat-s">{st.overdueItems.length ? `${st.overdueItems.length} due within 30 days` : 'all up to date'}</div></div>
        </div>
        <Card title="Safety measures" action={admin && <Button size="sm" onClick={() => setModal({ kind: 'report' })}>Record annual report</Button>} pad={false}>
          <Table rows={st.items} empty={<Empty title="No measures recorded">Copy the list from the occupancy permit or maintenance determination.</Empty>} cols={[
            { h: 'Measure', r: (it) => <>{it.name}{it.standard && <div className="muted small">{it.standard}</div>}</> },
            { h: 'Every', r: (it) => `${it.frequencyMonths} mo` },
            { h: 'Last service', r: (it) => (it.last ? <><D d={it.last} />{it.services.at(-1)?.result === 'defect' && <> <Badge status="overdue">Defect</Badge></>}</> : '—') },
            { h: 'Next due', r: (it) => <span className={it.due <= today ? 'red' : ''}><D d={it.due} /></span> },
            { h: '', r: (it) => admin && <Button size="sm" onClick={() => setModal({ kind: 'service', it })}>Record service</Button> },
          ]} />
        </Card>
        {e.reports.length > 0 && <Card title="Annual reports" pad={false}><Table rowKey={(r) => r.at} rows={[...e.reports].reverse()} cols={[{ h: 'Date', r: (r) => <D d={r.at} /> }, { h: 'Prepared by', r: (r) => r.by || '—' }]} /></Card>}
        <p className="muted small">Keep the reports and service records: they must be produced to the council or fire brigade within 24 hours of a request. Put the latest report in Documents.</p>
      </>}
      {modal?.kind === 'class' && <ClassModal onClose={() => setModal(null)} />}
      {modal?.kind === 'item' && <ItemModal onClose={() => setModal(null)} />}
      {modal?.kind === 'service' && <ServiceModal it={modal.it} onClose={() => setModal(null)} />}
      {modal?.kind === 'report' && <ReportModal onClose={() => setModal(null)} />}
    </>
  );
}

function ClassModal({ onClose }) {
  const { oc, run } = useOc();
  const [f, setF] = useState({ buildingClass: oc.esm?.buildingClass || '', builtBefore1994: Boolean(oc.esm?.builtBefore1994), anniversary: oc.esm?.anniversary || '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title="Building details" onClose={onClose} onSubmit={() => run('setEsm', f)}>
      <Field label="Building class" wide><Select value={f.buildingClass} onChange={s('buildingClass')} options={CLASSES} /></Field>
      <div className="field-wide"><Check checked={f.builtBefore1994} onChange={s('builtBefore1994')} label="Built before 1 July 1994 (the report is then due each 13 June)" /></div>
      {!f.builtBefore1994 && <Field label="Anniversary (MM-DD)" hint="The date the occupancy permit was issued"><Input value={f.anniversary} onChange={s('anniversary')} placeholder="03-15" /></Field>}
    </FormModal>
  );
}

function ItemModal({ onClose }) {
  const { run } = useOc();
  const [f, setF] = useState({ name: '', frequencyMonths: '6', standard: '', contractor: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title="Add safety measure" onClose={onClose} onSubmit={() => run('upsertEsmItem', f)}>
      <Field label="Measure" wide><Input value={f.name} onChange={s('name')} placeholder="Emergency and exit lighting" /></Field>
      <Field label="Service every (months)"><Input value={f.frequencyMonths} onChange={s('frequencyMonths')} inputMode="numeric" /></Field>
      <Field label="Standard"><Input value={f.standard} onChange={s('standard')} placeholder="AS 2293.2" /></Field>
      <Field label="Contractor" wide><Input value={f.contractor} onChange={s('contractor')} /></Field>
    </FormModal>
  );
}

function ServiceModal({ it, onClose }) {
  const { run, today } = useOc();
  const [f, setF] = useState({ itemId: it.id, date: today, contractor: it.contractor || '', result: 'ok', note: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title={`Service — ${it.name}`} onClose={onClose} onSubmit={() => run('recordEsmService', f)}>
      <Field label="Date"><Input type="date" value={f.date} onChange={s('date')} /></Field>
      <Field label="Result"><Select value={f.result} onChange={s('result')} options={[['ok', 'Passed'], ['defect', 'Defect found']]} /></Field>
      <Field label="Contractor" wide><Input value={f.contractor} onChange={s('contractor')} /></Field>
      <Field label="Note" wide><Textarea value={f.note} onChange={s('note')} rows={2} /></Field>
      {f.result === 'defect' && <p className="field-wide muted small">Log the fix in Repairs so it is tracked to completion.</p>}
    </FormModal>
  );
}

function ReportModal({ onClose }) {
  const { run, today } = useOc();
  const [f, setF] = useState({ date: today, by: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title="Annual essential safety measures report" onClose={onClose} onSubmit={() => run('recordAesmr', f)}>
      <Field label="Date of report"><Input type="date" value={f.date} onChange={s('date')} /></Field>
      <Field label="Prepared by"><Input value={f.by} onChange={s('by')} /></Field>
      <p className="field-wide muted small">The report must be in the approved form and signed by the owner or their agent. Display it if required and keep a copy in Documents.</p>
    </FormModal>
  );
}
