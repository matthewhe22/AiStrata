#!/usr/bin/env python3
"""
Build a PROPERTY-LEVEL lead database of small Victorian owners corporations
(plans of subdivision with 3-6 lots plus common property) from Victoria's open
Vicmap data (CC BY 4.0).

*** This tool collects NO personal information: no owner names, no contact
*** details.  See leads/README.md for why, and for lawful ways to reach owners.

Stages (each is resumable; raw responses are cached under leads/data/raw/):

    fetch   Pull parcels/links/addresses from the open Vicmap WFS
    build   Classify plans, assign tiers, write SQLite + CSV exports
    zones   (optional, slow) Add the planning zone of each plan so industrial /
            commercial strata can be excluded; re-run `build` afterwards
    all     fetch + build
    selftest  Offline checks of the classification logic (no network)

Run with isolated mode from the repo root, e.g.:

    python3 -I leads/build_vic_oc_leads.py all --sample 500      # pilot
    python3 -I leads/build_vic_oc_leads.py all                   # statewide
    python3 -I leads/build_vic_oc_leads.py zones && \
    python3 -I leads/build_vic_oc_leads.py build

Data: (c) State of Victoria (Department of Transport and Planning), Vicmap
Property / Vicmap Address / Vicmap Planning, licensed CC BY 4.0.
"""
from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import io
import json
import random
import re
import shutil
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"
RAW = DATA / "raw"

WFS_URL = "https://opendata.maps.vic.gov.au/geoserver/wfs"
NS = "open-data-platform:"
UA = "strataflow-lead-builder/1.0 (open-data research; polite sequential client)"
ATTRIBUTION = (
    "Contains Vicmap Property, Vicmap Address and Vicmap Planning data (c) State of "
    "Victoria (Department of Transport and Planning), licensed CC BY 4.0."
)

# ---------------------------------------------------------------- tunables ---
DEFAULT_PREFIXES = ("PS", "SP", "CS")  # plan types that can carry an owners corporation
MIN_LOTS, MAX_LOTS = 3, 6
PLAN_BATCH = 300       # plans per parcel request
LINK_BATCH = 600       # parcels per join-table request
ADDR_BATCH = 800       # properties per address request
FETCH_WORKERS = 4      # polite concurrency
ZONE_WORKERS = 10

PARCEL_PROPS = [
    "parcel_pfi", "parcel_spi", "parcel_plan_number", "parcel_lot_number",
    "parcel_status", "parcel_road", "parcel_accessory_lot", "parcel_lga_code",
    "parcel_pfi_created", "parv_z_level",
]
# NB: parcel_reg_date is NOT used: in the open data it is not the plan's registration date
# (plan-number ranges overlap across its "years", and 2022 is almost empty).
CM_PROPS = ["parcel_pfi", "parcel_plan_number", "parcel_lot_number", "parcel_status"]
ADDR_PROPS = [
    "property_pfi", "ezi_address", "is_primary", "address_class", "blg_unit_type",
    "blg_unit_id_1", "blg_unit_suffix_1", "house_prefix_1", "house_number_1",
    "house_suffix_1", "road_name", "road_type", "road_suffix", "locality_name",
    "postcode", "lga_code",
]

# Planning zones (Victoria Planning Provisions) -> coarse class.  Anything not
# listed (C1Z/C2Z, CCZ, PRZ, SUZ, RLZ, CDZ ...) is "mixed_other" and goes to review.
RESIDENTIAL_ZONES = ("GRZ", "NRZ", "RGZ", "MUZ", "LDRZ", "R1Z", "R2Z", "R3Z", "UGZ", "ACZ",
                     "HCTZ",  # Housing Choice and Transport Zone (new, residential-led)
                     "TZ")    # Township Zone (residential-led zone of small country towns)
NON_RESIDENTIAL_ZONES = (
    "IN1Z", "IN2Z", "IN3Z", "INZ", "PUZ", "PPRZ", "PCRZ", "FZ", "TRZ", "RDZ",
    "B3Z", "B4Z", "B5Z",
)
# Vicmap Address unit-type codes (as they appear in the data) that are not dwellings.
NON_DWELLING_UNIT_TYPES = {
    "SHOP", "FCTY", "WHSE", "SE", "SHED", "OFFC", "OFF", "STR", "STOR", "TNCY",
    "SHRM", "KSK", "LAB", "MARN", "STLL", "CARS", "CARP",
}
FLAT_UNIT_TYPES = {"FLAT", "APT"}


# ================================================================ HTTP layer ==
class WfsError(RuntimeError):
    pass


def _request(params: dict, tries: int = 6, timeout: int = 240) -> str:
    """POST a WFS KVP request with retry/backoff on transient failures."""
    body = urllib.parse.urlencode(params).encode()
    delay = 3.0
    last = "unknown"
    for attempt in range(1, tries + 1):
        retry = True
        try:
            req = urllib.request.Request(WFS_URL, data=body, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}: {e.read()[:200]!r}"
            retry = e.code in (408, 429, 500, 502, 503, 504)
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
            last = repr(e)
        if not retry:
            break
        time.sleep(delay + attempt * 0.7)
        delay = min(delay * 2, 60)
    raise WfsError(f"{params.get('typeNames')}: {last}")


