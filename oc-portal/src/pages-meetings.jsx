// Meetings (AGM / SGM), motions, ballots, voting, minutes.
import React, { useState } from 'react';
import { thresholds, tally, quorum, lotLabel, ownerNames, addDays, docs, tierOf, STATUTORY, upcomingMeetings, lastAgm, addMonths } from '../../oc-core/src/index.js';
import { useOc } from './ctx.js';
import { Button, Card, PageHeader, Badge, D, Empty, FormModal, Field, Input, Select, Textarea, Tabs, openDocument, Ref } from './ui.jsx';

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
        sub={<>Quorum {th.quorumLots} of {oc.lots.length} lots <Ref>s 77</Ref> · special resolution {th.specialLots} of {oc.lots.length} <Ref>s 96</Ref> · ballots close ≥ 14 days after notice <Ref>s 85</Ref></>}
        actions={admin && <>
          <Button onClick={() => setModal({ type: 'ballot' })}>New ballot</Button>
          <Button kind="primary" onClick={() => setModal({ type: 'meeting' })}>Schedule meeting</Button>
        </>} />
      {!t5 && <div className="callout">{last ? <>Last AGM <D d={last.date} />. The next must be held by <strong><D d={addMonths(last.date, STATUTORY.agmMaxGapMonths)} /></strong> <Ref>s 69</Ref>.</> : 'No AGM recorded yet — an OC that receives or pays money must hold one each year (s 69).'} {upcomingMeetings(oc, today).length === 0 && 'Nothing is scheduled.'}</div>}
      {t5 && <div className="callout">Two-lot OCs are exempt from formal meeting and ballot procedures <Ref>s 7A</Ref>. Use ballots here to record decisions you both agree on.</div>}
      <Tabs value={tab} onChange={setTab} tabs={[['meetings', `Meetings (${meetings.length})`], ['ballots', `Ballots (${ballots.length})`]]} />

      {tab === 'meetings' && (meetings.length ? meetings.map((m) => <MeetingCard key={m.id} m={m} />) :
        <Empty title="No meetings yet" action={admin && <Button kind="primary" onClick={() => setModal({ type: 'meeting' })}>Schedule the AGM</Button>}>Scheduling an AGM builds the agenda required by s 71 automatically.</Empty>)}
      {tab === 'ballots' && (ballots.length ? ballots.map((mo) => <MotionCard key={mo.id} mo={mo} />) :
        <Empty title="No ballots">A ballot lets owners decide without meeting — ideal for small OCs. Ordinary resolutions need a majority of votes returned and at least a quorum of returns (s 86).</Empty>)}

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
  const [f, setF] = useState({ via, meetingId, type: 'ordinary', title: '', text: '', category: 'general', noticeDate: today, closingDate: addDays(today, 14), urgent: false, amount: '' });
  const s = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const presets = [
    ['Approve budget and fees', 'budget', 'ordinary', 'That the owners corporation approves the attached budget for the financial year and fixes annual fees in proportion to lot liability.'],
    ['Approve repair expenditure', 'expenditure', 'ordinary', 'That the owners corporation approves expenditure of $____ with ____ for ____, funded from the ____ fund.'],
    ['Elect chairperson and secretary', 'officers', 'ordinary', 'That ____ (Lot __) is elected chairperson and ____ (Lot __) is elected secretary of the owners corporation.'],
    ['Adopt interest on overdue fees', 'other', 'ordinary', 'That, under section 29, interest at __% per annum (not exceeding the Penalty Interest Rates Act rate) is payable on fees overdue by more than 28 days.'],
    ['Special levy', 'expenditure', 'ordinary', 'That a special levy of $____ is raised under section 24 for ____, payable by ____, in proportion to lot liability.'],
    ['Make or change rules', 'rules', 'special', 'That the owners corporation makes the rules in the attached schedule, to be recorded with Land Use Victoria under section 142.'],
    ['Apply to VCAT to recover fees', 'other', 'ordinary', 'That the owners corporation applies to VCAT under Part 11 to recover overdue fees of $____ owed by Lot __.'],
  ];
  return (
    <FormModal title={via === 'ballot' ? 'New ballot' : 'Add motion'} wide onClose={onClose} submitLabel={via === 'ballot' ? 'Open ballot' : 'Add to agenda'} onSubmit={() => run('createMotion', f)}>
      <div className="field-wide chips">{presets.map(([t, cat, type, text]) => <button type="button" key={t} className="chip" onClick={() => setF((x) => ({ ...x, title: t, category: cat, type, text }))}>{t}</button>)}</div>
      <Field label="Title" wide><Input value={f.title} onChange={s('title')} /></Field>
      <Field label="Resolution text" wide><Textarea value={f.text} onChange={s('text')} rows={4} /></Field>
      <Field label="Type"><Select value={f.type} onChange={s('type')} options={[['ordinary', 'Ordinary (majority)'], ['special', 'Special (75%)'], ['unanimous', 'Unanimous (all lots)']]} /></Field>
      {via === 'ballot' && <>
        <Field label="Notice date"><Input type="date" value={f.noticeDate} onChange={s('noticeDate')} /></Field>
        <Field label="Closing date" hint="At least 14 days after notice (s 85)"><Input type="date" value={f.closingDate} onChange={s('closingDate')} /></Field>
        <label className="check"><input type="checkbox" checked={f.urgent} onChange={(e) => s('urgent')(e.target.checked)} /><span>Urgent matter (shorter closing date allowed)</span></label>
      </>}
    </FormModal>
  );
}

