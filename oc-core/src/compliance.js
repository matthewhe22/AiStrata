// The compliance calendar: every obligation a small self-managed OC carries,
// derived from the OC's own data so it can never drift from reality.
//
// Each obligation: { key, title, category, due, status, ref, why, how, route, required }
//   status: overdue | due_soon | upcoming | done | info | not_required
// "Silence is a state": when nothing is due, the list says so rather than
// inventing work.

import { STATUTORY, CERT_FEES, feeCapCents, cite } from './law.js';
import {
  tierOf, reqsOf, totals, currentFy, budgetFor, lastAgm, upcomingMeetings, currentInsurance,
  latestInsurance, lotLabel, delegationsFor,
} from './model.js';
import { levyStatus, outstandingCents, lotCreditCents } from './levies.js';
import { inForce } from './voting.js';
import { proceedingsResolutionType } from './commands.js';
import { reconciliationStatus, budgetOverruns } from './finance.js';
import { addDays, addMonths, addYears, addBusinessDays, daysBetween, todayIso, fmtMoney, financialYear, sum } from './util.js';

const SOON_DAYS = 30;

function statusFor(due, today, done) {
  if (done) return 'done';
  if (!due) return 'upcoming';
  if (due < today) return 'overdue';
  if (daysBetween(today, due) <= SOON_DAYS) return 'due_soon';
  return 'upcoming';
}

