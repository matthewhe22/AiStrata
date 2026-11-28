// POST /api/oc/create — set up a new self-managed OC; the creator becomes its administrator.
import { requireUser, json } from '../_lib/auth.js';
import { createOc, errorResponse } from '../_lib/oc-store.js';
import { readJson, methodNotAllowed } from '../_lib/oc-http.js';

export const onRequestPost = async ({ request, env }) => {
  try {
    const user = await requireUser(request, env);
    if (!user) return json({ error: 'Not signed in' }, 401);
    const { body, error } = await readJson(request);
    if (error) return error;
    const oc = await createOc(env, user, body || {});
    return json({ oc, role: 'admin', lotId: oc.members[0].lotId });
  } catch (err) {
    return errorResponse(err);
  }
};

export const onRequestGet = () => methodNotAllowed();
