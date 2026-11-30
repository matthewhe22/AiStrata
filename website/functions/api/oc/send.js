// POST /api/oc/send — email an invitation or a statutory notice, then record it.
//
//   { ocId, version, kind: 'invite', memberId?, label?, role?, lotId?, email }
//   { ocId, version, kind: 'fee' | 'final', lotId, levyIds }
//   { ocId, version, kind: 'meeting', meetingId }          (AGM/SGM notice pack)
//   { ocId, version, kind: 'ballot', motionId }
//   { ocId, version, kind: 'minutes', meetingId }
//   { ocId, version, kind: 'isr', motionId }               (s 97 interim special notice)
//
// The underlying command (e.g. recordNotice) is validated *before* anything is
// sent, so an email is never sent for a step the Act does not yet allow.
// Notices go only to people who agreed to receive them by email; the response
// lists lots that must be sent a printed copy instead.
import { json } from '../_lib/auth.js';
import { requireMember, viewFor, saveOcIfUnchanged, errorResponse, rateLimit, getOc } from '../_lib/oc-store.js';
import { readJson, methodNotAllowed } from '../_lib/oc-http.js';
import { sendEmail, emailConfigured, simpleEmail, esc } from '../_lib/email.js';
import { htmlToPdf, toBase64 } from '../_lib/pdf.js';
import { applyCommand, docs, noticeRecipients, lotLabel, todayIso, OcError } from '../../../../oc-core/src/index.js';

function siteUrl(env, request) {
  return (env.SITE_URL || new URL(request.url).origin).replace(/\/+$/, '');
}