export function buildObligations(oc, today = todayIso()) {
  const tier = tierOf(oc);
  const req = reqsOf(oc);
  const out = [];
  const fy = currentFy(oc, today);
  const prevFy = financialYear(addDays(fy.start, -1), oc.settings.fyEnd);
  const completed = (key) => oc.completions?.[key];
  const created = oc.createdAt ? todayIso(new Date(oc.createdAt)) : ''; // Melbourne calendar date the OC was set up
  const push = (o) => {
    // Anything already due when the OC joined the portal is a set-up task: allow 30 days before calling it overdue.
    if (o.due && created && o.due <= created) o = { ...o, due: addDays(created, 30), setup: true, status: o.status === 'overdue' ? undefined : o.status };
    const done = o.done ?? Boolean(completed(o.key));
    out.push({
      required: true,
      ...o,
      status: o.status || (o.required === false && !o.due ? 'info' : statusFor(o.due, today, done)),
      completion: completed(o.key) || null,
      assignedLotId: oc.assignments?.[o.key]?.lotId || null,
    });
  };

  // ---------------------------------------------------------------- setup
  const t = totals(oc);
  const missingOwner = oc.lots.filter((l) => !(l.owners || []).some((o) => o.name && (o.postalAddress || o.email || o.hasEmail)));
  const missingEnt = oc.lots.filter((l) => !(Number(l.entitlement) > 0) || !(Number(l.liability) > 0));
  push({
    key: 'register',
    title: 'Owners corporation register is complete',
    category: 'Records',
    ref: cite('s147', 's148'),
    why: 'The register must record each owner’s name and address, every lot’s entitlement and liability, insurance, contracts and any notices or orders.',
    how: missingOwner.length || missingEnt.length
      ? `Missing: ${[
        missingOwner.length ? `owner name/address for ${missingOwner.map((l) => `Lot ${l.number}`).join(', ')}` : '',
        missingEnt.length ? `entitlement/liability for ${missingEnt.map((l) => `Lot ${l.number}`).join(', ')}` : '',
      ].filter(Boolean).join('; ')}.`
      : `${t.lots} lots, total entitlement ${t.entitlement}, total liability ${t.liability}.`,
    done: oc.lots.length > 0 && !missingOwner.length && !missingEnt.length,
    due: oc.lots.length && (missingOwner.length || missingEnt.length) ? today : null,
    required: req.register === 'required',
    route: 'register',
  });

  const oh = oc.officeHolders;
  push({
    key: 'office-holders',
    title: 'Chairperson elected (and a secretary, recommended)',
    category: 'Governance',
    ref: cite('s98', 's99'),
    why: 'The OC elects a chairperson at a general meeting; lot owners may also elect a secretary, which is strongly recommended without a manager so someone keeps the records and sends notices. A chairperson has no financial authority on their own.',
    how: oh.chairpersonLotId
      ? `Chair: ${lotLabel(oc, oh.chairpersonLotId)}${oh.secretaryLotId ? ` · Secretary: ${lotLabel(oc, oh.secretaryLotId)}` : ' · no secretary recorded'}`
      : 'Elect them at the next general meeting (or by ballot) and record them in Settings → Office holders.',
    done: Boolean(oh.chairpersonLotId),
    due: oh.chairpersonLotId ? null : today,
    required: true,
    route: 'settings',
  });

  push({
    key: 'bank-account',
    title: 'Bank account in the owners corporation’s name',
    category: 'Money',
    ref: cite('s27'),
    why: 'All OC money must be held in an account in the OC’s own name — never in a lot owner’s personal account.',
    how: oc.profile.bank?.account ? `${oc.profile.bank.name || 'Account'} BSB ${oc.profile.bank.bsb} · ${oc.profile.bank.account}` : 'Open an account in the name “Owners Corporation 1 Plan No. PS…” and record it in Settings.',
    done: Boolean(oc.profile.bank?.account),
    due: oc.profile.bank?.account ? null : today,
    required: true,
    route: 'settings',
  });

  // ---------------------------------------------------------------- budget & fees
  const budget = budgetFor(oc, fy.label);
  push({
    key: `budget-${fy.label}`,
    title: `Budget and annual fees approved for FY ${fy.label}`,
    category: 'Money',
    ref: cite('s23', 's71'),
    why: 'Fees can only be levied once the owners corporation has resolved the budget/fees, normally at the AGM.',
    how: budget?.status === 'approved'
      ? `Approved${budget.approvedAt ? ` on ${budget.approvedAt}` : ''}.`
      : budget ? 'Draft budget ready — approve it by resolution (AGM or ballot).' : 'Prepare a draft budget in Money → Budget.',
    done: budget?.status === 'approved',
    due: budget?.status === 'approved' ? null : fy.start,
    route: 'money',
  });

  if (budget?.status === 'approved') {
    const raised = oc.levies.some((l) => l.fy === fy.label && !l.voided);
    push({
      key: `levies-${fy.label}`,
      title: `Fees raised for FY ${fy.label}`,
      category: 'Money',
      ref: cite('s28', 's31'),
      why: 'Each lot owner pays fees in proportion to lot liability; each instalment needs a fee notice giving 28 days to pay.',
      how: raised ? 'Fee run created.' : 'Run the fee run in Levies → Raise fees.',
      done: raised,
      due: raised ? null : fy.start,
      route: 'levies',
    });
  }

  // ---------------------------------------------------------------- fee notices actually given (s 31)
  const live = oc.levies.filter((l) => !l.voided);
  const unsent = live.filter((l) => l.issueDate <= today && outstandingCents(l) > 0 && !(l.notices || []).some((n) => n.type === 'fee'));
  if (unsent.length) {
    push({
      key: `fee-notices-${unsent.map((l) => l.id).sort().join('.').slice(0, 120)}`,
      title: `Send ${unsent.length} fee notice${unsent.length === 1 ? '' : 's'} and record them as given`,
      category: 'Money',
      ref: cite('s31'),
      why: 'Fees fall due 28 days after a fee notice is given. Until a notice is recorded, no interest accrues and the arrears steps (final notice, VCAT) cannot start.',
      how: 'Levies → Fee notice for each lot → send it → record the date given.',
      due: unsent.map((l) => l.issueDate).sort()[0],
      route: 'levies',
    });
  }

  // ---------------------------------------------------------------- arrears ladder (s 31, 32, 163)
  const ladder = new Map(); // lotId -> { final: [...], vcat: [...] }
  for (const levy of live) {
    const st = levyStatus(oc, levy, today);
    const bucket = ladder.get(levy.lotId) || { final: [], vcat: [] };
    if (st.stage === 'overdue' && st.finalNoticeAvailable) bucket.final.push({ levy, st });
    else if (st.stage === 'vcat_eligible' && !levy.recovery) bucket.vcat.push({ levy, st });
    ladder.set(levy.lotId, bucket);
  }
  for (const [lotId, b] of ladder) {
    if (b.final.length) {
      const owing = sum(b.final, (x) => x.st.owingCents);
      const due = b.final.map((x) => addDays(x.st.nextActionDate, -1)).sort()[0];
      push({
        key: `final-notice-${lotId}-${b.final.map((x) => x.levy.id).sort().join('.')}`,
        status: 'option',
        title: `Final notice available — ${lotLabel(oc, lotId)} owes ${fmtMoney(owing)}`,
        category: 'Arrears',
        ref: cite('s32'),
        why: 'Fees unpaid 28 days after the fee notice. A final notice in the approved form is the step required before VCAT recovery.',
        how: 'Contact the owner first; if still unpaid, issue the final notice from Levies.',
        due,
        required: false,
        route: 'levies',
      });
    }
    if (b.vcat.length) {
      push({
        key: `vcat-${lotId}-${b.vcat.map((x) => x.levy.id).sort().join('.')}`,
        status: 'option',
        title: `VCAT recovery available — ${lotLabel(oc, lotId)} owes ${fmtMoney(sum(b.vcat, (x) => x.st.owingCents))}`,
        category: 'Arrears',
        ref: cite('s163', 's30'),
        why: 'The final notice expired unpaid. The OC may now apply to VCAT for an order to pay (consider a payment plan first).',
        how: (() => {
          const owed = sum(b.vcat, (x) => x.st.owingCents + x.st.interestCents);
          const type = proceedingsResolutionType(oc, owed, today);
          return type
            ? `Starting a VCAT proceeding needs ${type === 'ordinary' ? 'an ordinary' : 'a special'} resolution — the claim is ${type === 'ordinary' ? 'no more' : 'more'} than twice the current annual fees (s 18). Record the resolution in Meetings & votes.`
            : 'Agree the decision with the other owner and record it in Meetings & votes.';
        })(),
        due: b.vcat.map((x) => x.st.since).sort()[0],
        required: false,
        route: 'levies',
      });
    }
  }

  // ---------------------------------------------------------------- delegations (s 11)
  if (oc.levies.length || oc.transactions.length) {
    const missing = [['feeNotices', 'giving fee notices'], ['bankAccount', 'operating the bank account']].filter(([k]) => !delegationsFor(oc, k, today).length);
    if (missing.length) {
      push({
        key: `delegation-${missing.map(([k]) => k).join('-')}`,
        title: `Record who is authorised for ${missing.map(([, t]) => t).join(' and ')}`,
        category: 'Governance',
        ref: cite('s11'),
        why: 'Without a manager, the OC acts through people it authorises. A delegation by resolution at a general meeting (recorded in the minutes) or by written instrument shows the secretary or treasurer acts for the OC — useful if a fee notice or payment is ever challenged.',
        how: 'Pass the “Delegate notices and bank account” motion at the next general meeting (or sign a written instrument), then record it in Settings → Delegations.',
        status: 'option',
        noEmail: true,
        required: false,
        route: 'settings',
      });
    }
  }

  // ---------------------------------------------------------------- money controls (good practice)
  if (oc.transactions.length) {
    const rec = reconciliationStatus(oc, today);
    const due = rec.last ? addDays(rec.last.date, 92) : addDays(today, 30);
    push({
      key: `reconcile-${rec.last ? rec.last.date : 'first'}`,
      title: 'Check the cash book against the bank statement',
      category: 'Money',
      ref: cite('s33'),
      why: 'A quarterly bank reconciliation catches missed payments, double entries and unauthorised withdrawals early — the simplest money control for a small OC.',
      how: rec.last ? `Last reconciled to ${rec.last.date}${rec.last.diffCents ? ` (difference ${fmtMoney(rec.last.diffCents)}: ${rec.last.note})` : ' — agreed'}. Money → Cash book → Reconcile with bank.` : 'Money → Cash book → Reconcile with bank: enter the closing balance from the latest statement.',
      due,
      required: false,
      route: 'money',
    });
  }
  for (const o of budgetOverruns(oc, fy)) {
    push({
      key: `overrun-${fy.label}-${o.category}`,
      title: `Spending on ${o.category} is ${fmtMoney(o.overCents)} over budget`,
      category: 'Money',
      ref: cite('s23'),
      why: 'Spending well beyond the approved budget may need an OC decision, and the AGM will ask about it.',
      how: `Budget ${fmtMoney(o.budgetCents)}, spent ${fmtMoney(o.actualCents)} in FY ${fy.label}. Check each payment was approved; if more is needed, put a motion to the OC or a revised budget.`,
      status: 'option',
      required: false,
      route: 'money',
    });
  }

  // ---------------------------------------------------------------- meetings
  if (req.agm === 'required') {
    const last = lastAgm(oc);
    const due = last ? addMonths(last.date, STATUTORY.agmMaxGapMonths) : addMonths(today, 3);
    if (!last && oc.profile.registeredDate && !oc.meetings.some((m) => m.status === 'held' || m.status === 'minuted')) {
      push({
        key: 'first-meeting',
        title: 'First meeting of the owners corporation',
        category: 'Meetings',
        ref: cite('s66', 's67'),
        why: 'The developer (applicant for registration) must convene the first meeting within 6 months of the plan being registered, and hand over the documents listed in s 67 (plan, rules, insurance, contracts, budget, maintenance information).',
        how: `Plan registered ${oc.profile.registeredDate}. If the first meeting has not happened, ask the developer to convene it, or hold a general meeting yourselves; collect the s 67 documents into Documents.`,
        due: addMonths(oc.profile.registeredDate, STATUTORY.firstMeetingMonths),
        route: 'meetings',
      });
    }
    const next = upcomingMeetings(oc, today).find((m) => m.type === 'AGM');
    push({
      key: `agm-${last ? last.date : 'first'}`,
      title: 'Hold the annual general meeting',
      category: 'Meetings',
      ref: cite('s69', 's71'),
      why: 'An OC that receives or pays money must hold an AGM each year, no more than 15 months after the last one.',
      how: next ? `AGM scheduled for ${next.date}.` : `${last ? `Last AGM ${last.date}. ` : ''}Schedule the AGM in Meetings — the portal builds the s 71 agenda for you.`,
      due,
      status: next && next.date <= due ? (daysBetween(today, next.date) <= SOON_DAYS ? 'due_soon' : 'upcoming') : undefined,
      route: 'meetings',
    });
    if (next && next.status === 'draft') {
      const noticeBy = addDays(next.date, -STATUTORY.agmNoticeDays);
      push({
        key: `agm-notice-${next.id}`,
        title: `Send the AGM notice (meeting on ${next.date})`,
        category: 'Meetings',
        ref: cite('s72'),
        why: 'Written notice to every lot owner at least 14 days before, with agenda, financial statements, proposed budget, previous minutes and the right to appoint a proxy.',
        how: 'Open the meeting → Generate notice pack → record the date sent.',
        due: noticeBy,
        route: 'meetings',
      });
    }
  } else {
    push({
      key: 'agm-tier5',
      title: 'Annual meeting (optional for a two-lot OC)',
      category: 'Meetings',
      ref: cite('s7A'),
      why: 'Tier 5 OCs are exempt from AGM and meeting procedures, but a yearly catch-up and written record of decisions avoids disputes.',
      how: 'Record agreed decisions in Meetings & votes.',
      required: false,
      route: 'meetings',
    });
  }

  // Minutes after meetings, interim resolutions
  for (const m of oc.meetings.filter((x) => x.status === 'held')) {
    push({
      key: `minutes-${m.id}`,
      title: `Record and distribute minutes — ${m.type} ${m.date}`,
      category: 'Meetings',
      ref: m.quorumMet === false ? cite('s78', 's81') : cite('s81'),
      why: m.quorumMet === false
        ? 'No quorum: interim resolutions and minutes must reach every owner within 14 days, with a notice of the effect of s 78(4).'
        : 'Minutes of every general meeting must be kept and form part of the next AGM notice.',
      how: 'Open the meeting → Minutes.',
      due: addDays(m.date, m.quorumMet === false ? STATUTORY.interimMinutesDays : 14),
      route: 'meetings',
    });
  }
  for (const mo of oc.motions.filter((x) => x.status === 'interim_special' && x.decidedAt)) {
    push({
      key: `isr-notice-${mo.id}`,
      title: `Send notice of interim special resolution — “${mo.title}”`,
      category: 'Meetings',
      ref: cite('s97'),
      why: 'Within 14 days, every lot owner must receive notice of the interim special resolution (with the minutes if passed at a meeting, or the text if by ballot), stating it becomes a special resolution after 29 days unless owners holding more than 25% of the votes petition the secretary.',
      how: 'Meetings & votes → the resolution → Interim special notice → send it, then mark done.',
      due: addDays(mo.decidedAt, 14),
      route: 'meetings',
    });
  }
  for (const mo of oc.motions.filter((x) => (x.status === 'interim' || x.status === 'interim_special') && x.effectiveFrom > today)) {
    push({
      key: `interim-${mo.id}`,
      title: `Interim resolution takes effect — “${mo.title}”`,
      category: 'Meetings',
      ref: cite(mo.status === 'interim' ? 's78' : 's97'),
      why: mo.status === 'interim'
        ? 'An interim resolution (no quorum) cannot be acted on for 29 days. If notice of a special general meeting is given in that time, it takes effect only if confirmed at that meeting (s 78(4)).'
        : 'An interim special resolution becomes a special resolution after 29 days unless owners with more than 25% of the total votes petition the secretary (s 97(5)).',
      how: `Do not act on it before ${mo.effectiveFrom}.`,
      due: mo.effectiveFrom,
      required: false,
      route: 'meetings',
    });
  }

  // ---------------------------------------------------------------- financial statements
  if (req.financialStatements !== 'exempt') {
    const prevLevied = oc.levies.some((l) => l.fy === prevFy.label && !l.voided) || oc.transactions.some((x) => x.date >= prevFy.start && x.date <= prevFy.end);
    if (prevLevied) {
      const next = upcomingMeetings(oc, today).find((m) => m.type === 'AGM');
      push({
        key: `fs-${prevFy.label}`,
        title: `Prepare financial statements for FY ${prevFy.label}`,
        category: 'Money',
        ref: cite('s34', 's72'),
        why: 'A tier 4 OC that levied fees must prepare annual financial statements and include them with the AGM notice.',
        how: 'Money → Financial statements generates them from the cash book; review, then attach to the AGM notice.',
        due: addDays(next ? next.date : (lastAgm(oc) ? addMonths(lastAgm(oc).date, STATUTORY.agmMaxGapMonths) : addMonths(prevFy.end, 6)), -STATUTORY.agmNoticeDays),
        route: 'money',
      });
    }
  }
  if (oc.settings.auditOptIn) {
    push({
      key: `audit-${prevFy.label}`,
      title: `Independent audit/review of FY ${prevFy.label} accounts`,
      category: 'Money',
      ref: cite('s35'),
      why: 'Your OC opted in to an audit or review. The auditor must be independent of the OC.',
      how: 'Send the cash book export and statements to the auditor; upload the report to Documents.',
      due: addMonths(prevFy.end, 3),
      route: 'documents',
    });
  }

  // ---------------------------------------------------------------- insurance (s 59–65)
  const ins = insuranceRequirements(oc, today);
  for (const [kind, title, ref, why, required] of [
    ['building', 'Building (reinstatement & replacement) insurance', ins.multiLevel ? cite('s59', 's61') : cite('s59'), ins.buildingWhy, ins.building],
    ['public_liability', 'Public liability insurance (min. $20m)', cite('s60'), ins.publicLiabilityWhy, ins.publicLiability],
  ]) {
    // Public liability is often a section of the building (strata) policy rather than a separate policy.
    const bld = kind === 'public_liability' ? currentInsurance(oc, 'building', today) : null;
    const cur = currentInsurance(oc, kind, today) || (bld?.publicLiabilityCents ? { ...bld, kind, sumInsuredCents: bld.publicLiabilityCents } : null);
    const latest = latestInsurance(oc, kind) || cur;
    const renewDue = latest ? latest.to : today;
    const lowPl = kind === 'public_liability' && cur && cur.sumInsuredCents < STATUTORY.publicLiabilityMinCents;
    if (!required && !cur) {
      push({ key: `ins-${kind}-info`, title: `${title} — not compulsory for your OC`, category: 'Insurance', ref, why, how: 'Recorded for information. Check each owner’s own policy covers shared structures.', required: false, route: 'insurance' });
      continue;
    }
    push({
      key: `ins-${kind}-${latest ? latest.to : 'none'}`,
      title: cur ? `Renew ${title.toLowerCase()}` : `${title} is not in place`,
      category: 'Insurance',
      ref,
      why: lowPl ? `${why} Current cover ${fmtMoney(cur.sumInsuredCents)} is below the minimum.` : why,
      how: cur ? `${cur.insurer} policy ${cur.policyNo} expires ${cur.to}.${kind === 'building' && ins.multiLevel && !cur.coversAllLots ? ' Multi-level plan: confirm the policy covers all lots (s 61).' : ''} Get renewal quotes ~${oc.settings.insuranceReminderDays} days before.` : 'Arrange cover (a combined residential strata policy usually covers both) and record it in Insurance.',
      due: cur && !lowPl ? renewDue : today,
      status: cur && !lowPl ? (daysBetween(today, renewDue) <= oc.settings.insuranceReminderDays ? 'due_soon' : 'upcoming') : (required ? 'overdue' : 'upcoming'),
      missing: required && (!cur || lowPl),
      required,
      route: 'insurance',
    });
  }
  if (req.valuation === 'required' && ins.building) {
    const last = [...oc.valuations].sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    push({
      key: `valuation-${last ? last.date : 'none'}`,
      title: 'Building valuation (at least every 5 years)',
      category: 'Insurance',
      ref: cite('s65'),
      why: 'Insurers settle on the sum insured. The Act requires a valuation every 5 years, presented at the next general meeting.',
      how: last ? `Last valuation ${last.date} (${fmtMoney(last.amountCents)}).` : 'Engage a registered valuer and record the report in Insurance → Valuations.',
      due: last ? addYears(last.date, STATUTORY.valuationYears) : today,
      route: 'insurance',
    });
  }

  // ---------------------------------------------------------------- certificates (s 151)
  for (const c of oc.certificates.filter((x) => !x.issuedAt)) {
    const turn = CERT_FEES[c.turnaround] || CERT_FEES.standard;
    push({
      key: `cert-${c.id}`,
      title: `Issue OC certificate for ${lotLabel(oc, c.lotId)} (${c.applicant})`,
      category: 'Certificates',
      ref: cite('s151'),
      why: `Statutory deadline once the application and fee are received. Fee cap for ${turn.label}: ${fmtMoney(feeCapCents(turn.units, oc.settings.feeUnit.value))}.`,
      how: 'Certificates → Generate certificate. Attach rules, last AGM minutes, insurance certificate and statement of advice.',
      due: c.feePaidAt ? addBusinessDays(c.feePaidAt, turn.businessDays) : null,
      status: c.feePaidAt ? undefined : 'upcoming',
      route: 'certificates',
    });
  }

  // ---------------------------------------------------------------- maintenance & disputes
  for (const w of oc.maintenance.filter((x) => x.status !== 'done' && x.status !== 'cancelled')) {
    const age = daysBetween(w.reportedAt, today);
    if (w.priority === 'urgent' || age > 30) {
      push({
        key: `maint-${w.id}`,
        title: `${w.priority === 'urgent' ? 'Urgent repair' : 'Open repair'}: ${w.title}`,
        category: 'Maintenance',
        ref: cite('s46'),
        why: 'The OC must repair and maintain common property. Spending needs an OC decision (or the committee’s, within any delegation).',
        how: `Status: ${w.status}. ${w.quotes?.length ? `${w.quotes.length} quote(s) on file.` : 'Get at least one quote.'}`,
        due: w.priority === 'urgent' ? addDays(w.reportedAt, 2) : addDays(w.reportedAt, 30),
        route: 'repairs',
      });
    }
  }
  const DISPUTE_NEXT = {
    complaint: ['Hold the grievance meeting', 'Under the dispute process in the rules (model rule 7) the parties meet within 28 days to try to resolve it.'],
    meeting: ['Decide whether to act (s 153)', 'The OC decides: take action, apply to VCAT, or take no action. Enforcement only if the grievance process did not resolve it.'],
    decision: ['Give the notice that follows the decision', 'No action → notice with reasons to the complainant (s 154). Act → notice to rectify (s 155).'],
    no_action: ['Close the matter', 'The s 154 notice has been given.'],
    notice_to_rectify: ['Check whether the breach was rectified', 'If not rectified within 28 days, the OC may give a final notice (s 157).'],
    final_notice: ['Decide after the final notice period', 'Apply to VCAT or take no further action, and notify both parties (s 157(2)–(3)).'],
    final_decision: ['Notify the parties of the decision (s 157(3))', 'Tell the person in breach and the complainant what the OC decided.'],
  };
  for (const d of oc.disputes.filter((x) => !['resolved', 'withdrawn', 'vcat', 'cav'].includes(x.stage))) {
    const [title, why] = DISPUTE_NEXT[d.stage] || ['Next step', ''];
    push({
      key: `dispute-${d.id}-${d.stage}`,
      title: `Dispute “${d.subject}”: ${title}`,
      category: 'Disputes',
      ref: cite('s152', 's153', 's155', 's159'),
      why: `${why} Disputes are reported to the next AGM (s 159).`,
      how: 'Disputes → open the matter → Next step.',
      due: d.nextStepDue || null,
      required: tier !== 5,
      route: 'disputes',
    });
  }

  // ---------------------------------------------------------------- approval requests (model rules 4.1–4.3, 5.2)
  for (const a of (oc.approvals || []).filter((x) => x.status === 'pending')) {
    push({
      key: `approval-${a.id}`,
      title: `Decide ${lotLabel(oc, a.lotId)}'s request: ${a.description.slice(0, 60)}${a.description.length > 60 ? '…' : ''}`,
      category: 'Rules',
      ref: 'Model rules 4.3, 5.2',
      why: 'Changes to common property or the outside of a lot need the OC’s written approval. Approval cannot be unreasonably withheld, but reasonable conditions can be set.',
      how: 'Rules → Approval requests → approve (with any conditions) or refuse with reasons. The decision is kept on record.',
      due: addDays(a.requestedAt, 28),
      required: false,
      route: 'rules',
    });
  }

  // ---------------------------------------------------------------- deadlock (evenly split votes)
  const split = oc.motions.filter((m) => m.tally && m.tally.for > 0 && m.tally.for === m.tally.against && m.decidedAt && m.decidedAt >= addDays(today, -365));
  if (split.length || (tier === 5 && oc.lots.length === 2)) {
    push({
      key: 'deadlock-guide',
      title: split.length ? `Split vote on “${split[0].title}” — how to move forward` : 'If the two owners disagree',
      category: 'Decisions',
      ref: cite('s152'),
      why: split.length ? 'The votes were evenly split, so the motion did not pass.' : 'With two lots, any decision that needs both owners can stall if you disagree.',
      how: 'Talk it through and record any agreement in writing (a unanimous ballot works well). If you still can’t agree: use the dispute process in the rules, then free help from the Dispute Settlement Centre of Victoria, and VCAT as the last step (Part 11).',
      required: false,
      route: 'disputes',
    });
  }

  // ---------------------------------------------------------------- owner credits
  for (const lot of oc.lots) {
    const credit = lotCreditCents(oc, lot.id);
    if (credit <= 0) continue;
    const open = oc.levies.filter((l) => l.lotId === lot.id && !l.voided && outstandingCents(l) > 0 && l.issueDate <= today);
    if (!open.length) continue;
    push({
      key: `credit-${lot.id}-${open.map((l) => l.id).sort()[0]}`,
      title: `Apply ${fmtMoney(credit)} credit held for ${lotLabel(oc, lot.id)}`,
      category: 'Money',
      ref: cite('s28'),
      why: 'This lot paid in advance or overpaid, and now has fees due. Applying the credit marks them paid so no notices or interest are wrongly issued.',
      how: 'Levies → the lot card → Apply credit.',
      due: open.map((l) => l.dueDate).sort()[0],
      route: 'levies',
    });
  }

  // ---------------------------------------------------------------- rules (s 138, s 142)
  for (const r of oc.rulesChanges || []) {
    if (r.status === 'passed') {
      push({
        key: `rules-lodge-${r.id}`,
        title: `Lodge the new rules “${r.title}” with Land Use Victoria`,
        category: 'Records',
        ref: cite('s142'),
        why: 'Rules made or amended by special resolution only take effect once the Registrar records them. Lodge a copy of the consolidated rules certified by the secretary.',
        how: 'Rules → Certified copy → lodge it with Land Use Victoria (application to record OC rules) → record the lodgement date.',
        due: addDays(r.passedAt || today, 28),
        route: 'rules',
      });
    } else if (r.status === 'lodged') {
      push({
        key: `rules-record-${r.id}`,
        title: `Waiting for Land Use Victoria to record “${r.title}”`,
        category: 'Records',
        ref: cite('s142'),
        why: 'The change is not in force until it is recorded. Keep applying the current rules until then.',
        how: 'When you receive confirmation, record the date in Rules.',
        required: false,
        route: 'rules',
      });
    }
  }

  // ---------------------------------------------------------------- essential safety measures (Building Regulations 2018 Pt 15)
  const esm = esmStatus(oc, today);
  if (esm.applies) {
    push({
      key: `aesmr-${esm.nextAnniversary}`,
      title: `Annual essential safety measures report due by ${esm.nextAnniversary}`,
      category: 'Safety',
      ref: 'Building Regulations 2018 (Vic) Pt 15',
      why: 'The building owner (the OC, for common property) must maintain essential safety measures and prepare an annual essential safety measures report in the approved form before the anniversary date, and produce records within 24 hours of a request.',
      how: esm.lastReport ? `Last report ${esm.lastReport}.` : 'Ask your fire-safety contractor to prepare the report, then record it in Safety.',
      due: esm.nextAnniversary,
      done: esm.reportDoneForCycle,
      route: 'safety',
    });
    for (const it of esm.overdueItems) {
      push({
        key: `esm-${it.id}-${it.due}`,
        title: `Service ${it.name}`,
        category: 'Safety',
        ref: 'Building Regulations 2018 (Vic) Pt 15',
        why: `Due every ${it.frequencyMonths} month(s)${it.standard ? ` (${it.standard})` : ''}.`,
        how: it.last ? `Last serviced ${it.last}.` : 'No service recorded yet.',
        due: it.due,
        route: 'safety',
      });
    }
  }

  // ---------------------------------------------------------------- optional & information
  push({
    key: 'maintenance-plan',
    title: 'Maintenance plan (optional for your tier)',
    category: 'Maintenance',
    ref: cite('s36', 's40'),
    why: 'Not required for tier 4/5, but a simple 10-year plan and a small maintenance fund smooth big costs like roof or paint jobs.',
    how: oc.settings.maintenancePlanOptIn ? 'Opted in — keep the plan in Documents and fund it via the maintenance fund budget line.' : 'Optional — consider at the next AGM.',
    required: false,
    route: 'repairs',
  });
  push({
    key: 'records',
    title: 'Keep records for 7 years',
    category: 'Records',
    ref: cite('s144', 's145', 's146'),
    why: 'Minutes, financial records, the register, contracts, insurance and correspondence must be kept for at least 7 years (ballot papers and voting records 12 months; proxies 12 months after they lapse) and be available to owners free of charge.',
    how: `${oc.documents.length} document(s) in the vault.`,
    required: false,
    route: 'documents',
  });
  if (oc.profile.gstRegistered) {
    push({
      key: `bas-${fy.label}`,
      title: 'GST: lodge the BAS each quarter',
      category: 'Money',
      ref: 'A New Tax System (GST) Act 1999',
      why: 'GST-registered OCs report GST on fees (G1/G9) and on purchases (G11/G20). Your accountant lodges; the portal prepares the figures.',
      how: 'Money → GST summary for the quarter.',
      required: true,
      due: null,
      route: 'money',
    });
  }

  // Manual tasks
  for (const task of oc.tasks.filter((x) => !x.done)) {
    push({ key: `task-${task.id}`, title: task.title, category: 'Tasks', ref: '', why: task.note || '', how: '', due: task.due || null, required: false, route: 'dashboard', manual: true });
  }

  const order = { overdue: 0, due_soon: 1, option: 2, upcoming: 3, info: 4, done: 5, not_required: 6 };
  return out
    .map((o) => (o.required === false && o.status === 'overdue' && o.category !== 'Arrears' && o.category !== 'Tasks' ? { ...o, status: 'due_soon' } : o))
    .sort((a, b) => order[a.status] - order[b.status] || String(a.due || '9999').localeCompare(String(b.due || '9999')));
}

