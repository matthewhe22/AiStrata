// Printable statutory documents, generated from stored data only
// ("statutory outputs are reproducible"). Each generator returns a complete,
// self-contained HTML document suitable for printing to PDF or emailing.
//
// Where the Act requires an *approved form* (fee notice s 31, final notice
// s 32, notices to rectify s 155/157, the s 151 certificate), the document
// carries every element the section requires and says which approved form it
// follows; the OC should check Consumer Affairs Victoria for the current form.

import { escapeHtml as h, fmtMoney, fmtDate, sum, todayIso, addDays, addBusinessDays } from './util.js';
import { ACT, REGS, STATUTORY, CERT_FEES, feeCapCents } from './law.js';
import { lotById, lotLabel, ownerNames, totals, tierOf, currentInsurance, budgetFor, budgetTotals, lastAgm, currentFy } from './model.js';
import { levyStatus, outstandingCents, lotBalance, interestCents, planLevyRun, feesPaidUpTo, effectiveDueDate, feeNoticeOf, lotCreditCents } from './levies.js';
import { REG16, MODEL_RULES, SCHEDULE_3, SCHEDULE_3_CLOSING, SCHEDULE_1 } from './forms.js';
import { financialStatement, fundBalances } from './finance.js';
import { financialYear } from './util.js';
import { thresholds } from './voting.js';

const CSS = `
  *{box-sizing:border-box} body{font:13px/1.5 -apple-system,Segoe UI,Inter,Arial,sans-serif;color:#111;margin:0;padding:32px;background:#fff}
  .doc{max-width:760px;margin:0 auto} h1{font-size:20px;margin:0 0 4px} h2{font-size:15px;margin:22px 0 8px;border-bottom:1px solid #ddd;padding-bottom:4px}
  .muted{color:#555} .small{font-size:11px} table{width:100%;border-collapse:collapse;margin:8px 0} th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #e5e5e5;vertical-align:top}
  th{background:#1F3864;color:#fff;font-weight:600} td.n,th.n{text-align:right;font-variant-numeric:tabular-nums} tr.total td{font-weight:700;border-top:2px solid #111}
  .head{display:flex;justify-content:space-between;gap:24px;border-bottom:3px solid #1F3864;padding-bottom:12px;margin-bottom:16px}
  .box{border:1px solid #ccc;border-radius:6px;padding:12px 14px;margin:12px 0} .warn{border-color:#c0392b;background:#fdf2f1}
  .sig{margin-top:40px;display:flex;gap:40px} .sig div{flex:1;border-top:1px solid #111;padding-top:4px}
  h3{font-size:13px;margin:14px 0 4px} ol li{margin:4px 0} @media print{body{padding:0} .noprint{display:none}}
`;

function page(title, body, oc, { form = false } = {}) {
  // Approved forms may not carry extra information, so they omit the portal footer.
  return `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><title>${h(title)}</title><style>${CSS}</style></head>
<body><div class="doc">${body}
${form ? '' : `<p class="small muted" style="margin-top:32px">Prepared with StrataFlow Portal from the records of ${h(ocName(oc))}. Generated ${fmtDate(todayIso())}.</p>`}
</div></body></html>`;
}

function statementTables(oc, fy) {
  const fs = financialStatement(oc, fy);
  if (!fs.transactionCount && !fs.totals.openingCents) return '<p>No financial activity was recorded for this year.</p>';
  return `<table><thead><tr><th>Fund</th><th class="n">Opening</th><th class="n">Income</th><th class="n">Expenditure</th><th class="n">Closing</th></tr></thead><tbody>
  ${fs.funds.map((f) => `<tr><td>${h(f.label)}</td><td class="n">${fmtMoney(f.openingCents)}</td><td class="n">${fmtMoney(f.incomeCents)}</td><td class="n">${fmtMoney(f.expenseCents)}</td><td class="n">${fmtMoney(f.closingCents)}</td></tr>`).join('')}
  <tr class="total"><td>Total</td><td class="n">${fmtMoney(fs.totals.openingCents)}</td><td class="n">${fmtMoney(fs.totals.incomeCents)}</td><td class="n">${fmtMoney(fs.totals.expenseCents)}</td><td class="n">${fmtMoney(fs.totals.closingCents)}</td></tr></tbody></table>
  <table><thead><tr><th>Expenditure by category</th><th class="n">Amount</th></tr></thead><tbody>${fs.funds.flatMap((f) => f.expenses).map((e) => `<tr><td>${h(e.category)}</td><td class="n">${fmtMoney(e.amountCents)}</td></tr>`).join('') || '<tr><td colspan="2">None</td></tr>'}</tbody></table>
  <p class="small muted">Fees receivable at year end: ${fmtMoney(fs.receivablesCents)}. Full statements are available from the secretary.</p>`;
}

function budgetTable(oc, b) {
  const t = budgetTotals(b);
  return `<p>FY ${h(b.fy)} (${h(b.status)})</p><table><thead><tr><th>Fund</th><th>Item</th><th class="n">Amount (ex GST)</th></tr></thead><tbody>
  ${b.lines.map((l) => `<tr><td>${l.fund === 'maintenance' ? 'Maintenance' : 'Administrative'}</td><td>${h(l.category)}${l.description ? ` — ${h(l.description)}` : ''}</td><td class="n">${fmtMoney(l.amountCents)}</td></tr>`).join('')}
  <tr class="total"><td colspan="2">Total</td><td class="n">${fmtMoney(t.total)}</td></tr></tbody></table>
  <table><thead><tr><th>Lot</th><th class="n">Liability</th><th class="n">Annual fees${oc.profile.gstRegistered ? ' (incl GST)' : ''}</th></tr></thead><tbody>
  ${(() => { try { const plan = planLevyRun(oc, b); return oc.lots.map((l) => `<tr><td>${h(l.number)}</td><td class="n">${h(l.liability)}</td><td class="n">${fmtMoney(plan.annualByLot[l.id])}</td></tr>`).join(''); } catch { return ''; } })()}</tbody></table>`;
}

function resolutionList(oc, meetingId) {
  const ms = oc.motions.filter((x) => x.meetingId === meetingId && x.status !== 'withdrawn');
  if (!ms.length) return '';
  return `<table><thead><tr><th>Resolution</th><th>Type</th><th>Result</th></tr></thead><tbody>${ms.map((x) => `<tr><td><strong>${h(x.title)}</strong><div class="small">${h(x.text)}</div></td><td>${h(x.type)}</td><td>${h(String(x.status).replace('_', ' '))}${x.effectiveFrom ? ` (effective ${fmtDate(x.effectiveFrom)})` : ''}</td></tr>`).join('')}</tbody></table>`;
}

export function ocName(oc) {
  const p = oc.profile;
  return p.name || `Owners Corporation ${p.ocNumber?.replace(/^OC/, '') || '1'} ${p.planNumber ? `Plan No. ${p.planNumber}` : ''}`.trim();
}

function address(oc) {
  const a = oc.profile.address || {};
  return [a.street, a.suburb, a.state, a.postcode].filter(Boolean).join(' ');
}

function letterhead(oc, docTitle, right = '') {
  return `<div class="head"><div><h1>${h(docTitle)}</h1>
  <div><strong>${h(ocName(oc))}</strong></div>
  <div class="muted">${h(oc.profile.ocNumber || 'OC1')} · Plan of Subdivision ${h(oc.profile.planNumber || '—')}${oc.profile.abn ? ` · ABN ${h(oc.profile.abn)}` : ''}</div>
  <div class="muted">${h(address(oc))}</div></div><div class="muted" style="text-align:right">${right}</div></div>`;
}

// ------------------------------------------------------------ approved forms (CAV)
// Fee notice (OC 1), final fee notice (OC 2), notice to rectify breach and final
// notice to rectify breach. The layout may vary but every element of the
// approved form must be present and no other information may be added except
// reference numbers, manager/contact details and website/email (CAV guidance).
// Wording below follows the forms published at consumer.vic.gov.au (checked
// November 2026).

const row = (label, value) => `<tr><th scope="row" style="width:38%;background:#f3f4f6;color:#111">${h(label)}</th><td>${value}</td></tr>`;

function fromBlock(oc, { full = true } = {}) {
  const p = oc.profile;
  return `<h2>From:</h2><table>
  ${row('Name', h(ocName(oc)))}
  ${row('Owners corporation plan number', h(`${p.ocNumber || 'OC1'} — ${p.planNumber || ''}`))}
  ${row('ABN', h(p.abn || '—'))}
  ${full ? `${row('Contact details (name of manager if applicable or contact person)', h(p.contactName || 'The secretary') + (p.contactEmail ? `<br>${h(p.contactEmail)}` : ''))}
  ${row('Address', h(address(oc) || '—'))}
  ${row('Telephone number', h(p.contactPhone || '—'))}` : ''}</table>`;
}

function lotAddress(oc, lot) {
  const a = oc.profile.address || {};
  // A unit label such as "3/14 Wattle Grove" already includes the street.
  const streetName = (a.street || '').replace(/^[\d/\s-]+/, '').trim().toLowerCase();
  const unitHasStreet = lot.unit && streetName && lot.unit.toLowerCase().includes(streetName);
  const street = lot.unit ? (unitHasStreet || !a.street ? lot.unit : `${lot.unit}, ${a.street}`) : (a.street || '');
  return { street, suburb: a.suburb || '', state: a.state || 'VIC', postcode: a.postcode || '' };
}

function toBlock(oc, lot, { heading = 'To the lot owner/s:', name, contact = false } = {}) {
  const o = (lot.owners || [])[0] || {};
  const la = lotAddress(oc, lot);
  const names = name || (lot.noticeDelivery === 'agent' && lot.agent?.name ? `${lot.agent.name} (agent for ${ownerNames(lot)})` : ownerNames(lot));
  const postal = lot.noticeDelivery === 'agent' && lot.agent?.postalAddress ? lot.agent.postalAddress : o.postalAddress;
  return `<h2>${h(heading)}</h2><table>
  ${row('Name/s', h(names))}
  ${row('Lot number', h(lot.number))}
  ${row('Lot address', h(la.street || '—'))}
  ${row('Suburb', h(la.suburb))}${row('State', h(la.state))}${row('Postcode', h(la.postcode))}
  ${contact ? `${row('Telephone number', h(o.phone || ''))}${row('Email address', h(o.email || ''))}` : ''}
  ${row('Postal address (if different from above)', h(postal || ''))}</table>`;
}

