# StrataFlow Portal — Self-Managed OC Portal

_Product name shown to users: **StrataFlow Portal**. The repository and code keep the `aistrata`/`oc-` names internally._

A one-stop portal for **owners corporations in Victoria that are run by the lot owners themselves**,
with no professional OC manager. It is designed first for **3-lot OCs (tier 4)** and also handles
2-lot (tier 5) and other small tier 4 OCs (up to 9 lots).

Live path: `https://strataflow.work/oc/` · demo with no sign-in: `/oc/?demo=1`.

> General information based on the *Owners Corporations Act 2006* (Vic) and the
> *Owners Corporations Regulations 2018*. It is not legal advice. Section numbers were checked
> against the AustLII consolidation in November 2026; approved forms and fee units must be
> confirmed with Consumer Affairs Victoria each financial year.

---

## What owners can do

| Area | What the portal does | Law |
|---|---|---|
| **Compliance calendar** | Works out every obligation for the OC's tier from its own records: AGM due date, notice deadlines, budget, fee run, financial statements, insurance renewals, 5-year valuation, certificate deadlines, arrears steps, open repairs, disputes. Overdue / due-soon / upcoming, each with the section, why it matters and the next step. | s 7, 7A |
| **Lots & register** | Lots, owners, joint owners, agents, addresses for service, entitlement and liability, ownership history on sale, contracts, notices/orders served on the OC. Prints the statutory register; CSV export. | s 147–148 |
| **Budget & fees** | Draft budget (admin + maintenance funds, ex GST) → approval **only with a passed resolution** → fee run split by lot liability, GST grossed up when registered, reconciled to the budget to the cent. Special levies. | s 23, 24, 28 |
| **Levies & arrears** | Per-lot balances; the statutory ladder *fee notice (28 days) → final notice → VCAT*. Final notices are blocked until legally available. Penalty interest only if adopted by resolution and capped at the Penalty Interest Rates Act rate. Printable fee notice and final notice with every element the sections require. | s 29, 31, 32, 163 |
| **Bank import** | Upload the OC account's CSV export (CBA, NAB, ANZ, Westpac and other Australian formats). Deposits are matched to fees by the lot reference on fee notices or by amount, already-recorded payments are flagged, and the administrator confirms before anything is saved (all or nothing). | s 28 |
| **Money** | Cash book (levy receipts post automatically), opening balances, **every expense needs an approval record** (the chairperson alone has no spending authority), duplicate-invoice guard, CSV export, financial statements (income & expenditure per fund, statement of position, budget vs actual), GST summary when registered. | s 27, 33, 34 |
| **Meetings & votes** | AGM scheduling with the s 71 agenda pre-built; 14-day notice enforced; notice pack (agenda, special-resolution text, proxy form, quorum maths, documents list); attendance and quorum; automatic tallies (ordinary, special, unanimous, interim, interim special); minutes with the s 78(4) notice when there was no quorum. **Ballots** with 14-day notice and quorum-of-returns rule — ideal for 3 lots. Owners vote for their own lot. | s 69–99 |
| **Insurance** | Building and public liability policies, $20m PL minimum check, renewal reminders, 5-yearly valuations (added to the AGM agenda). Tier 5 exemption explained. | s 59, 60, 65 |
| **Repairs** | Any owner can report, with up to 8 photos (owners: PNG/JPEG/WebP ≤ 3 MB, on repairs they reported); quotes; approval needs a resolution or recorded authority; history log. | s 46, 52 |
| **Fire safety** | Essential safety measures register for buildings other than houses/outbuildings (e.g. class 2 apartments): measures with service intervals, service log with defects, annual essential safety measures report due before the anniversary (13 June for pre-1994 buildings), reminders. | Building Regulations 2018 Pt 15 |
| **Rules** | Propose a change with the full consolidated rules → link the special resolution → secretary-certified copy (s 142) → record lodgement with Land Use Victoria → record when registered (rules take effect from then). Reminders to lodge. | s 138–142 |
| **OC certificates** | Request register, fee capped at the statutory maximum for the turnaround, 10-business-day deadline from payment, certificate generated from records with the required attachments list; fee posts to the cash book. | s 151 |
| **Disputes** | Part 10 as a checked sequence: complaint → grievance meeting → OC decision (act / VCAT / no action — enforcement only after the grievance process failed and on recorded reasonable grounds) → s 154 notice with reasons, or s 155 notice to rectify (28 days, copy to the owner when the respondent is a tenant) → s 157 final notice after the 28 days → decision notified to both parties → VCAT. Each notice prints with the required content; deadlines appear in the compliance calendar; reported to the AGM. | s 152–159 |
| **Documents** | Records vault (PDF/images/Office up to 5 MB, or links), 7-year retention warning on delete. | s 144–146 |
| **Email** | Invitations, fee and final notices, AGM/SGM notice packs, ballots, minutes and s 97 notices can be emailed from the portal. The underlying step is validated first (e.g. no final notice before s 32 allows it), and notices go only to owners who agreed to receive them by email — the portal lists who needs a printed copy. Every email is logged (administrators only). | s 31, 32, 72, 85, 97; Electronic Transactions (Victoria) Act 2000 |
| **Reminders** | A daily cron Worker asks the portal to email administrators what is overdue or due within 7 days — weekly, or immediately when something new becomes overdue; silent when nothing is due. Can be turned off per OC. | — |
| **Getting started** | New OCs see an ordered set-up checklist (register, office holders, bank, invites, email consent, insurance, opening balance, budget, approval, fees, AGM) instead of a compliance score; anything already due on the day the OC joined gets 30 days before it shows as overdue. | — |
| **Ask StrataFlow** | Q&A grounded in the Act and the OC's own data. Uses Claude when `ANTHROPIC_API_KEY` is configured; otherwise a deterministic rules engine with section citations that declines to guess. | — |
| **Access** | Administrators (office holders) change records; owners view records, vote in ballots for their own lot, report repairs and raise complaints. People join only through a **single-use invite link** (expires after 14 days) — an email address never grants access. Owners get an allowlisted view: other owners' contact details, previous owners, other people's complaints and who-did-what are hidden. Full audit trail with no personal details in summaries. | s 146 |
| **Proxies** | Proxy register: individual only, prescribed form confirmed, effective from the first meeting after delivery, lapses after 12 months, one other owner per proxy holder in OCs of ≤ 20 lots, no proxies held by owners in arrears. | s 89C, 89D |