export function complianceScore(obligations) {
  const req = obligations.filter((o) => o.required && o.status !== 'info');
  if (!req.length) return 100;
  // A required thing that is missing (e.g. no insurance) or a set-up task not yet done is not
  // "on track", even inside the 30-day set-up grace period.
  const ok = req.filter((o) => o.status === 'done' || ((o.status === 'upcoming' || o.status === 'due_soon') && !o.missing && !o.setup)).length;
  const score = Math.round((ok / req.length) * 100);
  // Never show "healthy" while something required is overdue.
  if (req.some((o) => o.status === 'overdue')) return Math.min(score, 79);
  return req.some((o) => o.missing) ? Math.min(score, 89) : score;
}

export function arrearsSummary(oc, today = todayIso()) {
  const live = oc.levies.filter((l) => !l.voided);
  const owing = live.map((l) => ({ levy: l, st: levyStatus(oc, l, today) })).filter((x) => ['overdue', 'final_notice', 'vcat_eligible'].includes(x.st.stage));
  return { count: owing.length, cents: sum(owing, (x) => outstandingCents(x.levy)) };
}

export { tierOf };

/**
 * Which insurance the Act requires of this OC (s 59–63, s 7A):
 *  - tier 5: exempt from s 59–62 (recommended only);
 *  - s 63: no common property + unanimous resolution -> owners insure themselves;
 *  - s 61: multi-level -> OC insures all lots (building + public liability);
 *  - s 61A: multiple single dwellings + unanimous resolution -> owners insure their dwellings
 *    (public liability for common property is still required);
 *  - s 59: buildings the OC is liable to insure; s 60: public liability for common property.
 */