function invoiceLine(oc, ref) {
  return `<p><strong>${oc.profile.gstRegistered ? 'Tax invoice' : 'Invoice'}</strong> · ${oc.profile.gstRegistered && oc.profile.abn ? `ABN ${h(oc.profile.abn)} · ` : ''}Invoice no. ${h(ref)}</p>`;
}

function feeTable(levies, lineCents, total) {
  return `<table><thead><tr><th>Date due</th><th>Description of fee/charge/interest/arrears</th><th class="n">Amount</th></tr></thead><tbody>
  ${levies.map((l) => `<tr><td>${fmtDate(l.dueDate)}</td><td>${h(l.description)}${l.period ? `<div class="small muted">${fmtDate(l.period.from)} – ${fmtDate(l.period.to)}</div>` : ''}</td><td class="n">${fmtMoney(lineCents(l))}</td></tr>`).join('')}
  <tr class="total"><td></td><td>Total amount payable</td><td class="n">${fmtMoney(total)}</td></tr></tbody></table>`;
}

function payment(oc, ref) {
  const b = oc.profile.bank || {};
  if (!b.account || !b.bsb) return `<h2>Payment details</h2><div class="box warn"><strong>Payment details missing.</strong> The OC’s bank account has not been recorded in the portal — add it in Settings before sending this notice.</div>`;
  return `<h2>Payment details</h2><div class="box">Payment methods (how and where to pay): direct deposit to <strong>${h(b.name || ocName(oc))}</strong>, BSB ${h(b.bsb)}, account ${h(b.account)}. Reference: <strong>${h(ref)}</strong></div>`;
}

/** “Important information on fees and charges” — part of both fee notices (approved form). */
function feeInfo() {
  return `<h2>Important information on fees and charges</h2>
  <p><strong>This section is part of the fee notice</strong></p>
  <h3>Enquiries</h3>
  <p>If you have enquiries on the fees listed in this notice you can contact the owners corporation on the telephone number or at the address listed on the first page of this form.</p>
  <h3>Payment Plans and financial hardship</h3>
  <p>If you are experiencing financial hardship and struggling to pay your owners corporation levies and fees on time, contact your owners corporation and owners corporation manager as soon as possible. Ask them to have a payment plan put in place. The National Debt Helpline – Debt Problems - Strata Levies (www.ndh.org.au/debt-problems/strata-levies) page has a step-by-step guide on how to do this. Owners corporations are called strata in some other states. It also has information about other payment options, what to do if you can’t come to an agreement, and what to do if legal action is being threatened or has commenced against you.</p>
  <p>If you’re feeling overwhelmed and need help to deal with financial issues, you can get free, independent, and confidential advice from a community based financial counsellor. To speak to a financial counsellor, call the National Debt Helpline on 1800 007 007 or visit the National Debt Helpline's find a financial counsellor page (www.ndh.org.au/financial-counselling/find-a-financial-counsellor) to find a financial counsellor near you.</p>
  <h3>Disputes</h3>
  <p>The <em>Owners Corporations Act 2006</em> (the Act), Owners Corporations Regulations 2018 (the Regulations) and the owners corporation rules (the rules) provide a number of options in dealing with disputes regarding owners corporations, managers, lot owners and occupiers. These are:</p>
  <ul><li>the owners corporation internal dispute resolution process</li><li>conciliation through the Dispute Settlement Centre of Victoria (DSCV)</li><li>applications to the Victorian Civil and Administrative Tribunal (VCAT).</li></ul>
  <h3>Internal dispute resolution process</h3>
  <p>If you believe the manager, a lot owner or occupier has breached their obligations under the Rules, Act, or Regulations, you can try to resolve the problem through the owners corporation internal dispute resolution process.</p>
  <p>The internal dispute resolution process is set out in the Rules. Unless the Rules state differently, the following summary applies:</p>
  <ul><li>You can lodge a complaint by completing an ‘Owners corporation complaint’ form (available from the owners corporation).</li>
  <li>A meeting will be held to discuss the matter with all persons involved in the dispute and representatives of the owners corporation. The meeting must be held within 14 days of all persons being notified of the dispute.</li>
  <li>Persons involved in the dispute will be notified of decisions by the owners corporation.</li>
  <li>If you are not satisfied with the outcome you can contact DSCV or VCAT (see below).</li></ul>
  <h3>Resolving disputes through the Dispute Settlement Centre of Victoria</h3>
  <p>You can contact DSCV to seek assistance to resolve your dispute. DSCV may suggest that you use the internal dispute resolution process and may decline to consider your matter if you have not done so. It is not compulsory to seek DSCV’s assistance before applying to the Victorian Civil and Administrative Tribunal (VCAT). However, DSCV may be able to help resolve the issue more quickly and at a lower cost. DSCV can only try to resolve a dispute if all parties agree to take part in this process. Visit the DSCV website (disputes.vic.gov.au)</p>
  <h3>Applications to the Victorian Civil and Administrative Tribunal (VCAT)</h3>
  <p>For all disputes that affect the owners corporation you can apply directly to the Victorian Civil and Administrative Tribunal (VCAT) to hear your case and make an order. For more information on VCAT applications call 1300 01 8228 (1300 01 VCAT) or visit the Victorian Civil and Administrative Tribunal website (vcat.vic.gov.au). Calling this number costs the same as a local call. Additional charges may apply if you call from overseas, on a mobile or payphone.</p>`;
}

function formHead(oc, title, sub, date) {
  return `<div class="head"><div><h1>${h(title)}</h1><div class="small"><em>${sub}</em></div></div>
  <div style="text-align:right"><div class="small muted">Date of notice</div><strong>${fmtDate(date)}</strong></div></div>`;
}

// ------------------------------------------------------------ fee notice (s 31) — approved form OC 1

export function feeNotice(oc, lotId, levyIds, { date = todayIso(), includeArrears = true } = {}) {
  const lot = lotById(oc, lotId);
  const levies = oc.levies.filter((l) => levyIds.includes(l.id) && l.lotId === lotId).sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1));
  // The approved form's table covers "fee/charge/interest/arrears": earlier fees still unpaid
  // are shown as arrears, with any interest accrued, so the total is what the owner owes.
  // Arrears: fees already given a fee notice whose due date has passed (and interest charges).
  const arrears = includeArrears
    ? oc.levies.filter((l) => {
      if (l.lotId !== lotId || l.voided || levyIds.includes(l.id) || outstandingCents(l) <= 0 || l.issueDate > date) return false;
      const due = effectiveDueDate(l);
      return due && due < date;
    }).sort((a, b) => (effectiveDueDate(a) < effectiveDueDate(b) ? -1 : 1))
    : [];
  const interest = includeArrears ? sum(oc.levies.filter((l) => l.lotId === lotId && !l.voided), (l) => interestCents(oc, l, date)) : 0;
  // s 31 / approved form: a fee given its first notice is due at least 28 days after the notice.
  // A fee that already had a fee notice keeps the due date that notice gave it.
  const earliest = addDays(date, STATUTORY.feeNoticePayDays);
  const dueFor = (l) => (feeNoticeOf(l) ? effectiveDueDate(l) : l.dueDate < earliest ? earliest : l.dueDate);
  const rows = [
    ...arrears.map((l) => ({ dueDate: effectiveDueDate(l), description: `Arrears — ${l.description}`, period: l.period, cents: outstandingCents(l) })),
    ...levies.map((l) => ({ dueDate: dueFor(l), description: l.description, period: l.period, cents: outstandingCents(l) })),
    ...(interest > 0 ? [{ dueDate: date, description: `Interest on overdue fees to ${fmtDate(date)}`, cents: interest }] : []),
  ];
  const feesCents = sum(rows.slice(0, levies.length + arrears.length), (r) => r.cents);
  const total = feesCents + interest;
  const pi = oc.settings.penaltyInterest || {};
  const rate = pi.enabled ? Math.min(pi.rate, STATUTORY.penaltyInterestMaxRate) : 0;
  const ref = `LOT${lot.number}`;
  const body = `${formHead(oc, 'Owners corporation fee notice', `${ACT} Section 31, Owners Corporations Regulations 2018 and Owners Corporation Rules`, date)}
  ${invoiceLine(oc, `${ref}-${date.replace(/-/g, '')}`)}
  ${fromBlock(oc)}
  ${toBlock(oc, lot)}
  <h2>The following fees/charges are due</h2>
  <p>All amounts listed include GST unless otherwise specified</p>
  <p><strong>Payment is due within 28 days after the date of this notice or by the due date specified below</strong></p>
  ${feeTable(rows, (r) => r.cents, total)}
  ${oc.profile.gstRegistered ? `<p class="small">The total includes GST of ${fmtMoney(Math.round(feesCents / 11))}.</p>` : ''}
  <h2>Interest</h2>
  <p>Interest will be charged on any overdue fees/charges at:</p>
  <table>${row('Annual interest rate', `${h(rate)} %`)}</table>
  <p>The rate of interest has been calculated in accordance with the current rate under the <em>Penalty Interest Rates Act 1983 (Vic)</em>. This rate is subject to change.</p>
  ${payment(oc, ref)}
  ${feeInfo()}`;
  return page(`Owners corporation fee notice — Lot ${lot.number}`, body, oc, { form: true });
}

// ------------------------------------------------------------ final fee notice (s 32) — approved form OC 2

