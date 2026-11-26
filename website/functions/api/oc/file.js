// POST /api/oc/file { ocId, name, mime, data(base64) } — store a document file (admins).
// GET  /api/oc/file?ocId=&id= — download it (any member; records are open to owners, s 146).
import { json } from '../_lib/auth.js';
import { requireMember, putFile, getFile, errorResponse, MAX_FILE_BYTES } from '../_lib/oc-store.js';
import { newId } from '../../../../oc-core/src/index.js';
import { readJson } from '../_lib/oc-http.js';

const ALLOWED = /^(application\/pdf|image\/(png|jpeg|webp|gif)|text\/plain|text\/csv|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)|application\/msword|application\/vnd\.ms-excel)$/;

export const onRequestPost = async ({ request, env }) => {
  try {
    const { body, error } = await readJson(request, Math.ceil(MAX_FILE_BYTES * 1.4) + 4096);
    if (error) return error;
    const { ocId, name, mime, data } = body || {};
    const m = await requireMember(request, env, ocId, { adminOnly: true });
    if (m.response) return m.response;
    if (!ALLOWED.test(String(mime || ''))) return json({ error: 'Upload a PDF, image, Word, Excel, CSV or text file' }, 400);
    const size = Math.floor((String(data || '').length * 3) / 4);
    if (!data || size > MAX_FILE_BYTES) return json({ error: 'Files must be 5 MB or smaller' }, 413);
    const fileId = newId('file');
    await putFile(env, ocId, fileId, { name: String(name || 'file').slice(0, 200), mime, size, data });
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
    return new Response(bytes, {
      headers: {
        'Content-Type': f.mime,
        'Content-Disposition': `attachment; filename="${safeName}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
};