### Why 3 lots is special

The portal shows the thresholds for the actual OC. For 3 lots with one vote each:
quorum = **2 lots** (s 77); a special resolution at a meeting needs **all 3** (75% of 3, s 96),
or an interim special resolution with 2 for and 0 against (s 97); by ballot a special resolution
is 75% of **lot entitlement**, so the answer depends on the plan's entitlements.

---

## Architecture

```
oc-core/            Pure domain engine (no dependencies, runs in browser + Workers)
  src/law.js          Tiers, statutory constants, fee-unit caps, section summaries
  src/model.js        OC document shape + selectors
  src/levies.js       Fee run (largest-remainder allocation), balances, arrears ladder, interest
  src/voting.js       Quorum, thresholds, tallies (s 77, 78, 86, 89, 95–97)
  src/compliance.js   Obligation calendar derived from data
  src/finance.js      Fund balances, financial statements, GST summary
  src/commands.js     applyCommand(): every write, validated, permission-checked, audited
  src/invariants.js   Health checks adapted from the OC System Foundation invariants
  src/documents.js    Printable fee/final notices, AGM notice pack, minutes, ballot, register,
                      s 151 certificate, financial statements
  src/assistant.js    Grounding for Claude + offline rules answers
  src/seed.js         3-lot demo OC (built through applyCommand)
  test/core.test.js   24 unit tests
oc-portal/src/      React UI (bundled by esbuild into website/oc/app.js)
website/oc/         Portal shell + CSS (served by Cloudflare Pages)
website/functions/api/oc/   Pages Functions: list, create, get, action, file, assistant
website/functions/api/_lib/oc-store.js   KV storage, membership, invites, optimistic concurrency
tests/oc-api.test.mjs        API integration test (auth, invites, permissions, 409s, files)
scripts/oc-dev-server.mjs    Local server: static site + real Functions on an in-memory KV
```

Design rules taken from the OC System Foundation pack:

- **Every write goes through one command engine** (`applyCommand`) — same code in the browser
  demo and in production; every write is versioned, re-read after saving and audited.