def _params(layer, cql, props, fmt, **extra) -> dict:
    p = {
        "service": "WFS", "version": "2.0.0", "request": "GetFeature",
        "typeNames": NS + layer, "outputFormat": fmt,
    }
    if cql:
        p["cql_filter"] = cql
    if props:
        p["propertyName"] = ",".join(props)
    p.update(extra)
    return p


def count_hits(layer: str, cql: str) -> tuple[int, str]:
    xml = _request(_params(layer, cql, None, "application/json", resultType="hits"))
    n = re.search(r'numberMatched="(\d+)"', xml)
    ts = re.search(r'timeStamp="([^"]+)"', xml)
    if not n:
        raise WfsError(f"no numberMatched in hits response for {layer}")
    return int(n.group(1)), (ts.group(1) if ts else "")


_PAGE = {"cap": None}


def page_cap() -> int:
    """The server truncates responses (observed 5,000); probe once so paging is exact."""
    if _PAGE["cap"] is None:
        txt = _request(_params("v_parcel_mp", None, ["parcel_pfi"], "csv",
                               sortBy="parcel_pfi", count=20000))
        _PAGE["cap"] = max(1, len(list(csv.DictReader(io.StringIO(txt)))))
    return _PAGE["cap"]


def fetch_csv(layer, cql, props, sort) -> list[dict]:
    cap, rows, start = page_cap(), [], 0
    while True:
        txt = _request(_params(layer, cql, props, "csv", sortBy=sort,
                               startIndex=start, count=cap))
        page = list(csv.DictReader(io.StringIO(txt)))
        for r in page:
            r.pop("FID", None)
        rows.extend(page)
        if len(page) < cap:
            return rows
        start += len(page)


def fetch_points(layer, cql, props, sort) -> list[dict]:
    """GeoJSON fetch for point layers; returns attribute rows plus lon/lat."""
    cap, rows, start = page_cap(), [], 0
    while True:
        txt = _request(_params(layer, cql, props + ["geom"], "application/json",
                               sortBy=sort, startIndex=start, count=cap))
        feats = json.loads(txt).get("features", [])
        for f in feats:
            row = {k: ("" if f["properties"].get(k) is None else f["properties"][k]) for k in props}
            coords = (f.get("geometry") or {}).get("coordinates") or [None, None]
            row["lon"], row["lat"] = coords[0], coords[1]
            rows.append(row)
        if len(feats) < cap:
            return rows
        start += len(feats)


# ================================================================ cache I/O ===
def write_csv(path: Path, rows: list[dict], fields: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)
    tmp.replace(path)


