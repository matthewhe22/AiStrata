// Shared helpers for /api/oc/* handlers.
import { json } from './auth.js';

export async function readJson(request, maxBytes = 1024 * 1024) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > maxBytes) return { error: json({ error: 'Request too large' }, 413) };
  try {
    return { body: await request.json() };
  } catch {
    return { error: json({ error: 'Invalid JSON body' }, 400) };
  }
}

export const methodNotAllowed = () => json({ error: 'Method Not Allowed' }, 405);
