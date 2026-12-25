# Relio

Relio helps Malaysian individual taxpayers track their tax relief: keep receipts, see what each relief still has room for, and estimate the tax for the year. This repository holds two apps that do not share data or code:

- **[Relio for the web](#relio-for-the-web)**: a private app you run on your own server and open in a browser. The current work happens here.
- **[Relio for Apple devices](#relio-for-apple-devices)**: the older native Swift app, described in the second half of this file.

> [!IMPORTANT]
> **Estimates only. This is not tax advice.**
>
> Every figure this project produces is an estimate. The web app's rules are in `packages/tax-rules/data/`, each with its sources and the date it was checked. The relief caps and income bands of the Swift app in `Sources/TaxKit/Resources/Rules/` were transcribed from [hasil.gov.my](https://www.hasil.gov.my/individu/pelepasan-cukai/) on **23 August 2026** and each one carries its own `sourceURL` and `verifiedOn` date — but tax rules change, transcription can err, and your circumstances may not match what the engine models.
>
> **Verify against LHDN before you file, and consult a licensed tax agent for anything that matters.**

## Relio for the web

One household, one password, one server. It keeps documents and income through the year, estimates tax for assessment years 2023 to 2027, and lists the figures to file. Documents are encrypted on disk. None of your data leaves the server unless you turn on AI reading, with a service you choose, and pick a document to read.

**[Read the user manual](docs/manual.md)** for how to use it and what the estimate leaves out.

### Run it on a server

You need Docker with Compose. The app, its database and the daily backup run as three containers.

1. Copy the settings file, then fill in every `change-me` value and `POSTGRES_PASSWORD`. Use a different secret for each; `openssl rand -hex 32` makes one.

   ```bash
   cp .env.example .env
   ```

2. Copy `ENCRYPTION_KEY` and `BACKUP_PASSWORD` somewhere off this server, such as a password manager. Without both, no backup can be opened.
3. Build and start it:

   ```bash
   docker compose up -d --build
   ```

The app is now at `http://127.0.0.1:3100`, for that computer only. To update later, pull the new version and run step 3 again.

#### Build on another computer

The build needs about 4 GB of memory. For a small server, build on another computer and send the images over. This assumes an Intel or AMD server.

1. On the computer with this repository, build the three images into `dist/relio-images.tar.gz`:

   ```bash
   Scripts/build-images.sh
   ```

2. Copy that file and `docker-compose.yml` to the server, into one folder. With Dockge, use `stacks/relio`. The first time, also create `.env` there, as in steps 1 and 2 above.
3. In that folder on the server, load the images and start:

   ```bash
   gunzip -c relio-images.tar.gz | docker load && rm relio-images.tar.gz
   docker compose up -d --no-build
   ```

#### Open it from a phone

Put it behind HTTPS on a private network such as Tailscale. Don't open it to the internet. If a reverse proxy such as nginx sits in front, set it to:

- accept uploads of 30 MB (`client_max_body_size 30m`)
- wait 5 minutes for an answer (`proxy_read_timeout 300s`), because reading an official PDF is slow
- pass on `Host` and `X-Forwarded-Proto`

#### Back up

A backup runs every day at 02:30 (`BACKUP_AT`). It covers the database and the encrypted documents, and keeps 14 daily, 8 weekly and 12 monthly copies in `BACKUP_DIR`. A missed run is made up when the server is back.

That folder is on the same server unless you point it at another disk. For a copy elsewhere, set `BACKUP_OFFSITE_REPOSITORY` to an append-only restic repository. Relio never deletes from it. SFTP is not supported.

```bash
docker compose exec backup backup.sh   # back up now
docker compose logs backup             # see what happened
```

#### Restore

1. On a new server, use the same `ENCRYPTION_KEY` and `BACKUP_PASSWORD`, and copy `BACKUP_DIR` over or add `--offsite` to the commands below. Restore before you start the app for the first time.
2. Stop the app, choose a backup, restore it and start again:

   ```bash
   docker compose stop web backup
   docker compose run --rm restore --list
   docker compose run --rm restore --snapshot ID   # leave out --snapshot for the latest
   docker compose up -d
   ```

If the database already holds data, the restore stops. Add `--force` to replace that data. Afterwards, open a document to confirm the encryption key is the right one: the restore cannot check it.

### Update the tax rules

The app tells you when something may have changed, but the rules themselves are files in `packages/tax-rules/data/`, so every change goes through Git. The manual explains [how to draft and approve a change](docs/manual.md#keep-up-with-rule-changes) from an official PDF. To apply the file it gives you, in a copy of this repository:

1. Run the command below. It checks every figure against the PDF's text again and runs the tests on a copy first. If anything is wrong, it changes nothing and says why.

   ```bash
   pnpm rules:apply path/to/relio-rules-2027-1a2b3c4d.json
   ```

2. Read the difference in Git. If the PDF is a new source, add it under `sources`, cite it, and update that revision's hash in `packages/tax-rules/test/golden.json`. The failing test shows the new hash.
3. Run `pnpm test`. The fixed result in `packages/tax-engine/test/version.test.ts` changes with any rule revision, and worked examples that used an old figure need new expected results. Work those out by hand.
4. Commit, then update the server.

New reliefs, conditions, dates, a new year, and whether a Budget has become law are edited in the rule files by hand. Raise `revision` and describe the change in `changes`, or the tests fail.

### Develop it

You need Node 22 or later, pnpm 10.30.3 and a Postgres 16 database.

1. Install the packages:

   ```bash
   pnpm install
   ```

2. Set these variables in your shell. Keep them out of the repository.

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | Postgres address, such as `postgres://user:password@127.0.0.1:5432/relio` |
   | `NUXT_APP_PASSWORD` | The password you sign in with, at least 10 characters. Changing it signs out every device |
   | `NUXT_SESSION_SECRET` | Random text, at least 32 characters. `openssl rand -hex 32` makes one |
   | `ENCRYPTION_KEY` | Different random text, at least 32 characters. Documents saved with one key cannot be opened with another |
   | `DOCUMENTS_DIR` | Optional. The folder for the encrypted documents. The default is `apps/web/.data/documents` |
   | `NUXT_SESSION_COOKIE_SECURE` | Optional. `true` or `false` decides whether the sign-in cookie needs HTTPS. By default it follows the address you use |

3. Create the tables, then start the app:

   ```bash
   (cd apps/web && node db/migrate.mjs)
   pnpm dev
   ```

After changing `apps/web/db/schema.ts`, run `pnpm --filter web db:generate` and commit the new migration.

### Test it

```bash
pnpm typecheck
pnpm test
pnpm build
```

The tests need no database: each file starts its own in-process Postgres. To run one file, use `pnpm --filter web exec vitest run test/year.test.ts`. The same three commands run on GitHub for every push and pull request that touches the web workspace (`.github/workflows/web.yml`).

### Where things are

| Path | Contents |
|---|---|
| `apps/web` | The Nuxt app: `app/` for screens, `server/` for the API and services, `db/` for the schema and migrations |
| `packages/tax-engine` | The tax calculation. Plain functions with no database, clock or network. Money is whole sen |
| `packages/tax-rules` | One rule file for each assessment year in `data/`, and the schema that checks them |
| `docs/manual.md` | The user manual for the web app |
| `App`, `Sources`, `Tests`, `Scripts`, `Config`, `Plugins` | The Swift app |

The [design](docs/superpowers/specs/2026-12-25-relio-web-design.md) and [plan](docs/superpowers/plans/2026-12-25-relio-web.md) explain why it is built this way.

## Relio for Apple devices

A native app that captures receipts, checks that every claim carries the documents LHDN asks for, and compares how the rules changed between years.

Account-less and server-less. Data lives on your own devices and in your own iCloud.

### Current state

The calculation core, persistence layer and view models are built and tested. Every iOS
screen has been installed, launched and read on the simulator in light and dark mode at
default and largest Dynamic Type sizes — see [Running the app](#running-the-app) for how,
and for what remains unverified.

| | Status |
|---|---|
| **TaxKit** — the tax engine behind Relio | ✅ Done |
| **TaxData** — SwiftData models, TaxStore, dedupe, reconciliation, income as a dated timeline (not one figure per year) | ✅ Done |
| **TaxPresentation** — tested view models | ✅ Done |
| iOS app — Home, Reliefs, entry CRUD, Income, onboarding | ✅ Built; every screen read on the simulator |
| Settings, Compare, Documents outstanding, Dependants, Tax summary | ✅ Built and read on the simulator |
| iCloud sync | Built, not verified end to end — needs two signed-in devices |
| Scanning or attaching a receipt (camera, photo or file), read on device: total, date, vendor, relief suggestions | ✅ Built and read on the simulator; the document camera needs a real device |
| MyInvois e-invoices | QR read offline for the document ID and a badge; the verified figures behind the link are not fetched |
| iCloud Drive file sync, share extension | Not started — files are kept on one device |
| On-device AI assistant | Not started |
| iPad | Runs, and every screen is usable; not the three-column layout spec §11 describes |
| watchOS, macOS, widgets | Not started |

### What TaxKit does

A pure Swift package with no SwiftData, SwiftUI or platform dependency, so every Malaysian tax rule is testable with `swift test` and never needs a simulator.

- **Exact money.** Amounts are whole sen in an integer-backed `Money` type. There is no `Double` anywhere in the calculation path, and splitting an amount provably sums back to the original.
- **Verified rulebooks** for YA2023, YA2024 and YA2025 — 32 relief nodes and the 10 income bands per year, each citing its LHDN source.
- **Three-valued eligibility.** A fact the app has not asked about yields *"answer one question to unlock RM 4,000"*, never a silent "you don't qualify". Treating an unanswered question as a refusal is how a tracker quietly costs someone money.
- **A pure evaluator** handling flat caps, nested sub-limits, per-dependent ceilings with 50/50 spouse splits, and caps tiered on a fact such as property price.
- **Requirement checks** — a set difference between the documents attached to a claim and the kinds the relief requires.
- **Tax saved**, computed as a real difference between two tax calculations rather than headroom times a marginal rate, because relief that straddles a band boundary saves less than the higher rate implies.
- **Year comparison**, including a counterfactual that replays *your* entries under a different year's rules to report what a rule change is worth to you in ringgit.

#### Example

For a married taxpayer on RM 128,000 with a non-earning spouse, three children and a first home:

```
Gross income            RM 128,000.00
Relief allowed        − RM  46,670.00
                        ─────────────
Chargeable income       RM  81,330.00
Estimated tax           RM   5,852.70
Still claimable         RM   5,563.20
```

Those are the recorded values in [`golden-ya2025.json`](Tests/TaxKitTests/Fixtures/golden-ya2025.json), so the suite fails if the engine ever stops producing them.

### Reading receipts

A receipt starts an entry. **Scan a receipt** (beside **+**) opens the document camera,
Photos or Files. Relio reads the total, date and vendor, and suggests up to three reliefs,
but never picks one. Fields it was unsure of carry an orange mark until you edit or
confirm them. Nothing is saved until you tap Save, and the receipt is attached then.

- **All on the device.** Apple's Vision reads the text, and a fixed set of rules picks out the
  figures. Where Apple Intelligence is available, the on-device model may pick the total
  from the parser's own candidates when it is unsure, or supply or replace a vendor the
  parser was unsure of — using only what the receipt's own text says — and it may move one
  relief it names to the front of the suggestions. Anything it says that is not in the
  receipt's own text is thrown away, and whatever it supplies is always marked unconfirmed.
  There is no network call.
- **MyInvois e-invoices.** The QR is read for its document ID, which badges the receipt
  and catches the same e-invoice attached twice. The figures behind the link are not
  fetched, since that would mean a network call to LHDN.
- **Attaching to a saved entry** reads the receipt too. If its total is certain and
  differs from the entry, Relio offers it ("The receipt says RM 128.40. Use that?") and
  leaves the choice to you.
- **The same receipt on two claims** is warned about, not blocked. One bill can
  legitimately split across two reliefs.
- Photos are resized and stripped of their metadata, GPS included, before they are
  stored.

### What TaxData adds

TaxData is the SwiftData layer on top of TaxKit — models, `TaxStore`, dedupe, reconciliation — and it owns the facts TaxKit's evaluator is fed, including income.

- **Income that changes.** A raise in April or a second job in September is recorded once, as it happens. Relio derives the year's gross by pro-rating each month by days, so a mid-month raise blends correctly — and shows its working, because that figure drives every tax number in the app. Your own figure from your EA form always wins.

### Running the tests

```bash
swift test
```

Requires Xcode 26 or later (Swift 6.2 tools, iOS/macOS/watchOS 26 SDKs). No simulator needed — the engine has no platform dependency.

### Running the app

The iOS app's screens (`App/TaxTracker/`) are written and type-check against the iOS
simulator SDK. Three build scripts are available:

**Type-checking only (no simulator needed):**
```bash
./Scripts/typecheck-app.sh
```

**Hand-assembled simulator bundle (current workaround):**
```bash
./Scripts/run-app.sh
```
If you have a build from before the income timeline installed, delete it from the
simulator (or device) first. `SchemaV1` was amended in place rather than bumped — the
app has not shipped, so there was no store to migrate — and the old store either fails
to open against the new schema or lightweight-migrates and drops the year's income
figure with it. A fresh install starts at onboarding, which is the intended path.

This cross-compiles the package for the simulator, links the app sources against it,
stages TaxKit's resource bundle, ad-hoc signs and installs the bundle via `simctl`. The
script does not perform asset catalog compilation, entitlements processing or App Store
packaging, so a real `xcodebuild` build could still surface issues this path did not.

**Seeing a screen other than the first.** This machine has no simulator tap automation,
so for a long time the only screen anyone could actually look at was the one a fresh
install opens on — which is onboarding. That is why dead-end taps survived as long as
they did. A DEBUG-only harness fixes it: anything after `--` is passed to the app.

```bash
./Scripts/run-app.sh shot.png -- -relio-demo                      # seeded Home
./Scripts/run-app.sh shot.png -- -relio-demo -relio-screen docs   # any named screen
./Scripts/run-app.sh shot.png -- -relio-demo -relio-screen entry:LIFESTYLE:3000
./Scripts/run-app.sh shot.png -- -relio-demo -relio-scan          # a scanned receipt, prefilled
./Scripts/run-app.sh shot.png -- -relio-demo -relio-scan-einvoice # the same, with a MyInvois QR
```

`-relio-demo` seeds the household this README's worked example describes.
`-relio-screen` takes `home`, `reliefs`, `docs`, `settings`, `dependents`, `compare`,
`income`, `history`, `questions`, `entry`, `relief-picker`, `settings-household`,
`settings-contributor`, `relief:<CODE>` or `entry:<CODE>:<ringgit>`. `-relio-onboarding`
forces the welcome flow, `-relio-empty` completes it and seeds nothing (every empty state
lives there), and `-relio-year 2023` opens on another Year of Assessment. Combine with `xcrun simctl ui <device>
appearance dark` and `content_size accessibility-extra-extra-extra-large` to check both
of the axes the spec requires.

`-relio-scan` feeds a generated receipt through the real reading pipeline into a
prefilled new-entry editor (`-relio-scan-einvoice` adds a MyInvois QR; `-relio-screen
scan-picker` opens its relief picker), and `-relio-attach` attaches the same receipt to
the first seeded entry. Only the camera and the system pickers are skipped.

`RELIO_SIM_DEVICE_TYPE` drives the same script from an iPad:

```bash
RELIO_SIM_DEVICE="Relio Test Pad" \
RELIO_SIM_DEVICE_TYPE=com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch-M4-16GB \
  ./Scripts/run-app.sh shot.png -- -relio-demo
```

**Proper Xcode build (once first-launch is done):**
```bash
cp Config/Signing.example.xcconfig Config/Signing.xcconfig   # first time only
./Scripts/build-app.sh
```
This requires `sudo xcodebuild -runFirstLaunch` to have been run once on the machine
(for interactive admin authentication). Once that completes, `build-app.sh` is the
proper gate.

**Devices read on:** iPhone 17 and iPhone SE (3rd generation) — the narrowest screen
still sold — in light and dark at default and largest Dynamic Type, plus iPad Pro 11-inch.

**Watching a transition.** `-relio-delay <seconds>` postpones `-relio-screen`, so a
screen recording can be started first and the navigation fires while it is rolling. That
is how the row-to-detail zoom was checked without a way to tap:

```bash
xcrun simctl io "Relio Test Phone" recordVideo out.mov &
xcrun simctl launch "Relio Test Phone" my.relio.TaxTracker \
  -relio-demo -relio-delay 3 -relio-screen relief:LIFESTYLE
# then: ffmpeg -ss 3.6 -t 1.4 -i out.mov -vf "fps=15,scale=200:-1,tile=5x5" sheet.png
```

**Not yet verified:** VoiceOver and Reduce Motion (the simulator control tool cannot
toggle either) — the accessibility labels are unit-tested and read correct, but no one
has heard them. CloudKit sync
remains entirely unverified and requires two devices and a paid Apple Developer team.

To enable iCloud sync on a verified build, put your team id in `Config/Signing.xcconfig`
and point `TAXTRACKER_ENTITLEMENTS` at `App/TaxTracker/TaxTracker.entitlements`.

### Updating the rulebook

Malaysian reliefs change with each Budget. To add a year:

1. Add `Sources/TaxKit/Resources/Rules/ya-<year>.json`, transcribing from LHDN and setting `verifiedOn`.
2. Regenerate the relief-code constants:
   ```bash
   swift package --allow-writing-to-package-directory generate-relief-codes
   ```
3. Extend `shippedYears` in `RulebookIntegrityTests` and run `swift test`.

The integrity suite pins every cap and every band literally, checks that sub-limits fit inside their parents, that each band's cumulative base follows from the previous one, and that no relief code is ever deleted rather than retired. It will tell you what you got wrong.

### Documentation

- [Design spec](docs/superpowers/specs/2026-08-23-malaysian-tax-relief-tracker-design.md) — architecture, data model, sync, and the verified rulebook tables
- [Implementation plan](docs/superpowers/plans/2026-08-23-taxkit-foundation-and-rules-engine.md) — the 16 tasks that built TaxKit
- [Execution ledger](docs/superpowers/logs/2026-08-23-taxkit-execution-ledger.md) — every decision made during the build, including the bugs found and the ones deliberately deferred

Later work, newest first:

- [Income timeline design](docs/superpowers/specs/2026-08-25-income-timeline-design.md) and its [plan](docs/superpowers/plans/2026-08-25-income-timeline.md) — why income became a dated timeline rather than one figure per year. The plan's **Carried forward** section is the list of what is deliberately left undone.
- [Income timeline execution ledger](docs/superpowers/logs/2026-08-25-income-timeline-execution-ledger.md) — the rulings taken during that build, the verification gates, the simulator/`xcodebuild` environment traps, and where to pick the work up.
- [Persistence and iOS shell plan](docs/superpowers/plans/2026-08-24-persistence-sync-and-ios-shell.md) — SwiftData, `TaxStore`, the view models and the app.

### Not in scope for the Swift app

Direct submission to LHDN e-Filing (no public API exists), bank or email auto-import, shared household accounts, business income (Form B), non-resident tax treatment, and Android.
