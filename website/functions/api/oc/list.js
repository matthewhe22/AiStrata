// GET /api/oc/list — the signed-in user's owners corporations (claims pending invites).
import { requireUser, json, publicUser } from '../_lib/auth.js';
import { listForUser, errorResponse } from '../_lib/oc-store.js';

export const onRequestGet = async ({ request, env }) => {
  try {
    const user = await requireUser(request, env);
    if (!user) return json({ error: 'Not signed in' }, 401);
    return json({ user: publicUser(user), ocs: await listForUser(env, user) });
  } catch (err) {
    return errorResponse(err);
  }
};