export function finalNotice(oc, lotId, levyIds, { date = todayIso() } = {}) {
  const lot = lotById(oc, lotId);
  // Interest already posted as a charge on these fees is listed with them (s 32: fees, charges and interest).
  const levies = oc.levies.filter((l) => l.lotId === lotId && !l.voided && (levyIds.includes(l.id) || (l.interest && levyIds.includes(l.parentLevyId) && outstandingCents(l) > 0)))
    .sort((a, b) => (Boolean(a.interest) - Boolean(b.interest)) || (a.dueDate < b.dueDate ? -1 : 1));
  const principal = sum(levies, outstandingCents);
  const interest = sum(levies, (l) => interestCents(oc, l, date));
  const pi = oc.settings.penaltyInterest || {};
  const rate = pi.enabled ? Math.min(pi.rate, STATUTORY.penaltyInterestMaxRate) : 0;
  const daily = Math.round((sum(levies.filter((l) => !l.interest), outstandingCents) * rate) / 36500);
  const ref = `LOT${lot.number}`;
  const interestRow = interest > 0 ? [{ dueDate: date, description: `Interest on overdue fees to ${fmtDate(date)} (${rate}% p.a.)`, _cents: interest }] : [];
  const body = `${formHead(oc, 'Owners corporation final fee notice', `${ACT} Section 32, Owners Corporations Regulations 2018 and Owners Corporation Rules`, date)}
  ${invoiceLine(oc, `${ref}-F${date.replace(/-/g, '')}`)}
  ${fromBlock(oc)}
  ${toBlock(oc, lot)}
  <h2>Our records show the following fees/charges/interest have not been paid</h2>
  <p>All amounts listed include GST unless otherwise specified</p>
  ${feeTable([...levies.map((l) => ({ ...l, dueDate: effectiveDueDate(l) || l.dueDate })), ...interestRow], (l) => (l._cents ?? outstandingCents(l)), principal + interest)}
  <p><strong>You must pay the overdue fees, charges and interest immediately</strong></p>
  <p><strong>If payment is not received within 28 days after the date this final notice is given,</strong> the owners corporation intends to take action under Part 11 of the <em>${ACT}</em> to recover the amount due. This includes applying to the Victorian Civil and Administrative Tribunal (VCAT) seeking an order requiring you to pay.</p>
  <table>${row('Interest will accrue on overdue fees/charges and interest by', `${fmtMoney(daily)} per day until paid.`)}</table>
  <p>The amount of interest has been calculated in accordance with the current rate under the <em>Penalty Interest Rates Act 1983 (Vic)</em>. This rate is subject to change.</p>
  ${payment(oc, ref)}
  ${feeInfo()}`;
  return page(`Owners corporation final fee notice — Lot ${lot.number}`, body, oc, { form: true });
}

// ------------------------------------------------------------ statement of account (owner view)

/**
 * A running statement of a lot's fees, charges, payments and credits. It is not a fee
 * notice (s 31) and does not change any due date — it shows what the OC has recorded.
 */
export function statementOfAccount(oc, lotId, { date = todayIso() } = {}) {
  const lot = lotById(oc, lotId);
  const levies = oc.levies.filter((l) => l.lotId === lotId && !l.voided && l.issueDate <= date);
  const entries = [];
  for (const l of levies) {
    const due = effectiveDueDate(l);
    entries.push({ date: l.issueDate, kind: 0, text: l.description, sub: due ? `Due ${fmtDate(due)}` : 'Fee notice not yet given', debit: l.amountCents });
    for (const p of (l.payments || []).filter((x) => x.date <= date)) {
      entries.push({ date: p.date, kind: 1, text: p.method === 'credit' ? 'Credit applied' : `Payment received${p.method ? ` (${p.method})` : ''}`, sub: p.ref || '', credit: p.amountCents });
    }
  }
  for (const c of (oc.credits || []).filter((x) => x.lotId === lotId && x.date <= date)) {
    entries.push({ date: c.date, kind: 1, text: 'Paid in advance (held as credit)', sub: c.ref || '', credit: c.amountCents });
    for (const a of c.applied || []) entries.push({ date: a.at, kind: 2, text: 'Credit applied (see payment above)', sub: '', debit: a.amountCents });
    for (const r of c.refunded || []) entries.push({ date: r.at, kind: 2, text: 'Credit refunded', sub: '', debit: r.amountCents });
  }
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind - b.kind));
  let bal = 0;
  const rowsHtml = entries.map((e) => {
    bal += (e.debit || 0) - (e.credit || 0);
    return `<tr><td>${fmtDate(e.date)}</td><td>${h(e.text)}${e.sub ? `<div class="small muted">${h(e.sub)}</div>` : ''}</td><td class="n">${e.debit ? fmtMoney(e.debit) : ''}</td><td class="n">${e.credit ? fmtMoney(e.credit) : ''}</td><td class="n">${fmtMoney(bal)}</td></tr>`;
  }).join('');
  const interest = sum(levies, (l) => interestCents(oc, l, date));
  const credit = lotCreditCents(oc, lotId);
  const overdue = sum(levies.filter((l) => ['overdue', 'final_notice', 'vcat_eligible'].includes(levyStatus(oc, l, date).stage)), outstandingCents);
  const ref = `LOT${lot.number}`;
  const body = `${letterhead(oc, 'Statement of account', `As at<br><strong>${fmtDate(date)}</strong>`)}
  <table>${row('Lot', h(lotLabel(oc, lotId)))}${row('Owner/s', h(ownerNames(lot)))}${row('Payment reference', h(ref))}</table>
  <table><thead><tr><th>Date</th><th>Details</th><th class="n">Charged</th><th class="n">Paid</th><th class="n">Balance</th></tr></thead><tbody>
  ${rowsHtml || '<tr><td colspan="5">No fees or payments recorded yet.</td></tr>'}
  </tbody></table>
  <table>
  ${row('Balance (negative = in credit)', fmtMoney(bal))}
  ${row('Of which overdue', fmtMoney(overdue))}
  ${interest > 0 ? row('Interest accrued on overdue fees, not yet charged (s 29)', fmtMoney(interest)) : ''}
  ${credit > 0 ? row('Unapplied credit held', fmtMoney(credit)) : ''}
  </table>
  <p class="small muted">This statement is not a fee notice under s 31 of the ${ACT}. Due dates are those set by the fee notices the owners corporation has given. Fees shown as “fee notice not yet given” are not yet payable.</p>
  ${payment(oc, ref)}`;
  return page(`Statement of account — Lot ${lot.number}`, body, oc);
}

// ------------------------------------------------------------ meeting notice (s 72 / s 76)

export function meetingNotice(oc, meetingId) {
  const m = oc.meetings.find((x) => x.id === meetingId);
  const motions = oc.motions.filter((x) => x.meetingId === m.id && x.status !== 'withdrawn');
  const fy = currentFy(oc, m.date);
  const prev = lastAgm(oc, m.date, m.id);
  const nextFy = financialYear(addDays(fy.end, 1), oc.settings.fyEnd);
  const budget = budgetFor(oc, nextFy.label) || budgetFor(oc, fy.label);
  const prevFy = financialYear(addDays(fy.start, -1), oc.settings.fyEnd);
  const since = prev ? prev.date : addDays(m.date, -460);
  const valuations = oc.valuations.filter((v) => v.date >= since && v.date <= m.date);
  const waivers = oc.levies.filter((l) => l.interestWaiver && l.interestWaiver.at >= since);
  const disputes = oc.disputes.filter((d) => d.raisedAt >= since);
  const ins = ['building', 'public_liability'].map((k) => currentInsurance(oc, k, m.date)).filter(Boolean);
  const th = thresholds(oc);
  const special = motions.filter((x) => x.type !== 'ordinary');
  const body = `${letterhead(oc, `Notice of ${m.type === 'AGM' ? 'Annual General Meeting' : m.type === 'SGM' ? 'Special General Meeting' : 'Committee Meeting'}`, `Notice date<br><strong>${fmtDate(m.noticeSentAt || todayIso())}</strong>`)}
  <p>Notice is given to each lot owner that ${m.type === 'AGM' ? 'an annual general meeting' : m.type === 'SGM' ? 'a special general meeting' : 'a committee meeting'} of the owners corporation will be held:</p>
  <div class="box"><strong>${fmtDate(m.date)} at ${h(m.time)}</strong><br>${h(m.location)}</div>
  <h2>Agenda</h2><ol>${m.agenda.map((a) => `<li>${h(a.title)}</li>`).join('')}</ol>
  ${special.length ? `<h2>Text of special / unanimous resolutions (s 72(2)(c))</h2>${special.map((x) => `<div class="box"><strong>${x.type === 'special' ? 'Special' : 'Unanimous'} resolution: ${h(x.title)}</strong><p>${h(x.text).replace(/\n/g, '<br>')}</p></div>`).join('')}` : ''}
  ${motions.filter((x) => x.type === 'ordinary').length ? `<h2>Ordinary resolutions</h2>${motions.filter((x) => x.type === 'ordinary').map((x) => `<p><strong>${h(x.title)}.</strong> ${h(x.text)}</p>`).join('')}` : ''}
  <h2>Quorum and voting</h2>
  <p>This owners corporation has ${oc.lots.length} lots. A quorum is ${th.quorumLots} lots (or 50% of lot entitlement) (s 77). Each lot has one vote (s 87). A special resolution needs ${th.specialLots} of ${oc.lots.length} lots in favour (${th.specialMeansUnanimous ? 's 7A(2) — for a two-lot OC a special resolution is unanimous' : 's 96'}). An owner in arrears may not vote on ordinary resolutions unless paid in cash, or otherwise at least 4 business days before the meeting (s 89B). If there is no quorum the meeting may proceed but resolutions are interim (s 78).</p>
  <p><strong>You have the right to appoint a proxy</strong> to attend and vote on your behalf (s 89C). The proxy must be an individual and use the prescribed form (Schedule 1, attached). A proxy takes effect from the first meeting held <strong>after</strong> it is delivered to the secretary (s 89C(4)) — so deliver it before the day of this meeting. It lapses after the date stated, and no later than 12 months after it is given. ${oc.lots.filter((l) => l.occupiable !== false).length <= 20 ? 'In an OC of 20 or fewer occupiable lots, a person may hold a proxy for only one other lot owner, unless they are a family member (s 89D).' : 'In an OC of more than 20 occupiable lots, a person may not hold proxies for more than 5% of the lots (s 89D).'}</p>
  ${m.type === 'AGM' ? `<h2>Insurance held (s 71(2)(c))</h2><p>${ins.length ? ins.map((p) => `${h(p.insurer)} policy ${h(p.policyNo)} — ${h(p.kind.replace('_', ' '))}, ${fmtMoney(p.sumInsuredCents)}, to ${fmtDate(p.to)}`).join('<br>') : 'No current insurance is recorded.'}</p>
  <h2>Attachment A — Financial statements FY ${h(prevFy.label)} (s 72(2)(d))</h2>${statementTables(oc, prevFy)}
  <h2>Attachment B — Proposed annual budget (s 72(2)(e))</h2>${budget ? budgetTable(oc, budget) : '<p class="warn box">No proposed budget has been prepared.</p>'}
  <h2>Attachment C — Minutes of the previous AGM (s 72(2)(h))</h2>${prev ? `<p class="small muted">Held ${fmtDate(prev.date)}</p><div>${h(prev.minutes || '(minutes not recorded)').replace(/\n/g, '<br>')}</div>${resolutionList(oc, prev.id)}` : '<p>This is the first AGM — there are no previous minutes.</p>'}
  ${valuations.length || waivers.length || disputes.length ? `<h2>Attachment D — Reports to the meeting (s 72(2)(g), s 71(2)(h))</h2>
    ${valuations.map((v) => `<p><strong>Valuer’s report (s 65(3)):</strong> ${h(v.valuer)}, ${fmtDate(v.date)} — replacement value ${fmtMoney(v.amountCents)}.</p>`).join('')}
    ${waivers.length ? `<p><strong>Interest waiver decisions (s 29(4)):</strong></p><ul>${waivers.map((l) => `<li>${h(lotLabel(oc, l.lotId))}: ${l.interestWaiver.decision === 'waive' ? 'waived' : 'not waived'} — ${h(l.interestWaiver.reason)}</li>`).join('')}</ul>` : ''}
    ${disputes.length ? `<p><strong>Disputes dealt with under Part 10 (s 159):</strong> ${disputes.length} matter(s); ${disputes.filter((d) => d.stage === 'resolved').length} resolved.</p>` : ''}` : ''}` : ''}
  ${m.type !== 'Committee' ? proxyFormHtml(oc, { meetingDate: m.date }) : ''}
  <div class="sig"><div>Secretary / person convening the meeting</div><div>Date</div></div>`;
  return page(`${m.type} notice ${m.date}`, body, oc);
}

