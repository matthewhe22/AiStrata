// POST /api/oc/assistant { ocId, question, history? } — "Ask StrataFlow".
//
// With ANTHROPIC_API_KEY set (Pages project secret), answers come from Claude,
// grounded in the OC Act section summaries and a data-minimised snapshot of
// this OC (no emails, phones or bank details leave the portal). Without a key,
// or if the API call fails, the deterministic rules engine answers instead, so
// the feature never breaks and never guesses.

import { json } from '../_lib/auth.js';
import { requireMember, errorResponse, rateLimit, viewFor } from '../_lib/oc-store.js';
import { readJson, methodNotAllowed } from '../_lib/oc-http.js';
import { buildAssistantContext, answerOffline, todayIso } from '../../../../oc-core/src/index.js';

const MODEL = 'claude-opus-5-5';

async function askClaude(env, oc, question, history, asker) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const { system, snapshot } = buildAssistantContext(oc, todayIso());
  snapshot.asker = asker; // role and lot of the person asking

  // Earlier turns come from the browser, so they are passed as quoted context
  // inside the user turn — never as the model's own prior messages.
  const transcript = (Array.isArray(history) ? history : []).slice(-6)
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
    .map((m) => `${m.role === 'user' ? 'Owner' : 'Assistant (earlier reply)'}: ${m.text.slice(0, 1500)}`)
    .join('\n\n');

  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 2000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium' },
    // Static instructions + law digest first, cached; the per-OC snapshot goes in the user turn.
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages: [
      {
        role: 'user',
        content: `<oc_snapshot>\n${JSON.stringify(snapshot)}\n</oc_snapshot>\n\n${transcript ? `<earlier_conversation>\n${transcript}\n</earlier_conversation>\n\n` : ''}<user_question>\n${question.slice(0, 2000)}\n</user_question>`,
      },
    ],
  });

  if (response.stop_reason === 'refusal') return null;
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  return text || null;
}

export const onRequestPost = async ({ request, env }) => {
  try {
    const { body, error } = await readJson(request, 64 * 1024);
    if (error) return error;
    const { ocId, question, history } = body || {};
    if (!question || !String(question).trim()) return json({ error: 'Ask a question' }, 400);
    const m = await requireMember(request, env, ocId);
    if (m.response) return m.response;
    const visible = viewFor(m.oc, m.member); // never give the model more than this member may see
    const asker = { role: m.member.role, lot: m.member.lotId ? (m.oc.lots.find((l) => l.id === m.member.lotId)?.number || null) : null };

    if (env.ANTHROPIC_API_KEY) {
      const limited = (await rateLimit(env, `ai:${m.user.id}`, 40, 86400)) || (await rateLimit(env, `aioc:${m.oc.id}`, 150, 86400));
      if (limited) return limited;
      try {
        const text = await askClaude(env, visible, String(question), history, asker);
        if (text) return json({ answer: text, citations: [], source: 'claude' });
      } catch (err) {
        console.error('assistant: Claude call failed, falling back to rules', err && err.status, err && err.message);
      }
    }
    return json(answerOffline(visible, String(question), todayIso()));
  } catch (err) {
    return errorResponse(err);
  }
};

export const onRequestGet = () => methodNotAllowed();