function VoteRow({ mo }) {
  const { oc, role, lotId, run } = useOc();
  const canVote = (lot) => role === 'admin' || lot.id === lotId;
  return (
    <div className="votes">
      {oc.lots.map((lot) => {
        const v = mo.votes.find((x) => x.lotId === lot.id);
        return (
          <div key={lot.id} className="vote">
            <span><strong>{lotLabel(oc, lot.id)}</strong> <span className="muted small">{ownerNames(lot)}</span></span>
            {mo.status === 'open' && canVote(lot) ? (
              <span className="seg seg-sm">
                {['for', 'against', 'abstain'].map((k) => <button key={k} className={v?.vote === k ? 'on' : ''} onClick={() => run('castVote', { motionId: mo.id, lotId: lot.id, vote: k })}>{k}</button>)}
              </span>
            ) : <Badge status={v ? (v.vote === 'for' ? 'passed' : v.vote === 'against' ? 'failed' : 'withdrawn') : 'draft'}>{v ? v.vote : 'no vote'}</Badge>}
          </div>
        );
      })}
    </div>
  );
}

function MotionCard({ mo, inMeeting }) {
  const { oc, role, run, today } = useOc();
  const preview = mo.status === 'open' ? tally(oc, mo, { today, present: inMeeting ? undefined : undefined }) : null;
  return (
    <Card title={<>{mo.title} <span className="muted small">· {mo.type} {mo.via === 'ballot' ? 'ballot' : 'motion'}</span></>}
      action={<Badge status={mo.status} />}>
      {mo.text && <p className="pre">{mo.text}</p>}
      {mo.via === 'ballot' && <p className="muted small">Notice <D d={mo.ballot.noticeDate} /> · closes <D d={mo.ballot.closingDate} /></p>}
      <VoteRow mo={mo} />
      {preview && mo.via === 'ballot' && <p className="muted small">If closed now: <strong>{preview.result.replace('_', ' ')}</strong> — {preview.rule}</p>}
      {mo.status !== 'open' && mo.rule && <p className="muted small">{mo.rule}{mo.effectiveFrom ? ` · takes effect ${mo.effectiveFrom}` : ''}</p>}
      {(mo.warnings || []).map((w) => <p key={w} className="form-err small">{w}</p>)}
      {role === 'admin' && mo.status === 'open' && (
        <div className="row">
          {mo.via === 'ballot' && <Button size="sm" onClick={() => openDocument(docs.ballotDoc(oc, mo.id))}>Ballot paper</Button>}
          {mo.via === 'ballot' && <Button size="sm" kind="primary" onClick={() => run('closeBallot', { motionId: mo.id, force: mo.votes.length === oc.lots.length })}>Close & count</Button>}
          <Button size="sm" onClick={() => run('withdrawMotion', { motionId: mo.id })}>Withdraw</Button>
        </div>
      )}
    </Card>
  );
}

