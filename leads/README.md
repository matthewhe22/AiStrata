# StrataFlow lead database: small Victorian owners corporations

A **property-level** database of every Victorian plan of subdivision that has an owners
corporation (OC) and **3 to 6 lots** (typically townhouse / villa-unit groups), built from
Victoria's open Vicmap data. Each plan is a prospective StrataFlow "OC workspace"; each lot
is one prospective lot-owner seat.

**It contains no personal information: no owner names, phone numbers or emails.** See
[Why there are no owner names](#why-there-are-no-owner-names) and
[Reaching the owners lawfully](#reaching-the-owners-lawfully).

Current numbers are regenerated on every build in [`data/SUMMARY.md`](data/SUMMARY.md).

## What you get (`leads/data/`)

> **Keep the generated data private.** This repository is public and the outputs list ~170,000 residential
> lot addresses, so everything in `leads/data/` except `SUMMARY.md` is git-ignored. Regenerate it locally
> with `leads/run_full.sh`, or store it somewhere private.

| File | Contents |
|---|---|
| `strata_leads.sqlite` | The database (`plans`, `lots`, `meta`; views `qualified_plans`, `leads_by_lga`) |
| `qualified_plans.csv.gz` | Tier A+B plans: one row per OC, with address, suburb, LGA, lot count, coordinates, zone |
| `qualified_lots.csv.gz` | One row per lot (unit address + coordinates) for the qualified plans |
| `qualified_by_suburb.csv` | Territory view: qualified plans / lots / new plans per suburb |
| `review_plans.csv.gz` | Tier C/X plans kept for audit (flats, mixed zones, non-residential) |
| `pipeline_plans.csv.gz` | Tier P: plans lodged but **not yet registered**, i.e. OCs about to exist |

### Tiers

| Tier | Meaning |
|---|---|
| **A** | Registered, residential planning zone verified, all lot addresses resolved |
| **B** | As A but zone not yet verified (run the `zones` stage to promote to A / demote to X) |
| **C** | Needs review: stacked lots, reserves/roads, mixed zone (e.g. C1Z, PRZ), unresolved addresses, some shop/factory unit types |
| **P** | Pipeline: parcels still `Proposed`; the OC does not exist yet (target the developer/builder). Not zone-screened. |
| **X** | Excluded: industrial / public-use / rural zone, or most lots are shops, factories, warehouses, offices or car spaces |

"Qualified" = tiers **A + B**.

## How a plan qualifies

1. Pull every parcel labelled common property (`CM…`) from `v_parcel_mp`, which identifies the plans that have an OC.
   Per [Consumer Affairs Victoria](https://www.consumer.vic.gov.au/housing/owners-corporations/buying-into-an-owners-corporation/what-is-an-owners-corporation),
   an OC "is automatically created when a plan of subdivision containing common property is registered at Land Use Victoria".
2. Pull all parcels of those plans (plan types `PS`, `SP`, `CS`) and classify each as lot / common property / reserve / road / accessory lot.
3. Keep plans with **3 to 6 lot parcels** and at least one common-property parcel.
4. Join lots → properties (`parcel_property`) → street addresses and coordinates (`address`); ignore "master" properties that link to many lots.
5. Screen out non-dwellings using Vicmap unit-type codes (`SHOP`, `FCTY`, `WHSE`, `OFFC`…).
6. (`zones` stage) look up the planning zone at each plan's address point (`plan_zone`): `GRZ/NRZ/RGZ/MUZ/LDRZ/R1Z-R3Z/UGZ/ACZ/HCTZ/TZ` count as residential; `IN1Z-IN3Z`, `PUZ`, `FZ`, `TRZ` and similar are excluded; everything else (e.g. `C1Z`, `C2Z`, `PRZ`, `RLZ`, `CCZ`) goes to review.

## Why there are no owner names

I checked every source you named. Owner identities are not available lawfully for this purpose:

* **realestate.com.au** never publishes who owns a property (only agents/listing data), and its
  [Terms of Use](https://about.realestate.com.au/terms-use/) prohibit using "any automated device, software, process or means to access, retrieve, scrape, or index" the platform. Its `robots.txt` carries a similar notice.
* **Registered proprietor names** exist only in the Victorian land register (LANDATA). The licence conditions that LANDATA resellers pass on
  (e.g. [Confirm, Schedule 7](https://www.confirm.com.au/legal/terms-and-conditions/landata-schedule-7/)) state the customer "must not use the Licensed Material to prepare, update or verify mailing lists, list brokering or to assist in direct marketing or promotions".
  A named-owner prospect list built from title searches would breach that licence.
* **The OC's own register of lot owners** (names and addresses) may be inspected only by a lot owner, a mortgagee, a buyer, or their representative
  ([Consumer Affairs Victoria](https://www.consumer.vic.gov.au/housing/owners-corporations/finance-insurance-and-record-keeping/records)).

Outreach to individuals is also regulated by the Spam Act 2001 (email/SMS need consent and an unsubscribe) and, depending on your turnover and activities, the Privacy Act 1988 (APP 7, direct marketing). This is general information, not legal advice.

## Reaching the owners lawfully

The dataset gives you the *address* of every target lot, which is enough for the channels that actually convert:

1. **Letterbox / "The Owner" mail** to the lot addresses (`qualified_lots.csv.gz`) with a QR code and the **plan number** as the code (e.g. `PS732626`). It uses only open address data. Note that tenanted lots reach the tenant; ask them to pass it to the owner.
2. **An address checker as lead magnet**: "Enter your address, see your OC's plan, lot count and obligations." The DB powers it, and the owner who engages gives their details *with consent*.
3. **Invite-the-neighbours loop**: with 3–6 lots per plan, one signed-up owner can invite the others from inside StrataFlow. The plan number lets you pre-create the workspace.
4. **Developers and builders** (businesses, not individuals): `pipeline_plans.csv.gz` and plans in `qualified_plans.csv.gz` with a recent `cadastre_added_year` identify OCs about to be, or just, formed.
5. **Partners** who legitimately handle owner relationships: OC managers, conveyancers who order OC certificates, insurance brokers, buyer's agents.
6. If you ever need named-owner data, buy it only from a source whose licence expressly permits marketing use, and do a privacy assessment first.

## Reproduce / refresh

Python 3.9+, standard library only. The only host needed is `opendata.maps.vic.gov.au` (the open-data WFS; 4–6 parallel requests, cached, retried with backoff).

```bash
python3 -I leads/build_vic_oc_leads.py selftest        # offline logic checks
python3 -I leads/build_vic_oc_leads.py all --sample 400 # 2-minute pilot on a random sample
leads/run_full.sh                                       # statewide: fetch + build + zone screen + build (~2 h, resumable)
python3 -I leads/build_vic_oc_leads.py build            # rebuild outputs from cached raw data (seconds)
python3 -I leads/build_vic_oc_leads.py all --min-lots 2 # widen to 2-lot OCs (dual occupancy)
```

Raw responses are cached in `leads/data/raw/` (git-ignored) and `build` reads only the batches listed in its manifest, so a pilot can never contaminate a full build.

## Lead explorer website

A password-protected dashboard over this database (map, filters, charts, CSV export, downloads) is built
and deployed from [`leads/site/`](site/README.md) to `leads.strataflow.work`. The generated site bundle is
git-ignored like the rest of `leads/data/`.

## Example queries

```bash
sqlite3 leads/data/strata_leads.sqlite
```
```sql
-- Where to start: suburbs with the most qualified plans, and how many are new
SELECT suburb, postcode, COUNT(*) plans, SUM(n_lots) lots
FROM qualified_plans GROUP BY 1,2 ORDER BY plans DESC LIMIT 20;

-- 5-6 lot plans in one LGA, newest plan numbers first (candidates for a pilot mail-out)
SELECT plan_number, street_address, suburb, n_lots, zone_code
FROM plans WHERE tier = 'A' AND n_lots >= 5 AND lga_name = 'Darebin' ORDER BY plan_seq DESC LIMIT 50;

-- Every lot address in one plan (the mail-merge list for a letterbox drop)
SELECT unit_address FROM lots WHERE plan_number = 'PS732626' ORDER BY lot_number;
```

## Key columns

`plans`: `plan_number` (PS/SP/CS id, the OC key) · `tier`, `tier_notes` · `n_lots`, `n_common_property`, `n_reserve`, `n_road` · `street_address`, `suburb`, `postcode`, `lga_name`, `lat`, `lon` · `building_type_guess` · `zone_code`, `zone_class`, `residential_zone` · `cadastre_added_year` (plan-age proxy) · `plan_seq` (higher = newer plan number).
`lots`: `parcel_pfi`, `plan_number`, `lot_number`, `spi`, `unit_address`, `unit_number`, `unit_type`, `lat`, `lon`.

## Limits you should know about

* **OC detection = a common-property parcel exists.** OCs created on plans with no common property are missed.
* **Lot counts are parcels, not titles.** Staged developments and OCs that span several plans can be under- or over-counted; car-space lots are excluded only when Vicmap flags them accessory.
* **"Townhouse" is inferred** (ground-level lots with ordinary unit addresses), not confirmed. Small walk-up flats can appear; they are labelled `flats` when addresses say FLAT/APT.
* **Zone check uses one point per plan.** Tier B plans have not been zone-checked yet.
* **Plan age is a proxy.** `parcel_reg_date` in the open data is *not* the plan's registration date, so it is not used. `cadastre_added_year` is reliable for plans from about PS600000 (c.2006) and reflects digitisation years for older ones.
* **Owner-occupier vs investor is unknown** from open data.
* **Spot-check:** three random plans were compared with public listing pages. Two matched exactly; for the third, a third-party building profile counted one more "property" than the 5 lots registered on the plan.

## Attribution

Contains Vicmap Property, Vicmap Address and Vicmap Planning data © State of Victoria (Department of Transport and Planning), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Keep this notice with any redistribution.
