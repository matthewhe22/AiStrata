// First-run wizard: OC details → lots (from the plan of subdivision) → money settings.
import React, { useState } from 'react';
import { computeTier, requirements, TIER_DEFS } from '../../oc-core/src/index.js';
import { Button, Field, Input, Select, Check } from './ui.jsx';

const blankLot = (n) => ({ number: String(n), unit: '', entitlement: '', liability: '', ownerName: '', ownerEmail: '', ownerAddress: '' });

export function SetupWizard({ user, onCreate, onCancel }) {
  const [step, setStep] = useState(0);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [p, setP] = useState({ name: '', planNumber: '', ocNumber: 'OC1', street: '', suburb: '', postcode: '', registeredDate: '', servicesOnly: false, hasCommonPropertyBuildings: true, rules: 'model', contactEmail: user?.email || '' });
  const [lots, setLots] = useState([blankLot(1), blankLot(2), blankLot(3)]);
  const [myLot, setMyLot] = useState('1');
  const [money, setMoney] = useState({ fyEnd: '06-30', feeFrequency: 'quarterly', gstRegistered: false, bankName: '', bsb: '', account: '' });
  const set = (k) => (v) => setP((x) => ({ ...x, [k]: v }));
  const setLot = (i, k) => (v) => setLots((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const tier = computeTier({ lotCount: lots.length, servicesOnly: p.servicesOnly });
  const req = requirements(tier);

  const validate = () => {
    if (step === 0 && !p.planNumber.trim()) return 'Enter the plan of subdivision number (e.g. PS812345X) — it is on the title and the plan.';
    if (step === 1) {
      if (lots.length < 2) return 'An owners corporation has at least two lots.';
      for (const l of lots) {
        if (!l.number.trim()) return 'Every lot needs a lot number.';
        if (!(Number(l.entitlement) > 0) || !(Number(l.liability) > 0)) return `Lot ${l.number}: enter lot entitlement and lot liability from the plan of subdivision (the owners corporation schedule).`;
      }
    }
    return '';
  };
  const next = () => { const e = validate(); setErr(e); if (!e) setStep((s) => s + 1); };

  const create = async () => {
    setBusy(true); setErr('');
    try {
      await onCreate({
        profile: {
          name: p.name, planNumber: p.planNumber, ocNumber: p.ocNumber, registeredDate: p.registeredDate, servicesOnly: p.servicesOnly,
          hasCommonPropertyBuildings: p.hasCommonPropertyBuildings, rules: p.rules, contactEmail: p.contactEmail, gstRegistered: money.gstRegistered,
          address: { street: p.street, suburb: p.suburb, state: 'VIC', postcode: p.postcode },
          bank: { name: money.bankName, bsb: money.bsb, account: money.account },
        },
        settings: { fyEnd: money.fyEnd, feeFrequency: money.feeFrequency },
        lots: lots.map((l) => ({ number: l.number, unit: l.unit, entitlement: Number(l.entitlement), liability: Number(l.liability), owners: l.ownerName || l.ownerEmail ? [{ name: l.ownerName, email: l.ownerEmail, postalAddress: l.ownerAddress }] : [] })),
        myLotNumber: myLot,
      });
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  };

  return (
    <div className="landing">
      <div className="landing-card wizard">
        <div className="brand"><img className="logo" src="/logo-180.png" alt="" width="28" height="28" /><span>Strata<span className="brand-accent">Flow</span> Portal</span></div>
        <ol className="steps">{['Owners corporation', 'Lots & owners', 'Money'].map((s, i) => <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''}>{s}</li>)}</ol>

        {step === 0 && (
          <div className="form-grid">
            <Field label="Name (optional)" hint="e.g. the building name owners use"><Input value={p.name} onChange={set('name')} placeholder="Wattle Grove Townhouses" /></Field>
            <Field label="Plan of subdivision number"><Input value={p.planNumber} onChange={set('planNumber')} placeholder="PS812345X" /></Field>
            <Field label="Owners corporation number" hint="Most small plans have one OC (OC1)"><Input value={p.ocNumber} onChange={set('ocNumber')} /></Field>
            <Field label="Plan registered on (if known)"><Input type="date" value={p.registeredDate} onChange={set('registeredDate')} /></Field>
            <Field label="Street address" wide><Input value={p.street} onChange={set('street')} placeholder="14 Wattle Grove" /></Field>
            <Field label="Suburb"><Input value={p.suburb} onChange={set('suburb')} /></Field>
            <Field label="Postcode"><Input value={p.postcode} onChange={set('postcode')} inputMode="numeric" /></Field>
            <Field label="Rules" wide><Select value={p.rules} onChange={set('rules')} options={[['model', 'Model rules apply (no rules registered)'], ['registered', 'We have our own registered rules']]} /></Field>
            <Field label="Contact email for the OC" wide hint="Shown on notices and certificates"><Input type="email" value={p.contactEmail} onChange={set('contactEmail')} /></Field>
            <div className="field-wide">
              <Check checked={p.hasCommonPropertyBuildings} onChange={set('hasCommonPropertyBuildings')} label="The OC is responsible for insuring buildings or structures on common property (most townhouse and unit plans)" />
              <Check checked={p.servicesOnly} onChange={set('servicesOnly')} label="Services-only OC (no common property land or buildings — only shared meters/services)" />
            </div>
          </div>
        )}

        {step === 1 && (
          <>
            <p className="muted">Copy lot entitlement and lot liability from the owners corporation schedule on your plan of subdivision. Liability decides fee shares; entitlement decides votes on a poll or ballot.</p>
            <div className="lots-edit">
              {lots.map((l, i) => (
                <fieldset key={i} className="lot-row">
                  <legend>Lot {l.number || i + 1}</legend>
                  <Field label="Lot no."><Input value={l.number} onChange={setLot(i, 'number')} /></Field>
                  <Field label="Unit / address"><Input value={l.unit} onChange={setLot(i, 'unit')} placeholder={`Unit ${i + 1}`} /></Field>
                  <Field label="Entitlement"><Input value={l.entitlement} onChange={setLot(i, 'entitlement')} inputMode="decimal" /></Field>
                  <Field label="Liability"><Input value={l.liability} onChange={setLot(i, 'liability')} inputMode="decimal" /></Field>
                  <Field label="Owner name"><Input value={l.ownerName} onChange={setLot(i, 'ownerName')} /></Field>
                  <Field label="Owner email"><Input type="email" value={l.ownerEmail} onChange={setLot(i, 'ownerEmail')} /></Field>
                  <Field label="Address for notices" wide><Input value={l.ownerAddress} onChange={setLot(i, 'ownerAddress')} /></Field>
                  {lots.length > 2 && <Button size="sm" onClick={() => setLots((ls) => ls.filter((_, j) => j !== i))}>Remove lot</Button>}
                </fieldset>
              ))}
            </div>
            <div className="row">
              {lots.length < 9 && <Button onClick={() => setLots((ls) => [...ls, blankLot(ls.length + 1)])}>+ Add lot</Button>}
              <Field label="Which lot is yours?"><select className="inp" value={myLot} onChange={(e) => setMyLot(e.target.value)}>{lots.map((l) => <option key={l.number} value={l.number}>Lot {l.number}</option>)}<option value="">I'm not a lot owner</option></select></Field>
            </div>
            <div className="callout">
              <strong>{lots.length} lots → Tier {tier}</strong> ({TIER_DEFS[tier]}). AGM {req.agm}, insurance {req.insurance}, financial statements {req.financialStatements.replace(/_/g, ' ')}, committee {req.committee}.
            </div>
          </>
        )}

        {step === 2 && (
          <div className="form-grid">
            <Field label="Financial year ends"><Select value={money.fyEnd} onChange={(v) => setMoney((m) => ({ ...m, fyEnd: v }))} options={[['06-30', '30 June'], ['12-31', '31 December'], ['03-31', '31 March'], ['09-30', '30 September']]} /></Field>
            <Field label="Fees are paid"><Select value={money.feeFrequency} onChange={(v) => setMoney((m) => ({ ...m, feeFrequency: v }))} options={[['quarterly', 'Quarterly'], ['half-yearly', 'Half-yearly'], ['annual', 'Annually'], ['monthly', 'Monthly']]} /></Field>
            <Field label="OC bank account name" wide hint="Must be in the owners corporation's name (s 27)"><Input value={money.bankName} onChange={(v) => setMoney((m) => ({ ...m, bankName: v }))} placeholder={`Owners Corporation 1 ${p.planNumber}`} /></Field>
            <Field label="BSB"><Input value={money.bsb} onChange={(v) => setMoney((m) => ({ ...m, bsb: v }))} /></Field>
            <Field label="Account number"><Input value={money.account} onChange={(v) => setMoney((m) => ({ ...m, account: v }))} /></Field>
            <div className="field-wide"><Check checked={money.gstRegistered} onChange={(v) => setMoney((m) => ({ ...m, gstRegistered: v }))} label="The OC is registered for GST (uncommon for small OCs)" /></div>
          </div>
        )}

        {err && <p className="form-err" role="alert">{err}</p>}
        <div className="row end">
          {onCancel && step === 0 && <Button onClick={onCancel}>Cancel</Button>}
          {step > 0 && <Button onClick={() => setStep((s) => s - 1)}>Back</Button>}
          {step < 2 ? <Button kind="primary" onClick={next}>Continue</Button> : <Button kind="primary" onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create owners corporation'}</Button>}
        </div>
      </div>
    </div>
  );
}
