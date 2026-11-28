#!/usr/bin/env python3
"""
Build the password-protected lead explorer (static files + data bundle).

    python3 -I leads/site/build_site.py            # -> leads/data/site_dist/

Reads the SQLite lead database produced by leads/build_vic_oc_leads.py and writes a
self-contained Cloudflare Pages directory:

    _worker.js             password gate (see src/_worker.js)
    index.html, login.html, 404.html, favicon.svg
    assets/app.js, app.css, vendor/{leaflet,supercluster}
    data/plans.json        compact plan table (all tiers; the client filters)
    data/lots/<lga>.json   lot addresses, sharded by LGA, fetched on demand
    downloads/*.gz         database + CSV exports

The output contains ~170k residential addresses, so it is written under leads/data/
(git-ignored) and must only ever be deployed behind the gate.  No personal
information (owner names / contacts) exists anywhere in the source database.
"""
from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE / "src"
DATA = HERE.parent / "data"

VENDOR = [  # (npm package, pinned version, {file in package: destination under assets/vendor})
    ("leaflet", "1.9.4", {"dist/leaflet.js": "leaflet/leaflet.js", "dist/leaflet.css": "leaflet/leaflet.css",
                          "dist/images": "leaflet/images"}),
    ("supercluster", "8.0.1", {"dist/supercluster.min.js": "supercluster.min.js"}),
]
TIERS = ["A", "C", "P", "X"]  # index used by the client


def compact(obj) -> str:
    return json.dumps(obj, separators=(",", ":"), ensure_ascii=False)