// ------------------------------------------------------------ minutes

export function minutesDoc(oc, meetingId) {
  const m = oc.meetings.find((x) => x.id === meetingId);
  const motions = oc.motions.filter((x) => x.meetingId === m.id);
  const att = (m.attendance || []).map((a) => `<li>${h(lotLabel(oc, a.lotId))} — ${h(ownerNames(lotById(oc, a.lotId)))}${a.mode === 'proxy' ? ` (by proxy: ${h(a.proxyName || (oc.proxies || []).find((p) => p.id === a.proxyId)?.proxyName || '')})` : ''}</li>`).join('');
  const body = `${letterhead(oc, `Minutes — ${m.type}`, `Held<br><strong>${fmtDate(m.date)} ${h(m.time)}</strong>`)}
  <p><strong>Location:</strong> ${h(m.location)}${m.chairLotId ? ` · <strong>Chair:</strong> ${h(lotLabel(oc, m.chairLotId))}` : ''}</p>
  <h2>Attendance</h2><ul>${att || '<li>No lots recorded as present</li>'}</ul>
  <p><strong>Quorum:</strong> ${m.quorumMet ? 'present (s 77).' : 'NOT present — all resolutions are interim resolutions (s 78).'}</p>
  <h2>Resolutions</h2>
  ${motions.length ? `<table><thead><tr><th>Motion</th><th>Type</th><th class="n">For</th><th class="n">Against</th><th>Result</th></tr></thead><tbody>
  ${motions.map((x) => `<tr><td>${h(x.title)}<div class="small muted">${h(x.text)}</div></td><td>${h(x.type)}</td><td class="n">${x.tally?.for ?? '—'}</td><td class="n">${x.tally?.against ?? '—'}</td><td>${h((x.status || '').replace('_', ' '))}${x.effectiveFrom ? `<div class="small">effective ${fmtDate(x.effectiveFrom)}</div>` : ''}<div class="small muted">${h(x.rule || '')}</div></td></tr>`).join('')}
  </tbody></table>` : '<p>No formal resolutions.</p>'}
  <h2>Minutes</h2><div>${h(m.minutes || '').replace(/\n/g, '<br>') || '<em>(not yet recorded)</em>'}</div>
  ${m.quorumMet === false ? `<div class="box warn"><strong>Notice of the effect of section 78(4).</strong> Interim resolutions become resolutions of the owners corporation 29 days after the meeting, unless within that time notice of a special general meeting is given to consider them; if so, they take effect only if confirmed at that meeting (held within 28 days of the notice).</div>` : ''}
  <div class="sig"><div>Chair of the meeting</div><div>Date</div></div>`;
  return page(`Minutes ${m.type} ${m.date}`, body, oc);
}

// ------------------------------------------------------------ ballot paper (s 85)

/** Schedule 1 proxy form (reg 8), verbatim, with the plan number and date filled in. */
export function proxyFormHtml(oc, { meetingDate = '', ballotDate = '' } = {}) {
  const f = SCHEDULE_1;
  const fill = (t) => h(t)
    .replace('{plan}', h(oc.profile.planNumber || '__________'))
    .replace('{meetingDate}', meetingDate ? fmtDate(meetingDate) : '___/___/___')
    .replace('{ballotDate}', ballotDate ? fmtDate(ballotDate) : '___/___/___');
  const line = '<span style="display:inline-block;min-width:260px;border-bottom:1px solid #111">&nbsp;</span>';
  return `<div style="page-break-before:always"></div>
  <h2>${h(f.title)} <span class="small muted">(Owners Corporations Regulations 2018, regulation 8)</span></h2>
  <div class="box">
  <p style="text-align:center"><strong>${fill(f.heading)}</strong></p>
  <p>${h(f.under)}</p>
  <p>I/We ${line}</p><p>of (address) ${line}</p><p>being the owner/s of lot/s ${line} authorise</p>
  <p>${line}</p><p>of ${line}</p><p>as *my/*our proxy</p>
  <p><strong>A</strong>&nbsp;&nbsp;&nbsp;${fill(f.partA[0])}</p><p>OR</p>
  <p>${fill(f.partA[1])}</p><p>OR</p>
  <p>${fill(f.partA[2])}</p><p>OR</p>
  <p>${fill(f.partA[3])}</p>
  <p><em>${h(f.instructions)}</em></p><p>${line}<br>${line}</p>
  <p><strong>B</strong>&nbsp;&nbsp;&nbsp;${h(f.partB)}</p>
  <p>DATED ${line}</p>
  <p>Signed (by member/s giving proxy) ${line}</p>
  <p>Print Name ${line}</p>
  <p>${h(f.confirm)}</p>
  <p><strong>Notes</strong></p>
  <ol>${f.notes.map((n) => `<li>${h(n)}</li>`).join('')}</ol>
  <p class="small">${h(f.deleteNote)}</p>
  </div>
  <p class="small muted">Deliver the completed form to the secretary. A proxy takes effect from the first meeting held after it is delivered (s 89C(4)); for a ballot, deliver it before the ballot closes.</p>`;
}

export function ballotDoc(oc, motionId) {
  const mo = oc.motions.find((x) => x.id === motionId);
  const body = `${letterhead(oc, 'Notice of Ballot', `Notice date<br><strong>${fmtDate(mo.ballot.noticeDate)}</strong>`)}
  <p>A ballot of lot owners is being held on the motion below. <strong>Closing date: ${fmtDate(mo.ballot.closingDate)}</strong>.${mo.ballot.urgent ? ' (Urgent matter — shortened closing date, s 85(2)(a)(ii).)' : ''}</p>
  <div class="box"><strong>${mo.type[0].toUpperCase() + mo.type.slice(1)} resolution: ${h(mo.title)}</strong><p>${h(mo.text).replace(/\n/g, '<br>')}</p></div>
  <p>${mo.type === 'ordinary' ? 'Passed by a majority of votes returned, provided at least a quorum of votes is returned (s 86).' : mo.type === 'special' ? 'Requires 75% of the total lot entitlement in favour (s 96(a)).' : 'Requires every lot in favour (s 95).'}</p>
  <p><strong>You have the right to appoint a proxy</strong> using the prescribed form below (s 89C). You can also vote in the portal.</p>
  <table><thead><tr><th>Lot</th><th>Owner</th><th>For</th><th>Against</th><th>Abstain</th></tr></thead><tbody>
  ${oc.lots.map((l) => `<tr><td>${h(l.number)}</td><td>${h(ownerNames(l))}</td><td>☐</td><td>☐</td><td>☐</td></tr>`).join('')}</tbody></table>
  <div class="sig"><div>Signature of lot owner / proxy</div><div>Date</div></div>
  ${proxyFormHtml(oc, { ballotDate: mo.ballot.closingDate })}`;
  return page(`Ballot — ${mo.title}`, body, oc);
}

// ------------------------------------------------------------ register (s 147–148)