function MeetingCard({ m }) {
  const { oc, role, run, today } = useOc();
  const [modal, setModal] = useState(null);
  const motions = oc.motions.filter((x) => x.meetingId === m.id && x.status !== 'withdrawn');
  const admin = role === 'admin';
  const noticeBy = addDays(m.date, -STATUTORY.agmNoticeDays);
  return (
    <Card title={<>{m.type === 'AGM' ? 'Annual general meeting' : m.type === 'SGM' ? 'Special general meeting' : 'Committee meeting'} · <D d={m.date} /> {m.time}</>} action={<Badge status={m.status} />}>
      <p className="muted">{m.location}{m.status === 'draft' && m.type !== 'Committee' && <> · notice must be sent by <strong><D d={noticeBy} /></strong> <Ref>s 72</Ref></>}{m.noticeSentAt && <> · notice sent <D d={m.noticeSentAt} /></>}{m.status !== 'draft' && m.status !== 'notice_sent' && <> · quorum {m.quorumMet ? 'met' : <strong>not met — resolutions interim (s 78)</strong>}</>}</p>
      <details open={m.status === 'draft'}>
        <summary>Agenda ({m.agenda.length} items)</summary>
        <ol className="agenda">{m.agenda.map((a) => <li key={a.id}>{a.title}</li>)}</ol>
      </details>
      {motions.map((mo) => <MotionCard key={mo.id} mo={mo} inMeeting />)}
      {admin && (
        <div className="row wrap">
          {(m.status === 'draft' || m.status === 'notice_sent') && <Button size="sm" onClick={() => setModal('motion')}>+ Motion</Button>}
          <Button size="sm" onClick={() => openDocument(docs.meetingNotice(oc, m.id))}>Notice pack</Button>
          {m.status === 'draft' && <Button size="sm" kind="primary" onClick={() => setModal('notice')}>Record notice sent</Button>}
          {(m.status === 'notice_sent' || m.status === 'draft') && m.date <= addDays(today, 1) && <Button size="sm" kind="primary" onClick={() => setModal('held')}>Record meeting held</Button>}
          {(m.status === 'notice_sent' || m.status === 'draft') && m.date > addDays(today, 1) && <Button size="sm" onClick={() => setModal('held')}>Record held (early)</Button>}
          {(m.status === 'held' || m.status === 'minuted') && <Button size="sm" kind={m.status === 'held' ? 'primary' : 'secondary'} onClick={() => setModal('minutes')}>{m.status === 'held' ? 'Write minutes' : 'Edit minutes'}</Button>}
          {(m.status === 'held' || m.status === 'minuted') && <Button size="sm" onClick={() => openDocument(docs.minutesDoc(oc, m.id))}>Print minutes</Button>}
          {m.status === 'draft' && <Button size="sm" onClick={() => setModal('edit')}>Edit</Button>}
        </div>
      )}
      {modal === 'motion' && <NewMotion via="meeting" meetingId={m.id} onClose={() => setModal(null)} />}
      {modal === 'notice' && <NoticeSent m={m} onClose={() => setModal(null)} />}
      {modal === 'held' && <HeldModal m={m} onClose={() => setModal(null)} />}
      {modal === 'minutes' && <MinutesModal m={m} onClose={() => setModal(null)} />}
      {modal === 'edit' && <EditMeeting m={m} onClose={() => setModal(null)} />}
    </Card>
  );
}

function NoticeSent({ m, onClose }) {
  const { run, today } = useOc();
  const [f, setF] = useState({ date: today, method: 'email' });
  return (
    <FormModal title="Record notice sent" onClose={onClose} submitLabel="Record" onSubmit={() => run('sendMeetingNotice', { id: m.id, ...f })}>
      <p className="field-wide">Send the notice pack (print → save as PDF → email each owner at their address for service). It must include the agenda, the text of special/unanimous resolutions, the financial statements, the proposed budget, the right to appoint a proxy and the previous AGM minutes <Ref>s 72(2)</Ref>.</p>
      <Field label="Date sent"><Input type="date" value={f.date} onChange={(v) => setF((x) => ({ ...x, date: v }))} /></Field>
      <Field label="Method"><Select value={f.method} onChange={(v) => setF((x) => ({ ...x, method: v }))} options={['email', 'post', 'hand delivery']} /></Field>
    </FormModal>
  );
}

