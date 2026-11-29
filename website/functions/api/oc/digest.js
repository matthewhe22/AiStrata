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
import { applyCommand, reminderItems, todayIso, daysBetween, fmtDate, fmtMoney, ownerPaymentReminders, noticeRecipients, lotLabel } from '../../../../oc-core/src/index.js';

function authorised(request, env) {
  const got = request.headers.get('x-cron-secret') || '';
  const want = env.CRON_SECRET || '';
  if (!want || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

/** Payment reminders to lot owners who agreed to email notices (opt-in per OC). */
async function remindOwners(env, oc, { today, site, report }) {
  const due = ownerPaymentReminders(oc, today);
  if (!due.length) return oc;
  const name = oc.profile.name || oc.profile.planNumber || 'your owners corporation';
  const b = oc.profile.bank || {};
  const keys = [];
  let lots = 0;
  for (const r of due) {
    const rec = noticeRecipients(oc, r.lotId);
    if (rec.needsPost || !rec.emails.length) continue;
    const lot = oc.lots.find((l) => l.id === r.lotId);
    const overdue = r.kind === 'overdue';
    const mail = simpleEmail({
      title: overdue ? `${lotLabel(oc, r.lotId)}: fees overdue` : `${lotLabel(oc, r.lotId)}: fees due ${fmtDate(r.due)}`,
      paragraphs: [
        overdue
          ? `Our records show <strong>${esc(fmtMoney(r.cents))}</strong> in fees for ${esc(lotLabel(oc, r.lotId))} was due on ${esc(fmtDate(r.due))} and is still unpaid. If you have already paid, thank you — please ignore this reminder.`
          : `A friendly reminder that <strong>${esc(fmtMoney(r.cents))}</strong> in fees for ${esc(lotLabel(oc, r.lotId))} is due on <strong>${esc(fmtDate(r.due))}</strong>.`,
        b.account ? `Pay to <strong>${esc(b.name || name)}</strong>, BSB ${esc(b.bsb)}, account ${esc(b.account)}, reference <strong>LOT${esc(lot?.number || '')}</strong>.` : 'See the portal for payment details.',
        overdue ? 'If you are having trouble paying, contact the owners corporation about a payment plan.' : '',
      ].filter(Boolean),
      button: { href: `${site}/oc/#/levies`, label: 'See my fees' },
      footer: `This is a courtesy reminder from ${esc(name)}, not a fee notice. You receive it because you agreed to receive notices by email.`,
    });
    const out = await sendEmail(env, { to: rec.emails, subject: `${overdue ? 'Overdue fees' : 'Fees due soon'} — ${lotLabel(oc, r.lotId)}, ${name}`, ...mail, idempotencyKey: `${oc.id}:${r.keys.join(',')}` });
    if (out.ok) { keys.push(...r.keys); lots += 1; }
  }
  if (!keys.length) return oc;
  const next = applyCommand(oc, { type: 'recordOwnerReminders', payload: { keys, lots } }, { actor: { userId: 'system' }, role: 'admin', today }).oc;
  if (await saveOcIfUnchanged(env, next, oc.version)) { report.ownerReminders = (report.ownerReminders || 0) + lots; return next; }
  return (await getOc(env, oc.id)) || oc;
}

export async function runDigest(env, { today = todayIso(), site = env.SITE_URL || 'https://strataflow.work' } = {}) {
  const report = { checked: 0, emailed: 0, skipped: 0 };
  let cursor;
  do {
    const page = await env.SF_KV.list({ prefix: 'oc:', cursor });
    for (const { name: key } of page.keys) {
      report.checked += 1;
      let oc = await getOc(env, key.slice(3));
      if (!oc) { report.skipped += 1; continue; }
      oc = await remindOwners(env, oc, { today, site, report });
      if (oc.settings.remindersEnabled === false) { report.skipped += 1; continue; }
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