- **Statutory outputs are reproducible** — notices, statements, register and certificates are
  generated from stored data only, never hand-edited.
- **Money is integer cents** and fee runs reconcile to the budget to the cent (invariant tested).
- **Human gates are explicit** — budget approval, special levies, penalty interest and work
  approval need a passed resolution; expenses need an approval record; deleting records needs
  confirmation.
- **The law outranks configuration** — interest rate cap, certificate fee cap, 14-day notice,
  28-day final-notice gate and PL minimum are enforced in the engine, not in the UI.
- **Silence is a state** — the calendar says "all caught up" rather than inventing work.

### Storage (Cloudflare KV, binding `SF_KV` — the same namespace used for accounts)

| Key | Value |
|---|---|
| `oc:<ocId>` | The OC document (JSON, `version` for optimistic concurrency) |
| `userocs:<userId>` | OC ids a user belongs to |
| `ocfile:<ocId>:<fileId>` | Uploaded file (base64, ≤ 5 MB) |

A 3-lot OC's document is a few hundred KB at most after years of use, well within KV limits.

### Optional: Durable Object storage (atomic saves)

`worker-oc-store/` hosts a Durable Object class `OcDocument` — one object per OC. When the
Pages project has a Durable Object binding named **`OC_DO`**, every save is an atomic
compare-and-set on the document version, so two people saving at the same moment can never
overwrite each other (one gets "someone else changed this — refresh"). Without the binding
the portal keeps working on KV exactly as before.

1. `cd worker-oc-store && npx wrangler deploy`
2. Pages → Settings → Bindings → Durable Object: variable `OC_DO`, class `OcDocument`, script `aistrata-oc-store`.
3. Redeploy Pages. Existing OCs are read from KV until their next save, which moves them into
   the Durable Object; KV keeps a mirror copy (used by reminders and as a backup).

### What was carried over from EasiStrata (reference repo)

| EasiStrata | AiStrata equivalent |
|---|---|
| `scripts/billing/billing_cal.py` (`BillingCal`, `allocate_levy`, 28-day billing lead, GST ×1.1, admin/maintenance accounts) | `oc-core/src/levies.js` — same model, but exact to the cent and no MySQL |
| `property.models` (`Property`, `Lot`, `OCMaster`, `LotOCMap` entitlement/liability) | `oc-core/src/model.js` lots/profile |
| `strata.models.AGM` + `scripts/agm/agm_notice.py` validation (budget, insurance, last minutes) | `commands.createMeeting` + `documents.meetingNotice` + compliance checks |
| `scripts/oc_cert/oc_cert.py` (rules, last AGM minutes, statement of advice, FS, certificate of currency) | `documents.certificateDoc` attachments list |
| `strata.models.Insurance` | `insurance` records with s 148(j) fields |
| `finance` invoices/billing/GL | simplified cash book + statements suited to a 3-lot OC |

---

## Running locally

```bash
npm install                  # root: React, esbuild
(cd website && npm install)  # Functions: @anthropic-ai/sdk
npm test                     # 24 domain tests + API integration test
npm run oc:dev               # builds and serves http://localhost:8788/oc/
```

Optional: `ANTHROPIC_API_KEY=... npm run oc:dev` to use Claude for "Ask AiStrata".

## Deploying (Cloudflare Pages project `strataflow`)

`bash website/deploy.sh` now builds `website/oc/app.js` and installs the Functions' dependencies
before uploading. Project settings needed (Pages → Settings):

1. **KV binding** `SF_KV` (already used by accounts).
2. **Compatibility flag** `nodejs_compat` (already required by the auth Functions).
3. **Secret** `SESSION_SECRET` (already set).
4. **Email** (optional — without it the portal shows print + "record as given" only):
   - Secret `RESEND_API_KEY` (resend.com) and variable `EMAIL_FROM`, e.g. `AiStrata <notices@strataflow.work>` — verify the sending domain in Resend (SPF/DKIM DNS records on the Cloudflare zone).
   - Variable `SITE_URL` = `https://strataflow.work` (used in invitation links).
   - Cloudflare Email Routing's `send_email` binding is not used: it can only deliver to addresses verified in the account.
