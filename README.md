<h1 align="center">Relio</h1>

<p align="center">
  <strong>See how much of each Malaysian tax relief you have left, receipt by receipt.</strong><br>
  A private, self-hosted app for individual income tax.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Nuxt-4-00796b?style=flat-square&amp;logo=nuxt&amp;logoColor=white" alt="Nuxt 4">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript in strict mode">
  <img src="https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&amp;logo=postgresql&amp;logoColor=white" alt="PostgreSQL 16">
  <img src="https://img.shields.io/badge/Docker-Compose-1d4e89?style=flat-square&amp;logo=docker&amp;logoColor=white" alt="Docker Compose">
</p>

<p align="center">
  <a href="docs/manual.md"><strong>Read the user manual</strong></a> ·
  <a href="#run-it-on-a-server">Run it on a server</a> ·
  <a href="#back-up">Back up</a> ·
  <a href="#develop-it">Develop it</a>
</p>

---

Would next month's gym fee still lower your tax? Open **Year** to see what you've claimed, how close you are to each limit and what you could still save.

Relio keeps your receipts and payslips on your own server. It estimates the year's tax as you go. When it's time to file, it lists the figures in the order MyTax asks for them. **You file on MyTax yourself.**

> [!IMPORTANT]
> **Estimates only. This is not tax advice.**
>
> Every figure is an estimate. The [rules for each year](packages/tax-rules/data/) list their sources and when they were checked. Rules change, mistakes happen and [the estimate may not cover your circumstances](docs/manual.md#what-the-estimate-leaves-out).
>
> **Verify against LHDN before you file, and consult a licensed tax agent for anything that matters.**

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/add.png" alt="Add a receipt by taking a photo or choosing files, or record a claim before you have the receipt">
      <h3>Keep the receipt</h3>
      Snap a photo or add a PDF. If you know what you paid, you can claim it now and attach the receipt later.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/home.png" alt="Home shows a range for the year's tax, explains the lower figure and asks the next question">
      <h3>See why the estimate changes</h3>
      When Home shows a range, the lower figure includes expected EPF and SOCSO reliefs and any suggested claims.
    </td>
  </tr>
</table>

## What you can do

- **Keep up with relief changes.** Every Monday, Relio checks LHDN's list of reliefs and looks for tax news from the Ministry of Finance. You [review changes](docs/manual.md#keep-up-with-rule-changes) before applying them.
- **Keep receipts and payslips for 7 years.** Relio counts from the end of the year you last filed that return. It then asks whether to [keep the documents longer](docs/manual.md#keep-documents-for-7-years) or move them to the bin.
- **Avoid claiming a bill twice.** Got a PDF by email and took a photo too? Relio flags [possible duplicates](docs/manual.md#possible-duplicates), even across tax years. You choose which copy to keep.
- **Track a change of job or several jobs at once.** Record pay rises and bonuses against each job. Add payments and costs for [side work](docs/manual.md#side-gigs-and-freelance-work).
- **See what you might owe or get back.** Enter the tax deducted from pay (PCB) for each job to see the [estimated balance](docs/manual.md#read-the-estimate).

Relio estimates tax for **assessment years 2023 to 2027**. The 2027 rules are provisional. You cannot mark 2027 as filed until they are law. Relio checks LHDN's Budget page every Monday for the Finance Act 2026 and treats them as law by itself once it is published.

## Privacy and optional services

One household shares one password. Open Relio in a browser on your private network. Documents are encrypted on disk. You can track reliefs and estimate tax without turning on either service.

- **[AI reading](docs/manual.md#let-ai-read-a-receipt)** sends the documents you select to a service you choose. It fills in receipt details, reads pay and deductions from payslips and suggests claims for you to confirm. The same service receives [chat messages, attachments and records used in replies](docs/manual.md#what-chat-sends) and any rule changes you ask it to compare.
- **[Mailbox checks](docs/manual.md#find-documents-in-your-email)** look for receipts, payslips and statements over IMAP every hour. You choose what to keep. With AI on, Relio sends likely matches to your service for review, even before you choose. It also reads the files you keep.

## Run it on a server

You need Docker with Compose. Run these commands from the root of the repository. Compose sets up the database, then keeps three containers running for the app, PostgreSQL and daily backups.

1. Copy the settings file.

   ```bash
   cp .env.example .env
   ```

   In `.env`, replace every `change-me` value and fill in `POSTGRES_PASSWORD`. Use a different secret for each. Run `openssl rand -hex 32` for each new secret.

   | Setting | What to use |
   |---|---|
   | `APP_PASSWORD` | The household sign-in password, at least 10 characters |
   | `SESSION_SECRET` | At least 32 random characters |
   | `ENCRYPTION_KEY` | At least 32 random characters to encrypt documents |
   | `BACKUP_PASSWORD` | A separate password to encrypt backups |
   | `POSTGRES_PASSWORD` | Letters and digits only |

   Put single quotes around any value containing `$`, `#` or a space. Leave `SESSION_COOKIE_SECURE` empty to follow the request, or set it to `true` or `false` to control whether the sign-in cookie requires HTTPS.

2. **Save `ENCRYPTION_KEY` and `BACKUP_PASSWORD` off the server**, for example in a password manager. Keep both unchanged. You need the password to restore a backup and the key to open the documents.

3. Build and start Relio.

   ```bash
   docker compose up -d --build
   ```

Open `http://127.0.0.1:3100` on that computer and sign in with `APP_PASSWORD`. Follow the [first steps](docs/manual.md#start-for-the-first-time). To update, pull the new version and repeat step 3.

### Build on another computer

Allow about 4 GB of memory for the build. If your server has less, you can build elsewhere and send the images to it. These steps target an Intel or AMD server.

1. On the computer with this repository, build all three Relio images into `dist/relio-images.tar.gz`.

   ```bash
   Scripts/build-images.sh
   ```

2. Copy the archive and `docker-compose.yml` into one folder on the server. With Dockge, use `stacks/relio`. The first time, create `.env` there and save your keys as in steps 1 and 2 above.
3. In that folder on the server, load the images and start Relio.

   ```bash
   gunzip -c relio-images.tar.gz | docker load && rm relio-images.tar.gz
   docker compose up -d --no-build
   ```

### Open it from a phone

Use HTTPS over a private network such as Tailscale. Leave `WEB_BIND` at `127.0.0.1` and `WEB_PORT` at `3100` for the default address. Don't expose Relio to the internet.

For a reverse proxy such as nginx, use these settings.

- Allow uploads of 110 MB (`client_max_body_size 110m`). Each document can be up to 25 MB. Android can share several at once, so a lower limit can block a batch before it reaches Relio.
- Wait 5 minutes for a response (`proxy_read_timeout 300s`). Reading an official PDF can take time.
- Pass through `Host` and `X-Forwarded-Proto`.

Then [add from your phone](docs/manual.md#add-from-your-phone), by scanning a code or by setting up sharing from Android or iPhone.

### More ways to sign in

The household password always works and needs no setup. Two more ways are optional. Both need `PUBLIC_URL` in `.env`: the HTTPS address people open Relio at, such as `https://relio.example`, with a name and not an IP address.

| Setting | What to use |
|---|---|
| `PUBLIC_URL` | The address people open Relio at. Nothing after the name |
| `GOOGLE_SIGNIN_CLIENT_ID` | The client ID of a Google "Web application" client made for this install |
| `GOOGLE_SIGNIN_CLIENT_SECRET` | That client's secret |
| `ALLOWED_EMAILS` | The only Google addresses that may sign in, separated by commas |

- **Passkeys** work once `PUBLIC_URL` is set. Each person adds their own in **Settings**. See [what passkeys need](docs/passkeys.md).
- **Sign in with Google** works once all four are set. See [Set up Sign in with Google](docs/sign-in-with-google.md).

Run `docker compose up -d` after changing `.env`. If a setting is missing or wrong, the password still works, and **Settings** says what to fix under **Sign-in**. Everyone who signs in sees the same records, whichever way they came in.

### Back up

Relio backs up the database and encrypted documents daily at 02:30 by default (`BACKUP_AT`, `TZ=Asia/Kuala_Lumpur`). If the server misses a run, it catches up when it comes back. Check the last run in **Settings** under **Backup**.

It keeps the last 10 backups, one an hour for the two days before the newest, then one a day for 14 days, one a week for 8 weeks and one a month for 12 months, in `BACKUP_DIR`. A backup you make by hand before a change (`docker compose exec backup backup.sh`) is therefore not replaced by the next one that day. Data that did not change is stored once, so several backups in a day take little more room than one. The default, `./backups`, is on the same server. Point it at another disk if you can.

For a copy away from the server, open **Settings**, **Backup** in the app and choose Google Drive, Dropbox or other storage (Backblaze B2, Cloudflare R2, any S3 storage). Google Drive and Dropbox each need a registration that you make once: follow [Keep a copy of the backup away from the server](docs/offsite-backups.md). The copy is encrypted before it leaves, and sent after every backup.

Relio keeps the same copies there as in `BACKUP_DIR` and deletes older ones, so the copy stays a known size. The price is that someone who took over the server could delete the copy too. To rule that out, set `BACKUP_OFFSITE_REPOSITORY` in `.env` to a restic repository that refuses deletion instead, with the pair of [credentials](.env.example) it uses. It wins over the choice in the app, and Relio never deletes from it. SFTP is unsupported.

```bash
docker compose exec backup backup.sh   # back up now
docker compose logs backup             # see what happened
```

### Restore

1. On a new server, set the original `ENCRYPTION_KEY` and `BACKUP_PASSWORD` in `.env`. Copy over `BACKUP_DIR`, or [restore from the copy away from the server](#restore-from-the-copy-away-from-the-server). Restore before starting the app for the first time.
2. Stop the app and backups, then list the available copies.

   ```bash
   docker compose stop web backup
   docker compose run --rm restore --list
   ```

3. Replace `ID` with the snapshot you want. Omit `--snapshot ID` for the latest. If the database already holds data, the restore stops. Add `--force` only if you intend to replace that data.

   ```bash
   docker compose run --rm restore --snapshot ID
   docker compose up -d
   ```

4. Open a document to check the encryption key. The restore cannot check it for you.

#### Restore from the copy away from the server

Use this when the server and its `BACKUP_DIR` are gone. You need the copy, `ENCRYPTION_KEY` and `BACKUP_PASSWORD`.

1. Install Relio on the new server as in [Run it on a server](#run-it-on-a-server), but do not start it. In `.env`, set `ENCRYPTION_KEY` and `BACKUP_PASSWORD` to the original values.
2. Tell the new server how to reach the copy.

   | The copy is in | In `.env` | Add to the `restore` command |
   |---|---|---|
   | Google Drive | `GOOGLE_BACKUP_CLIENT_ID` and `GOOGLE_BACKUP_CLIENT_SECRET`, the same client as before | `--from google` |
   | Dropbox | `DROPBOX_APP_KEY` and `DROPBOX_APP_SECRET`, the same app as before | `--from dropbox` |
   | Other storage | `BACKUP_OFFSITE_REPOSITORY=s3:https://ADDRESS/BUCKET/relio`, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. If the storage refuses them, also `AWS_DEFAULT_REGION` | `--offsite` |

3. Restore. For Google Drive the command shows an address and a code: open the address on any device, type the code and press Allow. For Dropbox it shows an address: open it, press Allow, and paste the code it gives into the terminal.

   ```bash
   docker compose run --rm restore --from google
   ```

   To choose an older copy, list them first with `--list`, then add `--snapshot ID`. Each command asks you to sign in again.

4. For other storage, remove `BACKUP_OFFSITE_REPOSITORY` and the two keys from `.env` again. The restored database remembers the place chosen in the app, and Relio goes on sending copies there.
5. Start Relio and open a document to check the encryption key.

   ```bash
   docker compose up -d
   ```

On a server that still runs, `--offsite` alone reads from the place chosen in the app.

## Update the tax rules

You can [edit a rule in Relio](docs/manual.md#see-and-change-the-tax-rules) or ask AI to suggest changes from an announcement or a PDF with selectable text. Preview the effect on your estimate before saving. Changes stay in your database and need no restart.

To correct the rules that ship with Relio or add an assessment year, follow these steps.

1. Edit the year's file in [`packages/tax-rules/data/`](packages/tax-rules/data/). Cite the source under `sources`, raise `revision` and describe the change in `changes`. Register any new year in [`src/index.ts`](packages/tax-rules/src/index.ts). A year that is not law yet (`"status": "passed-not-law"`) also needs a `law` block: the name of the Finance Act that will make it law, and the words that Act must contain for each amount taken from the Bill, spelled out as Acts do ("twelve thousand ringgit"). Relio uses it to see by itself when the year has become law.
2. Update that revision's hash in [`golden.json`](packages/tax-rules/test/golden.json). The failing test shows the new hash.
3. Run `pnpm test`. Update the fixed result in [`version.test.ts`](packages/tax-engine/test/version.test.ts) for a revised year. Work out new expected results by hand for any examples that used an old figure. Run the tests again.
4. Commit the change and update the server. If someone edited the same rule in Relio, their version stays in use until they choose between the two.

## Develop it

You need Node.js 22 or later, pnpm 10.30.3 and a PostgreSQL 16 database.

1. Install the packages.

   ```bash
   pnpm install
   ```

2. Set these variables in your shell. Keep them out of the repository.

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | PostgreSQL address, such as `postgres://user:password@127.0.0.1:5432/relio` |
   | `NUXT_APP_PASSWORD` | Your sign-in password, at least 10 characters. Changing it signs out every device |
   | `NUXT_SESSION_SECRET` | At least 32 random characters. Generate one with `openssl rand -hex 32` |
   | `ENCRYPTION_KEY` | A separate random key of at least 32 characters. Keep the same key to open existing documents |
   | `DOCUMENTS_DIR` | Optional folder for encrypted documents. Defaults to `apps/web/.data/documents` |
   | `NUXT_SESSION_COOKIE_SECURE` | Optional. Set `true` or `false` to control whether the sign-in cookie needs HTTPS. By default it follows the address you use |

3. Create the tables and start the app.

   ```bash
   (cd apps/web && node db/migrate.mjs)
   pnpm dev
   ```

After editing `apps/web/db/schema.ts`, run `pnpm --filter web db:generate` and commit the new migration.

### Test it

```bash
pnpm typecheck
pnpm test
pnpm build
```

The tests need no separate database. Web tests that use PostgreSQL run it in the same process with PGlite. To run one file, use `pnpm --filter web exec vitest run test/year.test.ts`.

The [GitHub workflow](.github/workflows/web.yml) runs all three checks on pushes and pull requests that touch the web workspace.

## Where things are

| Path | Contents |
|---|---|
| [`apps/web`](apps/web/) | Nuxt screens in `app/`, the API and services in `server/`, and the schema and migrations in `db/` |
| [`apps/backup`](apps/backup/) | Backup schedule, backup and restore scripts |
| [`packages/tax-engine`](packages/tax-engine/) | Tax calculations in whole sen, with no database, clock or network |
| [`packages/tax-rules`](packages/tax-rules/) | One file per assessment year in `data/` and the schema that checks the rules |
| [`docs/manual.md`](docs/manual.md) | The user manual |
| [`docs/sign-in-with-google.md`](docs/sign-in-with-google.md) | Setting up Sign in with Google on your own server |
| [`docs/passkeys.md`](docs/passkeys.md) | What passkeys need |
| [`Scripts/build-images.sh`](Scripts/build-images.sh) | Builds the images for a separate server |

The [design](docs/superpowers/specs/2026-12-25-relio-web-design.md) and [implementation plan](docs/superpowers/plans/2026-12-25-relio-web.md) explain the original design decisions.
