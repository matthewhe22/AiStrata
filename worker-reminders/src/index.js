// Cron Worker: once a day, ask the portal to send any due reminder emails.
export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(run(env));
  },
  // Manual trigger for testing: POST with the same secret.
  async fetch(request, env) {
    if (request.method !== 'POST' || request.headers.get('x-cron-secret') !== env.CRON_SECRET) {
      return new Response('Not found', { status: 404 });
    }
    return new Response(JSON.stringify(await run(env)), { headers: { 'Content-Type': 'application/json' } });
  },
};

async function run(env) {
  if (!env.CRON_SECRET || !env.SITE_URL) return { error: 'CRON_SECRET and SITE_URL must be set' };
  const res = await fetch(`${env.SITE_URL.replace(/\/+$/, '')}/api/oc/digest`, {
    method: 'POST',
    headers: { 'x-cron-secret': env.CRON_SECRET },
  });
  const body = await res.text();
  if (!res.ok) console.error('digest failed', res.status, body.slice(0, 300));
  return { status: res.status, body: body.slice(0, 500) };
}
