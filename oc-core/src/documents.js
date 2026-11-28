// Printable statutory documents, generated from stored data only
// ("statutory outputs are reproducible"). Each generator returns a complete,
// self-contained HTML document suitable for printing to PDF or emailing.
//
// Where the Act requires an *approved form* (fee notice s 31, final notice
// s 32, notices to rectify s 155/157, the s 151 certificate), the document
// carries every element the section requires and says which approved form it
// follows; the OC should check Consumer Affairs Victoria for the current form.

import { escapeHtml as h, fmtMoney, fmtDate, sum, todayIso, addDays } from './util.js';
import { ACT, STATUTORY, CERT_FEES, feeCapCents } from './law.js';
import { lotById, lotLabel, ownerNames, totals, tierOf, currentInsurance, budgetFor, budgetTotals, lastAgm, currentFy } from './model.js';
import { levyStatus, outstandingCents, lotBalance, interestCents, planLevyRun } from './levies.js';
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
${form ? '' : `<p class="small muted" style="margin-top:32px">Prepared with the AiStrata self-managed OC portal from the records of ${h(ocName(oc))}. Generated ${fmtDate(todayIso())}.</p>`}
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

export function feeNotice(oc, lotId, levyIds, { date = todayIso() } = {}) {
  const lot = lotById(oc, lotId);
  const levies = oc.levies.filter((l) => levyIds.includes(l.id) && l.lotId === lotId).sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1));
  const total = sum(levies, outstandingCents);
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
  ${feeTable(levies, outstandingCents, total)}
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
  const levies = oc.levies.filter((l) => levyIds.includes(l.id) && l.lotId === lotId).sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1));
  const principal = sum(levies, outstandingCents);
  const interest = sum(levies, (l) => interestCents(oc, l, date));
  const pi = oc.settings.penaltyInterest || {};
  const rate = pi.enabled ? Math.min(pi.rate, STATUTORY.penaltyInterestMaxRate) : 0;
  const daily = Math.round((principal * rate) / 36500);
  const ref = `LOT${lot.number}`;
  const interestRow = interest > 0 ? [{ dueDate: date, description: `Interest on overdue fees to ${fmtDate(date)} (${rate}% p.a.)`, _cents: interest }] : [];
  const body = `${formHead(oc, 'Owners corporation final fee notice', `${ACT} Section 32, Owners Corporations Regulations 2018 and Owners Corporation Rules`, date)}
  ${invoiceLine(oc, `${ref}-F${date.replace(/-/g, '')}`)}
  ${fromBlock(oc)}
  ${toBlock(oc, lot)}
  <h2>Our records show the following fees/charges/interest have not been paid</h2>
  <p>All amounts listed include GST unless otherwise specified</p>
  ${feeTable([...levies, ...interestRow], (l) => (l._cents ?? outstandingCents(l)), principal + interest)}
  <p><strong>You must pay the overdue fees, charges and interest immediately</strong></p>
  <p><strong>If payment is not received within 28 days after the date this final notice is given,</strong> the owners corporation intends to take action under Part 11 of the <em>${ACT}</em> to recover the amount due. This includes applying to the Victorian Civil and Administrative Tribunal (VCAT) seeking an order requiring you to pay.</p>
  <table>${row('Interest will accrue on overdue fees/charges and interest by', `${fmtMoney(daily)} per day until paid.`)}</table>
  <p>The amount of interest has been calculated in accordance with the current rate under the <em>Penalty Interest Rates Act 1983 (Vic)</em>. This rate is subject to change.</p>
  ${payment(oc, ref)}
  ${feeInfo()}`;
  return page(`Owners corporation final fee notice — Lot ${lot.number}`, body, oc, { form: true });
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
  <p><strong>You have the right to appoint a proxy</strong> to attend and vote on your behalf (s 89C). The proxy must be an individual, in the prescribed form, and delivered to the secretary <strong>before</strong> the meeting — it takes effect from the first meeting after delivery and lapses after 12 months. In an OC of 20 or fewer lots, a person may hold a proxy for only one other lot owner (s 89D).</p>
  ${m.type === 'AGM' ? `<h2>Insurance held (s 71(2)(c))</h2><p>${ins.length ? ins.map((p) => `${h(p.insurer)} policy ${h(p.policyNo)} — ${h(p.kind.replace('_', ' '))}, ${fmtMoney(p.sumInsuredCents)}, to ${fmtDate(p.to)}`).join('<br>') : 'No current insurance is recorded.'}</p>
  <h2>Attachment A — Financial statements FY ${h(prevFy.label)} (s 72(2)(d))</h2>${statementTables(oc, prevFy)}
  <h2>Attachment B — Proposed annual budget (s 72(2)(e))</h2>${budget ? budgetTable(oc, budget) : '<p class="warn box">No proposed budget has been prepared.</p>'}
  <h2>Attachment C — Minutes of the previous AGM (s 72(2)(h))</h2>${prev ? `<p class="small muted">Held ${fmtDate(prev.date)}</p><div>${h(prev.minutes || '(minutes not recorded)').replace(/\n/g, '<br>')}</div>${resolutionList(oc, prev.id)}` : '<p>This is the first AGM — there are no previous minutes.</p>'}
  ${valuations.length || waivers.length || disputes.length ? `<h2>Attachment D — Reports to the meeting (s 72(2)(g), s 71(2)(h))</h2>
    ${valuations.map((v) => `<p><strong>Valuer’s report (s 65(3)):</strong> ${h(v.valuer)}, ${fmtDate(v.date)} — replacement value ${fmtMoney(v.amountCents)}.</p>`).join('')}
    ${waivers.length ? `<p><strong>Interest waiver decisions (s 29(4)):</strong></p><ul>${waivers.map((l) => `<li>${h(lotLabel(oc, l.lotId))}: ${l.interestWaiver.decision === 'waive' ? 'waived' : 'not waived'} — ${h(l.interestWaiver.reason)}</li>`).join('')}</ul>` : ''}
    ${disputes.length ? `<p><strong>Disputes dealt with under Part 10 (s 159):</strong> ${disputes.length} matter(s); ${disputes.filter((d) => d.stage === 'resolved').length} resolved.</p>` : ''}` : ''}` : ''}
  <h2>Proxy form (use the prescribed form — Owners Corporations Regulations 2018)</h2>
  <div class="box">I/We, ______________________, owner(s) of Lot ____, appoint ______________________ (an individual) as my/our proxy to attend and vote on my/our behalf at meetings of the owners corporation. This authorisation lapses 12 months after it is given unless an earlier date is stated: __________.<br><br>Signed: ______________________ Date: __________<br><span class="small muted">Deliver to the secretary before the meeting.</span></div>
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

