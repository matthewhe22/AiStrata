// POST /api/oc/join { ocId, token } — accept a single-use invite link.
import { requireUser, json } from '../_lib/auth.js';
import { joinOc, errorResponse, rateLimit, viewFor } from '../_lib/oc-store.js';
import { readJson, methodNotAllowed } from '../_lib/oc-http.js';

export const onRequestPost = async ({ request, env }) => {
  try {
    const user = await requireUser(request, env);
    if (!user) return json({ error: 'Not signed in' }, 401);
    const limited = await rateLimit(env, `join:${user.id}`, 10, 3600);
    if (limited) return limited;
    const { body, error } = await readJson(request, 4096);
    if (error) return error;
    const { oc, member, alreadyMember } = await joinOc(env, user, String(body?.ocId || ''), String(body?.token || ''));
    const me = member || oc.members.find((m) => m.userId === user.id);
    return json({ ocId: oc.id, role: me.role, alreadyMember: Boolean(alreadyMember), oc: viewFor(oc, me) });
  } catch (err) {
    return errorResponse(err);
  }
};

export const onRequestGet = () => methodNotAllowed();