export function insuranceRequirements(oc, today = todayIso()) {
  const p = oc.profile;
  const a = p.insuranceArrangements || {};
  const res = (id) => id && inForce(oc.motions.find((m) => m.id === id), today);
  if (tierOf(oc) === 5) {
    const why = 'Two-lot OCs are exempt from compulsory OC insurance (s 7A), but shared structures and common property should still be insured by someone.';
    return { building: false, publicLiability: false, multiLevel: p.multiLevel, buildingWhy: why, publicLiabilityWhy: why };
  }
  const s63 = !p.hasCommonProperty && res(a.s63ResolutionId);
  const s61A = p.singleDwellings && !p.multiLevel && res(a.s61AResolutionId);
  const building = !s63 && (p.multiLevel || (p.hasCommonPropertyBuildings && !s61A));
  const publicLiability = !s63 && (p.multiLevel || p.hasCommonProperty);
  return {
    building,
    publicLiability,
    multiLevel: p.multiLevel,
    buildingWhy: p.multiLevel
      ? 'A building on the plan is above or below another lot or common property, so the OC must insure all lots on the plan for reinstatement and replacement (s 59, s 61).'
      : s61A ? 'The owners resolved unanimously that each owner insures their own dwelling (s 61A).'
        : s63 ? 'The owners resolved unanimously that each owner arranges their own insurance (s 63).'
          : p.hasCommonPropertyBuildings ? 'The OC must insure all buildings it is liable to insure for reinstatement and replacement (s 59).'
            : 'No buildings on common property are recorded for the OC to insure.',
    publicLiabilityWhy: s63
      ? 'No common property and a unanimous resolution under s 63: owners arrange their own insurance.'
      : 'The OC must hold public liability cover for the common property — at least $20 million under the Regulations (s 60). This applies even where owners insure their own dwellings.',
  };
}