export function registerDoc(oc, { today = todayIso() } = {}) {
  const t = totals(oc);
  const body = `${letterhead(oc, 'Owners Corporation Register', `As at<br><strong>${fmtDate(today)}</strong>`)}
  <p><strong>Plan number:</strong> ${h(oc.profile.planNumber || '—')} · <strong>Address:</strong> ${h(address(oc))}</p>
  <p><strong>Manager:</strong> none — self-managed owners corporation (s 148(c)).</p>
  <h2>Lots, owners, entitlement and liability (s 148(b), (d), (e))</h2>
  <table><thead><tr><th>Lot</th><th>Owner(s)</th><th>Address for service</th><th class="n">Entitlement</th><th class="n">Liability</th></tr></thead><tbody>
  ${oc.lots.map((l) => `<tr><td>${h(l.number)}${l.unit ? `<div class="small muted">${h(l.unit)}</div>` : ''}</td><td>${h(ownerNames(l))}</td><td>${h((l.owners || []).map((o) => o.postalAddress).filter(Boolean).join('; '))}</td><td class="n">${h(l.entitlement)}</td><td class="n">${h(l.liability)}</td></tr>`).join('')}
  <tr class="total"><td colspan="3">Totals</td><td class="n">${t.entitlement}</td><td class="n">${t.liability}</td></tr></tbody></table>
  <p class="small muted">Basis for setting lot liability and entitlement: as shown on the plan of subdivision (s 148(f)).</p>
  <h2>Rules (s 148(g))</h2><p>${oc.profile.rules === 'registered' ? `Registered rules${oc.profile.rulesRecordedDate ? ` — recorded ${fmtDate(oc.profile.rulesRecordedDate)}` : ''}.` : 'Model rules (Schedule 2, Owners Corporations Regulations 2018) apply.'}</p>
  <h2>Notices and orders served on the OC (s 148(h))</h2>
  ${oc.ordersNotices.length ? `<table><thead><tr><th>Date</th><th>Issuer</th><th>Details</th><th>Status</th></tr></thead><tbody>${oc.ordersNotices.map((n) => `<tr><td>${fmtDate(n.date)}</td><td>${h(n.issuer)}</td><td>${h(n.description)}</td><td>${h(n.status)}</td></tr>`).join('')}</tbody></table>` : '<p>None.</p>'}
  <h2>Contracts, leases and licences (s 148(i))</h2>
  ${oc.contracts.length ? `<table><thead><tr><th>Supplier</th><th>Service</th><th>Term</th><th class="n">Amount</th></tr></thead><tbody>${oc.contracts.map((c) => `<tr><td>${h(c.supplier)}</td><td>${h(c.service)}</td><td>${fmtDate(c.start)} – ${fmtDate(c.end)}</td><td class="n">${fmtMoney(c.amountCents)}</td></tr>`).join('')}</tbody></table>` : '<p>None.</p>'}
  <h2>Insurance (s 148(j))</h2>
  ${oc.insurance.length ? `<table><thead><tr><th>Insurer</th><th>Policy</th><th>Risk</th><th class="n">Amount</th><th>Premium due</th><th>Last paid</th></tr></thead><tbody>${oc.insurance.map((p) => `<tr><td>${h(p.insurer)}</td><td>${h(p.policyNo)}</td><td>${h(p.kind.replace('_', ' '))}<div class="small muted">${fmtDate(p.from)} – ${fmtDate(p.to)}</div></td><td class="n">${fmtMoney(p.sumInsuredCents)}</td><td>${fmtDate(p.premiumDue)}</td><td>${fmtDate(p.premiumPaidDate)}</td></tr>`).join('')}</tbody></table>` : '<p>None recorded.</p>'}`;
  return page('Owners corporation register', body, oc);
}

// ------------------------------------------------------------ OC certificate (s 151)

