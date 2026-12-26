# Relio web: personal tax relief tracker

Status: approved by JJ on 2026-12-25 ("i approve everything, just do it end to end").

Evidence: `reports/Malaysian tax tracker system design.md` and the notes in
`research_notes/Malaysian tax tracker system design/`.

## Intent

A private, self-hosted web app that tracks Malaysian personal tax reliefs through the year,
shows what is still worth claiming, and keeps the proof for seven years. It must cope with
several jobs, job changes, bonuses and side income without becoming complicated to use.

It is web because there is no paid Apple developer account.

## Decisions

JJ decided:

- Web, not iOS. Fix everything known to be wrong.
- Self-hosted, following the infrastructure in `~/Documents/ai-trader`.
- Focus on personal tax relief for now.
- Documents are kept seven years by default. The UI is minimal.

Proposed by Claude, open to change:

- One shared household password, with separate records and totals per person.
- The app lives in `apps/web` in this repo. The older Swift app was removed on 2026-12-26. Its last version is commit `708c248`.
- Everything under "Not in this version".

## Scope

### In this version

- Rules for YA2023 to YA2026, with the suspected errors tested and corrected.
- YA2027 shown separately as "passed, not yet law". It never changes a current figure.
- Income: any number of jobs, dated starts and ends, salary changes, bonuses, and side income.
- Reliefs, sub-limits, eligibility questions, approved donations, the RM400 self and spouse
  rebates, and zakat.
- Joint against separate assessment, and which spouse should claim one-spouse reliefs.
- Documents: upload, reading, confirmation, search, retention, export and backup.
- Rule updates that are drafted automatically and approved by a person.

### Not in this version

- Business accounting: expense categories, capital allowances, losses, invoices and CP500.
- Dividend tax above RM100,000, LLP profit distributions, foreign income, share schemes and
  crypto. The app says its estimate does not cover them when the user records one.
- Bank linking, chat assistant, budgeting, public sign-up, and filing to LHDN.

### Side income

Side income still matters to relief because it changes the tax band and so what each relief
saves. The user records one figure per source: net profit for the year, after costs. The app asks
whether the work is regular or a genuine one-off.

- Regular work is treated as business income. The app says Form B and 30 June apply. SSM
  registration is not the test.
- A one-off is treated as other income, marked as a grey area, and the user's reason is saved.
- The app does not check the net figure. A loss is recorded as zero, with a note that losses are
  not supported yet.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **New Nuxt app in this repo (chosen)** | Rules, engine and test fixtures are already here. The UI and server are new. |
| Extend `Ripwords/tax-relief` | Has Nuxt and sign-in, but no income, tax calculation or uploads. The tax logic would be replaced anyway. |
| Run the Swift engine on a Linux server | Avoids porting the engine, but adds a second language and service to maintain. |

## Architecture

Docker Compose, matching ai-trader's conventions:

| Service | Role |
|---|---|
| `postgres` | Named volume, health check |
| `migrate` | One-shot Drizzle migration. `web` waits for it to succeed |
| `web` | Nuxt 4 production build: pages, API and scheduled tasks |
| `backup` | Nightly database dump, then document copy, encrypted |

Redis, the Python API, the runner and the egress proxy are not needed. Host ports are set in
`.env` with defaults that avoid ai-trader's.

Code units, each testable alone:

- `packages/tax-engine`: pure TypeScript. No I/O, no clock, no framework. Takes rules, a person's
  year and claims; returns an assessment.
- `packages/tax-rules`: one JSON file per year of assessment plus its Zod schema.
- `apps/web/server`: API, storage, document reading, scheduled tasks.
- `apps/web/app`: screens. Contains no tax logic.

## Data

Money is integer sen everywhere. An unknown fact is stored as unknown, never as "no".

| Record | Holds |
|---|---|
| Person | Name, birth year, disability status. Household members are people too |
| Person-year | Marital status, assessment type, date filed, rule revision used when filed |
| Income source | Person, kind (job, side income, other), payer, start and end dates |
| Income event | Source, kind (salary, bonus, EA total, net profit), amount, date received |
| Claim | Person, year, relief, amount, who it was for, status (suggested or confirmed) |
| Document | SHA-256, type, vendor, date, total, read text, e-invoice ID, date received |
| Document link | Connects one document to claims or income sources |
| Hold | Reason a year's documents must be kept longer |

Rules that must always hold:

- Employment income belongs to the year it is received. A 2026 bonus paid in 2027 is YA2027.
- An EA total replaces the salary and bonus estimate for that job and year. It is never added.
- Relief caps apply per person, not per job.
- A suggested claim never counts in the confirmed figure.
- A filed year is frozen with its figures and rule revision. Later edits create a new version.

## Tax engine

Port the ideas in the Swift app's `TaxKit`: nested sub-limits, per-dependent and tiered caps, and
three-valued eligibility. Tax saved is always the difference between two complete calculations,
because the RM35,000 rebate limit makes marginal rates misleading.

Each suspected error starts as a failing test:

1. Disabled children receive both ordinary and disabled child relief.
2. Housing loan interest uses the purchase-agreement window as the claim window.
3. Child relief for married spouses is described as a 50/50 split.
4. Fertility treatment for a child, and courses for a spouse or child, are accepted.
5. Disabled spouse relief is granted without checking spouse relief.

A test is written from LHDN's figures, not from the Swift fixtures, which may contain the same
errors. Every difference from the Swift result must be explained by a listed correction. YA2023 to
YA2025 conditions need checking against the ruling in force for that year; the research only
checked them against PR 5/2026.

The rule schema also needs: citations, legal status, limits claimable once across several years,
age limits that depend on the type of provider, and one-spouse-only reliefs. A golden hash is
pinned to each rule revision.

