// Transactional email for the OC portal.
//
// Provider: Resend (https://resend.com) over plain fetch —
//   POST https://api.resend.com/emails  Authorization: Bearer <RESEND_API_KEY>
//   { from, to: [..], subject, html, text, attachments: [{ filename, content (base64) }] }
// Cloudflare Email Routing's send_email binding cannot be used: it only delivers
// to addresses pre-verified in the account, so it cannot reach lot owners.
//
// Environment:
//   RESEND_API_KEY   secret — enables sending
//   EMAIL_FROM       e.g. "StrataFlow Portal <notices@strataflow.work>" (domain verified in Resend)
//   EMAIL_OUTBOX     (dev/tests only) an array: messages are pushed here instead of sent

import { OcError } from '../../../../oc-core/src/index.js';

export function emailConfigured(env) {
  return Boolean((env && env.RESEND_API_KEY && env.EMAIL_FROM) || (env && Array.isArray(env.EMAIL_OUTBOX)));
}

const isEmail = (v) => typeof v === 'string' && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);

/** Send one message. Returns { ok, id?, error? } — never throws for delivery failures. */
export async function sendEmail(env, { to, subject, html, text, attachments, idempotencyKey }) {
  const files = (attachments || []).slice(0, 5).map((a) => ({ filename: String(a.filename).replace(/[^\w.\- ]+/g, '_').slice(0, 100), content: a.content }));
  const recipients = (Array.isArray(to) ? to : [to]).filter(isEmail).slice(0, 10);
  if (!recipients.length) return { ok: false, error: 'No valid recipient' };
  const safeSubject = String(subject || '').replace(/[\r\n]+/g, ' ').slice(0, 200);
  if (Array.isArray(env.EMAIL_OUTBOX)) {
    env.EMAIL_OUTBOX.push({ to: recipients, subject: safeSubject, html, text, attachments: files });
    return { ok: true, id: `dev-${env.EMAIL_OUTBOX.length}` };
  }
  if (!emailConfigured(env)) throw new OcError('Email is not set up for this portal yet (RESEND_API_KEY / EMAIL_FROM). Print the notice and send it yourself.', 'email_not_configured', 503);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      // Resend de-duplicates a retried request with the same key for 24 hours.
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', ...(idempotencyKey && { 'Idempotency-Key': String(idempotencyKey).slice(0, 256) }) },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: recipients, subject: safeSubject, html, text, ...(files.length && { attachments: files }) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data?.message || `Email provider error ${res.status}` };
    return { ok: true, id: data.id };
  } catch (err) {
    return { ok: false, error: err.message || 'Network error' };
  }
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** A short branded wrapper for non-statutory messages (invites, reminders). */
export function simpleEmail({ title, paragraphs = [], button, footer }) {
  const body = paragraphs.map((p) => `<p style="margin:0 0 14px">${p}</p>`).join('');
  const btn = button ? `<p style="margin:22px 0"><a href="${esc(button.href)}" style="background:#2563EB;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;display:inline-block">${esc(button.label)}</a></p>` : '';
  const html = `<!doctype html><html><body style="margin:0;background:#F5F6F8;font:15px/1.5 -apple-system,Segoe UI,Inter,Arial,sans-serif;color:#111">
<div style="max-width:560px;margin:0 auto;padding:28px 20px"><div style="background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:28px">
<div style="font-weight:700;margin-bottom:16px">Strata<span style="color:#2563EB">Flow</span> Portal</div>
<h1 style="font-size:20px;margin:0 0 14px">${esc(title)}</h1>${body}${btn}
<p style="color:#6b7280;font-size:12px;margin-top:24px">${footer || 'Sent by StrataFlow Portal, for self-managed owners corporations.'}</p></div></div></body></html>`;
  const text = [title, '', ...paragraphs.map((p) => p.replace(/<[^>]+>/g, '')), button ? `${button.label}: ${button.href}` : ''].join('\n');
  return { html, text };
}

export { esc };
