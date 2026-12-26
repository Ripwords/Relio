# Relio

Relio helps Malaysian individual taxpayers track their tax relief: keep receipts, see what each relief still has room for, and estimate the tax for the year.

It is a private app you run on your own server and open in a browser.

> [!IMPORTANT]
> **Estimates only. This is not tax advice.**
>
> Every figure this project produces is an estimate. The web app's rules are in `packages/tax-rules/data/`, each with its sources and the date it was checked. Tax rules change, mistakes happen when rules are copied, and your circumstances may not match what the engine models.
>
> **Verify against LHDN before you file, and consult a licensed tax agent for anything that matters.**

## Relio for the web

One household, one password, one server. It keeps documents and income through the year, estimates tax for assessment years 2023 to 2027, and lists the figures to file. Documents are encrypted on disk. None of your data leaves the server unless you turn on AI, with a service you choose, and then pick a document to read or use the chat.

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
| `Scripts/build-images.sh` | Builds the images for a server on another computer |

The [design](docs/superpowers/specs/2026-12-25-relio-web-design.md) and [plan](docs/superpowers/plans/2026-12-25-relio-web.md) explain why it is built this way.
