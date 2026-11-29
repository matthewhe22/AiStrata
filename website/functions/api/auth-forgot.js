// POST /api/auth-forgot { email, next? } — email a one-time password reset link.
// Always answers the same way, so it cannot be used to find out who has an account.
import { createHash, randomBytes } from 'node:crypto';
import { emailIndexStore, usersStore, json, badMethod } from './_lib/auth.js';
import { rateLimit } from './_lib/oc-store.js';
import { sendEmail, emailConfigured, simpleEmail } from './_lib/email.js';

export const RESET_TTL_SECONDS = 3600;
export const resetKey = (token) => `pwreset:${createHash('sha256').update(String(token)).digest('hex')}`;
const DONE = { ok: true, message: 'If that email has an account, a reset link is on its way.' };

export const onRequestPost = async ({ request, env }) => {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }
  const email = String(body?.email || '').trim().toLowerCase().slice(0, 200);
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return json({ error: 'Enter your email address' }, 400);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const limited = (await rateLimit(env, `forgot:${email}`, 3, 3600)) || (await rateLimit(env, `forgotip:${ip}`, 10, 3600));
  if (limited) return limited;
  if (!emailConfigured(env)) return json({ error: 'Password reset by email is not available yet. Contact hello@strataflow.work for help.' }, 503);

  const userId = await emailIndexStore(env).get(email);
  const user = userId ? await usersStore(env).get(userId) : null;
  if (!user) return json(DONE);

  const token = randomBytes(32).toString('hex');
  await env.SF_KV.put(resetKey(token), user.id, { expirationTtl: RESET_TTL_SECONDS });
  const next = /^\/(?!\/)[\w\-./#?=&]*$/.test(String(body?.next || '')) ? body.next : '';
  const site = (env.SITE_URL || new URL(request.url).origin).replace(/\/+$/, '');
  const link = `${site}/reset-password.html?token=${token}${next ? `&next=${encodeURIComponent(next)}` : ''}`;
  const mail = simpleEmail({
    title: 'Reset your StrataFlow password',
    paragraphs: ['Someone (hopefully you) asked to reset the password for this email address.', 'The link below works once and expires in 1 hour.'],
    button: { href: link, label: 'Set a new password' },
    footer: 'If you did not ask for this, you can ignore this email — your password has not changed.',
  });
  await sendEmail(env, { to: [email], subject: 'Reset your StrataFlow password', ...mail, idempotencyKey: `reset:${token}` });
  return json(DONE);
};

export const onRequestGet = () => badMethod();
