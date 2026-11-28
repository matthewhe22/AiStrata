// "Ask StrataFlow" — Q&A grounded in the OC Act and this OC's records.
import React, { useState, useRef, useEffect } from 'react';
import { useOc } from './ctx.js';
import { Button, PageHeader, Ref } from './ui.jsx';

const SUGGESTIONS = [
  'When is our AGM due and what must the notice include?',
  'Lot 3 hasn’t paid — what are the steps?',
  'What is our quorum?',
  'Can we change the rules about pets?',
  'What insurance must we have?',
  'A buyer’s conveyancer wants a certificate — what do we do?',
  'What does our tier mean for us?',
  'Who can approve spending on repairs?',
];

export function AssistantPage() {
  const { oc, store } = useOc();
  const [msgs, setMsgs] = useState([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, busy]);

  const ask = async (text) => {
    const question = (text ?? q).trim();
    if (!question || busy) return;
    setQ('');
    const history = msgs.map((m) => ({ role: m.role, text: m.text }));
    setMsgs((m) => [...m, { role: 'user', text: question }]);
    setBusy(true);
    try {
      const r = await store.ask(oc, question, history);
      setMsgs((m) => [...m, { role: 'assistant', text: r.answer, citations: r.citations || [], source: r.source }]);
    } catch (err) {
      setMsgs((m) => [...m, { role: 'assistant', text: `Sorry — ${err.message}`, error: true }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Ask StrataFlow" sub={<>Answers grounded in the Owners Corporations Act 2006 (Vic) and your OC's own records. General information, not legal advice.</>} />
      <div className="chat">
        {msgs.length === 0 && (
          <div className="chips">
            {SUGGESTIONS.map((s) => <button key={s} className="chip" onClick={() => ask(s)}>{s}</button>)}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`msg msg-${m.role}${m.error ? ' msg-err' : ''}`}>
            <div className="pre">{m.text}</div>
            {m.citations?.length > 0 && (
              <details className="cites"><summary>Sections cited ({m.citations.length})</summary>
                <ul>{m.citations.map((c) => <li key={c.ref}><Ref>{c.ref}</Ref> {c.summary}</li>)}</ul>
              </details>
            )}
            {m.role === 'assistant' && m.source && <div className="muted small">{m.source === 'claude' ? 'Answered by Claude using your OC records' : 'Answered by the built-in rules engine'}</div>}
          </div>
        ))}
        {busy && <div className="msg msg-assistant"><span className="spinner" /> Thinking…</div>}
        <div ref={end} />
      </div>
      <form className="chat-in" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <input className="inp" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about AGMs, fees, insurance, repairs, disputes…" aria-label="Your question" />
        <Button kind="primary" type="submit" disabled={busy || !q.trim()}>Ask</Button>
      </form>
    </>
  );
}