function HeldModal({ m, onClose }) {
  const { oc, run } = useOc();
  const [att, setAtt] = useState(oc.lots.map((l) => ({ lotId: l.id, mode: 'absent', proxyName: '' })));
  const [chair, setChair] = useState(oc.officeHolders.chairpersonLotId || '');
  const q = quorum(oc, att.filter((a) => a.mode !== 'absent').map((a) => a.lotId));
  return (
    <FormModal title="Record meeting held" wide onClose={onClose} submitLabel="Record & count votes" onSubmit={() => run('recordMeetingHeld', { id: m.id, attendance: att, chairLotId: chair || null })}>
      <div className="field-wide">
        {att.map((a, i) => (
          <div key={a.lotId} className="vote">
            <strong>{lotLabel(oc, a.lotId)}</strong>
            <span className="seg seg-sm">{['person', 'proxy', 'absent'].map((k) => <button type="button" key={k} className={a.mode === k ? 'on' : ''} onClick={() => setAtt((x) => x.map((y, j) => (j === i ? { ...y, mode: k } : y)))}>{k}</button>)}</span>
            {a.mode === 'proxy' && <input className="inp inp-sm" placeholder="Proxy name" value={a.proxyName} onChange={(e) => setAtt((x) => x.map((y, j) => (j === i ? { ...y, proxyName: e.target.value } : y)))} />}
          </div>
        ))}
        <p className={q.met ? 'ok' : 'form-err'}>{q.met ? `Quorum present (${q.lotsPresent} of ${oc.lots.length} lots).` : `No quorum (${q.lotsPresent} of ${q.lotsNeeded} lots needed). The meeting may proceed but every resolution will be interim for 29 days (s 78).`}</p>
        <p className="muted small">Votes recorded on each motion are counted now: ordinary resolutions by majority of votes cast (s 89); special resolutions need {thresholds(oc).specialLots} lots (s 96).</p>
      </div>
      <Field label="Chair of the meeting"><Select value={chair} onChange={setChair} options={[['', '— select —'], ...oc.lots.map((l) => [l.id, lotLabel(oc, l.id)])]} /></Field>
    </FormModal>
  );
}

function MinutesModal({ m, onClose }) {
  const { oc, run, today } = useOc();
  const motions = oc.motions.filter((x) => x.meetingId === m.id);
  const draft = m.minutes || [
    `Meeting opened at ${m.time}. Present: ${(m.attendance || []).map((a) => lotLabel(oc, a.lotId) + (a.mode === 'proxy' ? ` (proxy ${a.proxyName})` : '')).join(', ') || '—'}.`,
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
  const [f, setF] = useState({ date: m.date, time: m.time, location: m.location, agenda: m.agenda.map((a) => a.title).join('\n') });
  return (
    <FormModal title="Edit meeting" wide onClose={onClose} onSubmit={() => run('updateMeeting', { id: m.id, date: f.date, time: f.time, location: f.location, agenda: f.agenda.split('\n').filter(Boolean).map((t, i) => ({ ...(m.agenda[i] || {}), title: t })) })}>
      <Field label="Date"><Input type="date" value={f.date} onChange={(v) => setF((x) => ({ ...x, date: v }))} /></Field>
      <Field label="Time"><Input type="time" value={f.time} onChange={(v) => setF((x) => ({ ...x, time: v }))} /></Field>
      <Field label="Location" wide><Input value={f.location} onChange={(v) => setF((x) => ({ ...x, location: v }))} /></Field>
      <Field label="Agenda (one item per line)" wide><Textarea value={f.agenda} onChange={(v) => setF((x) => ({ ...x, agenda: v }))} rows={10} /></Field>
    </FormModal>
  );
}
