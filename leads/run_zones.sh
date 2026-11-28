#!/usr/bin/env bash
# Resume/finish the planning-zone screen, then rebuild the outputs. Safe to re-run any time:
# lookups already saved in leads/data/raw/zones.csv are skipped.
set -u
cd "$(dirname "$0")/.."
PY="python3 -I leads/build_vic_oc_leads.py"
for i in 1 2 3 4 5 6; do
  $PY zones && break
  echo "zones attempt $i incomplete; retrying in 30s" >&2; sleep 30
done
$PY build
