// GET /api/oc/get?id=<ocId> — the OC document as this member may see it.
import { json } from '../_lib/auth.js';
import { requireMember, viewFor, errorResponse } from '../_lib/oc-store.js';
import { emailConfigured } from '../_lib/email.js';

export const onRequestGet = async ({ request, env }) => {
  try {
    const id = new URL(request.url).searchParams.get('id');
    const m = await requireMember(request, env, id);
    if (m.response) return m.response;
    return json({ oc: viewFor(m.oc, m.member), role: m.member.role, lotId: m.member.lotId, email: m.user.email, userId: m.user.id, emailEnabled: emailConfigured(env) });
  } catch (err) {
    return errorResponse(err);
  }
};
