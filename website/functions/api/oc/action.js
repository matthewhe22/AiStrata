// POST /api/oc/action { ocId, version, type, payload } — apply one domain command.
// Validation, permissions and the audit trail live in oc-core's applyCommand.
import { json } from '../_lib/auth.js';
import { requireMember, runAction, viewFor, errorResponse, rateLimit } from '../_lib/oc-store.js';
import { readJson, methodNotAllowed } from '../_lib/oc-http.js';

export const onRequestPost = async ({ request, env }) => {
  try {
    const { body, error } = await readJson(request);
    if (error) return error;
    const { ocId, version, type, payload } = body || {};
    const m = await requireMember(request, env, ocId);
    if (m.response) return m.response;
    const limited = await rateLimit(env, `act:${m.user.id}`, m.member.role === 'admin' ? 120 : 30, 60, { cheap: true });
    if (limited) return limited;
    const out = await runAction(env, m, { type, payload, version });
    if (out.conflict) {
      return json({ error: 'Someone else changed this owners corporation. Your screen has been refreshed — please try again.', code: 'conflict', oc: viewFor(out.oc, m.member) }, 409);
    }
    return json({ oc: viewFor(out.oc, m.member), result: out.result });
  } catch (err) {
    return errorResponse(err);
  }
};

export const onRequestGet = () => methodNotAllowed();
