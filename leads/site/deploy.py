#!/usr/bin/env python3
"""
Deploy the lead explorer: files -> Workers KV, gate -> Cloudflare Pages (advanced-mode worker).

    python3 -I leads/site/build_site.py                 # build leads/data/site_dist first
    python3 -I leads/site/deploy.py                     # upload files to KV, then deploy the worker
    python3 -I leads/site/deploy.py --skip-worker       # data refresh only (no redeploy needed)

Why KV instead of Pages static assets: this keeps every data file behind the password gate (the
worker reads them from KV only after checking the session cookie) and lets the data be refreshed
without redeploying the worker.

Auth: Authorization: Bearer $CLOUDFLARE_API_TOKEN when set (needs Workers KV Storage:Edit and
Cloudflare Pages:Edit). When it is unset, no header is sent, for environments whose proxy injects
the credential.  The password/session secrets are NOT handled here; they are Pages secrets that
were set once on the project (see leads/site/README.md).  Nothing sensitive is stored in this repo.
"""
from __future__ import annotations

import argparse
import json
import os
import secrets
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

HERE = Path(__file__).resolve().parent
API = "https://api.cloudflare.com/client/v4"
DEFAULTS = {
    "account": os.environ.get("CLOUDFLARE_ACCOUNT_ID", "2cbce9c1dba758a4a824d9a777ddc8b2"),
    "namespace": os.environ.get("LEADS_KV_NAMESPACE", "56977eee3dcd44aeb2bb17d884f5b772"),  # strataflow-leads-data
    "project": "strataflow-leads",
}