export function ballotDoc(oc, motionId) {
  const mo = oc.motions.find((x) => x.id === motionId);
  const body = `${letterhead(oc, 'Notice of Ballot', `Notice date<br><strong>${fmtDate(mo.ballot.noticeDate)}</strong>`)}
  <p>A ballot of lot owners is being held on the motion below. <strong>Closing date: ${fmtDate(mo.ballot.closingDate)}</strong>.${mo.ballot.urgent ? ' (Urgent matter — shortened closing date, s 85(2)(a)(ii).)' : ''}</p>
  <div class="box"><strong>${mo.type[0].toUpperCase() + mo.type.slice(1)} resolution: ${h(mo.title)}</strong><p>${h(mo.text).replace(/\n/g, '<br>')}</p></div>
  <p>${mo.type === 'ordinary' ? 'Passed by a majority of votes returned, provided at least a quorum of votes is returned (s 86).' : mo.type === 'special' ? 'Requires 75% of the total lot entitlement in favour (s 96(a)).' : 'Requires every lot in favour (s 95).'}</p>
  <p><strong>You have the right to appoint a proxy.</strong> You can also vote in the portal.</p>
  <table><thead><tr><th>Lot</th><th>Owner</th><th>For</th><th>Against</th><th>Abstain</th></tr></thead><tbody>
  ${oc.lots.map((l) => `<tr><td>${h(l.number)}</td><td>${h(ownerNames(l))}</td><td>☐</td><td>☐</td><td>☐</td></tr>`).join('')}</tbody></table>
  <div class="sig"><div>Signature of lot owner / proxy</div><div>Date</div></div>`;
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
  const bal = lotBalance(oc, lot.id, today);
  const fy = currentFy(oc, today);
  const budget = budgetFor(oc, fy.label);
  let annualThis = null;
  try { if (budget) annualThis = planLevyRun(oc, budget).annualByLot[lot.id]; } catch { /* no budget */ }
  const nextFy = currentFy(oc, addDays(fy.end, 1));
  const nextBudget = budgetFor(oc, nextFy.label);
  let annualNext = null;
  try { if (nextBudget) annualNext = planLevyRun(oc, nextBudget).annualByLot[lot.id]; } catch { /* none */ }
  const special = oc.levies.filter((l) => l.lotId === lot.id && l.special && !l.voided);
  const ins = oc.insurance.filter((p) => p.from <= today && p.to >= today);
  const openMotions = oc.motions.filter((m) => ['interim', 'interim_special'].includes(m.status));
  const turn = CERT_FEES[c.turnaround] || CERT_FEES.standard;
  const ownerLevies = oc.levies.filter((l) => l.lotId === lot.id && !l.voided && outstandingCents(l) > 0 && l.issueDate <= today);
  const body = `${letterhead(oc, 'Owners Corporation Certificate', `Issued<br><strong>${fmtDate(c.issuedAt || today)}</strong>`)}
  <p>Issued under section 151 of the ${ACT} to <strong>${h(c.applicant)}</strong> for <strong>Lot ${h(lot.number)}</strong> on Plan of Subdivision ${h(oc.profile.planNumber)}.</p>
  <h2>1. Fees and charges</h2>
  <table><tbody>
  <tr><td>Current annual fees for the lot (FY ${h(fy.label)})</td><td class="n">${annualThis != null ? fmtMoney(annualThis) : 'Not yet set'}</td></tr>
  <tr><td>Fee frequency</td><td class="n">${h(oc.settings.feeFrequency)}</td></tr>
  <tr><td>Fees and charges unpaid at the date of this certificate</td><td class="n">${fmtMoney(sum(ownerLevies, outstandingCents))}</td></tr>
  <tr><td>Interest owing on unpaid fees</td><td class="n">${fmtMoney(bal.interestCents)}</td></tr>
  <tr><td>Fees paid in advance</td><td class="n">${fmtMoney(Math.max(0, -bal.balanceCents))}</td></tr>
  <tr><td>Fees for the next financial year (FY ${h(nextFy.label)})</td><td class="n">${annualNext != null ? fmtMoney(annualNext) : 'Not yet determined'}</td></tr>
  </tbody></table>
  ${ownerLevies.length ? `<table><thead><tr><th>Unpaid item</th><th>Due</th><th class="n">Amount</th></tr></thead><tbody>${ownerLevies.map((l) => `<tr><td>${h(l.description)}</td><td>${fmtDate(l.dueDate)}</td><td class="n">${fmtMoney(outstandingCents(l))}</td></tr>`).join('')}</tbody></table>` : ''}
  <h2>2. Special fees or levies</h2><p>${special.length ? special.map((l) => `${h(l.description)} — ${fmtMoney(l.amountCents)}, due ${fmtDate(l.dueDate)}`).join('<br>') : 'No special fees or levies have been struck that remain relevant to this lot.'}</p>
  <h2>3. Repairs, maintenance and other works</h2><p>${oc.maintenance.filter((w) => ['approved', 'in_progress'].includes(w.status)).map((w) => `${h(w.title)} (${h(w.status.replace('_', ' '))})`).join('<br>') || 'No works approved that are not yet completed.'}</p>
  <h2>4. Insurance</h2>
  ${ins.length ? `<table><thead><tr><th>Insurer</th><th>Policy</th><th>Type</th><th class="n">Sum insured</th><th>Period</th></tr></thead><tbody>${ins.map((p) => `<tr><td>${h(p.insurer)}</td><td>${h(p.policyNo)}</td><td>${h(p.kind.replace('_', ' '))}</td><td class="n">${fmtMoney(p.sumInsuredCents)}</td><td>${fmtDate(p.from)} – ${fmtDate(p.to)}</td></tr>`).join('')}</tbody></table>` : '<p>No current insurance policies are held by the owners corporation.</p>'}
  <h2>5. Maintenance plan and fund</h2><p>${oc.settings.maintenancePlanOptIn ? 'The owners corporation has a maintenance plan.' : 'The owners corporation does not have a maintenance plan (not required for its tier).'} ${budget && budgetTotals(budget).maintenance ? `Maintenance fund budget FY ${h(budget.fy)}: ${fmtMoney(budgetTotals(budget).maintenance)}.` : ''}</p>
  <h2>6. Rules</h2><p>${oc.profile.rules === 'registered' ? 'The owners corporation has registered rules (copy attached).' : 'The model rules apply (copy attached).'}</p>
  <h2>7. Funds and liabilities</h2>
  <table><tbody>
  <tr><td>Administrative fund held</td><td class="n">${fmtMoney(fundBalances(oc, today).admin)}</td></tr>
  <tr><td>Maintenance fund held</td><td class="n">${fmtMoney(fundBalances(oc, today).maintenance)}</td></tr>
  <tr><td>Approved works not yet paid (liability)</td><td class="n">${fmtMoney(sum(oc.maintenance.filter((w) => ['approved', 'in_progress'].includes(w.status)), (w) => (w.quotes.find((q) => q.id === w.approvedQuoteId) || w.quotes[w.quotes.length - 1] || {}).amountCents || 0))}</td></tr>
  </tbody></table>
  <p>${oc.disputes.some((d) => ['cav', 'vcat'].includes(d.stage)) ? 'Contingent liability: the owners corporation is party to a dispute before CAV/VCAT.' : 'No contingent liabilities are recorded.'}</p>
  <h2>8. Contracts, leases, licences and services affecting the common property</h2>
  <p>${oc.contracts.filter((c) => c.affectsCommonProperty !== false).map((c) => `${h(c.supplier)} — ${h(c.service)}${c.end ? ` (to ${fmtDate(c.end)})` : ''}`).join('<br>') || 'None recorded.'}</p>
  <h2>9. Notices, orders, proceedings and interim resolutions</h2>
  <p>${oc.ordersNotices.filter((n) => n.status !== 'closed').map((n) => `${fmtDate(n.date)} — ${h(n.issuer)}: ${h(n.description)}`).join('<br>') || 'No current notices or orders have been served on the owners corporation.'}</p>
  <p>${openMotions.map((m) => `Interim resolution: ${h(m.title)} (effective ${fmtDate(m.effectiveFrom)})`).join('<br>') || 'No interim resolutions are pending.'}</p>
  <p>${oc.disputes.filter((d) => ['vcat', 'cav'].includes(d.stage)).length ? 'The owners corporation is party to a dispute before CAV/VCAT.' : 'The owners corporation is not party to any current VCAT or court proceeding.'}</p>
  <h2>10. Management and administration</h2><p>The owners corporation is self-managed: no manager is appointed and no administrator has been appointed by VCAT. Contact: ${h(oc.profile.contactEmail || 'the secretary')}.</p>
  <p>The owners corporation register and records may be inspected by the lot owner, a mortgagee or a prospective purchaser on request (s 146, s 150).</p>
  <h2>Resolutions of the last AGM</h2>${lastAgm(oc) ? `<p class="small muted">${fmtDate(lastAgm(oc).date)}</p>${resolutionList(oc, lastAgm(oc).id) || '<p>No resolutions recorded.</p>'}` : '<p>No AGM has been held.</p>'}
  <h2>Attachments (Regulations 2018)</h2><ul><li>Consolidated rules of the owners corporation${oc.profile.rules === 'registered' ? ` as recorded${oc.profile.rulesRecordedDate ? ` on ${fmtDate(oc.profile.rulesRecordedDate)}` : ''}` : ' (model rules)'}</li><li>Copies of all resolutions of the last AGM (above)</li><li>Certificate(s) of currency of insurance</li><li>Statement of advice and information for prospective purchasers and lot owners (approved form)</li></ul>
  <p class="small muted">Check consumer.vic.gov.au for the current approved/sample certificate form.</p>
  <p class="small muted">Fee ${c.feePaidAt ? `paid ${fmtDate(c.feePaidAt)}` : 'payable'}: ${fmtMoney(c.feeCents)} (${c.additional ? 'additional certificate, ' : ''}${h(turn.label)}; statutory maximum ${fmtMoney(feeCapCents(c.additional ? turn.additionalUnits : turn.units, oc.settings.feeUnit.value))} at fee unit ${h(oc.settings.feeUnit.value)} for ${h(oc.settings.feeUnit.year)}).</p>
  <div class="sig"><div>Signed for the owners corporation (secretary / authorised person)</div><div>Date</div></div>`;
  return page(`OC certificate — Lot ${lot.number}`, body, oc);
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
  <tr class="total"><td>Closing balance ${fmtDate(fs.fy.end)}</td><td class="n">${fmtMoney(f.closingCents)}</td></tr></tbody></table>`).join('');
  const cmp = fs.budget?.comparison?.length ? `<h2>Budget compared with actual expenditure</h2><table><thead><tr><th>Category</th><th class="n">Budget</th><th class="n">Actual</th><th class="n">Variance</th></tr></thead><tbody>
  ${fs.budget.comparison.map((r) => `<tr><td>${h(r.category)}</td><td class="n">${fmtMoney(r.budgetCents)}</td><td class="n">${fmtMoney(r.actualCents)}</td><td class="n">${fmtMoney(r.budgetCents - r.actualCents)}</td></tr>`).join('')}</tbody></table>` : '';
  const body = `${letterhead(oc, 'Financial Statements', `Financial year<br><strong>${h(fs.fy.label)}</strong>`)}
  <p>Special purpose financial report prepared on a cash basis for the financial year ${fmtDate(fs.fy.start)} to ${fmtDate(fs.fy.end)} (s 34). ${oc.settings.auditOptIn ? 'Subject to independent audit/review.' : 'Not audited (an audit is optional for this tier, s 35).'}</p>
  ${fundTables}
  <h2>Statement of position at ${fmtDate(fs.fy.end)}</h2><table><tbody>
  <tr><td>Cash at bank (all funds)</td><td class="n">${fmtMoney(fs.totals.closingCents)}</td></tr>
  <tr><td>Fees receivable from lot owners</td><td class="n">${fmtMoney(fs.receivablesCents)}</td></tr>
  <tr class="total"><td>Net assets of the owners corporation</td><td class="n">${fmtMoney(fs.totals.closingCents + fs.receivablesCents)}</td></tr></tbody></table>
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
