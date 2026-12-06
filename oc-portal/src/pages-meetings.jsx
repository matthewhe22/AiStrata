// Meetings (AGM / SGM), motions, ballots, voting, proxies, minutes.
import React, { useState } from 'react';
import {
  thresholds, tally, quorum, lotLabel, ownerNames, addDays, docs, tierOf, STATUTORY, upcomingMeetings, lastAgm, addMonths, proxyValidAt,
} from '../../oc-core/src/index.js';
import { useOc } from './ctx.js';
import { Button, Card, PageHeader, Badge, D, Empty, FormModal, Field, Input, Select, Textarea, Tabs, Check, Table, openDocument, Ref, confirmDialog } from './ui.jsx';

/** Email via the server; show errors as toasts. */
function useSender() {
  const { send, toast, emailEnabled } = useOc();
  const doSend = async (kind, payload, confirmText) => {
    if (confirmText && !(await confirmDialog(confirmText, { confirmLabel: 'Send', danger: false }))) return;
    try { await send(kind, payload); } catch (e) { toast(e.message, 'err'); }
  };
  return { doSend, emailEnabled };
}

const PURPOSES = [
  ['general', 'General'], ['budget', 'Budget and fees'], ['expenditure', 'Spending / works'], ['levy', 'Special levy'],
  ['interest', 'Interest on overdue fees'], ['officers', 'Office holders / committee'], ['delegation', 'Delegation of OC powers (s 11)'], ['rules', 'Rules'], ['insurance', 'Insurance'], ['legal', 'Legal proceedings / VCAT'],
];

export function MeetingsPage() {
  const { oc, today, role } = useOc();
  const [tab, setTab] = useState('meetings');
  const [modal, setModal] = useState(null);
  const th = thresholds(oc);
  const admin = role === 'admin';
  const meetings = [...oc.meetings].sort((a, b) => (a.date < b.date ? 1 : -1));
  const ballots = [...oc.motions.filter((m) => m.via === 'ballot')].reverse();
  const last = lastAgm(oc);
  const t5 = tierOf(oc) === 5;

  return (
    <>
      <PageHeader title="Meetings & votes"
        sub={<>Quorum {th.quorumLots} of {oc.lots.length} lots <Ref>s 77</Ref> · special resolution {th.specialLots} of {oc.lots.length}{th.specialMeansUnanimous ? ' (unanimous for two lots)' : ''} <Ref>{th.specialMeansUnanimous ? 's 7A(2)' : 's 96'}</Ref> · ballots close ≥ 14 days after notice <Ref>s 85</Ref></>}
        actions={admin && <>
          <Button onClick={() => setModal({ type: 'ballot' })}>New ballot</Button>
          <Button kind="primary" onClick={() => setModal({ type: 'meeting' })}>Schedule meeting</Button>
        </>} />
      {!t5 && <div className="callout">{last ? <>Last AGM <D d={last.date} />. The next must be held by <strong><D d={addMonths(last.date, STATUTORY.agmMaxGapMonths)} /></strong> <Ref>s 69</Ref>.</> : 'No AGM recorded yet — an OC that receives or pays money must hold one each year (s 69).'} {upcomingMeetings(oc, today).length === 0 && 'Nothing is scheduled.'}</div>}
      {t5 && <div className="callout">Two-lot OCs are exempt from formal meeting and ballot procedures <Ref>s 7A</Ref>. Use ballots here to record decisions you both agree on — a “special” decision needs both lots.</div>}
      <Tabs value={tab} onChange={setTab} tabs={[['meetings', `Meetings (${meetings.length})`], ['ballots', `Ballots (${ballots.length})`], ['proxies', `Proxies (${(oc.proxies || []).length})`]]} />

      {tab === 'meetings' && (meetings.length ? meetings.map((m) => <MeetingCard key={m.id} m={m} />) :
        <Empty title="No meetings yet" action={admin && <Button kind="primary" onClick={() => setModal({ type: 'meeting' })}>Schedule the AGM</Button>}>Scheduling an AGM builds the agenda required by s 71 automatically.</Empty>)}
      {tab === 'ballots' && (ballots.length ? ballots.map((mo) => <MotionCard key={mo.id} mo={mo} />) :
        <Empty title="No ballots">A ballot lets owners decide without meeting — ideal for small OCs. Ordinary resolutions need a majority of votes returned and at least a quorum of returns (s 86).</Empty>)}
      {tab === 'proxies' && <ProxiesTab />}

      {modal?.type === 'meeting' && <NewMeeting onClose={() => setModal(null)} />}
      {modal?.type === 'ballot' && <NewMotion via="ballot" onClose={() => setModal(null)} />}
    </>
  );
}