export function certificateDoc(oc, certId, { today = todayIso() } = {}) {
  const c = oc.certificates.find((x) => x.id === certId);
  const lot = lotById(oc, c.lotId);
  const issued = c.issuedAt || today;
  const at = issued; // information is stated as at the date of issue
  const p = oc.profile;
  const fy = currentFy(oc, at);
  const budget = budgetFor(oc, fy.label);
  let annualThis = null;
  try { if (budget) annualThis = planLevyRun(oc, budget).annualByLot[lot.id]; } catch { /* no budget */ }
  const nextFy = currentFy(oc, addDays(fy.end, 1));
  const nextBudget = budgetFor(oc, nextFy.label);
  let annualNext = null;
  try { if (nextBudget) annualNext = planLevyRun(oc, nextBudget).annualByLot[lot.id]; } catch { /* none */ }
  const live = oc.levies.filter((l) => l.lotId === lot.id && !l.voided);
  const regular = live.filter((l) => !l.special && l.fy === fy.label).sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1));
  const instalments = [...new Set(regular.map((l) => l.period?.to))].map((to) => regular.filter((l) => l.period?.to === to));
  const special = live.filter((l) => l.special);
  const unpaid = live.filter((l) => outstandingCents(l) > 0 && l.issueDate <= at);
  const bal = lotBalance(oc, lot.id, at);
  const paidTo = feesPaidUpTo(oc, lot.id);
  const policies = oc.insurance.filter((x) => x.from <= at && x.to >= at).sort((a, b) => (a.kind < b.kind ? -1 : 1));
  const s63 = oc.profile.insuranceArrangements?.s63ResolutionId ? oc.motions.find((m) => m.id === oc.profile.insuranceArrangements.s63ResolutionId) : null;
  const funds = fundBalances(oc, at);
  const works = oc.maintenance.filter((w) => ['reported', 'quoting', 'approved', 'in_progress'].includes(w.status));
  const workCost = (w) => (w.quotes.find((q) => q.id === w.approvedQuoteId) || w.quotes[w.quotes.length - 1] || {}).amountCents || 0;
  const approvedWorks = works.filter((w) => ['approved', 'in_progress'].includes(w.status));
  const contracts = oc.contracts.filter((x) => !x.end || x.end >= at);
  const cpContracts = contracts.filter((x) => x.affectsCommonProperty !== false);
  const serviceAgreements = contracts.filter((x) => x.servicesToOwners);
  const yearAgo = addDays(at, -365);
  const notices = oc.ordersNotices.filter((n) => n.date >= yearAgo && !['closed', 'satisfied', 'complied'].includes(String(n.status).toLowerCase()));
  const recoveryLots = [...new Set(oc.levies.filter((l) => !l.voided && l.recovery && l.recovery.at <= at && outstandingCents(l) > 0).map((l) => l.lotId))];
  const proceedings = [
    ...oc.disputes.filter((d) => d.stage === 'vcat'),
    ...recoveryLots.map((id) => ({ kind: 'fees', lotId: id })),
  ];
  const likely = [
    ...oc.disputes.filter((d) => ['notice_to_rectify', 'final_notice', 'final_decision'].includes(d.stage) || (d.stage === 'decision' && ['act', 'vcat'].includes(d.events.at(-1)?.decision))).map(() => 'a breach matter under Part 10 that may lead to an application to VCAT'),
    ...[...new Set(oc.levies.filter((l) => !l.voided && !l.recovery && levyStatus(oc, l, at).stage === 'vcat_eligible').map((l) => l.lotId))].map((id) => (id === lot.id ? 'recovery of unpaid fees for this lot through VCAT (s 32, Part 11)' : 'recovery of unpaid fees for another lot through VCAT (s 32, Part 11)')),
  ];
  const chair = oc.officeHolders?.chairpersonLotId ? lotById(oc, oc.officeHolders.chairpersonLotId) : null;
  const agm = lastAgm(oc, addDays(at, 1));
  const recordedRules = [...(oc.rulesChanges || [])].filter((r) => r.status === 'recorded' && r.recordedAt <= at).sort((a, b) => (a.recordedAt < b.recordedAt ? 1 : -1))[0];
  const rulesDoc = (oc.documents || []).filter((d) => /rule/i.test(`${d.category} ${d.title}`)).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  const turn = CERT_FEES[c.turnaround] || CERT_FEES.standard;
  const certNo = `C-${String(c.id).slice(-6).toUpperCase()}`;
  const row2 = (k, v) => `<tr><td style="width:55%">${k}</td><td>${v}</td></tr>`;
  const money2 = (cents) => fmtMoney(cents || 0);
  const item = (letter, title) => `<h2>(${letter}) ${title}</h2><p class="small muted">Reg 16(${letter}): ${h(REG16[letter])}.</p>`;

  const body = `${letterhead(oc, 'Owners Corporation Certificate', `Certificate no.<br><strong>${h(certNo)}</strong>`)}
  <p>Issued under section 151 of the ${ACT} and regulation 16 of the ${REGS}.</p>
  <table><tbody>
  ${row2('Owners corporation', `${h(ocName(oc))} — ${h(p.ocNumber || 'OC1')}, Plan of Subdivision ${h(p.planNumber || '—')}${p.abn ? `, ABN ${h(p.abn)}` : ''}`)}
  ${row2('Address of the land', h(address(oc) || '—'))}
  ${row2('Lot', `Lot ${h(lot.number)}${lot.unit ? ` (${h(lot.unit)})` : ''} · lot entitlement ${h(lot.entitlement)} of ${h(totals(oc).entitlement)} · lot liability ${h(lot.liability)} of ${h(totals(oc).liability)}`)}
  ${row2('Applicant', h(c.applicant || '—'))}
  ${row2('Application received', fmtDate(c.requestedAt))}
  ${row2('Fee received', c.feePaidAt ? `${fmtDate(c.feePaidAt)} — ${money2(c.feeCents)}` : 'Not yet received')}
  ${row2('Date of issue', `<strong>${fmtDate(issued)}</strong>${c.feePaidAt ? ` (due by ${fmtDate(addBusinessDays(c.feePaidAt, turn.businessDays))}, s 151(3))` : ''}`)}
  </tbody></table>
  <p class="small">The information in this certificate is stated as at the date of issue.</p>

  ${item('a', 'Current fees for the lot')}
  <table><tbody>
  ${row2(`Annual fees for the lot, FY ${h(fy.label)}`, annualThis != null ? money2(annualThis) : 'Not yet set — no approved budget for this year')}
  ${row2('Payable', h(oc.settings.feeFrequency))}
  ${instalments.map((g) => row2(`Instalment for ${fmtDate(g[0].period.from)} – ${fmtDate(g[0].period.to)} (due ${fmtDate(g[0].dueDate)})`, money2(sum(g, (l) => l.amountCents)))).join('')}
  ${row2(`Annual fees for FY ${h(nextFy.label)}`, annualNext != null ? money2(annualNext) : 'Not yet determined')}
  </tbody></table>
  ${oc.profile.gstRegistered ? '<p class="small">Amounts include GST.</p>' : ''}

  ${item('b', 'Date up to which fees have been paid')}
  <p><strong>${paidTo ? `Fees for the lot have been paid up to ${fmtDate(paidTo)}.` : 'No fee period for the lot has been paid in full.'}</strong>${bal.creditCents > 0 ? ` A further ${money2(bal.creditCents)} is held as a credit (paid in advance).` : ''}</p>

  ${item('c', 'Unpaid fees or charges')}
  <table><thead><tr><th>Item</th><th>Due</th><th class="n">Unpaid</th></tr></thead><tbody>
  ${unpaid.map((l) => `<tr><td>${h(l.description)}</td><td>${fmtDate(l.dueDate)}</td><td class="n">${money2(outstandingCents(l))}</td></tr>`).join('') || '<tr><td colspan="3">None</td></tr>'}
  ${bal.interestCents > 0 ? `<tr><td colspan="2">Interest on overdue fees (s 29)</td><td class="n">${money2(bal.interestCents)}</td></tr>` : ''}
  <tr class="total"><td colspan="2">Total unpaid fees and charges</td><td class="n">${money2(sum(unpaid, outstandingCents) + bal.interestCents)}</td></tr>
  </tbody></table>

  ${item('d', 'Special fees or levies')}
  ${special.length ? `<table><thead><tr><th>Special fee or levy</th><th>Struck</th><th>Payable</th><th class="n">Amount for this lot</th><th class="n">Unpaid</th></tr></thead><tbody>
  ${special.map((l) => { const m = l.resolutionId ? oc.motions.find((x) => x.id === l.resolutionId) : null; return `<tr><td>${h(l.description)}</td><td>${fmtDate(m?.decidedAt || l.issueDate)}</td><td>${fmtDate(l.dueDate)}</td><td class="n">${money2(l.amountCents)}</td><td class="n">${money2(outstandingCents(l))}</td></tr>`; }).join('')}
  </tbody></table>` : '<p>No special fees or levies have been struck for this lot.</p>'}

  ${item('e', 'Repairs, maintenance or other work')}
  ${works.length ? `<table><thead><tr><th>Work</th><th>Status</th><th class="n">Estimated cost (OC)</th></tr></thead><tbody>
  ${works.map((w) => `<tr><td>${h(w.title)}${w.location ? ` — ${h(w.location)}` : ''}</td><td>${h(String(w.status).replace('_', ' '))}</td><td class="n">${workCost(w) ? money2(workCost(w)) : 'Not yet quoted'}</td></tr>`).join('')}</tbody></table>
  <p class="small">These works are expected to be paid from the owners corporation's funds unless a special fee is struck; any special fee would be shared by lot liability (s 24).</p>` : '<p>No repairs, maintenance or other work has been performed or is about to be performed that may incur additional charges.</p>'}

  ${item('f', 'Insurance')}
  ${policies.length ? `<table><thead><tr><th>Company</th><th>Policy no.</th><th>Kind of policy</th><th>Buildings covered</th><th class="n">Building amount</th><th class="n">Public liability</th><th>Renewal date</th></tr></thead><tbody>
  ${policies.map((x) => `<tr><td>${h(x.insurer)}</td><td>${h(x.policyNo)}</td><td>${h(x.kind.replace('_', ' '))}</td><td>${h(x.buildingsCovered || (x.kind === 'building' ? (x.coversAllLots ? `All buildings on Plan ${p.planNumber || ''}` : 'Common property buildings') : '—'))}</td><td class="n">${x.kind === 'building' ? money2(x.sumInsuredCents) : '—'}</td><td class="n">${x.kind === 'public_liability' ? money2(x.sumInsuredCents) : (x.publicLiabilityCents ? money2(x.publicLiabilityCents) : '—')}</td><td>${fmtDate(x.to)}</td></tr>`).join('')}</tbody></table>` : `<p>${tierOf(oc) === 5 ? 'The owners corporation holds no insurance (not required for a two-lot owners corporation, s 7A).' : 'The owners corporation holds no current insurance.'}</p>`}

  ${item('g', 'Resolution that members may arrange their own insurance (s 63)')}
  <p>${s63 ? `Yes — resolved on ${fmtDate(s63.decidedAt)}.` : 'No such resolution has been made.'}</p>

  ${item('h', 'Total funds held')}
  <table><tbody>
  ${row2('Administrative fund', money2(funds.admin))}
  ${row2('Maintenance fund', money2(funds.maintenance))}
  <tr class="total"><td>Total funds held</td><td>${money2(funds.admin + funds.maintenance)}</td></tr>
  </tbody></table>

  ${item('i', 'Other liabilities')}
  ${approvedWorks.length || proceedings.length ? `<ul>${approvedWorks.map((w) => `<li>Approved work not yet paid: ${h(w.title)} — ${workCost(w) ? money2(workCost(w)) : 'amount to be confirmed'}</li>`).join('')}${proceedings.map(() => '<li>Contingent liability: costs of a proceeding before VCAT (see (m)).</li>').join('')}</ul>` : '<p>The owners corporation has no liabilities in addition to those stated in (a) to (d).</p>'}

  ${item('j', 'Contracts, leases, licences or agreements affecting the common property')}
  <p>${cpContracts.map((x) => `${h(x.supplier)} — ${h(x.service)}${x.start ? `, from ${fmtDate(x.start)}` : ''}${x.end ? ` to ${fmtDate(x.end)}` : ''}${x.amountCents ? `, ${money2(x.amountCents)} a year` : ''}`).join('<br>') || 'None.'}</p>

  ${item('k', 'Agreements to provide services to lot owners, occupiers or the public')}
  <p>${serviceAgreements.map((x) => `${h(x.supplier)} — ${h(x.service)}${x.end ? ` (to ${fmtDate(x.end)})` : ''}`).join('<br>') || 'None.'}</p>

  ${item('l', 'Notices or orders served in the last 12 months that have not been satisfied')}
  <p>${notices.map((n) => `${fmtDate(n.date)} — ${h(n.issuer)}: ${h(n.description)}`).join('<br>') || 'None.'}</p>

  ${item('m', 'Legal proceedings')}
  <p>${proceedings.length ? `The owners corporation is a party to ${proceedings.length} proceeding${proceedings.length === 1 ? '' : 's'} before VCAT about ${proceedings.map((d) => (d.kind === 'fees' ? 'unpaid fees' : 'an alleged breach of the rules or the Act')).join(' and ')}.` : 'The owners corporation is not a party to any legal proceedings.'}</p>
  <p>${likely.length ? `Circumstances that are likely to give rise to proceedings: ${[...new Set(likely)].join('; ')}.` : 'The owners corporation is not aware of any circumstances likely to give rise to proceedings.'}</p>

  ${item('n', 'Manager')}
  <p>No — the owners corporation has not appointed, and has not resolved to appoint, a manager. It is self-managed by the lot owners.</p>

  ${item('o', 'Administrator')}
  <p>No administrator has been appointed for the owners corporation, and there has been no proposal for the appointment of an administrator.</p>

  ${item('p', 'Minutes of the most recent annual general meeting')}
  <p>${agm ? `The minutes of the annual general meeting held on ${fmtDate(agm.date)} are attached (Attachment C).` : 'No annual general meeting has been held.'}</p>

  <h2>Further information (s 151(4)(b)(v))</h2>
  <p>Further information on prescribed matters can be obtained by inspection of the owners corporation register.</p>

  <h2>Attachments (s 151(4)(b))</h2>
  <ol type="A">
    <li>${recordedRules ? `The consolidated rules of the owners corporation as recorded on ${fmtDate(recordedRules.recordedAt)}` : 'The rules of the owners corporation (the model rules, Schedule 2 of the Owners Corporations Regulations 2018)'}</li>
    <li>Statement of advice and information for prospective purchasers and lot owners (Schedule 3 of the Regulations)</li>
    <li>${agm ? `Copy of all resolutions made at, and the minutes of, the last annual general meeting (${fmtDate(agm.date)})` : 'Resolutions of the last annual general meeting — none held'}</li>
  </ol>

  <h2>Fee</h2>
  <p class="small">Fee for this certificate: ${money2(c.feeCents)} (${c.additional ? 'additional certificate, ' : ''}${h(turn.label)}). The maximum fee prescribed by regulation 14 for this turnaround is ${money2(feeCapCents(c.additional ? turn.additionalUnits : turn.units, oc.settings.feeUnit.value))} (${c.additional ? turn.additionalUnits : turn.units} fee units at ${fmtMoney(Math.round(oc.settings.feeUnit.value * 100))} for ${h(oc.settings.feeUnit.year)}).</p>

  <h2>Execution</h2>
  <p>THE COMMON SEAL of ${h(ocName(oc))}, ${h(p.ocNumber || 'OC1')}, Plan of Subdivision ${h(p.planNumber || '')}, was affixed in the presence of the chairperson of the owners corporation (s 21(2A)):</p>
  <table><tbody>
  ${row2('Signature', '<div style="height:34px"></div>')}
  ${row2('Name (in full)', h(chair ? ownerNames(chair) : ''))}
  ${row2('Address', '')}
  ${row2('Capacity', `Chairperson of the owners corporation${chair ? `; owner of ${h(lotLabel(oc, chair.id))}` : ''}`)}
  ${row2('Date', fmtDate(issued))}
  </tbody></table>
  <p class="small muted">If anything in this certificate is unclear, please ask the owners corporation${p.contactEmail ? ` (${h(p.contactEmail)})` : ''} before relying on it.</p>

  <div style="page-break-before:always"></div>
  <h1>Attachment A — Rules of the owners corporation</h1>
  ${!recordedRules && oc.profile.rules === 'registered' ? `<div class="box warn"><strong>Registered rules apply to this owners corporation.</strong> Attach a copy of the consolidated rules recorded at Land Use Victoria${rulesDoc ? ` (on file: “${h(rulesDoc.title)}”)` : ''}. The model rules in Schedule 2 apply only to matters the registered rules do not deal with.</div>`
    : recordedRules ? `<p class="small muted">Consolidated rules as recorded on ${fmtDate(recordedRules.recordedAt)}${recordedRules.effectiveFrom ? `, in effect from ${fmtDate(recordedRules.effectiveFrom)}` : ''}. Where these rules do not deal with a matter, the model rules apply.</p><div>${h(recordedRules.consolidated).replace(/\n/g, '<br>')}</div>`
    : `<p class="small muted">No rules have been recorded for this owners corporation, so the model rules in Schedule 2 of the Owners Corporations Regulations 2018 apply.</p>${MODEL_RULES.map(([k, t]) => (k === 'h' ? `<h2>${h(t)}</h2>` : k === 's' ? `<h3>${h(t)}</h3>` : `<p>${h(t)}</p>`)).join('')}`}

  <div style="page-break-before:always"></div>
  <h1>Attachment B — Statement of advice and information for prospective purchasers and lot owners</h1>
  <p class="small muted">Schedule 3, Owners Corporations Regulations 2018 (regulation 17).</p>
  ${SCHEDULE_3.map(([t, paras]) => `<h3>${h(t)}</h3>${paras.map((x) => `<p>${h(x)}</p>`).join('')}`).join('')}
  <p><strong>${h(SCHEDULE_3_CLOSING)}</strong></p>

  <div style="page-break-before:always"></div>
  <h1>Attachment C — Last annual general meeting</h1>
  ${agm ? `<p class="small muted">Held ${fmtDate(agm.date)}${agm.time ? ` at ${h(agm.time)}` : ''}${agm.location ? `, ${h(agm.location)}` : ''}.</p>
  <h2>Resolutions</h2>${resolutionList(oc, agm.id) || '<p>No resolutions were recorded.</p>'}
  <h2>Minutes</h2>${agmMinutesBody(oc, agm)}` : '<p>No annual general meeting has been held.</p>'}`;
  return page(`OC certificate — Lot ${lot.number}`, body, oc);
}

/** The minutes section of the last AGM, for inclusion in the certificate (reg 16(p)). */
function agmMinutesBody(oc, m) {
  const att = (m.attendance || []).map((a) => `<li>${h(lotLabel(oc, a.lotId))}${a.mode === 'proxy' ? ' (by proxy)' : ''}</li>`).join('');
  return `<p><strong>Attendance:</strong></p><ul>${att || '<li>Not recorded</li>'}</ul>
  <p><strong>Quorum:</strong> ${m.quorumMet ? 'present (s 77).' : 'not present — resolutions were interim resolutions (s 78).'}</p>
  ${m.minutes ? `<div>${h(m.minutes).replace(/\n/g, '<br>')}</div>` : ''}`;
}

// ------------------------------------------------------------ financial statements (s 34)

export function financialStatementDoc(oc, fyPeriod) {
  const fs = financialStatement(oc, fyPeriod);
  const fundTables = fs.funds.map((f) => `<h2>${h(f.label)}</h2><table><tbody>
  <tr><td><strong>Opening balance</strong> ${fmtDate(fs.fy.start)}</td><td class="n">${fmtMoney(f.openingCents)}</td></tr>
  <tr><th colspan="2">Income</th></tr>${f.income.map((i) => `<tr><td>${h(i.category)}</td><td class="n">${fmtMoney(i.amountCents)}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">None</td></tr>'}
  <tr><td><strong>Total income</strong></td><td class="n">${fmtMoney(f.incomeCents)}</td></tr>
  <tr><th colspan="2">Expenditure</th></tr>${f.expenses.map((i) => `<tr><td>${h(i.category)}</td><td class="n">${fmtMoney(i.amountCents)}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">None</td></tr>'}
  <tr><td><strong>Total expenditure</strong></td><td class="n">${fmtMoney(f.expenseCents)}</td></tr>
  <tr><td>Surplus / (deficit)</td><td class="n">${fmtMoney(f.surplusCents)}</td></tr>
  ${f.advanceCents ? `<tr><td>Fees received in advance (net movement, held for owners)</td><td class="n">${fmtMoney(f.advanceCents)}</td></tr>` : ''}
  <tr class="total"><td>Closing balance ${fmtDate(fs.fy.end)}</td><td class="n">${fmtMoney(f.closingCents)}</td></tr></tbody></table>`).join('');
  const cmp = fs.budget?.comparison?.length ? `<h2>Budget compared with actual expenditure</h2><table><thead><tr><th>Category</th><th class="n">Budget</th><th class="n">Actual</th><th class="n">Variance</th></tr></thead><tbody>
  ${fs.budget.comparison.map((r) => `<tr><td>${h(r.category)}</td><td class="n">${fmtMoney(r.budgetCents)}</td><td class="n">${fmtMoney(r.actualCents)}</td><td class="n">${fmtMoney(r.budgetCents - r.actualCents)}</td></tr>`).join('')}</tbody></table>` : '';
  const body = `${letterhead(oc, 'Financial Statements', `Financial year<br><strong>${h(fs.fy.label)}</strong>`)}
  <p>Special purpose financial report prepared on a cash basis for the financial year ${fmtDate(fs.fy.start)} to ${fmtDate(fs.fy.end)} (s 34). ${oc.settings.auditOptIn ? 'Subject to independent audit/review.' : 'Not audited (an audit is optional for this tier, s 35).'}</p>
  ${fundTables}
  <h2>Statement of position at ${fmtDate(fs.fy.end)}</h2><table><tbody>
  <tr><td>Cash at bank (all funds)</td><td class="n">${fmtMoney(fs.totals.closingCents)}</td></tr>
  <tr><td>Fees receivable from lot owners</td><td class="n">${fmtMoney(fs.receivablesCents)}</td></tr>
  ${fs.prepaidCents ? `<tr><td>Less: fees paid in advance by lot owners (liability)</td><td class="n">(${fmtMoney(fs.prepaidCents)})</td></tr>` : ''}
  <tr class="total"><td>Net assets of the owners corporation</td><td class="n">${fmtMoney(fs.totals.closingCents + fs.receivablesCents - fs.prepaidCents)}</td></tr></tbody></table>
  ${cmp}
  <p class="small muted">${fs.transactionCount} cash book entries. Statement reconciles: ${fs.reconciles ? 'yes' : 'NO — check the cash book'}.</p>
  <div class="sig"><div>Treasurer / secretary</div><div>Date presented to the AGM</div></div>`;
  return page(`Financial statements FY ${fs.fy.label}`, body, oc);
}

export { ocName as ocDisplayName };

// ------------------------------------------------------------ interim special resolution notice (s 97(2)-(4))

export function interimSpecialNotice(oc, motionId, { date = todayIso() } = {}) {
  const mo = oc.motions.find((x) => x.id === motionId);
  const meeting = mo.meetingId ? oc.meetings.find((x) => x.id === mo.meetingId) : null;
  const body = `${letterhead(oc, 'Notice of Interim Special Resolution', `Notice date<br><strong>${fmtDate(date)}</strong>`)}
  <p>An interim special resolution was passed ${meeting ? `at the ${h(meeting.type)} held on ${fmtDate(meeting.date)}` : `by ballot closing on ${fmtDate(mo.ballot?.closingDate || mo.decidedAt)}`}.</p>
  <div class="box"><strong>${h(mo.title)}</strong><p>${h(mo.text).replace(/\n/g, '<br>')}</p><p class="small muted">Votes: ${mo.tally?.for ?? 0} for, ${mo.tally?.against ?? 0} against. ${h(mo.rule || '')}</p></div>
  <div class="box warn"><strong>This interim special resolution will become a special resolution at the end of 29 days after it was passed (on ${fmtDate(mo.effectiveFrom)}) unless lot owners who hold more than 25% of the total votes for all the lots affected by the owners corporation petition the secretary against the resolution.</strong> (Owners Corporations Act 2006, s 97(4)–(5).)</div>
  ${meeting ? '<p>The minutes of the meeting are enclosed (s 97(2)).</p>' : ''}
  <p>To petition, write to the secretary at ${h(oc.profile.contactEmail || 'the address on the register')} before ${fmtDate(mo.effectiveFrom)}, stating your lot number.</p>
  <div class="sig"><div>Secretary</div><div>Date</div></div>`;
  return page(`Interim special resolution — ${mo.title}`, body, oc);
}

// ------------------------------------------------------------ Part 10 notices (s 154, 155, 157)

export function disputeNotice(oc, disputeId, kind, { date = todayIso() } = {}) {
  const d = oc.disputes.find((x) => x.id === disputeId);
  const lot = d.againstLotId ? lotById(oc, d.againstLotId) : null;
  const ev = [...d.events].reverse().find((e) => e.stage === kind) || {};
  if (kind === 'notice_to_rectify' || kind === 'final_notice') return breachNotice(oc, d, lot, ev, kind, date);
  const complainant = d.raisedByLotId ? lotById(oc, d.raisedByLotId) : null;
  const respondentName = d.respondent?.kind === 'occupier' ? (d.respondent.name || 'The occupier') : ownerNames(lot);
  let title; let body; let to;
  if (kind === 'no_action') {
    title = 'Notice of decision not to take action';
    to = complainant ? `${h(ownerNames(complainant))} (${h(lotLabel(oc, complainant.id))}) — the complainant` : 'The complainant';
    body = `<p>The owners corporation has considered your complaint about <strong>${h(d.subject)}</strong> and has decided not to take action under Part 10 of the ${ACT}, or to apply to VCAT, in respect of the alleged breach.</p>
    <h2>Reasons for the decision (s 154(2))</h2><p>${h(ev.reasons || ev.note || '').replace(/\n/g, '<br>')}</p>
    <p>You may contact Consumer Affairs Victoria on 1300 55 81 81 for information and advice, or apply to VCAT yourself in relation to the dispute.</p>
    <p class="small muted">Given under section 154 of the ${ACT}.</p>`;
  } else {
    title = 'Notice of decision after final notice';
    to = `${h(respondentName)}${lot ? ` (${h(lotLabel(oc, lot.id))})` : ''}${complainant ? ` and ${h(ownerNames(complainant))} (${h(lotLabel(oc, complainant.id))}), the complainant` : ''}`;
    body = `<p>After the final notice to rectify breach about <strong>${h(d.subject)}</strong>, the owners corporation decided to <strong>${ev.decision === 'vcat' ? 'apply to the Victorian Civil and Administrative Tribunal (VCAT) for an order requiring the breach to be rectified' : 'take no further action'}</strong>.</p>
    ${ev.note ? `<p>${h(ev.note).replace(/\n/g, '<br>')}</p>` : ''}
    <p class="small muted">Given to the person to whom the notice was given and to the complainant under section 157(3) of the ${ACT}.</p>`;
  }
  const html = `${letterhead(oc, title, `Notice date<br><strong>${fmtDate(date)}</strong>`)}
  <div class="box"><div class="small muted">To</div><strong>${to}</strong></div>${body}
  <div class="sig"><div>Signed for the owners corporation</div><div>Date</div></div>`;
  return page(title, html, oc);
}

/** Notice to rectify breach (s 155) and final notice to rectify breach (s 157) — CAV approved forms. */
function breachNotice(oc, d, lot, ev, kind, date) {
  const final = kind === 'final_notice';
  const occupier = d.respondent?.kind === 'occupier';
  const name = occupier ? (d.respondent.name || 'The occupier') : ownerNames(lot);
  const p = oc.profile;
  const sec = oc.officeHolders?.secretaryLotId ? lotById(oc, oc.officeHolders.secretaryLotId) : null;
  const title = final ? 'Final notice to rectify breach – owners corporations' : 'Notice to rectify breach – owners corporations';
  const body = `${formHead(oc, title, final ? `${ACT} Section 157, Owners Corporations Regulations 2018 and Owners Corporation Rules` : `${ACT} Sections 155 and 159D, Owners Corporations Regulations 2018 and Owners Corporation Rules`, date)}
  ${final ? `<h2>From:</h2><table>${row('Name and plan number of owners corporation', h(`${ocName(oc)} — ${p.planNumber || ''}`))}${row('ABN', h(p.abn || '—'))}</table>` : fromBlock(oc, { full: false })}
  ${toBlock(oc, lot, { heading: 'To:', name, contact: !final })}
  ${final ? '<h2>The alleged breach(es) described below have not been rectified</h2>'
    : `<p><strong>It is alleged you have breached your obligations under the Owners Corporation Rules (the Rules), the <em>${ACT}</em> (the Act) or the Owners Corporations Regulations 2018 (the Regulations).</strong></p>
  <p><strong>The details of the alleged breach are specified below.</strong></p><h2>Details of alleged breach(es)</h2>`}
  <table><thead><tr><th>Rules no., section of the Act, Regulations (if known)</th><th>Description of breach(es)</th><th>Date of breach(es) (if known)</th></tr></thead>
  <tbody><tr><td>${h(ev.breachRef || '')}</td><td>${h(ev.breach || '').replace(/\n/g, '<br>')}</td><td>${ev.breachDate ? fmtDate(ev.breachDate) : ''}</td></tr></tbody></table>
  <h2>You have 28 days from the date of this notice to rectify the breach(es) by</h2>
  <p>${h(ev.action || '').replace(/\n/g, '<br>')}</p>
  ${final ? '<p><strong>If the breach(es) are not rectified within 28 days</strong> the owners corporation may apply to the Victorian Civil and Administrative Tribunal (VCAT) for an order requiring you to rectify the breach.</p>' : ''}
  <h2>This notice is served by</h2><table>
  ${row('Signature of person representing owners corporation', '<div style="height:36px"></div>')}
  ${row('Printed name', h(p.contactName || (sec ? ownerNames(sec) : '')))}
  ${row('Position/Title', h(p.contactName ? 'Contact person' : 'Secretary'))}
  ${row('Address', h(address(oc)))}
  ${row('Contact telephone number', h(p.contactPhone || ''))}</table>
  ${final ? '' : `<h2>Important information on breaches, complaints and disputes</h2>
  <p><strong>This page is part of the notice</strong></p>
  <p>If you believe you did not commit or wish to dispute the alleged breach, you can contact the Owners Corporation who will advise you of the next steps in the internal dispute resolution process.</p>
  <p>If you are not satisfied with the outcome you can:</p>
  <ul><li>contact Consumer Affairs Victoria on 1300 55 81 81 or visit the Consumer Affairs Victoria website (consumer.vic.gov.au/contact) for information and advice, or</li>
  <li>apply directly to the Victorian Civil and Administrative Tribunal (VCAT) to hear your case. For more information on VCAT applications call 1300 01 8228 (1300 01 VCAT) or visit the Victorian Civil and Administrative Tribunal website (vcat.vic.gov.au). Calling this number costs the same as a local call. Additional charges may apply if you call from overseas, on a mobile or payphone.</li></ul>
  <p>A neighbouring Occupier or Lot Owner may independently apply to VCAT seeking an order to stop the breach of the rules, Act or Regulations before the 28 days of this notice.</p>
  <p>Your personal information is required by law to be disclosed to resolve the alleged breach.</p>
  <p>Details of all breaches are required to be reported to lot owners at the annual general meeting.</p>
  <p>Records of breaches must be kept by the owners corporation for 7 years.</p>
  <p>If you are a tenant/occupier, the owners corporation has also given a copy of this notice to the lot owner in accordance with section 155 of the <em>${ACT}</em> (the Act).</p>
  <p><strong>Note:</strong> If this notice is given under section 159D of the Act, the person to whom it is given must rectify the breach if this has not been done so already. The owners corporation may decide to apply to VCAT to resolve a short-stay accommodation dispute in relation to the breach and may seek one or more of the following orders— (i) a prohibition order under section 169D of the Act, (ii) an order for a civil penalty under section 169G of the Act, or (iii) any applicable order which VCAT may make under section 165 of the Act.</p>`}
`;
  return page(title, body, oc, { form: true });
}

// ------------------------------------------------------------ certified consolidated rules (s 142)

export function certifiedRulesDoc(oc, rulesId) {
  const r = oc.rulesChanges.find((x) => x.id === rulesId);
  const m = oc.motions.find((x) => x.id === r.resolutionId);
  const body = `${letterhead(oc, 'Rules of the Owners Corporation (consolidated)', `Plan<br><strong>${h(oc.profile.planNumber)}</strong>`)}
  <div>${h(r.consolidated).replace(/\n/g, '<br>')}</div>
  <h2>Certification (s 142)</h2>
  <p>I certify that this is a true copy of the rules of ${h(ocName(oc))}${oc.profile.ocNumber ? ` (${h(oc.profile.ocNumber)})` : ''}, Plan of Subdivision ${h(oc.profile.planNumber)}, incorporating the ${h(r.title)} made by special resolution${m ? ` (“${h(m.title)}”, passed ${fmtDate(m.decidedAt)})` : ''} under section 138 of the ${ACT}.</p>
  <div class="sig"><div>Secretary of the owners corporation</div><div>Date</div></div>
  <p class="small muted">Lodge with Land Use Victoria to have the rules recorded. The rules take effect on the day they are recorded, or a later date stated in them (s 142(4)–(5)).</p>`;
  return page(`Rules — ${r.title}`, body, oc);
}

// ------------------------------------------------------------ written approval decision (model rules 4.1(2), 4.3, 5.2)

const APPROVAL_KIND = {
  external_change: 'a change to the external appearance of the lot (model rule 5.2)',
  common_property_alteration: 'an alteration to the common property (model rule 4.3)',
  common_property_use: 'use of part of the common property (model rule 4.1)',
  other: 'the matter described below',
};

export function approvalDecisionDoc(oc, approvalId) {
  const a = oc.approvals.find((x) => x.id === approvalId);
  const lot = lotById(oc, a.lotId);
  const approved = a.status === 'approved';
  const title = approved ? 'Written approval of the owners corporation' : 'Decision of the owners corporation';
  const body = `${letterhead(oc, title, `Date<br><strong>${fmtDate(a.decidedAt || todayIso())}</strong>`)}
  <div class="box"><div class="small muted">To</div><strong>${h(ownerNames(lot))}</strong>, owner of ${h(lotLabel(oc, lot.id))}</div>
  <p>Your request dated ${fmtDate(a.requestedAt)} for ${h(APPROVAL_KIND[a.kind] || APPROVAL_KIND.other)}:</p>
  <div class="box">${h(a.description).replace(/\n/g, '<br>')}${a.location ? `<div class="small muted">Location: ${h(a.location)}</div>` : ''}</div>
  ${approved
    ? `<p><strong>The owners corporation approves the request${a.conditions ? ', subject to these conditions' : ''}.</strong></p>${a.conditions ? `<div class="box">${h(a.conditions).replace(/\n/g, '<br>')}</div>` : ''}
       <p class="small">This approval covers only what is described above. Keep any device, screen or other work in good order and repair. Work must comply with any building permit and planning requirements.</p>`
    : `<p><strong>The owners corporation does not approve the request</strong> for the following reasons:</p><div class="box">${h(a.reasons).replace(/\n/g, '<br>')}</div>
       <p class="small">If you disagree, you can use the dispute process in the rules, contact Consumer Affairs Victoria, or apply to VCAT.</p>`}
  ${a.resolutionId ? `<p class="small muted">Decided by resolution: ${h(oc.motions.find((m) => m.id === a.resolutionId)?.title || '')}.</p>` : ''}
  <div class="sig"><div>For the owners corporation</div><div>Date</div></div>`;
  return page(title, body, oc);
}