5. **Reminders** (optional): secret `CRON_SECRET` on the Pages project, then deploy `worker-reminders/` (`npx wrangler deploy`, `npx wrangler secret put CRON_SECRET` with the same value). It calls `POST /api/oc/digest` daily at 21:30 UTC.
6. *(Optional)* **Secret** `ANTHROPIC_API_KEY` — enables Claude answers (model `claude-opus-5-5`,
   server-side refusal fallback on). Only a data-minimised snapshot is sent: no owner emails,
   phone numbers or bank details. Without the key the rules engine answers.

After deploy, `GET /api/oc/list` should return `401` JSON when signed out.

## Review round 1 (Nov 2026) — what changed

Four reviews (lot owner, engineer, UX designer, Victorian OC manager) found gaps; the P0 and P1 items are fixed:

- **Security:** invite links replace email matching (account-takeover fix); membership bound to user id; owner view built from an allowlist; owners always act as their own lot; versions mandatory on writes; per-collection and document size caps; soft rate limits on actions, uploads, joins and the assistant; `javascript:` links rejected; base64 uploads validated; unknown command names (`constructor`, `__proto__`) rejected.
- **Integrity:** a meeting can only be recorded as held after a recorded notice and the 14-day period, and its date becomes the date it was held; meeting votes are recorded at/after the meeting; admins entering another lot's ballot vote must record evidence or a ballot proxy; ballots cannot be force-closed early; motion templates with blanks are rejected; the arrears ladder and interest start only from a *recorded* fee notice; statements start at a mid-year opening balance and reconcile against the cash book independently; certificate fees post once; no payments on voided fees; exact decimal money parsing.
- **Law (checked against AustLII):** s 7A(2) special = unanimous for two lots; s 97(1)/(1A) interim special resolutions (meeting and ballot), s 97(4) notice and s 97(5) petitions; s 78(4) challenge by SGM; s 89B(3) four-business-day rule; s 89C/89D proxy rules; s 24(4) special resolution above twice annual fees, s 24(2A) benefit and s 24(2B) particular-use allocation, s 24(5) urgent works; s 29 interest only by general-meeting resolution about interest, waiver decisions reported to the AGM; s 18 (as amended 2026) resolution type for VCAT proceedings; s 59–63 insurance logic incl. multi-level (s 61) and the s 61A/s 63 unanimous-resolution exceptions; s 66 first meeting within 6 months; tier counted on occupiable lots; AGM notice pack attaches statements, proposed budget, previous minutes and reports (s 72(2)); s 151 certificate adds funds, liabilities, contracts/services, register-inspection statement and last-AGM resolutions; additional-certificate fee caps; each resolution authorises one purpose (and one use for budgets/levies) and must be in force.

Round 2 added email delivery (invites, notices with consent, reminders), the getting-started checklist, grouped and role-specific navigation, and accessibility fixes (dialog focus/trap and focus return, a bug where dialogs re-focused the first field on every keystroke, WCAG AA colour contrast, visible focus rings, skip link, `aria-current`/`aria-expanded`/`aria-pressed`, keyboard tabs, dismissible toasts, mobile drawer with scrim and Escape, documents open with a Print button instead of auto-printing, "Option available" instead of "Overdue" for optional arrears steps, health score never green while something is overdue).

Round 9 acted on research into small-OC owner pain points (one owner doing everything, not knowing what applies, insurance gaps, awkward fee chasing, deadlock, unapproved changes, certificates on sale, manager cost): to-dos can be assigned to a lot owner, who can mark them done (`assignObligation`; owners may `completeObligation` only for items assigned to their lot); an insurance health check (`insuranceHealth`) on the Insurance page, including owners' own building policies where lots insure themselves (tier 5, s 61A/s 63) and the insured name on the OC policy; written approval requests for alterations and use of common property (`requestApproval` by owners, `decideApproval` by office holders, refusals need reasons, printable decision letter — model rules 4.1, 4.3, 5.2); guidance when votes are evenly split or in two-lot OCs. The landing page gained a "Sound familiar?" section and a light hero illustration instead of a full screenshot, plus an enquiry pop-up.