/**
 * Getting-started checklist for a newly set-up OC, in the order things can be done.
 * Each step: { key, title, why, route, done }.
 */
export function setupSteps(oc, today = todayIso()) {
  const fy = currentFy(oc, today);
  const t5 = tierOf(oc) === 5;
  const b = budgetFor(oc, fy.label);
  const ins = insuranceRequirements(oc, today);
  const steps = [
    { key: 'lots', title: 'Check every lot, owner and address for notices', why: 'The register drives fee shares, voting and who gets notices (s 147–148).', route: 'register',
      done: oc.lots.length >= 2 && oc.lots.every((l) => (l.owners || []).some((o) => o.name && (o.postalAddress || o.email || o.hasEmail))) },
    { key: 'officers', title: 'Record your chairperson and secretary', why: 'Someone must run meetings and keep records (s 98, s 99).', route: 'settings', done: Boolean(oc.officeHolders.chairpersonLotId) },
    { key: 'bank', title: 'Record the OC bank account', why: 'Fee notices tell owners where to pay; the account must be in the OC’s name (s 27).', route: 'settings', done: Boolean(oc.profile.bank?.account && oc.profile.bank?.bsb) },
    { key: 'invite', title: 'Invite the other owners to the portal', why: 'Owners can then see records, vote in ballots and report repairs.', route: 'settings', done: oc.members.length >= Math.min(2, oc.lots.length) },
    { key: 'consent', title: 'Ask owners if they agree to receive notices by email', why: 'Notices can be emailed only to owners who agree; others get them by post.', route: 'register',
      // Done once every lot either agreed to email, has no email (post only), or uses an agent.
      done: Boolean(oc.completions?.['setup-consent']) || oc.lots.every((l) => (l.owners || []).some((o) => o.emailNotices || o.hasEmail === false || (o.name && !o.email && !o.hasEmail)) || l.noticeDelivery === 'agent') },
    { key: 'insurance', title: t5 || (!ins.building && !ins.publicLiability) ? 'Note how shared structures are insured' : 'Record the OC’s insurance policy', why: t5 ? 'Two-lot OCs are exempt from compulsory OC insurance, but shared structures should still be insured.' : 'Building and public liability cover are compulsory (s 59, s 60).', route: 'insurance',
      done: oc.insurance.length > 0 || (!ins.building && !ins.publicLiability && Boolean(oc.completions?.['setup-insurance'])) },
    { key: 'opening', title: 'Enter the bank balance you are starting with', why: 'So the cash book and financial statements match the bank.', route: 'money', done: Boolean(oc.settings.openingBalance?.date) || oc.transactions.length > 0 },
    { key: 'budget', title: `Prepare the FY ${fy.label} budget`, why: 'Fees are set from an approved budget (s 23).', route: 'money', done: Boolean(b) },
    { key: 'approve', title: 'Approve the budget by ballot or at a meeting', why: 'Only an OC resolution can fix the fees.', route: 'meetings', done: b?.status === 'approved' },
    { key: 'fees', title: 'Raise the fees and send fee notices', why: 'Each owner gets a fee notice with 28 days to pay (s 31).', route: 'levies', done: oc.levies.some((l) => (l.notices || []).some((n) => n.type === 'fee')) },
  ];
  if (!t5) steps.push({ key: 'agm', title: 'Schedule your next AGM', why: 'No more than 15 months between AGMs (s 69).', route: 'meetings', done: oc.meetings.some((m) => m.type === 'AGM') });
  return steps;
}