## Documents

- Files are encrypted with AES-256-GCM in a private volume, and served only to a signed-in session.
- The original bytes are stored once and never altered. The hash detects duplicates.
- Uploading writes the file first, then the database row. A scheduled check finds orphans and
  damaged files.
- Accepted: JPEG, PNG, HEIC and PDF.
- E-invoice QR codes are read on the server. AI reading is optional and off until a service is
  added in Settings: any provider, model and key. The app says which service receives the documents.
  Without it, the user types the details.
- Nothing read from a document counts until the user confirms it.

### Retention

- The default keep-until date is 31 December, seven years after the filing year. This is a cautious
  default. The Act counts from the end of the year of assessment for an on-time filer.
- A year not marked as filed has no keep-until date.
- An open audit, property still owned, or the user's own hold extends the date.
- Nothing is deleted automatically. The app asks once a year, offers an export, then uses a 30-day bin.
- The app tells the user to keep paper originals after scanning.

### Backup and export

- A nightly backup is kept locally and copied off-site. It is encrypted before it leaves, and the
  server cannot delete the off-site copy.
- A restore script is part of the deliverable. It is proved by restoring into an empty stack and
  comparing hashes.
- The encryption key and backup password must be stored away from the server. The manual gives the
  steps.
- Export is a ZIP per person and year: originals, an index, a summary PDF and a hash list.

## Rule updates

1. A scheduled task watches sources that permit automated access: new pages at the
   Ministry of Finance, and changes to LHDN's table of reliefs. It follows each site's robots.txt and
   gives its own client name. If LHDN's table cannot be read for a month, the owner is asked to look.
2. The owner uploads the official PDF. Its hash is stored.
3. If AI reading is on, the model in use drafts changes with exact quotes. Code rejects any quote that is
   not in the document and any figure that is not in its quote.
4. Tests run against the draft. The owner reviews the differences and merges them in Git.
5. Unfiled years are recalculated, and Home explains what changed. Filed years never change.

## Screens

Three places and one button. The phone layout comes first.

| Place | Holds |
|---|---|
| Home | Estimated tax as a range, one next action, items to confirm |
| Records | One dated timeline of documents and income, with search and filters |
| Year | Reliefs used and left, expected documents, figures in MyTax order, export |
| Add | Take a photo, choose a file, or "something changed" |

- "Something changed" covers a new job, leaving a job, a bonus, a pay change and side income. It asks
  one question per screen.
- The range runs from confirmed claims only to confirmed plus suggested claims.
- Reliefs the person cannot claim are folded away.
- A new user sees one empty state and one button.
- The person switcher appears after a second person is added. The year switcher appears after a
  second year exists.

## Security

- ai-trader's sign-in pattern: one password, 30-day session, a limit on wrong attempts, and a
  refusal to start with placeholder secrets.
- Remote access is through a private network such as Tailscale, over HTTPS. No open router port.
- Logs never contain names, amounts or document text.

## Build order

Each phase ends with something that can be checked.

1. **Engine and rules.** All listed errors are proven and fixed. YA2026 matches the published figures.
2. **Compose stack, sign-in, storage and backup.** A restore into an empty stack matches by hash.
3. **Income, claims and receipts.** Two jobs, a job change, a bonus and side income each give the
   expected year and totals.
4. **Screens and manual.** Checked at 360 px and on a laptop, including the new-user state.
5. **Rule updates.** A sample PDF goes from upload to an approved draft, and a false quote is rejected.

## Open

- Server location: at home in Malaysia or rented. This decides the off-site backup target.
- Whether an overseas backup satisfies the Act's requirement to keep records in Malaysia. A question
  for LHDN or a tax agent.
- How siblings split a parent's medical bill. Until answered, the app claims only what the user paid
  and says that a receipt in their own name is safest.

## Calls made after approval

A builder read this document and found points it left open. JJ asked for no further questions, so
Claude settled them. Each can be changed.

| Point | Call |
|---|---|
| Refund or balance | Each job and year stores PCB, EPF and SOCSO from the EA form. Home shows tax for the year, and the refund or balance once PCB is known. |
| YA2027 | Calculated in full from the Bill and labelled "passed, not yet law". It is a separate year, so it cannot alter YA2026. |
| Rule drafts | An approved draft is downloaded as a file. A repo command applies it and runs the tests. The server holds no Git credential. |
| Medical papers and AI | Reading is started per document by the user. Nothing is sent automatically, so no classification is needed. |
| Off-site backup | Any restic repository set in `.env`. The app shows that off-site backup is off until one is set. The target must be append-only. |
| Pay | A monthly rate with an effective date, pro-rated by day, continuing until changed or the job ends. |
| Side income | One net figure per source and year, not a dated event. |
| Missing EA after year end | The estimate stays, marked as an estimate, and the missing EA is named. |
| Rent and interest | Counted as other income. |
| Religious-travel levy | Included as a rebate, with the two-trips rule stated. |
| Sensitive text | Text read from documents is encrypted in the database. Search decrypts it on the server. |
| Deleted documents | Purges are logged and replayed after a restore. Backups keep them for up to 12 months. |
| Reminders | Shown on Home. No email or push in this version. |
| Facts per year | Birth date, relationship, education, spouse income, property and claim history are stored; anything unanswered stays unknown. |
| Children | A child aged under 18 at any time in the year qualifies. Only one basic child relief applies per child; the disabled rate comes first. |
| Other notes from section 6 | Unmarried and own-income tests, net SSPN, one-spouse reliefs, voluntary EPF spill-over, citizen, rental and co-owner housing rules are in the engine. Carer rules are shown as notes. |
