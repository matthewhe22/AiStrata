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
import { financialStatement } from './finance.js';
import { thresholds } from './voting.js';

const CSS = `
  *{box-sizing:border-box} body{font:13px/1.5 -apple-system,Segoe UI,Inter,Arial,sans-serif;color:#111;margin:0;padding:32px;background:#fff}
  .doc{max-width:760px;margin:0 auto} h1{font-size:20px;margin:0 0 4px} h2{font-size:15px;margin:22px 0 8px;border-bottom:1px solid #ddd;padding-bottom:4px}
  .muted{color:#555} .small{font-size:11px} table{width:100%;border-collapse:collapse;margin:8px 0} th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #e5e5e5;vertical-align:top}
  th{background:#1F3864;color:#fff;font-weight:600} td.n,th.n{text-align:right;font-variant-numeric:tabular-nums} tr.total td{font-weight:700;border-top:2px solid #111}
  .head{display:flex;justify-content:space-between;gap:24px;border-bottom:3px solid #1F3864;padding-bottom:12px;margin-bottom:16px}
  .box{border:1px solid #ccc;border-radius:6px;padding:12px 14px;margin:12px 0} .warn{border-color:#c0392b;background:#fdf2f1}
  .sig{margin-top:40px;display:flex;gap:40px} .sig div{flex:1;border-top:1px solid #111;padding-top:4px}
  ol li{margin:4px 0} @media print{body{padding:0} .noprint{display:none}}
`;