/** Reminder digest: what to tell administrators about (overdue + due within 7 days, required items). */
export function reminderItems(oc, today = todayIso()) {
  return buildObligations(oc, today)
    // Good-practice suggestions (noEmail) stay in the calendar but never trigger reminder emails.
    .filter((o) => !o.noEmail && (o.status === 'overdue' || o.status === 'option' || (o.status === 'due_soon' && o.due && daysBetween(today, o.due) <= 7)))
    .map((o) => ({ key: o.key, title: o.title, due: o.due, status: o.status, ref: o.ref }));
}

/** Essential safety measures: applies to buildings other than houses (class 1a) and outbuildings (class 10). */
export function esmStatus(oc, today = todayIso()) {
  const e = oc.esm || {};
  const applies = Boolean(e.buildingClass) && !['1a', '10'].includes(e.buildingClass);
  if (!applies || !e.anniversary) return { applies, items: [], overdueItems: [] };
  const [mm, dd] = e.anniversary.split('-');
  let next = `${today.slice(0, 4)}-${mm}-${dd}`;
  if (next < today) next = `${Number(today.slice(0, 4)) + 1}-${mm}-${dd}`;
  // The report covers the 12 months to the anniversary, so it is prepared in the months just before it.
  const cycleStart = addMonths(next, -3);
  const reports = [...(e.reports || [])].sort((a, b) => (a.at < b.at ? 1 : -1));
  const lastReport = reports[0]?.at || '';
  const items = (e.items || []).map((it) => {
    const last = [...(it.services || [])].sort((a, b) => (a.at < b.at ? 1 : -1))[0]?.at || '';
    const due = last ? addMonths(last, it.frequencyMonths) : today;
    return { ...it, last, due };
  });
  return {
    applies,
    nextAnniversary: next,
    lastReport,
    reportDoneForCycle: Boolean(lastReport && lastReport >= cycleStart),
    items,
    overdueItems: items.filter((it) => it.due <= addDays(today, 30)),
  };
}