export const onRequestPost = async ({ request, env }) => {
  try {
    const { body, error } = await readJson(request, 64 * 1024);
    if (error) return error;
    const { ocId, version, kind } = body || {};
    const m = await requireMember(request, env, ocId, { adminOnly: true });
    if (m.response) return m.response;
    if (!emailConfigured(env)) return json({ error: 'Email is not set up for this portal yet. Print the document and send it yourself, then record it as sent.', code: 'email_not_configured' }, 503);
    const limited = await rateLimit(env, `mail:${m.oc.id}`, 80, 3600);
    if (limited) return limited;
    if (version === undefined || Number(version) !== m.oc.version) {
      return json({ error: 'Someone else changed this owners corporation. Your screen has been refreshed — please try again.', code: 'conflict', oc: viewFor(m.oc, m.member) }, 409);
    }

    const today = todayIso();
    const ctx = { actor: { userId: m.user.id }, role: 'admin', lotId: m.member.lotId };
    const applied = []; // commands applied, replayed onto the latest OC if a save races
    const apply = (oc, type, payload) => { const r = applyCommand(oc, { type, payload }, ctx); applied.push([type, payload]); return r; };
    const name = m.oc.profile.name || m.oc.profile.planNumber || 'your owners corporation';
    let next = m.oc;
    let what = kind;
    const messages = []; // { lotId, to: [..], subject, html, text, ref }
    const post = []; // lotIds that need a printed copy
    const allLots = (makeDoc, subject, ref) => {
      for (const lot of next.lots) {
        const r = noticeRecipients(next, lot.id);
        if (r.needsPost) post.push(lot.id);
        else messages.push({ lotId: lot.id, to: r.emails, subject, html: makeDoc(), ref });
      }
    };

    if (kind === 'invite') {
      const email = String(body.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new OcError('Enter the email address to send the invitation to');
      const r = apply(next, 'setMember', body.memberId ? { memberId: body.memberId, role: body.role, lotId: body.lotId, reissue: true } : { label: body.label || email, role: body.role, lotId: body.lotId });
      next = r.oc;
      if (!r.result.inviteToken) throw new OcError('This person has already joined');
      const link = `${siteUrl(env, request)}/oc/?join=${next.id}.${r.result.inviteToken}`;
      const mail = simpleEmail({
        title: `You're invited to ${name}'s owners corporation portal`,
        paragraphs: [
          `Your owners corporation (${esc(next.profile.planNumber || '')}) uses StrataFlow Portal to keep its records, fees, meetings and votes in one place.`,
          'Use the button below to accept. It works once and expires in 14 days. You can sign in or create a free account with any email address.',
        ],
        button: { href: link, label: 'Accept the invitation' },
        footer: 'If you were not expecting this, you can ignore this email.',
      });
      messages.push({ lotId: body.lotId || null, to: [email], subject: `Invitation: ${name} owners corporation portal`, ...mail, ref: r.result.memberId });
      what = 'invitation';
    } else if (kind === 'fee' || kind === 'final') {
      const lot = next.lots.find((l) => l.id === body.lotId);
      if (!lot) throw new OcError('Lot not found', 'not_found', 404);
      const r = noticeRecipients(next, lot.id);
      if (r.needsPost) throw new OcError(`${lotLabel(next, lot.id)} has not agreed to receive notices by email. Print the notice, post it to their address for service, then record it as given.`, 'needs_post');
      next = apply(next, 'recordNotice', { type: kind, levyIds: body.levyIds, date: today, method: 'email' }).oc;
      const html = kind === 'fee' ? docs.feeNotice(next, lot.id, body.levyIds, { date: today }) : docs.finalNotice(next, lot.id, body.levyIds, { date: today });
      messages.push({ lotId: lot.id, to: r.emails, subject: `${kind === 'fee' ? 'Fee notice' : 'Final notice'} — ${lotLabel(next, lot.id)}, ${name}`, html, ref: kind });
      what = `${kind === 'fee' ? 'fee' : 'final'} notice to ${lotLabel(next, lot.id)}`;
    } else if (kind === 'meeting') {
      const mtg = next.meetings.find((x) => x.id === body.meetingId);
      if (!mtg) throw new OcError('Meeting not found', 'not_found', 404);
      next = apply(next, 'sendMeetingNotice', { id: mtg.id, date: today, method: 'email' }).oc;
      allLots(() => docs.meetingNotice(next, mtg.id), `Notice of ${mtg.type === 'AGM' ? 'annual general meeting' : 'meeting'} — ${mtg.date}, ${name}`, mtg.id);
      what = `${mtg.type} notice`;
    } else if (kind === 'ballot') {
      const mo = next.motions.find((x) => x.id === body.motionId && x.via === 'ballot' && x.status === 'open');
      if (!mo) throw new OcError('Open ballot not found', 'not_found', 404);
      allLots(() => docs.ballotDoc(next, mo.id), `Ballot: ${mo.title} — closes ${mo.ballot.closingDate}`, mo.id);
      what = 'ballot notice';
    } else if (kind === 'minutes') {
      const mtg = next.meetings.find((x) => x.id === body.meetingId && ['held', 'minuted'].includes(x.status));
      if (!mtg) throw new OcError('Record the meeting as held first', 'not_found', 404);
      allLots(() => docs.minutesDoc(next, mtg.id), `Minutes — ${mtg.type} ${mtg.date}, ${name}`, mtg.id);
      what = 'minutes';
    } else if (kind === 'isr') {
      const mo = next.motions.find((x) => x.id === body.motionId && x.status === 'interim_special');
      if (!mo) throw new OcError('Interim special resolution not found', 'not_found', 404);
      allLots(() => docs.interimSpecialNotice(next, mo.id, { date: today }), `Notice of interim special resolution — ${mo.title}`, mo.id);
      next = apply(next, 'completeObligation', { key: `isr-notice-${mo.id}`, title: 'Interim special resolution notice', note: `Emailed ${today}${post.length ? `; ${post.length} lot(s) to post` : ''}` }).oc;
      what = 'interim special resolution notice';
    } else {
      throw new OcError('Unknown email type');
    }

    if (!messages.length) throw new OcError('No one in this group has agreed to receive notices by email — print and post them instead.', 'needs_post');

    // Statutory documents also go as a PDF attachment (printable, and a fixed copy for the owner's records).
    const pdfCache = new Map();
    for (const msg of messages) {
      if (kind === 'invite' || !msg.html) continue;
      if (!pdfCache.has(msg.html)) {
        try { pdfCache.set(msg.html, toBase64(await htmlToPdf(msg.html, { title: msg.subject }))); } catch (err) { console.error('PDF render failed', err); pdfCache.set(msg.html, null); }
      }
      const content = pdfCache.get(msg.html);
      if (content) msg.attachments = [{ filename: `${msg.subject.split(' — ')[0].replace(/[^\w ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'notice'}.pdf`, content }];
    }

    // Send a few at a time (each message carries its own PDF, so the provider's batch API,
    // which has no attachments, cannot be used). Results keep the original order.
    const results = new Array(messages.length);
    let cursor = 0;
    const worker = async () => {
      while (cursor < messages.length) {
        const i = cursor++;
        const msg = messages[i];
        results[i] = await sendEmail(env, { ...msg, idempotencyKey: `${m.oc.id}:${m.oc.version}:${kind}:${msg.ref || ''}:${msg.lotId || ''}:${msg.to.join(',')}` });
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, messages.length) }, worker));
    const entries = [];
    messages.forEach((msg, i) => {
      for (const to of msg.to) entries.push({ kind, lotId: msg.lotId, to, subject: msg.subject, status: results[i].ok ? 'sent' : 'failed', ref: msg.ref });
    });
    for (const lotId of post) entries.push({ kind, lotId, to: '', subject: 'Printed copy to post', status: 'post', ref: '' });
    const sentCount = entries.filter((e) => e.status === 'sent').length;
    if (!sentCount) return json({ error: 'The email could not be sent. Nothing was recorded — please try again or send it yourself.', code: 'send_failed' }, 502);

    next = apply(next, 'recordEmailsSent', { entries, what, private: kind === 'invite' }).oc;
    if (!(await saveOcIfUnchanged(env, next, m.oc.version))) {
      // The emails went out; someone saved in between. Replay the same steps onto the latest
      // version once, so the notice is still recorded (invites carry a token, so not replayed).
      const latest = kind !== 'invite' ? await getOc(env, m.oc.id) : null;
      if (latest) {
        try {
          let again = latest;
          for (const [type, payload] of applied) again = applyCommand(again, { type, payload }, ctx).oc;
          if (await saveOcIfUnchanged(env, again, latest.version)) {
            return json({ oc: viewFor(again, m.member), result: { summary: `Emailed ${what}`, sent: sentCount, failed: entries.filter((e) => e.status === 'failed').length, postLots: post.map((id) => lotLabel(again, id)) } });
          }
        } catch (err) { console.error('Replay after conflict failed', err); }
      }
      return json({ error: 'The email was sent, but someone else changed the OC at the same moment, so it was not recorded. Record it manually.', code: 'conflict' }, 409);
    }
    return json({
      oc: viewFor(next, m.member),
      result: { summary: `Emailed ${what}`, sent: sentCount, failed: entries.filter((e) => e.status === 'failed').length, postLots: post.map((id) => lotLabel(next, id)) },
    });
  } catch (err) {
    return errorResponse(err);
  }
};

export const onRequestGet = () => methodNotAllowed();