def call(method: str, path: str, body: bytes | None = None, ctype: str | None = None, tries: int = 5) -> dict | bytes:
    headers = {"User-Agent": "strataflow-leads-deploy/1.0"}
    token = os.environ.get("CLOUDFLARE_API_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if ctype:
        headers["Content-Type"] = ctype
    delay = 2.0
    for attempt in range(1, tries + 1):
        try:
            req = urllib.request.Request(API + path, data=body, method=method, headers=headers)
            with urllib.request.urlopen(req, timeout=300) as r:
                raw = r.read()
            try:
                out = json.loads(raw)
            except ValueError:
                return raw
            if isinstance(out, dict) and out.get("success") is False:
                raise RuntimeError(f"{method} {path}: {out.get('errors')}")
            return out
        except urllib.error.HTTPError as e:
            detail = e.read()[:300]
            if e.code in (429, 500, 502, 503, 504) and attempt < tries:
                time.sleep(delay); delay *= 2; continue
            raise RuntimeError(f"{method} {path}: HTTP {e.code} {detail!r}") from None
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if attempt == tries:
                raise RuntimeError(f"{method} {path}: {e!r}") from None
            time.sleep(delay); delay *= 2
    raise RuntimeError("unreachable")


def upload_kv(dist: Path, account: str, ns: str, workers: int = 4) -> list[str]:
    files = sorted(p for p in dist.rglob("*") if p.is_file() and p.name != "_worker.js")
    keys = [p.relative_to(dist).as_posix() for p in files]
    base = f"/accounts/{account}/storage/kv/namespaces/{ns}"
    t0, done = time.time(), 0

    def put(p: Path, key: str) -> str:
        call("PUT", f"{base}/values/{urllib.parse.quote(key, safe='')}", p.read_bytes(), "application/octet-stream")
        return key

    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = [ex.submit(put, p, k) for p, k in zip(files, keys)]
        for f in as_completed(futs):
            f.result()
            done += 1
            if done % 20 == 0 or done == len(keys):
                print(f"  kv upload {done}/{len(keys)} ({time.time() - t0:0.0f}s)", flush=True)
    return keys


def prune_kv(account: str, ns: str, keep: set[str]) -> int:
    base = f"/accounts/{account}/storage/kv/namespaces/{ns}"
    existing, cursor = [], ""
    while True:
        out = call("GET", f"{base}/keys?limit=1000" + (f"&cursor={cursor}" if cursor else ""))
        existing += [k["name"] for k in out["result"]]
        cursor = (out.get("result_info") or {}).get("cursor") or ""
        if not cursor:
            break
    stale = [k for k in existing if k not in keep]
    for k in stale:
        call("DELETE", f"{base}/values/{urllib.parse.quote(k, safe='')}")
    print(f"  kv keys now {len(existing) - len(stale)} (removed {len(stale)} stale)")
    return len(existing) - len(stale)


def deploy_worker(dist: Path, account: str, project: str, branch: str) -> str:
    code = (dist / "_worker.js").read_bytes()
    boundary = uuid.uuid4().hex
    def field(name, value): return f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
    body = (field("manifest", "{}") + field("branch", branch) + field("commit_dirty", "true")
            + f'--{boundary}\r\nContent-Disposition: form-data; name="_worker.js"; filename="_worker.js"\r\n'
              f'Content-Type: application/javascript+module\r\n\r\n'.encode() + code + b"\r\n"
            + f"--{boundary}--\r\n".encode())
    out = call("POST", f"/accounts/{account}/pages/projects/{project}/deployments", body, f"multipart/form-data; boundary={boundary}")
    dep = out["result"]
    print(f"  deployment {dep['id']} created: {dep.get('url')}")
    for _ in range(60):
        info = call("GET", f"/accounts/{account}/pages/projects/{project}/deployments/{dep['id']}")["result"]
        stage = info.get("latest_stage") or {}
        if stage.get("name") == "deploy" and stage.get("status") in ("success", "failure"):
            if stage["status"] != "success":
                sys.exit(f"deployment failed: {json.dumps(info.get('stages'))[:600]}")
            print(f"  deployed ({info.get('environment')}): {info.get('url')}")
            return info.get("url", "")
        time.sleep(3)
    sys.exit("timed out waiting for the deployment")


def set_secrets(account: str, project: str) -> None:
    """Rotate the password: LEADS_PASSWORD comes from the environment (never argv or git); the
    session-signing key is regenerated, which signs everyone out.  Takes effect on the next deploy."""
    pw = os.environ.get("LEADS_PASSWORD")
    if not pw:
        sys.exit("set LEADS_PASSWORD in the environment first, e.g.  LEADS_PASSWORD='a long passphrase' python3 -I leads/site/deploy.py --set-secrets --skip-kv")
    env = {"LEADS_PASSWORD": {"type": "secret_text", "value": pw},
           "SESSION_SECRET": {"type": "secret_text", "value": secrets.token_hex(32)}}
    call("PATCH", f"/accounts/{account}/pages/projects/{project}",
         json.dumps({"deployment_configs": {"production": {"env_vars": env}}}).encode(), "application/json")
    print("  secrets updated (write-only; values are never echoed back)")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", default=str(HERE.parent / "data" / "site_dist"))
    ap.add_argument("--account", default=DEFAULTS["account"])
    ap.add_argument("--namespace", default=DEFAULTS["namespace"])
    ap.add_argument("--project", default=DEFAULTS["project"])
    ap.add_argument("--branch", default="main")
    ap.add_argument("--skip-kv", action="store_true")
    ap.add_argument("--skip-worker", action="store_true")
    ap.add_argument("--set-secrets", action="store_true", help="rotate LEADS_PASSWORD (from the environment) + SESSION_SECRET, then redeploy the worker")
    a = ap.parse_args()
    dist = Path(a.dist)
    if not (dist / "_worker.js").exists():
        sys.exit(f"{dist} has no _worker.js; run leads/site/build_site.py first")
    if a.set_secrets:
        if a.skip_worker:
            sys.exit("--set-secrets needs the worker redeployed to take effect; drop --skip-worker")
        set_secrets(a.account, a.project)
    if not a.skip_kv:
        print("uploading files to KV ...")
        keys = upload_kv(dist, a.account, a.namespace)
        prune_kv(a.account, a.namespace, set(keys))
    if not a.skip_worker:
        print("deploying the worker ...")
        deploy_worker(dist, a.account, a.project, a.branch)
    print("done")


if __name__ == "__main__":
    main()