function NewMeeting({ onClose }) {
  const { run, today } = useOc();
  const [f, setF] = useState({ type: 'AGM', date: addDays(today, 21), time: '18:30', location: 'Online (video call)' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <FormModal title="Schedule a meeting" onClose={onClose} submitLabel="Schedule" onSubmit={() => run('createMeeting', f)}>
      <Field label="Type"><Select value={f.type} onChange={s('type')} options={[['AGM', 'Annual general meeting'], ['SGM', 'Special general meeting'], ['Committee', 'Committee meeting']]} /></Field>
      <Field label="Date" hint="Allow at least 14 days' notice (s 72)"><Input type="date" value={f.date} onChange={s('date')} /></Field>
      <Field label="Time"><Input type="time" value={f.time} onChange={s('time')} /></Field>
      <Field label="Location" wide><Input value={f.location} onChange={s('location')} /></Field>
    </FormModal>
  );
}

function NewMotion({ via, meetingId, onClose }) {
  const { run, today } = useOc();
  const [f, setF] = useState({ via, meetingId, type: 'ordinary', title: '', text: '', category: 'general', noticeDate: today, closingDate: addDays(today, 14), urgent: false, amount: '', rate: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const presets = [
    ['Approve budget and fees', 'budget', 'ordinary', 'That the owners corporation approves the attached budget for the financial year and fixes annual fees in proportion to lot liability.'],
    ['Approve repair expenditure', 'expenditure', 'ordinary', 'That the owners corporation approves expenditure of $____ with ____ for ____, funded from the ____ fund.'],
    ['Delegate notices and bank account', 'delegation', 'ordinary', 'That, under section 11 of the Owners Corporations Act 2006, the owners corporation delegates to the secretary, ____ (Lot __), the power to give fee notices and other notices on behalf of the owners corporation, and authorises ____ (Lot __) and ____ (Lot __) as signatories to operate the owners corporation bank account, any payment requiring two signatories; this delegation continues until revoked by the owners corporation.'],
    ['Elect chairperson and secretary', 'officers', 'ordinary', 'That ____ (Lot __) is elected chairperson and ____ (Lot __) is elected secretary of the owners corporation.'],
    ['Adopt interest on overdue fees', 'interest', 'ordinary', 'That, under section 29, interest at ___% per annum (not exceeding the Penalty Interest Rates Act rate) is payable on fees that remain unpaid after the due date.'],
    ['Special levy', 'levy', 'ordinary', 'That a special levy of $____ is raised under section 24 for ____, payable by ____, in proportion to lot liability.'],
    ['Make or change rules', 'rules', 'special', 'That the owners corporation makes the rules in the attached schedule, to be recorded with Land Use Victoria under section 142.'],
    ['Apply to VCAT to recover fees', 'legal', 'ordinary', 'That the owners corporation applies to VCAT under Part 11 to recover overdue fees of $____ owed by Lot __ (ordinary resolution if no more than twice the annual fees, otherwise special — s 18).'],
  ];
  return (
    <FormModal title={via === 'ballot' ? 'New ballot' : 'Add motion'} wide onClose={onClose} submitLabel={via === 'ballot' ? 'Open ballot' : 'Add to agenda'} onSubmit={() => run('createMotion', f)}>
      <div className="field-wide chips">{presets.map(([t, cat, type, text]) => <button type="button" key={t} className="chip" onClick={() => setF((x) => ({ ...x, title: t, category: cat, type, text }))}>{t}</button>)}</div>
      <p className="field-wide muted small">Templates contain blanks (____) — fill them in before the motion goes to owners.</p>
      <Field label="Title" wide><Input value={f.title} onChange={s('title')} /></Field>
      <Field label="Resolution text" wide><Textarea value={f.text} onChange={s('text')} rows={4} /></Field>
      <Field label="Type"><Select value={f.type} onChange={s('type')} options={[['ordinary', 'Ordinary (majority)'], ['special', 'Special (75%)'], ['unanimous', 'Unanimous (all lots)']]} /></Field>
      <Field label="What it decides" hint="Used to check the right resolution authorises each action"><Select value={f.category} onChange={s('category')} options={PURPOSES} /></Field>
      {f.category === 'interest' && <Field label="Interest rate (% p.a.)" hint="Max 10%"><Input value={f.rate} onChange={s('rate')} inputMode="decimal" /></Field>}
      {via === 'ballot' && <>
        <Field label="Notice date"><Input type="date" value={f.noticeDate} onChange={s('noticeDate')} /></Field>
        <Field label="Closing date" hint="At least 14 days after notice (s 85)"><Input type="date" value={f.closingDate} onChange={s('closingDate')} /></Field>
        <div className="field-wide"><Check checked={f.urgent} onChange={s('urgent')} label="Urgent matter (shorter closing date allowed)" /></div>
        {f.category === 'interest' && <p className="field-wide form-err">Interest must be authorised at a general meeting (s 29) — a ballot resolution can't be used.</p>}
      </>}
    </FormModal>
  );
}

function VoteRow({ mo, meeting }) {
  const { oc, role, lotId, run, today } = useOc();
  const [evidenceFor, setEvidenceFor] = useState(null);
  const admin = role === 'admin';
  const meetingOpen = meeting && (meeting.status === 'notice_sent' || tierOf(oc) === 5 || meeting.type === 'Committee') && today >= meeting.date;
  const canVote = (lot) => {
    if (mo.status !== 'open') return false;
    if (mo.via === 'meeting') return admin && meetingOpen;
    return lot.id === lotId || admin;
  };
  const cast = (lot, vote) => {
    if (mo.via === 'ballot' && lot.id !== lotId) setEvidenceFor({ lot, vote, evidence: '' });
    else run('castVote', { motionId: mo.id, lotId: lot.id, vote });
  };
  return (
    <div className="votes">
      {mo.via === 'meeting' && mo.status === 'open' && admin && !meetingOpen && <p className="muted small">Votes are recorded at the meeting{meeting ? ` (${meeting.date})` : ''}, after the notice has been sent.</p>}
      {oc.lots.map((lot) => {
        const v = mo.votes.find((x) => x.lotId === lot.id);
        return (
          <div key={lot.id} className="vote">
            <span><strong>{lotLabel(oc, lot.id)}</strong> <span className="muted small">{ownerNames(lot)}</span>{v?.evidence && <span className="muted small"> · {v.evidence}</span>}</span>
            {canVote(lot) ? (
              <span className="seg seg-sm" role="group" aria-label={`Vote for ${lotLabel(oc, lot.id)}`}>
                {['for', 'against', 'abstain'].map((k) => <button key={k} aria-pressed={v?.vote === k} className={v?.vote === k ? 'on' : ''} onClick={() => cast(lot, k)}>{k}</button>)}
              </span>
            ) : <Badge status={v ? (v.vote === 'for' ? 'passed' : v.vote === 'against' ? 'failed' : 'withdrawn') : 'draft'}>{v ? v.vote : 'no vote'}</Badge>}
          </div>
        );
      })}
      {evidenceFor && (
        <FormModal title={`Record ${lotLabel(oc, evidenceFor.lot.id)}'s ballot vote`} submitLabel={`Record “${evidenceFor.vote}”`} onClose={() => setEvidenceFor(null)}
          onSubmit={() => run('castVote', { motionId: mo.id, lotId: evidenceFor.lot.id, vote: evidenceFor.vote, ...(evidenceFor.proxyId ? { proxyId: evidenceFor.proxyId } : { evidence: evidenceFor.evidence }) })}>
          <p className="field-wide">You are entering a vote for another lot. Record the evidence — a signed ballot paper or email from the owner, or a ballot proxy on the register.</p>
          <Field label="Evidence" wide><Input value={evidenceFor.evidence} onChange={(v) => setEvidenceFor((x) => ({ ...x, evidence: v }))} placeholder="Signed ballot paper received 3 Dec" /></Field>
          {(oc.proxies || []).filter((p) => p.lotId === evidenceFor.lot.id && proxyValidAt(p, today, 'ballot')).length > 0 && (
            <Field label="…or vote under a ballot proxy" wide><Select value={evidenceFor.proxyId || ''} onChange={(v) => setEvidenceFor((x) => ({ ...x, proxyId: v }))} options={[['', '— none —'], ...oc.proxies.filter((p) => p.lotId === evidenceFor.lot.id && proxyValidAt(p, today, 'ballot')).map((p) => [p.id, p.proxyName])]} /></Field>
          )}
        </FormModal>
      )}
    </div>
  );
}

function MotionCard({ mo, meeting }) {
  const { oc, role, run, today } = useOc();
  const { doSend, emailEnabled } = useSender();
  const [modal, setModal] = useState(null);
  const preview = mo.status === 'open' && mo.via === 'ballot' ? tally(oc, mo, { today }) : null;
  const allVoted = new Set(mo.votes.map((v) => v.lotId)).size === oc.lots.length;
  const purpose = PURPOSES.find(([k]) => k === mo.category)?.[1] || 'General';
  return (
    <Card title={<>{mo.title} <span className="muted small">· {mo.type} {mo.via === 'ballot' ? 'ballot' : 'motion'} · {purpose}</span></>}
      action={<Badge status={mo.status === 'lapsed' ? 'withdrawn' : mo.status}>{mo.status === 'lapsed' ? 'Lapsed (petition)' : undefined}</Badge>}>
      {mo.text && <p className="pre">{mo.text}</p>}
      {mo.via === 'ballot' && <p className="muted small">Notice <D d={mo.ballot.noticeDate} /> · closes <D d={mo.ballot.closingDate} /></p>}
      <VoteRow mo={mo} meeting={meeting} />
      {preview && <p className="muted small">If counted now: <strong>{preview.result.replace('_', ' ')}</strong> — {preview.rule}</p>}
      {mo.status !== 'open' && mo.rule && <p className="muted small">{mo.rule}{mo.effectiveFrom && !mo.challenged ? ` · takes effect ${mo.effectiveFrom}` : ''}{mo.challenged ? (mo.challenged.outcome === 'confirmed' ? ` · confirmed at the special general meeting ${mo.challenged.decidedAt}` : mo.challenged.outcome === 'not_confirmed' ? ' · not confirmed at the special general meeting — no effect' : ` · referred to a special general meeting: takes effect only if confirmed there, or on ${addDays(mo.challenged.noticeAt, 28)} if the meeting is not held by then (s 78(4))`) : ''}</p>}
      {(mo.usedFor || []).length > 0 && <p className="muted small">Used for: {mo.usedFor.map((u) => u.what).join('; ')}</p>}
      {(mo.warnings || []).map((w) => <p key={w} className="form-err small">{w}</p>)}
      {role === 'admin' && (
        <div className="row wrap">
          {mo.status === 'open' && mo.via === 'ballot' && <Button size="sm" onClick={() => openDocument(docs.ballotDoc(oc, mo.id), 'ballot')}>Ballot paper</Button>}
          {mo.status === 'open' && mo.via === 'ballot' && emailEnabled && <Button size="sm" onClick={() => doSend('ballot', { motionId: mo.id }, 'Email the ballot notice to every owner who agreed to email notices? Owners who did not will need a printed copy.')}>Email ballot</Button>}
          {mo.status === 'open' && mo.via === 'ballot' && (allVoted || today > mo.ballot.closingDate) && <Button size="sm" kind="primary" onClick={() => run('closeBallot', { motionId: mo.id })}>Close & count</Button>}
          {mo.status === 'open' && mo.via === 'meeting' && meeting && ['held', 'minuted'].includes(meeting.status) && mo.votes.length > 0 && <Button size="sm" kind="primary" onClick={() => run('tallyMeetingMotion', { motionId: mo.id })}>Count votes</Button>}
          {mo.status === 'open' && <Button size="sm" onClick={() => run('withdrawMotion', { motionId: mo.id })}>Withdraw</Button>}
          {mo.status === 'interim_special' && <Button size="sm" onClick={() => openDocument(docs.interimSpecialNotice(oc, mo.id), 'interim-special-notice')}>Interim special notice (s 97)</Button>}
          {mo.status === 'interim_special' && emailEnabled && <Button size="sm" onClick={() => doSend('isr', { motionId: mo.id }, 'Email the s 97 notice to every owner who agreed to email notices?')}>Email s 97 notice</Button>}
          {mo.status === 'interim_special' && today < mo.effectiveFrom && <Button size="sm" onClick={() => setModal('petition')}>Record petition</Button>}
          {mo.status === 'interim' && !mo.challenged && today < mo.effectiveFrom && <Button size="sm" onClick={() => setModal('challenge')}>SGM called (s 78)</Button>}
          {mo.status === 'interim' && mo.challenged && !mo.challenged.outcome && today <= addDays(mo.challenged.noticeAt, 28) && <>
            <Button size="sm" kind="primary" onClick={() => run('resolveInterimChallenge', { motionId: mo.id, outcome: 'confirmed' })}>Confirmed at SGM</Button>
            <Button size="sm" onClick={() => run('resolveInterimChallenge', { motionId: mo.id, outcome: 'not_confirmed' })}>Not confirmed</Button>
          </>}
        </div>
      )}
      {modal === 'petition' && <PetitionModal mo={mo} onClose={() => setModal(null)} />}
      {modal === 'challenge' && (
        <FormModal title="Special general meeting called" onClose={() => setModal(null)} submitLabel="Record" onSubmit={() => run('recordInterimChallenge', { motionId: mo.id, noticeAt: today })}>
          <p className="field-wide">Notice of a special general meeting was given within 29 days, so this interim resolution takes effect only if confirmed at that meeting (held within 28 days of the notice) <Ref>s 78(4)</Ref>.</p>
        </FormModal>
      )}
    </Card>
  );
}

function PetitionModal({ mo, onClose }) {
  const { oc, run, today } = useOc();
  const [lots, setLots] = useState([]);
  const share = lots.length / oc.lots.length;
  return (
    <FormModal title="Petition against an interim special resolution" onClose={onClose} submitLabel="Record petition" onSubmit={() => run('recordPetition', { motionId: mo.id, lotIds: lots, receivedAt: today })}>
      <p className="field-wide">If owners holding <strong>more than 25%</strong> of the total votes petition the secretary within 29 days, the resolution does not become a special resolution <Ref>s 97(5)</Ref>.</p>
      <div className="field-wide">{oc.lots.map((l) => <Check key={l.id} checked={lots.includes(l.id)} onChange={(c) => setLots((x) => (c ? [...x, l.id] : x.filter((i) => i !== l.id)))} label={lotLabel(oc, l.id)} />)}</div>
      <p className="field-wide muted">{lots.length} of {oc.lots.length} lots = {Math.round(share * 100)}% — {share > 0.25 ? 'the resolution will lapse' : 'not enough to stop it'}.</p>
    </FormModal>
  );
}

function MeetingCard({ m }) {
  const { oc, role, today } = useOc();
  const { doSend, emailEnabled } = useSender();
  const [modal, setModal] = useState(null);
  const motions = oc.motions.filter((x) => x.meetingId === m.id && x.status !== 'withdrawn');
  const admin = role === 'admin';
  const noticeBy = addDays(m.date, -STATUTORY.agmNoticeDays);
  const formal = m.type !== 'Committee' && tierOf(oc) !== 5;
  return (
    <Card title={<>{m.type === 'AGM' ? 'Annual general meeting' : m.type === 'SGM' ? 'Special general meeting' : 'Committee meeting'} · <D d={m.date} /> {m.time}</>} action={<Badge status={m.status} />}>
      <p className="muted">{m.location}{m.status === 'draft' && formal && <> · notice must be sent by <strong><D d={noticeBy} /></strong> <Ref>s 72</Ref></>}{m.noticeSentAt && <> · notice sent <D d={m.noticeSentAt} /></>}{m.status !== 'draft' && m.status !== 'notice_sent' && <> · quorum {m.quorumMet ? 'met' : <strong>not met — resolutions interim (s 78)</strong>}</>}</p>
      {admin && formal && <MeetingSteps m={m} motions={motions} today={today} />}
      <details open={m.status === 'draft'}>
        <summary>Agenda ({m.agenda.length} items)</summary>
        <ol className="agenda">{m.agenda.map((a) => <li key={a.id}>{a.title}</li>)}</ol>
      </details>
      {motions.map((mo) => <MotionCard key={mo.id} mo={mo} meeting={m} />)}
      {admin && (
        <div className="row wrap">
          {(m.status === 'draft' || m.status === 'notice_sent') && <Button size="sm" onClick={() => setModal('motion')}>+ Motion</Button>}
          <Button size="sm" onClick={() => openDocument(docs.meetingNotice(oc, m.id))}>Notice pack</Button>
          {m.status === 'draft' && emailEnabled && <Button size="sm" kind="primary" onClick={() => doSend('meeting', { meetingId: m.id }, `Email the ${m.type} notice pack to every owner who agreed to email notices, and record today as the notice date? Check the notice pack first. Owners who have not agreed must be sent a printed copy.`)}>Email notice pack</Button>}
          {m.status === 'draft' && <Button size="sm" kind={emailEnabled ? 'secondary' : 'primary'} onClick={() => setModal('notice')}>Record notice sent</Button>}
          {(m.status === 'notice_sent' || (!formal && m.status === 'draft')) && <Button size="sm" kind={m.date <= today ? 'primary' : 'secondary'} onClick={() => setModal('held')} disabled={m.date > today}>{m.date > today ? `Record held (after ${m.date})` : 'Record meeting held'}</Button>}
          {(m.status === 'held' || m.status === 'minuted') && <Button size="sm" kind={m.status === 'held' ? 'primary' : 'secondary'} onClick={() => setModal('minutes')}>{m.status === 'held' ? 'Write minutes' : 'Edit minutes'}</Button>}
          {(m.status === 'held' || m.status === 'minuted') && <Button size="sm" onClick={() => openDocument(docs.minutesDoc(oc, m.id), 'minutes')}>Print minutes</Button>}
          {m.status === 'minuted' && emailEnabled && <Button size="sm" onClick={() => doSend('minutes', { meetingId: m.id }, 'Email the minutes to every owner who agreed to email notices?')}>Email minutes</Button>}
          {m.status === 'draft' && <Button size="sm" onClick={() => setModal('edit')}>Edit</Button>}
          {(m.status === 'held' || m.status === 'minuted') && <Button size="sm" onClick={() => setModal('reopen')}>Correct the record…</Button>}
        </div>
      )}
      {modal === 'motion' && <NewMotion via="meeting" meetingId={m.id} onClose={() => setModal(null)} />}
      {modal === 'notice' && <NoticeSent m={m} onClose={() => setModal(null)} />}
      {modal === 'held' && <HeldModal m={m} onClose={() => setModal(null)} />}
      {modal === 'minutes' && <MinutesModal m={m} onClose={() => setModal(null)} />}
      {modal === 'edit' && <EditMeeting m={m} onClose={() => setModal(null)} />}
      {modal === 'reopen' && <ReopenMeeting m={m} onClose={() => setModal(null)} />}
    </Card>
  );
}

/** Guided order for a general meeting: agenda → notice (14 days) → hold → votes → minutes. */
function MeetingSteps({ m, motions, today }) {
  const noticeBy = addDays(m.date, -STATUTORY.agmNoticeDays);
  const held = m.status === 'held' || m.status === 'minuted';
  const undecided = motions.filter((x) => x.status === 'open').length;
  const steps = [
    { label: 'Agenda & motions', done: m.status !== 'draft' || motions.length > 0, hint: motions.length ? `${motions.length} motion${motions.length === 1 ? '' : 's'}` : 'Add motions — special resolutions must be in the notice' },
    { label: 'Send notice', done: Boolean(m.noticeSentAt), hint: m.noticeSentAt ? `Sent ${m.noticeSentAt}` : `By ${noticeBy}${today > noticeBy ? ' — too late: move the date' : ''}`, late: !m.noticeSentAt && today > noticeBy },
    { label: 'Hold meeting', done: held, hint: held ? `Quorum ${m.quorumMet ? 'met' : 'not met'}` : `On ${m.date}: record who attended` },
    { label: 'Record votes', done: held && !undecided, hint: held && undecided ? `${undecided} motion${undecided === 1 ? '' : 's'} to tally` : 'Votes of lots present' },
    { label: 'Minutes', done: m.status === 'minuted', hint: m.status === 'minuted' ? 'Done — send to owners' : 'Write and distribute' },
  ];
  const current = steps.findIndex((x) => !x.done);
  return (
    <ol className="steps" aria-label="Meeting steps">
      {steps.map((x, i) => (
        <li key={x.label} className={x.done ? 'done' : i === current ? (x.late ? 'now late' : 'now') : ''} aria-current={i === current ? 'step' : undefined}>
          <span className="steps-n">{x.done ? '✓' : i + 1}</span>
          <span><strong>{x.label}</strong><span className="small muted">{x.hint}</span></span>
        </li>
      ))}
    </ol>
  );
}

function ReopenMeeting({ m, onClose }) {
  const { run } = useOc();
  const [reason, setReason] = useState('');
  return (
    <FormModal title="Correct the meeting record" onClose={onClose} submitLabel="Reopen for correction" danger onSubmit={() => run('reopenMeeting', { id: m.id, reason })}>
      <p className="field-wide">This puts the meeting back to “notice sent” so attendance and votes can be entered again. The original record and your reason are kept in the meeting history. It is not allowed once a resolution from this meeting has been relied on — record a new resolution instead.</p>
      <Field label="Why is the record being corrected?" wide><Textarea value={reason} onChange={setReason} rows={3} /></Field>
    </FormModal>
  );
}

function NoticeSent({ m, onClose }) {
  const { run, today } = useOc();
  const [f, setF] = useState({ date: today, method: 'email' });
  return (
    <FormModal title="Record notice sent" onClose={onClose} submitLabel="Record" onSubmit={() => run('sendMeetingNotice', { id: m.id, ...f })}>
      <p className="field-wide">Send the notice pack (print → save as PDF → email each owner at their address for service). For an AGM it includes the agenda, the text of special/unanimous resolutions, the financial statements, the proposed budget, the previous AGM minutes and the right to appoint a proxy <Ref>s 72(2)</Ref>. Check the pack before sending.</p>
      <Field label="Date sent"><Input type="date" value={f.date} onChange={(v) => setF((x) => ({ ...x, date: v }))} /></Field>
      <Field label="Method"><Select value={f.method} onChange={(v) => setF((x) => ({ ...x, method: v }))} options={['email', 'post', 'hand delivery']} /></Field>
    </FormModal>
  );
}

function HeldModal({ m, onClose }) {
  const { oc, run, today } = useOc();
  const [heldDate, setHeldDate] = useState(m.date <= today ? m.date : today);
  const [att, setAtt] = useState(oc.lots.map((l) => ({ lotId: l.id, mode: '', proxyId: '' })));
  const [chair, setChair] = useState(oc.officeHolders.chairpersonLotId || '');
  const present = att.filter((a) => a.mode === 'person' || a.mode === 'proxy').map((a) => a.lotId);
  const q = quorum(oc, present);
  const touched = att.some((a) => a.mode);
  const validProxies = (lotId) => (oc.proxies || []).filter((p) => p.lotId === lotId && proxyValidAt(p, heldDate, 'meeting'));
  return (
    <FormModal title="Record meeting held" wide onClose={onClose} submitLabel="Record & count votes"
      onSubmit={() => run('recordMeetingHeld', { id: m.id, heldDate, attendance: att.filter((a) => a.mode === 'person' || a.mode === 'proxy').map((a) => ({ lotId: a.lotId, mode: a.mode, proxyId: a.proxyId || undefined })), chairLotId: chair || null })}>
      <Field label="Date the meeting was held"><Input type="date" value={heldDate} onChange={setHeldDate} /></Field>
      <Field label="Chair of the meeting"><Select value={chair} onChange={setChair} options={[['', '— select —'], ...oc.lots.map((l) => [l.id, lotLabel(oc, l.id)])]} /></Field>
      <div className="field-wide">
        {att.map((a, i) => {
          const proxies = validProxies(a.lotId);
          return (
            <div key={a.lotId} className="vote">
              <strong>{lotLabel(oc, a.lotId)}</strong>
              <span className="seg seg-sm" role="group">{['person', 'proxy', 'absent'].map((k) => <button type="button" key={k} aria-pressed={a.mode === k} className={a.mode === k ? 'on' : ''} disabled={k === 'proxy' && !proxies.length} title={k === 'proxy' && !proxies.length ? 'No valid proxy on the register for this lot' : ''} onClick={() => setAtt((x) => x.map((y, j) => (j === i ? { ...y, mode: k, proxyId: k === 'proxy' ? proxies[0]?.id || '' : '' } : y)))}>{k}</button>)}</span>
              {a.mode === 'proxy' && <select className="inp inp-sm" value={a.proxyId} onChange={(e) => setAtt((x) => x.map((y, j) => (j === i ? { ...y, proxyId: e.target.value } : y)))}>{proxies.map((p) => <option key={p.id} value={p.id}>{p.proxyName}</option>)}</select>}
            </div>
          );
        })}
        <p className={!touched ? 'muted' : q.met ? 'ok' : 'form-err'}>{!touched ? `Mark who attended. A quorum is ${q.lotsNeeded} of ${oc.lots.length} lots (or 50% of lot entitlement).` : q.met ? `Quorum present (${q.lotsPresent} of ${oc.lots.length} lots).` : `No quorum yet: ${q.lotsPresent} present, ${q.lotsNeeded} needed. The meeting may proceed but every resolution will be interim for 29 days (s 78).`}</p>
        <p className="muted small">Proxies must be on the register (Meetings → Proxies) and delivered before the meeting (s 89C). Only lots present can vote; votes are counted now — ordinary by majority of votes cast (s 89), special needs {thresholds(oc).specialLots} lots (s 96).</p>
      </div>
    </FormModal>
  );
}

function MinutesModal({ m, onClose }) {
  const { oc, run, today } = useOc();
  const motions = oc.motions.filter((x) => x.meetingId === m.id);
  const draft = m.minutes || [
    `Meeting opened at ${m.time}. Present: ${(m.attendance || []).map((a) => lotLabel(oc, a.lotId) + (a.mode === 'proxy' ? ` (proxy ${a.proxyName || ''})` : '')).join(', ') || '—'}.`,
    `Quorum ${m.quorumMet ? 'present' : 'NOT present — resolutions are interim (s 78)'}.`,
    ...m.agenda.map((a, i) => `${i + 1}. ${a.title}: `),
    ...motions.map((x) => `Resolution "${x.title}": ${x.status} (${x.tally ? `${x.tally.for} for, ${x.tally.against} against` : ''}).`),
    'Meeting closed at ____.',
  ].join('\n');
  const [text, setText] = useState(draft);
  const [dist, setDist] = useState(today);
  return (
    <FormModal title="Minutes" wide onClose={onClose} submitLabel="Save minutes" onSubmit={() => run('recordMinutes', { id: m.id, minutes: text, distributedAt: dist })}>
      <Field label="Minutes" wide><Textarea value={text} onChange={setText} rows={14} /></Field>
      <Field label="Sent to all owners on" hint={m.quorumMet === false ? 'Within 14 days, with the s 78(4) notice' : ''}><Input type="date" value={dist} onChange={setDist} /></Field>
    </FormModal>
  );
}

function EditMeeting({ m, onClose }) {
  const { run } = useOc();
  const standard = m.agenda.filter((a) => !a.motionId);
  const [f, setF] = useState({ date: m.date, time: m.time, location: m.location, agenda: standard.map((a) => a.title).join('\n') });
  return (
    <FormModal title="Edit meeting" wide onClose={onClose} onSubmit={() => run('updateMeeting', { id: m.id, date: f.date, time: f.time, location: f.location, agenda: f.agenda.split('\n').filter(Boolean).map((t) => ({ title: t, kind: 'custom' })) })}>
      <Field label="Date"><Input type="date" value={f.date} onChange={(v) => setF((x) => ({ ...x, date: v }))} /></Field>
      <Field label="Time"><Input type="time" value={f.time} onChange={(v) => setF((x) => ({ ...x, time: v }))} /></Field>
      <Field label="Location" wide><Input value={f.location} onChange={(v) => setF((x) => ({ ...x, location: v }))} /></Field>
      <Field label="Agenda items (one per line — motions are kept automatically)" wide><Textarea value={f.agenda} onChange={(v) => setF((x) => ({ ...x, agenda: v }))} rows={10} /></Field>
    </FormModal>
  );
}

function ProxiesTab() {
  const { oc, role, run, today } = useOc();
  const [add, setAdd] = useState(null);
  const admin = role === 'admin';
  const rows = [...(oc.proxies || [])].reverse();
  return (
    <Card title="Proxy register" action={admin && <Button size="sm" onClick={() => setAdd({ lotId: oc.lots[0]?.id, proxyName: '', proxyLotId: '', givenAt: today, deliveredAt: today, meeting: true, ballot: false, family: false, formConfirmed: false, instructions: '' })}>Record a proxy</Button>} pad={false}>
      <div className="card-b muted small">A proxy must be in the prescribed form, name an <strong>individual</strong>, and be delivered to the secretary. It takes effect from the first meeting after delivery and lapses 12 months after it was given (s 89C). With 20 or fewer lots, one person can be proxy for only one other owner (s 89D). An owner in arrears cannot act as a proxy (s 89C(10)).</div>
      <Table rows={rows} empty={<Empty title="No proxies recorded" />} cols={[
        { h: 'Lot', r: (p) => lotLabel(oc, p.lotId) },
        { h: 'Proxy', r: (p) => <>{p.proxyName}{p.proxyLotId && <div className="muted small">owner of {lotLabel(oc, p.proxyLotId)}</div>}</> },
        { h: 'Covers', r: (p) => (p.capacities || []).join(', ') },
        { h: 'Delivered', r: (p) => <D d={p.deliveredAt} /> },
        { h: 'Lapses', r: (p) => <D d={p.expiresAt} /> },
        { h: 'Status', r: (p) => <Badge status={p.revokedAt ? 'withdrawn' : p.expiresAt < today ? 'failed' : 'passed'}>{p.revokedAt ? 'Revoked' : p.expiresAt < today ? 'Lapsed' : 'Current'}</Badge> },
        { h: '', r: (p) => admin && !p.revokedAt && <Button size="sm" onClick={() => run('revokeProxy', { id: p.id })}>Revoke</Button> },
      ]} />
      {add && (
        <FormModal title="Record a proxy" onClose={() => setAdd(null)} submitLabel="Record proxy"
          onSubmit={() => run('registerProxy', { ...add, proxyLotId: add.proxyLotId || null, capacities: [add.meeting && 'meeting', add.ballot && 'ballot'].filter(Boolean) })}>
          <Field label="Given by the owner of"><Select value={add.lotId} onChange={(v) => setAdd((x) => ({ ...x, lotId: v }))} options={oc.lots.map((l) => [l.id, lotLabel(oc, l.id)])} /></Field>
          <Field label="Proxy (an individual's name)"><Input value={add.proxyName} onChange={(v) => setAdd((x) => ({ ...x, proxyName: v }))} /></Field>
          <Field label="If the proxy is a lot owner, which lot?"><Select value={add.proxyLotId} onChange={(v) => setAdd((x) => ({ ...x, proxyLotId: v }))} options={[['', '— not a lot owner —'], ...oc.lots.map((l) => [l.id, lotLabel(oc, l.id)])]} /></Field>
          <Field label="Date given"><Input type="date" value={add.givenAt} onChange={(v) => setAdd((x) => ({ ...x, givenAt: v }))} /></Field>
          <Field label="Date delivered to the secretary"><Input type="date" value={add.deliveredAt} onChange={(v) => setAdd((x) => ({ ...x, deliveredAt: v }))} /></Field>
          <div className="field-wide">
            <Check checked={add.meeting} onChange={(v) => setAdd((x) => ({ ...x, meeting: v }))} label="Attend and vote at meetings" />
            <Check checked={add.ballot} onChange={(v) => setAdd((x) => ({ ...x, ballot: v }))} label="Vote in ballots" />
            <Check checked={add.family} onChange={(v) => setAdd((x) => ({ ...x, family: v }))} label="The proxy is a member of the owner's family (s 89D(2))" />
            <Check checked={add.formConfirmed} onChange={(v) => setAdd((x) => ({ ...x, formConfirmed: v }))} label="It is in the prescribed form and signed by the lot owner" />
          </div>
          <Field label="Voting instructions (optional)" wide><Input value={add.instructions} onChange={(v) => setAdd((x) => ({ ...x, instructions: v }))} /></Field>
        </FormModal>
      )}
    </Card>
  );
}