def vendor_libs(dest: Path) -> None:
    for pkg, version, files in VENDOR:
        with tempfile.TemporaryDirectory() as td:
            tgz = subprocess.run(["npm", "pack", f"{pkg}@{version}", "--silent", "--ignore-scripts"],
                                 cwd=td, capture_output=True, text=True, check=True).stdout.strip().splitlines()[-1]
            with tarfile.open(Path(td) / tgz) as tf:
                tf.extractall(Path(td) / "x", filter="data")
            for rel, out in files.items():
                s, d = Path(td) / "x" / "package" / rel, dest / out
                d.parent.mkdir(parents=True, exist_ok=True)
                shutil.copytree(s, d, dirs_exist_ok=True) if s.is_dir() else shutil.copy2(s, d)
        print(f"  vendored {pkg}@{version}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=str(DATA / "strata_leads.sqlite"))
    ap.add_argument("--out", default=str(DATA / "site_dist"))
    ap.add_argument("--no-downloads", action="store_true", help="omit the .gz database/CSV downloads")
    args = ap.parse_args()
    out = Path(args.out)
    if out.exists():
        shutil.rmtree(out)
    (out / "assets").mkdir(parents=True)
    (out / "data" / "lots").mkdir(parents=True)

    con = sqlite3.connect(f"file:{args.db}?mode=ro", uri=True)
    meta = dict(con.execute("SELECT key, value FROM meta"))

    plans = con.execute("""SELECT plan_number, lat, lon, n_lots, tier, lga_name, suburb, postcode, street_address,
                                  zone_code, zone_description, cadastre_added_year, building_type_guess,
                                  tier_notes, plan_seq
                           FROM plans ORDER BY plan_seq DESC, plan_number""").fetchall()

    lgas = sorted({(p[5] or "(unresolved)") for p in plans})
    lga_ix = {n: i for i, n in enumerate(lgas)}
    subs, sub_ix = [], {}
    zones, zdesc, zone_ix = [], [], {}
    notes, note_ix = [], {}

    rows = []
    for (pid, lat, lon, n, tier, lga, sub, pc, street, zc, zd, year, bld, note, seq) in plans:
        sk = (sub or "(unresolved)", pc or "")
        if sk not in sub_ix:
            sub_ix[sk] = len(subs)
            subs.append(list(sk))
        zc = zc or ""
        if zc not in zone_ix:
            zone_ix[zc] = len(zones)
            zones.append(zc)
            zdesc.append(zd or "")
        note = note or ""
        if note not in note_ix:
            note_ix[note] = len(notes)
            notes.append(note)
        b = 0 if (bld or "").startswith("ground-level") else 1 if (bld or "").startswith("flats") else 2
        rows.append([pid, None if lat is None else round(lat, 5), None if lon is None else round(lon, 5), n,
                     TIERS.index(tier), lga_ix[lga or "(unresolved)"], sub_ix[sk], street or "", zone_ix[zc],
                     year or 0, b, note_ix[note], seq])

    built = meta.get("built_at_utc", "")
    stamp = built[:10] or "unknown"
    downloads = []
    if not args.no_downloads:
        (out / "downloads").mkdir()
        for src_name, nice, desc in [
            ("strata_leads.sqlite.gz", f"vic-small-oc-leads_{stamp}.sqlite.gz", "Full SQLite database (plans, lots, views)"),
            ("qualified_lots.csv.gz", f"qualified-lots_{stamp}.csv.gz", "One row per lot, with unit address and coordinates"),
            ("qualified_plans.csv.gz", f"qualified-plans_{stamp}.csv.gz", "One row per owners corporation plan"),
        ]:
            f = DATA / src_name
            if not f.exists():
                sys.exit(f"missing {f}; run leads/build_vic_oc_leads.py build and gzip the outputs first")
            shutil.copy2(f, out / "downloads" / nice)
            downloads.append({"file": f"/downloads/{nice}", "name": nice, "bytes": f.stat().st_size, "desc": desc})

    (out / "data" / "plans.json").write_text(compact({
        "v": 1, "built": built, "source": meta.get("source_wfs_timestamp", ""), "attribution": meta.get("attribution", ""),
        "definition": meta.get("definition", ""), "downloads": downloads,
        "dict": {"lga": lgas, "sub": subs, "zone": zones, "zdesc": zdesc, "note": notes, "tier": TIERS},
        "cols": ["id", "lat", "lon", "n", "tier", "lga", "sub", "street", "zone", "year", "bld", "note", "seq"],
        "rows": rows,
    }), encoding="utf-8")

    # lot addresses, sharded by LGA (fetched when a plan is opened)
    shards: dict[int, dict[str, list[str]]] = {}
    n_lots = 0
    for plan, addr, sub, pc, lga in con.execute("""SELECT l.plan_number, l.unit_address, l.suburb, l.postcode, p.lga_name
            FROM lots l JOIN plans p USING (plan_number)
            ORDER BY l.plan_number, CAST(l.unit_number AS INTEGER), l.unit_address"""):
        if not addr:
            continue
        tail = f" {sub} {pc}".rstrip()
        short = addr[: -len(tail)] if sub and addr.endswith(tail) else addr
        shards.setdefault(lga_ix[lga or "(unresolved)"], {}).setdefault(plan, []).append(short)
        n_lots += 1
    for i, shard in shards.items():
        (out / "data" / "lots" / f"{i}.json").write_text(compact(shard), encoding="utf-8")

    for name in ["_worker.js", "index.html", "login.html", "404.html", "favicon.svg"]:
        shutil.copy2(SRC / name, out / name)
    for name in ["app.js", "app.css"]:
        shutil.copy2(SRC / name, out / "assets" / name)
    vendor_libs(out / "assets" / "vendor")

    total = sum(f.stat().st_size for f in out.rglob("*") if f.is_file())
    print(f"built {out}\n  plans {len(rows):,} | lots with an address {n_lots:,} in {len(shards)} shards | "
          f"{sum(1 for _ in out.rglob('*') if _.is_file())} files | {total / 1e6:0.1f} MB "
          f"(plans.json {(out / 'data' / 'plans.json').stat().st_size / 1e6:0.2f} MB)")


if __name__ == "__main__":
    main()