function page(title, body, oc) {
  return `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><title>${h(title)}</title><style>${CSS}</style></head>
<body><div class="doc">${body}
<p class="small muted" style="margin-top:32px">Prepared with the AiStrata self-managed OC portal from the records of ${h(ocName(oc))}. Generated ${fmtDate(todayIso())}.</p>
</div></body></html>`;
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

function recipient(lot) {
  const o = (lot.owners || [])[0] || {};
  const to = lot.noticeDelivery === 'agent' && lot.agent?.name
    ? `${h(lot.agent.name)} (agent for ${h(ownerNames(lot))})`
    : h(ownerNames(lot));
  return `<div class="box"><div class="small muted">To the lot owner</div><strong>${to}</strong><br>${h(o.postalAddress || '')}${o.email ? `<br>${h(o.email)}` : ''}</div>`;
}

function payment(oc, ref) {
  const b = oc.profile.bank || {};
  return `<div class="box"><strong>How to pay</strong><br>Direct deposit to <strong>${h(b.name || ocName(oc))}</strong><br>
  BSB ${h(b.bsb || '—')} · Account ${h(b.account || '—')}<br>Reference: <strong>${h(ref)}</strong></div>`;
}

function disputeBlock(oc) {
  return `<p class="small"><strong>Disputed fees.</strong> If you dispute these fees, raise it in writing with the owners corporation. The dispute resolution process in the ${oc.profile.rules === 'registered' ? 'owners corporation rules' : 'model rules (rule 6, Owners Corporations Regulations 2018)'} applies: the parties meet to discuss the matter within 14 working days, and either party may then contact Consumer Affairs Victoria or apply to VCAT.</p>`;
}

// ------------------------------------------------------------ fee notice (s 31)

export function feeNotice(oc, lotId, levyIds, { date = todayIso() } = {}) {
  const lot = lotById(oc, lotId);
  const levies = oc.levies.filter((l) => levyIds.includes(l.id) && l.lotId === lotId);
  const total = sum(levies, outstandingCents);
  const pi = oc.settings.penaltyInterest || {};
  const t5 = tierOf(oc) === 5;
  const rows = levies.map((l) => `<tr><td>${h(l.description)}<div class="small muted">${fmtDate(l.period.from)} – ${fmtDate(l.period.to)}</div></td><td>${fmtDate(l.dueDate)}</td><td class="n">${fmtMoney(outstandingCents(l))}</td></tr>`).join('');
  const due = levies.map((l) => l.dueDate).sort().pop() || addDays(date, 28);
  const body = `${letterhead(oc, 'Fee Notice', `Notice date<br><strong>${fmtDate(date)}</strong>`)}
  ${recipient(lot)}
  <p>Lot ${h(lot.number)}${lot.unit ? ` (${h(lot.unit)})` : ''} · Lot liability ${h(lot.liability)} of ${h(totals(oc).liability)}</p>
  <table><thead><tr><th>Fees and charges</th><th>Due date</th><th class="n">Amount</th></tr></thead><tbody>${rows}
  <tr class="total"><td colspan="2">Total payable${oc.profile.gstRegistered ? ' (includes GST)' : ''}</td><td class="n">${fmtMoney(total)}</td></tr></tbody></table>
  <div class="box"><strong>You must pay these fees and charges within 28 days after the date of this notice</strong> (by ${fmtDate(addDays(date, 28) > due ? addDays(date, 28) : due)}).
  ${pi.enabled ? `<br>Interest at <strong>${h(pi.rate)}% per annum</strong> is payable on overdue fees and charges (s 29).` : ''}</div>
  ${payment(oc, `LOT${lot.number}`)}
  ${disputeBlock(oc)}
  <p class="small muted">Issued under section 31 of the ${ACT}${t5 ? ' (approved form not mandatory for a two-lot OC)' : ', following the approved form (Fee Notice)'}.</p>`;
  return page(`Fee notice — Lot ${lot.number}`, body, oc);
}

// ------------------------------------------------------------ final notice (s 32)

export function finalNotice(oc, lotId, levyIds, { date = todayIso() } = {}) {
  const lot = lotById(oc, lotId);
  const levies = oc.levies.filter((l) => levyIds.includes(l.id) && l.lotId === lotId);
  const principal = sum(levies, outstandingCents);
  const interest = sum(levies, (l) => interestCents(oc, l, date));
  const pi = oc.settings.penaltyInterest || {};
  const daily = pi.enabled ? Math.round((principal * Math.min(pi.rate, STATUTORY.penaltyInterestMaxRate)) / 36500) : 0;
  const rows = levies.map((l) => {
    const fee = (l.notices || []).find((n) => n.type === 'fee')?.date || l.issueDate;
    return `<tr><td>${h(l.description)}</td><td>${fmtDate(fee)}</td><td class="n">${fmtMoney(outstandingCents(l))}</td></tr>`;
  }).join('');
  const body = `${letterhead(oc, 'Final Notice', `Notice date<br><strong>${fmtDate(date)}</strong>`)}
  ${recipient(lot)}
  <div class="box warn"><strong>The fees and charges below are overdue. You must pay the overdue fees and charges${pi.enabled ? ' and interest' : ''} immediately.</strong></div>
  <table><thead><tr><th>Overdue fees and charges</th><th>Fee notice date</th><th class="n">Amount</th></tr></thead><tbody>${rows}
  ${pi.enabled ? `<tr><td colspan="2">Interest payable at the date of this notice (${h(pi.rate)}% p.a.)</td><td class="n">${fmtMoney(interest)}</td></tr>` : ''}
  <tr class="total"><td colspan="2">Total now payable</td><td class="n">${fmtMoney(principal + interest)}</td></tr></tbody></table>
  ${pi.enabled ? `<p>Interest will continue to accrue at <strong>${fmtMoney(daily)} per day</strong> until the overdue fees and charges are paid.</p>` : ''}
  <p><strong>If the overdue fees and charges${pi.enabled ? ' and interest' : ''} are not paid within 28 days after the date this notice is given (by ${fmtDate(addDays(date, STATUTORY.vcatAfterFinalDays))}), the owners corporation intends to take action under Part 11 of the ${ACT} to recover the amount due, by applying to the Victorian Civil and Administrative Tribunal (VCAT).</strong></p>
  ${payment(oc, `LOT${lot.number}`)}
  ${disputeBlock(oc)}
  <p class="small muted">Issued under section 32 of the ${ACT}, following the approved form (Final Fee Notice).</p>`;
  return page(`Final notice — Lot ${lot.number}`, body, oc);
}

// ------------------------------------------------------------ meeting notice (s 72 / s 76)

export function meetingNotice(oc, meetingId) {
  const m = oc.meetings.find((x) => x.id === meetingId);
  const motions = oc.motions.filter((x) => x.meetingId === m.id && x.status !== 'withdrawn');
  const fy = currentFy(oc, m.date);
  const prev = lastAgm(oc);
  const budget = budgetFor(oc, fy.label) || oc.budgets.slice(-1)[0];
  const ins = ['building', 'public_liability'].map((k) => currentInsurance(oc, k, m.date)).filter(Boolean);
  const th = thresholds(oc);
  const special = motions.filter((x) => x.type !== 'ordinary');
  const body = `${letterhead(oc, `Notice of ${m.type === 'AGM' ? 'Annual General Meeting' : m.type === 'SGM' ? 'Special General Meeting' : 'Committee Meeting'}`, `Notice date<br><strong>${fmtDate(m.noticeSentAt || todayIso())}</strong>`)}
  <p>Notice is given to each lot owner that a ${m.type === 'AGM' ? 'annual general meeting' : 'general meeting'} of the owners corporation will be held:</p>
  <div class="box"><strong>${fmtDate(m.date)} at ${h(m.time)}</strong><br>${h(m.location)}</div>
  <h2>Agenda</h2><ol>${m.agenda.map((a) => `<li>${h(a.title)}</li>`).join('')}</ol>
  ${special.length ? `<h2>Text of special / unanimous resolutions (s 72(2)(c))</h2>${special.map((x) => `<div class="box"><strong>${x.type === 'special' ? 'Special' : 'Unanimous'} resolution: ${h(x.title)}</strong><p>${h(x.text).replace(/\n/g, '<br>')}</p></div>`).join('')}` : ''}
  ${motions.filter((x) => x.type === 'ordinary').length ? `<h2>Ordinary resolutions</h2>${motions.filter((x) => x.type === 'ordinary').map((x) => `<p><strong>${h(x.title)}.</strong> ${h(x.text)}</p>`).join('')}` : ''}
  <h2>Quorum and voting</h2>
  <p>This owners corporation has ${oc.lots.length} lots. A quorum is ${th.quorumLots} lots (or 50% of lot entitlement) (s 77). Each lot has one vote (s 87). A special resolution needs ${th.specialLots} of ${oc.lots.length} lots in favour (s 96). If there is no quorum the meeting may proceed but resolutions are interim (s 78).</p>
  <p><strong>You have the right to appoint a proxy</strong> to attend and vote on your behalf (s 89C). A proxy form is attached.</p>
  ${m.type === 'AGM' ? `<h2>Documents included with this notice (s 72(2))</h2><ul>
    <li>Financial statements for the last financial year ${budget ? '' : '(to be attached)'}</li>
    <li>Proposed annual budget${budget ? ` — FY ${h(budget.fy)}: ${fmtMoney(budgetTotals(budget).total)} (ex GST)` : ' (to be attached)'}</li>
    <li>Minutes of the previous AGM${prev ? ` held ${fmtDate(prev.date)}` : ' (first AGM — not applicable)'}</li>
    <li>Insurance held: ${ins.length ? ins.map((p) => `${h(p.insurer)} ${h(p.policyNo)} (${p.kind.replace('_', ' ')}, to ${fmtDate(p.to)})`).join('; ') : 'none recorded'}</li></ul>` : ''}
  <h2>Proxy form</h2>
  <div class="box">I/We, ______________________, owner(s) of Lot ____, appoint ______________________ as my/our proxy to vote on my/our behalf at the meeting on ${fmtDate(m.date)} and any adjournment.<br><br>Signed: ______________________ Date: __________</div>
  <div class="sig"><div>Secretary / person convening the meeting</div><div>Date</div></div>`;
  return page(`${m.type} notice ${m.date}`, body, oc);
}

// ------------------------------------------------------------ minutes

export function minutesDoc(oc, meetingId) {
  const m = oc.meetings.find((x) => x.id === meetingId);
  const motions = oc.motions.filter((x) => x.meetingId === m.id);
  const att = (m.attendance || []).map((a) => `<li>${h(lotLabel(oc, a.lotId))} — ${h(ownerNames(lotById(oc, a.lotId)))}${a.mode === 'proxy' ? ` (by proxy: ${h(a.proxyName)})` : ''}</li>`).join('');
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
  <h2>7. Notices, orders, proceedings and interim resolutions</h2>
  <p>${oc.ordersNotices.filter((n) => n.status !== 'closed').map((n) => `${fmtDate(n.date)} — ${h(n.issuer)}: ${h(n.description)}`).join('<br>') || 'No current notices or orders have been served on the owners corporation.'}</p>
  <p>${openMotions.map((m) => `Interim resolution: ${h(m.title)} (effective ${fmtDate(m.effectiveFrom)})`).join('<br>') || 'No interim resolutions are pending.'}</p>
  <p>${oc.disputes.filter((d) => ['vcat', 'cav'].includes(d.stage)).length ? 'The owners corporation is party to a dispute before CAV/VCAT.' : 'The owners corporation is not party to any current VCAT or court proceeding.'}</p>
  <h2>8. Management</h2><p>The owners corporation is self-managed (no manager is appointed). Contact: ${h(oc.profile.contactEmail || 'the secretary')}.</p>
  <h2>Attachments (Regulations 2018)</h2><ul><li>Rules of the owners corporation</li><li>Minutes of the last AGM${lastAgm(oc) ? ` (${fmtDate(lastAgm(oc).date)})` : ''}</li><li>Certificate(s) of currency of insurance</li><li>Statement of advice and information for prospective purchasers and lot owners (approved form)</li><li>Financial statements presented at the last AGM</li></ul>
  <p class="small muted">Fee charged: ${fmtMoney(c.feeCents)} (${h(turn.label)}; statutory maximum ${fmtMoney(feeCapCents(turn.units, oc.settings.feeUnit.value))} at fee unit ${h(oc.settings.feeUnit.value)} for ${h(oc.settings.feeUnit.year)}).</p>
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