/**
 * Insurance health check: the gaps that most often catch small OCs out.
 * Returns [{ ok, label, detail, ref }] — ok: true | false | null (not applicable / unknown).
 */
export function insuranceHealth(oc, today = todayIso()) {
  const tier = tierOf(oc);
  const checks = [];
  const add = (ok, label, detail, ref) => checks.push({ ok, label, detail, ref });
  const ins = insuranceRequirements(oc);
  const building = currentInsurance(oc, 'building', today);
  const pl = currentInsurance(oc, 'public_liability', today);
  const plCents = pl ? pl.sumInsuredCents : (building?.publicLiabilityCents || 0);
  const lotsInsureThemselves = tier === 5 || !ins.building;
  if (ins.building) {
    add(Boolean(building), 'Building insurance in place', building ? `${building.insurer}, to ${building.to}` : 'No current building policy is recorded.', cite('s59'));
    if (building) {
      const nameOk = !building.insuredName || /owners?\s*corp|\boc\b|plan|ps\d/i.test(building.insuredName);
      add(building.insuredName ? nameOk : null, 'Policy is in the owners corporation’s name', building.insuredName ? `Insured: ${building.insuredName}` : 'Add the insured name from the schedule to check it.', cite('s59'));
      const far = daysBetween(today, building.to) > 30;
      add(far, far ? 'Renewal is more than 30 days away' : 'Renews within 30 days — arrange the renewal', `Renews ${building.to}`, cite('s59'));
      if (oc.profile.multiLevel) add(Boolean(building.coversAllLots), 'Covers all lots (multi-level plan)', 'A building above or below another lot or common property must be insured for all lots.', cite('s61'));
    }
  }
  if (ins.publicLiability) {
    add(plCents >= STATUTORY.publicLiabilityMinCents, 'Public liability of at least $20 million', plCents ? `Cover: ${fmtMoney(plCents)}` : 'No public liability cover recorded.', cite('s60'));
  }
  if (tier !== 5 && ins.building) {
    const v = [...oc.valuations].sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    add(Boolean(v && addYears(v.date, STATUTORY.valuationYears) > today), 'Valuation within the last 5 years', v ? `Last valuation ${v.date}` : 'No valuation recorded.', cite('s65'));
  }
  if (lotsInsureThemselves) {
    for (const lot of oc.lots) {
      const op = lot.ownPolicy;
      const current = op && op.to && op.to >= today;
      add(current ? Boolean(op.coversShared) : false, `${lotLabel(oc, lot.id)}: own building policy covers shared parts`,
        !op ? 'No policy recorded for this lot — ask the owner for their insurer and expiry date.' : !current ? `Policy expired ${op.to || ''}.` : op.coversShared ? `${op.insurer}, to ${op.to}` : 'Confirm with the insurer that shared walls, driveways and any common property are covered.',
        tier === 5 ? cite('s7A') : 'Own insurance');
    }
  }
  return checks;
}
