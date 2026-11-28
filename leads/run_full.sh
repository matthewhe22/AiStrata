#!/usr/bin/env bash
# Statewide build: fetch -> build -> zone screen -> final build.
# Every stage is resumable (batches are cached), so a failed attempt simply retries.
set -u
cd "$(dirname "$0")/.."
PY="python3 -I leads/build_vic_oc_leads.py"
retry() { for i in 1 2 3 4; do "$@" && return 0; echo "attempt $i failed; retrying in 45s" >&2; sleep 45; done; return 1; }
retry $PY all          || exit 1
retry $PY zones        || exit 1
$PY build