def read_csv(path: Path) -> list[dict]:
    with open(path, newline="", encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def read_many(paths) -> list[dict]:
    out: list[dict] = []
    for p in paths:
        out.extend(read_csv(p))
    return out


_SAFE = re.compile(r"[A-Za-z0-9_-]+")


def run_batches(name, values, size, layer, field, props, sort, workers, points=False,
                extra_fields=()) -> list[Path]:
    """Fetch `field IN (...)` batches in parallel; each batch is cached by content hash."""
    values = sorted({v for v in values if v and _SAFE.fullmatch(v)})
    batches = [values[i:i + size] for i in range(0, len(values), size)]
    fields = [p for p in props] + list(extra_fields)
    paths, done, lock, t0 = [], [0], threading.Lock(), time.time()

    def job(batch):
        key = hashlib.sha1("|".join(batch).encode()).hexdigest()[:12]
        path = RAW / f"{name}_{key}.csv"
        if not path.exists():
            cql = f"{field} IN ({','.join(repr(v) for v in batch)})"
            rows = (fetch_points if points else fetch_csv)(layer, cql, props, sort)
            write_csv(path, rows, fields)
        with lock:
            done[0] += 1
            if done[0] % 10 == 0 or done[0] == len(batches):
                el = time.time() - t0
                print(f"  [{name}] {done[0]}/{len(batches)} batches  ({el:0.0f}s)", flush=True)
        return path

    with ThreadPoolExecutor(max_workers=workers) as ex:
        for fut in as_completed([ex.submit(job, b) for b in batches]):
            paths.append(fut.result())
    return paths


# ============================================================ classification ==
def plan_prefix(plan: str) -> str:
    m = re.match(r"[A-Z]+", plan or "")
    return m.group(0) if m else ""


def plan_seq(plan: str) -> int:
    m = re.search(r"(\d+)", plan or "")
    return int(m.group(1)) if m else 0


def classify_parcel(row: dict) -> str:
    """lot | common_property | reserve | road | accessory"""
    lot = (row.get("parcel_lot_number") or "").strip().upper()
    if row.get("parcel_road") == "Y" or re.fullmatch(r"RD\d*", lot):
        return "road"
    if lot.startswith("CM") or lot.startswith("CP"):
        return "common_property"
    if re.fullmatch(r"R(ES)?\d+", lot):
        return "reserve"
    if row.get("parcel_accessory_lot") == "Y":
        return "accessory"
    return "lot"


def aggregate_plans(parcels: list[dict]) -> dict[str, dict]:
    by_plan: dict[str, list[dict]] = defaultdict(list)
    seen: set[str] = set()  # defence in depth: never count a parcel twice
    for r in parcels:
        if r["parcel_pfi"] in seen:
            continue
        seen.add(r["parcel_pfi"])
        by_plan[r["parcel_plan_number"]].append(r)
    plans: dict[str, dict] = {}
    for plan, rows in by_plan.items():
        kinds = Counter(classify_parcel(r) for r in rows)
        lots = [r for r in rows if classify_parcel(r) == "lot"]
        z = [(r.get("parv_z_level") or "").strip() for r in lots]
        z_known = [v for v in z if v]
        statuses = {r.get("parcel_status") for r in rows}
        created = sorted(r["parcel_pfi_created"] for r in rows if r.get("parcel_pfi_created"))
        lga = Counter(r.get("parcel_lga_code") for r in rows if r.get("parcel_lga_code"))
        plans[plan] = {
            "plan_number": plan,
            "plan_type": plan_prefix(plan),
            "plan_seq": plan_seq(plan),
            "lga_code": lga.most_common(1)[0][0] if lga else "",
            "n_lots": kinds["lot"],
            "n_common_property": kinds["common_property"],
            "n_reserve": kinds["reserve"],
            "n_road": kinds["road"],
            "n_accessory": kinds["accessory"],
            "registered": int(statuses == {"A"}),
            "ground_level": (None if not z_known else int(all(v == "G" for v in z_known))),
            # Year the plan's parcels were first captured in the Vicmap cadastre.  A proxy for plan
            # age only: tracks the real year for plans from ~PS600000 (c.2006) on; older plans show
            # the late-1990s digitisation years instead.
            "cadastre_added_year": int(created[0][:4]) if created else None,
            "_lots": lots,
        }
    return plans


def is_candidate(p: dict, lo=MIN_LOTS, hi=MAX_LOTS) -> bool:
    return p["n_common_property"] >= 1 and lo <= p["n_lots"] <= hi


def zone_class(code: str | None) -> tuple[str, int | None]:
    """-> (class, residential_zone flag).  flag: 1 residential, 0 non-residential, None other/unknown"""
    c = (code or "").strip().upper()
    if not c:
        return "unchecked", None
    if c.startswith(RESIDENTIAL_ZONES):
        return "residential", 1
    if c.startswith(NON_RESIDENTIAL_ZONES):
        return "non_residential", 0
    return "mixed_other", None


def assign_tier(p: dict) -> tuple[str, str]:
    """Objective, documented tiers (see README):
    A verified-residential, B residential-unverified, C needs review,
    P proposed (pre-registration pipeline), X excluded (non-residential)."""
    notes = []
    if not p["registered"]:
        return "P", "plan not yet registered (proposed parcels present)"
    if p.get("residential_zone") == 0:
        return "X", f"non-residential zone {p.get('zone_code')}"
    nd = p.get("n_non_dwelling_lots") or 0
    if nd and nd / max(p["n_lots"], 1) >= 0.5:
        return "X", "most lots have non-dwelling unit types (shop/factory/warehouse/office/car space)"
    if nd:
        notes.append(f"{nd} lot(s) with non-dwelling unit type")
    if p["n_road"] > 0:
        notes.append("creates public road")
    if p["n_reserve"] > 0:
        notes.append("has reserve(s)")
    if p["ground_level"] == 0:
        notes.append("stacked lots (flats/apartments, not townhouses)")
    if p["n_lot_addresses"] < p["n_lots"]:
        notes.append("some lot addresses unresolved")
    if p.get("zone_code") and p.get("residential_zone") is None:
        notes.append(f"mixed/other zone {p['zone_code']}")
    if notes:
        return "C", "; ".join(notes)
    return ("A", "") if p.get("residential_zone") == 1 else ("B", "zone not yet verified")


# ============================================================== fetch stage ==
def stage_fetch(args) -> None:
    RAW.mkdir(parents=True, exist_ok=True)
    meta = {}
    cm_path = RAW / "cm_parcels.csv"
    if not cm_path.exists():
        print("[1/5] common-property parcels (identifies owners-corporation plans)...", flush=True)
        total, ts = count_hits("v_parcel_mp", "parcel_lot_number LIKE 'CM%'")
        rows = fetch_csv("v_parcel_mp", "parcel_lot_number LIKE 'CM%'", CM_PROPS, "parcel_pfi")
        if len(rows) != total:
            raise WfsError(f"expected {total} CM parcels, got {len(rows)}")
        write_csv(cm_path, rows, CM_PROPS)
        meta["wfs_timestamp"] = ts
        (RAW / "wfs_timestamp.txt").write_text(ts)
    cm = read_csv(cm_path)
    plans = sorted({r["parcel_plan_number"] for r in cm if plan_prefix(r["parcel_plan_number"]) in args.prefixes})
    print(f"      {len(cm):,} CM parcels -> {len(plans):,} plans with common property "
          f"({', '.join(args.prefixes)})", flush=True)
    if args.sample:
        plans = sorted(random.Random(7).sample(plans, min(args.sample, len(plans))))
        print(f"      pilot sample: {len(plans):,} plans", flush=True)

    print("[2/5] all parcels of those plans...", flush=True)
    paths = run_batches("planparcels2", plans, PLAN_BATCH, "v_parcel_mp", "parcel_plan_number",
                        PARCEL_PROPS, "parcel_pfi", FETCH_WORKERS)
    manifest = {"plan_parcels": sorted(p.name for p in paths)}
    parcels = read_many(paths)
    agg = aggregate_plans(parcels)
    cands = {k: v for k, v in agg.items() if is_candidate(v, args.min_lots, args.max_lots)}
    print(f"      {len(parcels):,} parcels; {len(cands):,} plans with "
          f"{args.min_lots}-{args.max_lots} lots + common property", flush=True)

    lot_pfis = [r["parcel_pfi"] for p in cands.values() for r in p["_lots"]]
    print(f"[3/5] parcel->property links for {len(lot_pfis):,} lots...", flush=True)
    lpaths = run_batches("links", lot_pfis, LINK_BATCH, "parcel_property", "parcel_pfi",
                         ["parcel_pfi", "property_pfi"], "parcel_pfi", FETCH_WORKERS)
    manifest["links"] = sorted(p.name for p in lpaths)
    links = read_many(lpaths)
    degree = defaultdict(set)
    for l in links:
        degree[l["property_pfi"]].add(l["parcel_pfi"])
    own_props = [pf for pf, ps in degree.items() if len(ps) == 1]  # lot-specific, not "master" properties
    print(f"      {len(links):,} links; {len(own_props):,} lot-specific properties", flush=True)

    print("[4/5] street addresses + coordinates...", flush=True)
    apaths = run_batches("addresses", own_props, ADDR_BATCH, "address", "property_pfi", ADDR_PROPS,
                         "property_pfi", FETCH_WORKERS, points=True, extra_fields=("lon", "lat"))
    manifest["addresses"] = sorted(p.name for p in apaths)

    print("[5/5] LGA names...", flush=True)
    stage_lga_names(sorted({p["lga_code"] for p in cands.values() if p["lga_code"]}))
    # `build` reads ONLY the batches named here, so stale cache files from an earlier
    # (e.g. pilot) run can never leak into a later build.
    manifest["args"] = {"prefixes": list(args.prefixes), "sample": args.sample}
    (RAW / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print("fetch complete.", flush=True)


def stage_lga_names(codes) -> None:
    path = RAW / "lga_names.csv"
    have = {r["lga_code"]: r for r in read_csv(path)} if path.exists() else {}
    for c in codes:
        if c in have or not _SAFE.fullmatch(c):
            continue
        txt = _request(_params("plan_zone", f"lga_code='{c}'", ["lga_code", "lga"], "csv", count=1))
        rows = list(csv.DictReader(io.StringIO(txt)))
        have[c] = {"lga_code": c, "lga": (rows[0]["lga"] if rows else "")}
    write_csv(path, list(have.values()), ["lga_code", "lga"])


# ============================================================== zones stage ==
ZONE_FIELDS = ["plan_number", "zone_code", "zone_description", "lga"]


def read_zone_rows(path: Path) -> list[dict]:
    """Complete zone rows only; a torn final line (after a kill) is dropped and simply re-fetched."""
    if not path.exists():
        return []
    return [r for r in read_csv(path)
            if r.get("plan_number") and all(r.get(k) is not None for k in ZONE_FIELDS)]


def stage_zones(args) -> None:
    db = DATA / "strata_leads.sqlite"
    if not db.exists():
        sys.exit("run `build` first (zones needs plan coordinates)")
    con = sqlite3.connect(db)
    todo = con.execute("SELECT plan_number, lat, lon FROM plans WHERE lat IS NOT NULL AND tier IN ('A','B','C')"
                       " ORDER BY plan_number").fetchall()
    con.close()
    out = RAW / "zones.csv"
    existing = read_zone_rows(out)
    write_csv(out, existing, ZONE_FIELDS)  # normalise first: drops any torn last line from a killed run
    done = {r["plan_number"] for r in existing}
    todo = [t for t in todo if t[0] not in done]
    if args.limit:
        todo = todo[: args.limit]
    print(f"zone lookups to do: {len(todo):,} (workers={ZONE_WORKERS})", flush=True)
    buf, n, failed, t0 = [], 0, 0, time.time()

    def flush():  # append-only, so a kill loses at most the last <100 lookups
        if buf:
            with open(out, "a", newline="", encoding="utf-8") as fh:
                csv.DictWriter(fh, fieldnames=ZONE_FIELDS).writerows(buf)
            buf.clear()

    def one(t):
        plan, lat, lon = t
        try:
            # NB: this layer expects POINT(lat lon) (EPSG:4326 axis order) -- verified on a known plan.
            txt = _request(_params("plan_zone", f"INTERSECTS(geom, POINT({lat} {lon}))",
                                   ["zone_code", "zone_description", "lga"], "csv", count=1))
        except WfsError:
            return None  # leave it un-recorded; the next run retries it
        rows = list(csv.DictReader(io.StringIO(txt)))
        r = rows[0] if rows else {}
        return {"plan_number": plan, "zone_code": r.get("zone_code", ""),
                "zone_description": r.get("zone_description", ""), "lga": r.get("lga", "")}

    ex = ThreadPoolExecutor(max_workers=ZONE_WORKERS)
    try:
        for fut in as_completed([ex.submit(one, t) for t in todo]):
            row = fut.result()
            n += 1
            if row is None:
                failed += 1
            else:
                buf.append(row)
            if len(buf) >= 100:
                flush()
            if n % 500 == 0:
                print(f"  zones {n:,}/{len(todo):,}  ({n / (time.time() - t0):0.1f}/s, {failed} failed)", flush=True)
    except BaseException:
        ex.shutdown(wait=False, cancel_futures=True)  # don't churn through the queue after an abort
        raise
    finally:
        flush()
    ex.shutdown(wait=True)
    if failed:
        print(f"{failed} lookups failed; re-run `zones` to retry them.", flush=True)
        sys.exit(2)
    print("zones complete; re-run `build` to merge.", flush=True)


# ============================================================== build stage ==
def title(s: str) -> str:
    return re.sub(r"\b([A-Z])([A-Z]+)\b", lambda m: m.group(1) + m.group(2).lower(), s or "")


def street_of(a: dict) -> str:
    ezi = (a.get("ezi_address") or "").strip()
    tail = f"{a.get('locality_name', '')} {a.get('postcode', '')}".strip()
    if tail and ezi.endswith(tail) and "/" in ezi.split(" ", 1)[0]:
        # "1/23-25 NARONG ROAD CAULFIELD NORTH 3161" -> "23-25 Narong Road" (keeps house-number ranges)
        return title(ezi[: -len(tail)].strip().split("/", 1)[1])
    num = f"{a.get('house_prefix_1', '')}{a.get('house_number_1', '')}{a.get('house_suffix_1', '')}".strip()
    road = " ".join(x for x in (a.get("road_name"), a.get("road_type"), a.get("road_suffix")) if x)
    return title(f"{num} {road}".strip())


def stage_build(args) -> None:
    mf_path = RAW / "manifest.json"
    if not mf_path.exists():
        sys.exit("nothing fetched yet - run `fetch` first")
    mf = json.loads(mf_path.read_text())
    plan_files = [RAW / n for n in mf["plan_parcels"]]
    agg = aggregate_plans(read_many(plan_files))
    cands = {k: v for k, v in agg.items() if is_candidate(v, args.min_lots, args.max_lots)}

    links = read_many([RAW / n for n in mf["links"]])
    by_parcel = defaultdict(set)
    degree = defaultdict(set)
    for l in links:
        by_parcel[l["parcel_pfi"]].add(l["property_pfi"])
        degree[l["property_pfi"]].add(l["parcel_pfi"])

    addr_rows = read_many([RAW / n for n in mf["addresses"]])
    addr = {}
    for a in addr_rows:  # prefer the primary address per property
        cur = addr.get(a["property_pfi"])
        if cur is None or (a.get("is_primary") == "Y" and cur.get("is_primary") != "Y"):
            addr[a["property_pfi"]] = a
    lga_names = {r["lga_code"]: r["lga"] for r in read_csv(RAW / "lga_names.csv")} \
        if (RAW / "lga_names.csv").exists() else {}
    zones = {r["plan_number"]: r for r in read_zone_rows(RAW / "zones.csv")}

    lots_out, plans_out = [], []
    for plan, p in sorted(cands.items()):
        lot_rows = []
        for r in sorted(p["_lots"], key=lambda r: (len(r["parcel_lot_number"]), r["parcel_lot_number"])):
            own = [pf for pf in by_parcel.get(r["parcel_pfi"], ()) if len(degree[pf]) == 1 and pf in addr]
            a = addr[sorted(own)[0]] if own else {}
            unit = f"{a.get('blg_unit_id_1', '')}{a.get('blg_unit_suffix_1', '')}"
            lot_rows.append({
                "parcel_pfi": r["parcel_pfi"], "plan_number": plan, "lot_number": r["parcel_lot_number"],
                "spi": r["parcel_spi"], "property_pfi": a.get("property_pfi", ""),
                "unit_address": title(a.get("ezi_address", "")), "unit_number": unit,
                "street_address": street_of(a) if a else "", "suburb": title(a.get("locality_name", "")),
                "postcode": a.get("postcode", ""), "unit_type": a.get("blg_unit_type", ""),
                "lat": a.get("lat", ""), "lon": a.get("lon", ""),
            })
        streets = Counter(l["street_address"] for l in lot_rows if l["street_address"])
        subs = Counter((l["suburb"], l["postcode"]) for l in lot_rows if l["suburb"])
        first = next((l for l in lot_rows if l["lat"] != ""), None)
        unit_types = Counter(l["unit_type"] for l in lot_rows if l["unit_type"])
        z = zones.get(plan, {})
        zc, zflag = zone_class(z.get("zone_code"))
        p.update({
            "lga_name": title(lga_names.get(p["lga_code"], "")),
            "street_address": streets.most_common(1)[0][0] if streets else "",
            "n_street_addresses": len(streets),
            "suburb": subs.most_common(1)[0][0][0] if subs else "",
            "postcode": subs.most_common(1)[0][0][1] if subs else "",
            "lat": float(first["lat"]) if first else None,
            "lon": float(first["lon"]) if first else None,
            "n_lot_addresses": sum(1 for l in lot_rows if l["unit_address"]),
            "unit_types": ", ".join(f"{k}:{v}" for k, v in unit_types.most_common()),
            "n_non_dwelling_lots": sum(v for k, v in unit_types.items() if k.upper() in NON_DWELLING_UNIT_TYPES),
            "n_flat_lots": sum(v for k, v in unit_types.items() if k.upper() in FLAT_UNIT_TYPES),
            "zone_code": z.get("zone_code", ""), "zone_description": title(z.get("zone_description", "")),
            "zone_class": zc, "residential_zone": zflag,
        })
        p["tier"], p["tier_notes"] = assign_tier(p)
        p["building_type_guess"] = (
            "stacked lots (flats/apartments)" if p["ground_level"] == 0
            else "flats (address unit type FLAT/APT)" if p["n_flat_lots"] * 2 >= max(p["n_lots"], 1)
            else "ground-level lots (townhouse/villa/unit style)" if p["ground_level"] == 1
            else "unknown")
        plans_out.append(p)
        lots_out.extend(lot_rows)

    write_outputs(plans_out, lots_out, args)


PLAN_COLS = [
    "plan_number", "plan_type", "plan_seq", "tier", "tier_notes", "n_lots", "n_common_property",
    "n_reserve", "n_road", "n_accessory", "registered", "cadastre_added_year", "ground_level",
    "building_type_guess", "street_address", "n_street_addresses", "suburb", "postcode",
    "lga_code", "lga_name", "lat", "lon", "n_lot_addresses", "unit_types", "n_non_dwelling_lots",
    "n_flat_lots", "zone_code", "zone_description", "zone_class", "residential_zone",
]
INT_PLAN_COLS = {
    "plan_seq", "n_lots", "n_common_property", "n_reserve", "n_road", "n_accessory", "registered",
    "ground_level", "n_lot_addresses", "n_street_addresses", "n_non_dwelling_lots", "n_flat_lots",
    "residential_zone", "cadastre_added_year",
}


def is_recent(p: dict, years: int = 3) -> bool:
    """New-ish plan: cadastre year is only meaningful for plans numbered ~PS700000 and up."""
    y = p.get("cadastre_added_year")
    return bool(y) and p["plan_seq"] >= 700000 and y >= datetime.now().year - years
LOT_COLS = [
    "parcel_pfi", "plan_number", "lot_number", "spi", "property_pfi", "unit_address", "unit_number",
    "street_address", "suburb", "postcode", "unit_type", "lat", "lon",
]


def write_outputs(plans, lots, args) -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    db = DATA / "strata_leads.sqlite"
    if db.exists():
        db.unlink()
    con = sqlite3.connect(db)
    con.executescript(f"""
        CREATE TABLE plans ({', '.join(c + ' ' + ('REAL' if c in ('lat', 'lon') else 'INTEGER' if c in INT_PLAN_COLS else 'TEXT') for c in PLAN_COLS)},
            PRIMARY KEY (plan_number));
        CREATE TABLE lots ({', '.join(c + (' REAL' if c in ('lat','lon') else ' TEXT') for c in LOT_COLS)},
            PRIMARY KEY (parcel_pfi), FOREIGN KEY (plan_number) REFERENCES plans(plan_number));
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
        CREATE INDEX idx_plans_tier ON plans(tier);
        CREATE INDEX idx_plans_suburb ON plans(suburb, postcode);
        CREATE INDEX idx_plans_lga ON plans(lga_name);
        CREATE INDEX idx_lots_plan ON lots(plan_number);
    """)
    con.executemany(f"INSERT INTO plans VALUES ({','.join('?' * len(PLAN_COLS))})",
                    [[p.get(c) for c in PLAN_COLS] for p in plans])
    con.executemany(f"INSERT INTO lots VALUES ({','.join('?' * len(LOT_COLS))})",
                    [[l.get(c) if l.get(c) != "" else None for c in LOT_COLS] for l in lots])
    ts = (RAW / "wfs_timestamp.txt").read_text() if (RAW / "wfs_timestamp.txt").exists() else ""
    meta = {
        "built_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source_wfs_timestamp": ts, "attribution": ATTRIBUTION,
        "licence": "CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)",
        "definition": f"plan with >=1 common-property parcel and {args.min_lots}-{args.max_lots} lot parcels; "
                      f"plan types {','.join(args.prefixes)}",
        "personal_information": "NONE - no owner names or contact details are collected or stored",
    }
    con.executemany("INSERT INTO meta VALUES (?,?)", meta.items())
    con.executescript("""
        CREATE VIEW qualified_plans AS SELECT * FROM plans WHERE tier IN ('A','B');
        CREATE VIEW leads_by_lga AS
            SELECT lga_name, tier, COUNT(*) AS plans, SUM(n_lots) AS lots FROM plans GROUP BY lga_name, tier;
    """)
    con.commit()

    def dump(name, rows, cols):
        with gzip.open(DATA / name, "wt", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(cols)
            for r in rows:
                w.writerow([r.get(c, "") if r.get(c) is not None else "" for c in cols])

    q = [p for p in plans if p["tier"] in ("A", "B")]
    qs = {p["plan_number"] for p in q}
    dump("qualified_plans.csv.gz", q, PLAN_COLS)
    dump("qualified_lots.csv.gz", [l for l in lots if l["plan_number"] in qs], LOT_COLS)
    dump("review_plans.csv.gz", [p for p in plans if p["tier"] in ("C", "X")], PLAN_COLS)
    dump("pipeline_plans.csv.gz", [p for p in plans if p["tier"] == "P"], PLAN_COLS)

    # Territory view: where the qualified plans are, and how many are recently registered.
    since = datetime.now().year - 3
    sub = defaultdict(lambda: {"plans": 0, "lots": 0, "recent_plans": 0})
    for p in q:
        s = sub[(p["suburb"] or "(unresolved)", p["postcode"] or "", p["lga_name"] or "")]
        s["plans"] += 1
        s["lots"] += p["n_lots"]
        s["recent_plans"] += int(is_recent(p))
    with open(DATA / "qualified_by_suburb.csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["suburb", "postcode", "lga", "qualified_plans", "lots", f"new_plans_since_{since}"])
        for (sb, pc, lga), s in sorted(sub.items(), key=lambda kv: -kv[1]["plans"]):
            w.writerow([sb, pc, lga, s["plans"], s["lots"], s["recent_plans"]])

    write_summary(con, args)
    tiers = Counter(p["tier"] for p in plans)
    print("\nBUILD COMPLETE")
    print(f"  plans: {len(plans):,}   lots: {len(lots):,}")
    print("  tiers:", ", ".join(f"{k}={tiers[k]:,}" for k in "ABCPX"))
    print(f"  qualified (A+B): {len(q):,} plans / {sum(p['n_lots'] for p in q):,} lots")
    print(f"  db: {db} ({db.stat().st_size / 1e6:0.1f} MB)")


def write_summary(con: sqlite3.Connection, args) -> None:
    """Regenerated on every build, so the numbers in docs can never go stale."""
    q = lambda s: con.execute(s).fetchall()
    meta = dict(q("SELECT key, value FROM meta"))
    tier_names = {"A": "A - residential zone verified", "B": "B - residential, zone not yet verified",
                  "C": "C - review (flats, reserves/roads, mixed zone, unresolved addresses)",
                  "P": "P - pipeline (plan proposed, not yet registered)", "X": "X - excluded (non-residential)"}
    L = [f"# Lead database summary\n", f"Built {meta['built_at_utc']} UTC from Vicmap data stamped "
         f"{meta.get('source_wfs_timestamp') or 'n/a'}.  Definition: {meta['definition']}.\n",
         f"> {meta['personal_information']}\n", "## Plans by tier\n", "| Tier | Plans | Lots |", "|---|---:|---:|"]
    for t, n, lots in q("SELECT tier, COUNT(*), SUM(n_lots) FROM plans GROUP BY tier ORDER BY tier"):
        L.append(f"| {tier_names.get(t, t)} | {n:,} | {lots:,} |")
    qn, ql = q("SELECT COUNT(*), COALESCE(SUM(n_lots),0) FROM plans WHERE tier IN ('A','B')")[0]
    L += [f"\n**Qualified (tiers A+B): {qn:,} plans / {ql:,} lots.**\n", "## Qualified plans by lot count\n",
          "| Lots | Plans |", "|---|---:|"]
    L += [f"| {a} | {b:,} |" for a, b in q("SELECT n_lots, COUNT(*) FROM plans WHERE tier IN ('A','B') GROUP BY 1 ORDER BY 1")]
    L += ["\n## Building type (qualified)\n", "| Guess | Plans |", "|---|---:|"]
    L += [f"| {a} | {b:,} |" for a, b in q("SELECT building_type_guess, COUNT(*) FROM plans WHERE tier IN ('A','B') GROUP BY 1 ORDER BY 2 DESC")]
    zc = dict(q("SELECT zone_class, COUNT(*) FROM plans GROUP BY 1"))
    L += ["\n## Planning-zone screen\n", "| Result | Plans |", "|---|---:|"]
    L += [f"| {k} | {v:,} |" for k, v in sorted(zc.items(), key=lambda kv: -kv[1])]
    L += ["\n## Newer qualified plans, by year first captured in the cadastre (plan age proxy)\n",
          "| Year | Plans |", "|---|---:|"]
    L += [f"| {a} | {b:,} |" for a, b in q("SELECT cadastre_added_year, COUNT(*) FROM plans WHERE tier IN ('A','B') AND plan_seq >= 700000 AND cadastre_added_year >= 2016 GROUP BY 1 ORDER BY 1")]
    L += ["\n## Top 20 LGAs (qualified)\n", "| LGA | Plans | Lots |", "|---|---:|---:|"]
    L += [f"| {a or '(unresolved)'} | {b:,} | {c:,} |" for a, b, c in q("SELECT lga_name, COUNT(*), SUM(n_lots) FROM plans WHERE tier IN ('A','B') GROUP BY 1 ORDER BY 2 DESC LIMIT 20")]
    L += ["\n## Top 20 suburbs (qualified)\n", "| Suburb | Postcode | Plans |", "|---|---|---:|"]
    L += [f"| {a} | {b} | {c:,} |" for a, b, c in q("SELECT suburb, postcode, COUNT(*) FROM plans WHERE tier IN ('A','B') AND suburb<>'' GROUP BY 1,2 ORDER BY 3 DESC LIMIT 20")]
    nl = q("SELECT COUNT(*), SUM(unit_address IS NULL) FROM lots")[0]
    L += ["\n## Data quality\n", f"- Lots without a resolved street address: {nl[1]:,} of {nl[0]:,} "
          f"({100 * nl[1] / max(nl[0], 1):0.1f}%) - their plans are held in tier C.",
          f"- Plans without coordinates: {q('SELECT COUNT(*) FROM plans WHERE lat IS NULL')[0][0]:,}",
          f"\n{ATTRIBUTION}\n"]
    (DATA / "SUMMARY.md").write_text("\n".join(L), encoding="utf-8")


# ================================================================ self-test ===
def selftest() -> None:
    P = lambda lot, **k: {"parcel_lot_number": lot, "parcel_road": "N", "parcel_accessory_lot": "N", **k}
    assert classify_parcel(P("CM1")) == "common_property"
    assert classify_parcel(P("CPH01")) == "common_property"
    assert classify_parcel(P("RES1")) == "reserve" and classify_parcel(P("R2")) == "reserve"
    assert classify_parcel(P("RD1")) == "road" and classify_parcel(P("1", parcel_road="Y")) == "road"
    assert classify_parcel(P("7", parcel_accessory_lot="Y")) == "accessory"
    assert classify_parcel(P("A")) == "lot" and classify_parcel(P("12")) == "lot"
    assert plan_prefix("PS732626") == "PS" and plan_seq("PS732626") == 732626
    rows = [dict(P(l), parcel_pfi=str(i), parcel_plan_number="PS1", parcel_status="A", parv_z_level="G",
                 parcel_lga_code="341", parcel_pfi_created="2024-03-01T00:00:00Z")
            for i, l in enumerate(("CM1", "1", "2", "3", "4", "5"))]
    plan = aggregate_plans(rows)["PS1"]
    assert (plan["n_lots"], plan["n_common_property"], plan["registered"], plan["ground_level"]) == (5, 1, 1, 1)
    assert is_candidate(plan) and not is_candidate(dict(plan, n_lots=7)) and not is_candidate(dict(plan, n_lots=2))
    assert not is_candidate(dict(plan, n_common_property=0))
    assert plan["cadastre_added_year"] == 2024
    this_year = datetime.now().year
    assert is_recent(dict(plan, plan_seq=920000, cadastre_added_year=this_year))
    assert not is_recent(dict(plan, plan_seq=300000, cadastre_added_year=this_year))  # digitisation-era numbers
    assert not is_recent(dict(plan, plan_seq=920000, cadastre_added_year=this_year - 10))
    assert zone_class("GRZ1") == ("residential", 1) and zone_class("IN3Z") == ("non_residential", 0)
    assert zone_class("C1Z") == ("mixed_other", None) and zone_class("") == ("unchecked", None)
    assert zone_class("HCTZ2") == ("residential", 1) and zone_class("PRZ4") == ("mixed_other", None)
    assert zone_class("TZ1") == ("residential", 1) and zone_class("TRZ1") == ("non_residential", 0)
    assert aggregate_plans(rows + rows)["PS1"]["n_lots"] == 5  # duplicated input must not inflate counts
    base = dict(plan, n_lot_addresses=5, zone_code="", residential_zone=None, n_non_dwelling_lots=0)
    assert assign_tier(dict(base, n_non_dwelling_lots=3))[0] == "X"   # 3 of 5 lots are shops/factories
    assert assign_tier(dict(base, n_non_dwelling_lots=1))[0] == "C"   # mixed -> review
    assert assign_tier(base)[0] == "B"
    assert assign_tier(dict(base, zone_code="GRZ1", residential_zone=1))[0] == "A"
    assert assign_tier(dict(base, zone_code="IN1Z", residential_zone=0))[0] == "X"
    assert assign_tier(dict(base, registered=0))[0] == "P"
    assert assign_tier(dict(base, ground_level=0))[0] == "C"
    assert assign_tier(dict(base, n_lot_addresses=4))[0] == "C"
    assert title("1/8 HILLSIDE CRESCENT MARIBYRNONG 3032") == "1/8 Hillside Crescent Maribyrnong 3032"
    assert street_of({"ezi_address": "1/23-25 NARONG ROAD CAULFIELD NORTH 3161",
                      "locality_name": "CAULFIELD NORTH", "postcode": "3161"}) == "23-25 Narong Road"
    assert street_of({"ezi_address": "16 LEILA STREET PRAHRAN 3181", "locality_name": "PRAHRAN", "postcode": "3181",
                      "house_number_1": "16", "road_name": "LEILA", "road_type": "STREET"}) == "16 Leila Street"
    import tempfile
    with tempfile.TemporaryDirectory() as td:  # a killed run can leave a torn last line
        zp = Path(td) / "zones.csv"
        zp.write_text("plan_number,zone_code,zone_description,lga\nPS1,GRZ1,General Residential Zone,X\n"
                      "PS2,NRZ1,Neighbourhood Res", encoding="utf-8")
        assert [r["plan_number"] for r in read_zone_rows(zp)] == ["PS1"]
    print("selftest OK")


# ====================================================================== CLI ===
def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("stage", choices=["fetch", "build", "zones", "all", "selftest"])
    ap.add_argument("--prefixes", default=",".join(DEFAULT_PREFIXES), help="plan types to include")
    ap.add_argument("--min-lots", type=int, default=MIN_LOTS)
    ap.add_argument("--max-lots", type=int, default=MAX_LOTS)
    ap.add_argument("--sample", type=int, default=0, help="pilot: random sample of N plans")
    ap.add_argument("--limit", type=int, default=0, help="zones: only look up N plans")
    ap.add_argument("--clean", action="store_true", help="delete cached raw data first")
    args = ap.parse_args()
    args.prefixes = tuple(x.strip().upper() for x in args.prefixes.split(",") if x.strip())
    if args.stage == "selftest":
        return selftest()
    if args.clean and RAW.exists():
        shutil.rmtree(RAW)
    if args.stage in ("fetch", "all"):
        stage_fetch(args)
    if args.stage in ("build", "all"):
        stage_build(args)
    if args.stage == "zones":
        stage_zones(args)


if __name__ == "__main__":
    main()
