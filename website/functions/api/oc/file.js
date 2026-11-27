// POST /api/oc/file { ocId, name, mime, data(base64), purpose } — store a document file (admins),
//   or a repair photo (owners: images up to 3 MB, purpose 'repair').
// GET  /api/oc/file?ocId=&id= — download it (any member; records are open to owners, s 146).
import { json } from '../_lib/auth.js';
import { requireMember, putFile, getFile, errorResponse, rateLimit, MAX_FILE_BYTES } from '../_lib/oc-store.js';
import { newId } from '../../../../oc-core/src/index.js';
import { readJson } from '../_lib/oc-http.js';

const OWNER_ALLOWED = /^image\/(png|jpeg|webp)$/;
const OWNER_MAX_BYTES = 3 * 1024 * 1024;
const ALLOWED = /^(application\/pdf|image\/(png|jpeg|webp|gif)|text\/plain|text\/csv|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)|application\/msword|application\/vnd\.ms-excel)$/;

export const onRequestPost = async ({ request, env }) => {
  try {
    const { body, error } = await readJson(request, Math.ceil(MAX_FILE_BYTES * 1.4) + 4096);
    if (error) return error;
    const { ocId, name, mime, data } = body || {};
    const m = await requireMember(request, env, ocId);
    if (m.response) return m.response;
    const isAdmin = m.member.role === 'admin';
    if (!isAdmin && body.purpose !== 'repair') return json({ error: 'Only an administrator can upload documents' }, 403);
    const limited = await rateLimit(env, `upload:${m.user.id}`, isAdmin ? 30 : 10, 3600);
    if (limited) return limited;
    if (!isAdmin && !OWNER_ALLOWED.test(String(mime || ''))) return json({ error: 'Upload a photo (PNG, JPEG or WebP)' }, 400);
    if (!ALLOWED.test(String(mime || ''))) return json({ error: 'Upload a PDF, image, Word, Excel, CSV or text file' }, 400);
    const b64 = String(data || '');
    if (!b64 || b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return json({ error: 'The file could not be read — please try again' }, 400);
    const size = (b64.length / 4) * 3 - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
    if (size > MAX_FILE_BYTES) return json({ error: 'Files must be 5 MB or smaller' }, 413);
    if (!isAdmin && size > OWNER_MAX_BYTES) return json({ error: 'Photos must be 3 MB or smaller' }, 413);
    const photos = m.oc.maintenance.reduce((n, w) => n + (w.photos || []).length, 0);
    if (m.oc.documents.filter((d) => d.fileId).length + photos >= 400) return json({ error: 'This OC has reached its file storage limit' }, 413);
    const fileId = newId('file');
    await putFile(env, ocId, fileId, { name: String(name || 'file').slice(0, 200), mime, size, data, uploadedBy: m.user.id });
    return json({ fileId, size });
  } catch (err) {
    return errorResponse(err);
  }
};

export const onRequestGet = async ({ request, env }) => {
  try {
    const url = new URL(request.url);
    const m = await requireMember(request, env, url.searchParams.get('ocId'));
    if (m.response) return m.response;
    const f = await getFile(env, m.oc.id, url.searchParams.get('id'));
    if (!f) return json({ error: 'File not found' }, 404);
    const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
    const safeName = f.name.replace(/[^\w.\- ]+/g, '_');
    // Photos may be shown inline (thumbnails); everything else downloads.
    const inline = url.searchParams.get('inline') === '1' && OWNER_ALLOWED.test(f.mime);
    return new Response(bytes, {
      headers: {
        'Content-Type': f.mime,
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${safeName}"`,
        'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox",
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
};