Round 8 checked the OC certificate and fee notice against the primary sources (Act s 151 and s 21(2A); Regulations 2018 reg 14, 16, 17, Schedules 2 and 3; CAV fee notice form). The certificate now states every reg 16 item (a)–(p) — including the date fees are paid up to, special levies with the date struck, insurance with buildings covered / building amount / public liability / renewal date, the s 63 resolution date, total funds, liabilities, contracts and service agreements separately, unsatisfied notices from the last 12 months, proceedings and likely proceedings, manager and administrator — and attaches the rules in full (recorded consolidated rules, or the model rules verbatim from `oc-core/src/forms.js`), the Schedule 3 statement verbatim, and the last AGM resolutions and minutes, with the s 151(4)(b)(v) register statement and a common-seal execution block witnessed by the chairperson. The fee notice now lists arrears and accrued interest in its fee/charge/interest/arrears table, keeps the first due date at least 28 days after the notice, and shows the GST amount when registered. Dispute text updated to model rule 7 (meeting within 28 days, 2021 amendments).

Round 7 (SEO/GEO 2) added a guides hub `/guides/` and four topic guides (fee notices, AGMs, OC certificates, two-lot OCs) generated by `scripts/build-guides.mjs` (edit the content there and re-run; facts must match `oc-core/src/law.js`), shared `guides/guide.css`, related-guide links, a guides section on `/self-managed`, `llms-full.txt` with every guide's summary and Q&A, more AI crawlers allowed in `robots.txt`, and sitemap entries.

Round 16 (batch 7 — authority without a manager, checked against AustLII):
- **Delegations (s 11):** Settings → Delegations records who the OC has authorised (secretary, chairperson, committee or a lot owner) to give notices, operate the bank account, pay expenses, sign contracts or keep records — by general-meeting resolution (recorded in the minutes, s 11(4)) or by written instrument; revocable. New motion purpose "Delegation" and template "Delegate notices and bank account". A calendar suggestion appears when none is recorded (never emailed). The fee-notice screen shows whether a notice delegation is in force.
- **Bank account guidance (s 27)** in Settings: OC opens its own account in its own name; what banks usually ask for; two signatories.
- **Statements:** portal and landing footers say StrataFlow Portal is software the OC uses itself — StrataFlow is not an OC manager and never holds OC money.
- **Q&A guide** `/guides/owners-corporation-without-a-manager-victoria`: no manager needed for tiers 2–5 (s 119), OC fixes fees (s 23) and gives fee notices (s 31), opens its own bank account (s 27), registration only for paid managers (s 178, s 119(2),(5)), paying an owner to manage, delegation (s 11), StrataFlow is not a manager. Linked from the landing FAQ, guides hub, main guide, `llms.txt` and the sitemap.

