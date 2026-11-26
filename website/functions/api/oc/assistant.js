// POST /api/oc/assistant { ocId, question, history? } — "Ask AiStrata".
//
// With ANTHROPIC_API_KEY set (Pages project secret), answers come from Claude,
// grounded in the OC Act section summaries and a data-minimised snapshot of
// this OC (no emails, phones or bank details leave the portal). Without a key,
// or if the API call fails, the deterministic rules engine answers instead, so
// the feature never breaks and never guesses.

import { json } from '../_lib/auth.js';
import { requireMember, errorResponse } from '../_lib/oc-store.js';
import { readJson, methodNotAllowed } from '../_lib/oc-http.js';
import { buildAssistantContext, answerOffline, todayIso } from '../../../../oc-core/src/index.js';

const MODEL = 'claude-opus-5-5';

async function askClaude(env, oc, question, history) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const { system, snapshot } = buildAssistantContext(oc, todayIso());

  const prior = (Array.isArray(history) ? history : []).slice(-6)
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
    .map((m) => ({ role: m.role, content: m.text.slice(0, 4000) }));
  // The API requires the conversation to start with a user turn.
  while (prior.length && prior[0].role !== 'user') prior.shift();

  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium' },
    // Static instructions + law digest first, cached; the per-OC snapshot goes in the user turn.
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages: [
      ...prior,
      {
        role: 'user',
        content: `<oc_snapshot>\n${JSON.stringify(snapshot)}\n</oc_snapshot>\n\n<user_question>\n${question.slice(0, 4000)}\n</user_question>`,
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

    if (env.ANTHROPIC_API_KEY) {
      try {
        const text = await askClaude(env, m.oc, String(question), history);
        if (text) return json({ answer: text, citations: [], source: 'claude' });
      } catch (err) {
        console.error('assistant: Claude call failed, falling back to rules', err && err.status, err && err.message);
      }
    }
    return json(answerOffline(m.oc, String(question), todayIso()));
  } catch (err) {
    return errorResponse(err);
  }
};

export const onRequestGet = () => methodNotAllowed();
