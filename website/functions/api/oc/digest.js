// POST /api/oc/digest — reminder emails to OC administrators (run by a cron Worker).
//
// Auth: header `x-cron-secret` must equal env.CRON_SECRET. For each OC with
// reminders on, it emails administrators what is overdue or due within 7 days —
// at most weekly, or immediately when something new becomes overdue. When there
// is nothing to report, nothing is sent ("silence is a state").
import { timingSafeEqual } from 'node:crypto';
import { json, usersStore } from '../_lib/auth.js';
import { getOc, saveOcIfUnchanged, errorResponse } from '../_lib/oc-store.js';
import { sendEmail, emailConfigured, simpleEmail, esc } from '../_lib/email.js';
import { applyCommand, reminderItems, todayIso, daysBetween, fmtDate } from '../../../../oc-core/src/index.js';

function authorised(request, env) {
  const got = request.headers.get('x-cron-secret') || '';
  const want = env.CRON_SECRET || '';
  if (!want || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

export async function runDigest(env, { today = todayIso(), site = env.SITE_URL || 'https://strataflow.work' } = {}) {
  const report = { checked: 0, emailed: 0, skipped: 0 };
  let cursor;
  do {
    const page = await env.SF_KV.list({ prefix: 'oc:', cursor });
    for (const { name: key } of page.keys) {
      report.checked += 1;
      const oc = await getOc(env, key.slice(3));
      if (!oc || oc.settings.remindersEnabled === false) { report.skipped += 1; continue; }
      const items = reminderItems(oc, today);
      const known = new Set(oc.digest?.keys || []);
      const newlyUrgent = items.some((i) => (i.status === 'overdue' || i.status === 'option') && !known.has(i.key));
      const weekly = !oc.digest?.lastSentAt || daysBetween(oc.digest.lastSentAt, today) >= 7;
      if (!items.length || !(newlyUrgent || weekly)) { report.skipped += 1; continue; }
      const admins = oc.members.filter((m) => m.role === 'admin' && m.userId);
      const emails = [];
      for (const a of admins) {
        const u = await usersStore(env).get(a.userId);
        if (u?.email) emails.push(u.email);
      }
      if (!emails.length) { report.skipped += 1; continue; }
      const name = oc.profile.name || oc.profile.planNumber;
      const mail = simpleEmail({
        title: `${name}: ${items.length} thing${items.length === 1 ? '' : 's'} need attention`,
        paragraphs: [
          '<ul style="padding-left:18px;margin:0">' + items.slice(0, 12).map((i) => `<li style="margin:6px 0"><strong>${esc(i.title)}</strong>${i.due ? ` — ${i.status === 'overdue' ? 'was due' : 'due'} ${esc(fmtDate(i.due))}` : ''}${i.ref ? ` <span style="color:#6b7280">(${esc(i.ref)})</span>` : ''}</li>`).join('') + '</ul>',
          'Open the portal to see the details and the next step for each item.',
        ],
        button: { href: `${site}/oc/#/compliance`, label: 'Open the compliance calendar' },
        footer: 'You receive this because you are an administrator of this owners corporation. Turn reminders off in Settings.',
      });
      const out = await sendEmail(env, { to: emails, subject: `Reminder: ${name} — ${items.length} item${items.length === 1 ? '' : 's'} need attention`, ...mail });
      if (!out.ok) { report.skipped += 1; continue; }
      const next = applyCommand(oc, { type: 'recordDigest', payload: { keys: items.map((i) => i.key) } }, { actor: { userId: 'system' }, role: 'admin', today }).oc;
      await saveOcIfUnchanged(env, next, oc.version); // a conflict just means the next run reports again
      report.emailed += 1;
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return report;
}

export const onRequestPost = async ({ request, env }) => {
  try {
    if (!authorised(request, env)) return json({ error: 'Forbidden' }, 403);
    if (!emailConfigured(env)) return json({ error: 'Email is not configured' }, 503);
    return json(await runDigest(env));
  } catch (err) {
    return errorResponse(err);
  }
};