Round 15 (batch 6 — loose ends, checked against the AustLII consolidation):
- **s 78(4) fix:** an interim resolution referred to a special general meeting now takes effect if confirmed there (*Confirmed at SGM*), has no effect if not confirmed, or takes effect 28 days after the SGM notice if the meeting is not held in time. Previously it never took effect.
- **Posted interest** is included on the final fee notice and in a VCAT recovery claim.
- **Emails** to several owners are sent four at a time (each carries its own PDF, so the provider's batch API cannot be used).
- **Developer handover** checklist shows for every OC until complete.
- **Tax summary:** the treasurer can classify each income category (member / outside / not sure); the portal remembers it.
- **AGM agenda** adds the appointment of a manager (s 71(2)(b)) and, for tiers 4–5, the optional audit or review decision (s 35(5)).
- **Wording:** AGM needed in any year the OC receives or pays out money (s 69(1)); $20m public liability cites s 60(3); s 158 delivery methods and electronic notice; arrears and voting (s 89B); s 78(4) timing; audit by AGM resolution (s 35(5)) — across the landing page, guides, `llms.txt` and the portal.

Round 14 (review batch 5 — money controls, tax, sales, developer handover):
- **Bank reconciliation** (Money → Cash book → *Reconcile with bank…*): compare the statement balance with the cash book on a date; a difference needs an explanation; history kept; a quarterly reminder appears in the compliance calendar.
- **Budget overrun alerts:** an expense category more than 10% (and $100) over its budget line shows in the compliance calendar.
- **Tax summary** tab: member (mutual) income, outside income such as bank interest, income to check, and GST turnover against the $75,000 registration threshold — general information for the treasurer/accountant, not tax advice.
- **Record a sale…** (Lots & register): guided — lot and settlement date (with certificate and fees-owing check), new owner's details and email consent, then next steps (fee notice to the buyer, invite them, file the Notice of Acquisition, replace any office the seller held).
- **Developer handover** (Documents, for plans registered in the last two years): the s 67 documents and s 67A disclosure, ticked off as received.

Round 13 (review batch 4 — admin efficiency):
- **Guided meetings:** each AGM/SGM shows five steps (agenda → notice by the s 72 date → hold → votes → minutes) with the current step highlighted; *Count votes* tallies motions left open after the meeting; *Correct the record…* reopens a meeting with a reason.
- **Record payment…** on a lot card: one payment applied to the oldest unpaid fees first (interest charges last), any extra held as a credit.
- **Fee notices for all lots…:** every lot with fees issued but no fee notice — email those who agreed, print the rest and record them as posted.
- **Invite all owners:** invites every owner with an email whose lot has no portal member (emails if email is on, otherwise creates links to copy).
- **Renew…** on an insurance policy: a new 12-month period pre-filled from the current policy.
- **Export records** (Settings): register, fees & payments and cash book as CSV (protected against spreadsheet formula injection) and a full JSON backup.
- **New since your last visit** on the home screen: changes made by others since this browser last looked.

Round 12 (review batch 3 — sign-up and trust):
- Sign-in page shows StrataFlow Portal branding when opened from the portal (`?next=/oc/...`); `?mode=signup` opens the sign-up form; Enter submits; links to the privacy policy.
- **Forgot password:** `/api/auth-forgot` emails a one-time link (1 hour, stored hashed in KV, same answer whether or not the email has an account, rate limited); `/reset-password.html` → `/api/auth-reset` sets the new password and signs out all older sessions.
- **Privacy policy** at `/privacy.html` (linked from sign-up, the landing page and guide footers, and in the sitemap).
- Landing page: "Member login" goes to `/login.html?next=/oc/`; "Create your OC — free" opens sign-up.
- **Owner "Pay now" panel** on the home screen: amount due (fee-notice due date passed or within 30 days), bank details with copy buttons and the lot reference.
- **Owner payment reminders** (Settings → Fees & compliance, off by default): a courtesy email a week before fees are due and once when 3 days overdue, only to owners who agreed to email notices; sent by the daily digest job and recorded so each is sent once.

Round 11 (review batch 2 — security and reliability):
- No insecure fallback for `SESSION_SECRET`: a deployment without it refuses to create or accept sessions.
- Login is rate limited per account + network address (10 per 15 min) and per address (40 per 15 min); sign-up 10 per hour per address, with email/password length checks.
- `recordEmailsSent` and `recordDigest` can only be run by the server, never through `/api/oc/action`.
- Dates must be real calendar dates (2026-02-31 is rejected); numeric amounts must be finite and within limits.
- Emails carry a Resend `Idempotency-Key`, so a retried send is not delivered twice; if someone saves the OC while notices are being emailed, the notice is replayed onto the latest version so it is still recorded.
- Per-action rate limits count in the edge cache instead of KV, saving the KV daily write allowance.

Round 10 (review batch 1 — legal and data correctness):
- **Fee due dates (s 31):** a fee is due on the later of its scheduled date and 28 days after its first fee notice; the notice stores that date. Without a fee notice a fee is not overdue: no interest, no final notice and no loss of vote (s 89B). Re-sent fee notices keep the original due date.
- **Interest (s 29):** accrues day by day on the balance actually outstanding after each payment, is kept after the fee is paid, and can be posted as its own charge (*Charge interest*; cash book category “Interest on overdue fees”, no GST). Interest charges do not accrue interest.
- **Owners** download a *statement of account* (running balance, payments, credits) instead of a fee notice.
- **Proxy form:** meeting and ballot notices attach Schedule 1 of the Regulations verbatim; the notice explains that a proxy takes effect from the first meeting after it is delivered (s 89C(4)) and the s 89D limits.
- **s 18:** a VCAT application in a dispute needs an ordinary “legal” resolution; *VCAT application…* on a fee at the VCAT stage records fee-recovery proceedings and needs an ordinary resolution (claim ≤ 2× annual fees) or a special one (tier 5 exempt). Recorded proceedings appear under reg 16(m) on certificates.
- **Meetings:** motions with no votes stay open after the meeting is recorded (record votes of lots present, then *tally*); a recorded meeting can be reopened for correction with a reason, unless a resolution from it has been relied on.
- **Sale of a lot:** removes the seller's portal access, offices and proxies, resets email consent (unless the buyer's written agreement is confirmed) and warns about fees owing and open complaints.
- **Compliance score** is never 100% while required insurance is missing or a set-up task is outstanding; public liability included in the building policy satisfies s 60.
- **Certificates:** an OC with registered rules not recorded in the portal must confirm the consolidated rules are attached before issuing; the model rules are no longer printed as if they applied.
- **Financial statements:** fees paid in advance are a liability, not income.

