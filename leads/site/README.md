# Lead explorer website

A password-protected dashboard for the small-OC lead database (`leads/`): hero count, filters, a clustered
map, charts with table twins, a sortable plan table, CSV export, and downloads of the full database.
Live at **https://leads.strataflow.work** (Cloudflare Pages project `strataflow-leads`, separate from the
marketing site). It shows address-level open data only; there are no owner names or contacts anywhere.

## How it is put together

```
browser ──> leads.strataflow.work ──> _worker.js (Pages advanced-mode worker = the gate)
                                         ├─ /login, /api/login, /api/logout, /robots.txt, /favicon.svg   public
                                         └─ everything else: valid signed cookie? ──> read the file from Workers KV
```

* **The gate** (`src/_worker.js`) fails closed. Without a valid session cookie no file is read at all: the
  data, downloads, scripts and even `index.html` are only ever fetched from storage *after* the check.
* **The files live in Workers KV** (namespace `strataflow-leads-data`, one key per path), not in Pages static
  assets. That keeps them behind the gate and lets the data be refreshed without redeploying the worker.
  (Wrangler's Pages asset upload cannot run in the credential-injecting cloud sandbox this was built in, so
  `deploy.py` talks to the Cloudflare API directly. It works from a laptop too.)
* **Secrets** `LEADS_PASSWORD` and `SESSION_SECRET` are Pages secrets (write-only). They are never in git,
  never in a build artefact. Changing the password signs everyone out.

## Commands

```bash
node leads/site/test_worker.mjs                      # 35 gate tests (static-assets and KV backends)
python3 -I leads/site/build_site.py                  # database -> leads/data/site_dist/ (git-ignored)
python3 -I leads/site/deploy.py                      # upload files to KV, deploy the worker
python3 -I leads/site/deploy.py --skip-worker        # data refresh only (no redeploy)

# rotate the password (the value comes from the environment, never from argv or a file in the repo)
LEADS_PASSWORD='a long passphrase' python3 -I leads/site/deploy.py --set-secrets --skip-kv
```

`deploy.py` sends `Authorization: Bearer $CLOUDFLARE_API_TOKEN` when that is set (needs *Workers KV Storage:
Edit* and *Cloudflare Pages: Edit*). `CLOUDFLARE_ACCOUNT_ID` and `LEADS_KV_NAMESPACE` override the defaults.
Local run on the real Workers runtime: `wrangler pages dev leads/data/site_dist` with a `.dev.vars` file
holding a throwaway test password.

## What the protection does, and does not, give you

Verified against the live site: every protected path returns a redirect or 401 with no body; a wrong password
is rejected; the cookie is `HttpOnly; Secure; SameSite=Strict` (`__Host-` prefixed) and invisible to page
scripts; pages are `noindex`, `no-store`, with a strict CSP; and sign-out revokes access.

Limits to know about:

* **Brute-force limiting is best effort.** Failed logins are counted per IP (8, then a 15-minute lockout)
  and globally (30) using Cloudflare's Cache API, which is **per machine**, not per datacentre. A single
  attacker IP is stopped (observed in production); an attacker rotating through many IPs is diluted across
  machines and is only slowed (each wrong guess also costs ~0.8 s).
* **The password is the whole defence**, so its strength matters. A short or patterned password
  (letters + symbol + year) is the weak point, not the code. Use a long passphrase (4+ random words).
* For real identity-based access (named users, one-time email codes, audit log) put **Cloudflare Access**
  in front of the hostname instead; it is free for up to 50 users and replaces the shared password.

## Data and licensing

Source data is Vicmap (State of Victoria, CC BY 4.0); the map uses OpenStreetMap tiles (attribution shown in
the page). The deployed files contain roughly 170,000 residential addresses, so the site must stay private.
