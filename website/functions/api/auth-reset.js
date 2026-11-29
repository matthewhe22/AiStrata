// POST /api/auth-reset { token, password } — set a new password from a reset link.
// The link works once; every existing session for the account is signed out.
import { usersStore, hashPassword, createSessionCookie, publicUser, json, badMethod } from './_lib/auth.js';
import { rateLimit } from './_lib/oc-store.js';
import { resetKey } from './auth-forgot.js';

export const onRequestPost = async ({ request, env }) => {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }
  const token = String(body?.token || '');
  const password = String(body?.password || '');
  if (!/^[0-9a-f]{64}$/.test(token)) return json({ error: 'This reset link is not valid. Ask for a new one.' }, 400);
  if (password.length < 8 || password.length > 200) return json({ error: 'Choose a password of at least 8 characters' }, 400);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const limited = await rateLimit(env, `reset:${ip}`, 20, 3600);
  if (limited) return limited;

  const key = resetKey(token);
  const userId = await env.SF_KV.get(key);
  const user = userId ? await usersStore(env).get(userId) : null;
  if (!user) return json({ error: 'This reset link has expired or was already used. Ask for a new one.' }, 400);
  await env.SF_KV.delete(key);

  const { salt, hash } = hashPassword(password);
  const updated = { ...user, passwordSalt: salt, passwordHash: hash, passwordChangedAt: new Date(Date.now() - 1).toISOString() };
  await usersStore(env).put(user.id, updated);
  return json({ user: publicUser(updated) }, 200, { 'Set-Cookie': createSessionCookie(user.id, env) });
};

export const onRequestGet = () => badMethod();