Round 6 renamed the portal to **StrataFlow Portal** (StrataFlow logo in the app, emails and PDFs) and added SEO/GEO: the `/self-managed` landing page (key rules with section references, FAQ, SoftwareApplication/FAQPage/BreadcrumbList structured data, share image `og-portal.png`), the guide `/guides/self-managed-owners-corporation-victoria` (Article + FAQ structured data), home-page and footer links, sitemap entries with `lastmod`, and a StrataFlow Portal section in `llms.txt` for AI assistants. `/oc/` stays `noindex` (it is the app).

Round 5 aligned the fee, final fee and breach notices with the CAV approved forms (no extra content, OC contact person/phone, breach rule/date/required action), attached a PDF of each statutory notice to emails, and added owner credits: money paid in advance or overpaid is held per lot (cash book category “Fees paid in advance”), applied to the lot's oldest fees with the income moved into the right fund, reversible, and refundable.

Round 4 added Victorian public holidays to business-day deadlines and the bank statement import.

Round 3 added the Part 10 workflow and notices (s 153–157), the rules workflow (s 138–142), the essential safety measures register, repair photos, an accessible confirmation dialog in place of the browser's `confirm()`, and optional Durable Object storage.

## Known limits / next steps

- **Interest is never charged automatically.** Accrued s 29 interest is shown, but only becomes a charge on the lot when an administrator clicks *Charge interest* (Levies). Existing balances do not change on their own.
- **Fees without a fee notice are not overdue.** Since round 10, a fee whose scheduled date has passed but which never had a fee notice shows “Fee notice not yet given” instead of “Overdue” (legally correct under s 31, but owners may notice the change). Give the fee notice to start the 28-day clock.

- **Concurrency:** on KV alone (no `OC_DO` binding) writes check the version just before saving, which narrows but cannot close the race between two simultaneous editors in different Cloudflare locations. Bind the Durable Object (above) to close it.
- The essential-safety-measures schedule depends on the occupancy permit or maintenance determination; the portal does not know which measures a building has — copy them in.
- Owners without email consent still need a printed copy posted. Breach notices (s 155, s 157) are given by the methods in s 158 (post, by hand, letterbox, an occupier over 16) or electronically to someone who agreed; the portal prints them for delivery and does not email them.
  (the existing `worker/` `send_email` binding could be extended).
- Business-day deadlines (certificates s 151, the s 89B(3) arrears cut-off) skip weekends and Victorian public holidays (Public Holidays Act 1993), including additional days. Melbourne Cup Day is treated as a holiday (metropolitan Melbourne); the Friday before the AFL Grand Final is listed to 2026 and estimated as the last Friday in September after that — add each year's gazetted date to `GRAND_FINAL_EVE` in `oc-core/src/util.js`.
- The fee notice, final fee notice, notice to rectify breach and final notice to rectify breach reproduce the wording of the CAV approved forms (checked November 2026: OC 1, OC 2 and the two breach notices) and carry nothing extra — CAV says a notice that differs from the approved form may be invalid. Re-check consumer.vic.gov.au if CAV revises a form, and update `FEE_UNIT` each 1 July.
- PDF attachments are rendered by a small built-in layout engine (`website/functions/api/_lib/pdf.js`, using pdf-lib) that understands only the portal's own document HTML; characters outside the standard PDF fonts (e.g. ≥, →, non-Latin scripts) are substituted.
- Bank feeds are not connected. Payments can be imported from a bank CSV export (Levies → Import bank statement): deposits are matched by the `LOT<n>` reference or by amount, reviewed, then recorded in one step; anything above what a lot owes can be held as a credit.
- Multi-OC plans (OC1/OC2…) are modelled as separate OCs in the portal.
