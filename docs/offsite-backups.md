# Keep a copy of the backup away from the server

Relio backs up to a folder on the server every day. This guide sets up a second copy somewhere else, so that a lost or broken server does not take the backup with it.

You choose the place in the app, under **Settings**, **Backup**. One place at a time.

| Place | What the server needs first | What you do in the app |
|---|---|---|
| [Google Drive](#google-drive) | Your own Google client, once | Open a link, type a short code, press Allow |
| [Dropbox](#dropbox) | Your own Dropbox app, once | Open Dropbox, press Allow, paste a code |
| [Other storage](#other-storage): Backblaze B2, Cloudflare R2, any S3 storage | Nothing | Paste an address, a bucket and two keys |

Google Drive and Dropbox only let an app in that is registered with them. Relio does not ship a registration, so whoever runs the server makes one. It is free and takes about ten minutes each. Until then the app does not offer that place. One line under the choices says it is not set up on this server and links to this guide.

iCloud Drive is not supported: Apple offers no sign-in that a server can keep without your main Apple ID password. The closest thing that works is another place from this list.

## Google Drive

### Register Relio with Google (once, by whoever runs the server)

1. Open the [Google Cloud console](https://console.cloud.google.com/). Select a project, or create a new one for Relio.
2. Open the [API Library](https://console.cloud.google.com/apis/library), search for **Google Drive API**, open it and press **Enable**.
3. In the menu, open **Google Auth platform**, then **Branding**. If it says "Google Auth platform not configured yet", press **Get Started**, then:
   1. **App Information**: type an app name, for example "Relio backup", choose your email as the support email, press **Next**.
   2. **Audience**: choose **External**, press **Next**.
   3. **Contact Information**: type your email, press **Next**.
   4. **Finish**: agree to the Google API Services User Data Policy, press **Continue**, then **Create**.
4. Open **Data Access**, press **Add or Remove Scopes**, tick `https://www.googleapis.com/auth/drive.file`, and press **Save**. This is the only permission Relio asks for. It covers files Relio itself creates and nothing else in the Drive.
5. Open **Audience** and press **Publish app**, so that the publishing status is **In production**.

   Do not skip this. While the status is **Testing**, Google ends every sign-in 7 days after it was given, and the off-site copy stops each week until someone signs in again.

   `drive.file` is a non-sensitive scope, so Google does not require the app to be verified. Unverified, the sign-in screen does not show your app name and logo. To show them, Google asks for a home page and a privacy policy on a domain you own (**Branding**, **Verify Branding**). Relio works without it.
6. Open **Clients**, press **Create Client**, choose the application type **TVs and Limited Input devices**, give it a name and press **Create**.
7. Copy the client ID and the client secret into `.env` on the server, then restart:

   ```bash
   GOOGLE_BACKUP_CLIENT_ID=...
   GOOGLE_BACKUP_CLIENT_SECRET=...
   ```

   ```bash
   docker compose up -d
   ```

Keep this client for as long as you use the copy. Google ties the files to the client that created them: with another client, Relio cannot see the earlier copy, although it stays visible in Google Drive itself.

### Connect (3 steps)

1. In Relio, open **Settings**, **Backup**, and choose **Google Drive**.
2. On any device, open the address shown and type the code.
3. Sign in to the Google account that should hold the copy and press **Allow**.

The page in Relio moves on by itself. The copy goes to a folder called **Relio backup** in that account's Drive.

### When Google asks you to sign in again

- The Google project is still in **Testing**: every 7 days. Publish it (step 5).
- Relio made no copy for six months.
- Someone removed Relio's access in the Google account.

Relio then says "Google sign-in expired" with **Reconnect**.

### When Relio says Google Drive is switched off

Relio says "Google Drive is switched off for your Google project" when the Google Drive API is not enabled in the Google Cloud project that owns the client in `.env` (step 2 above). Google lets you sign in without it, so it shows a few seconds after connecting, when Relio sends the test file.

1. Open the [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) page in the Google Cloud console. Check that the project named at the top is the one the client belongs to.
2. Press **Enable**.
3. Wait a minute or two, then press **Check connection** in Relio.

Relio does not mend this by trying again: the copy stays off until the API is on. The backup log names it in one line that starts `backup: off-site: apiOff`.

## Dropbox

### Register Relio with Dropbox (once, by whoever runs the server)

1. Open the [Dropbox App Console](https://www.dropbox.com/developers/apps) and press **Create app**.
2. Choose the Dropbox API, then **App folder** as the type of access, and type a name. The name becomes the folder's name in Dropbox. Press **Create app**.
3. Open the **Permissions** tab and tick these, then save the changes:
   - `account_info.read`
   - `files.metadata.write` (this ticks `files.metadata.read` too)
   - `files.content.write`
   - `files.content.read`

   Do this before anyone signs in. A sign-in given earlier keeps the permissions it was given.
4. Open the **Settings** tab. Copy the **App key**, press **Reveal app secret** and copy the **App secret** too. No redirect URI is needed.
5. Put both into `.env` on the server, then restart:

   ```bash
   DROPBOX_APP_KEY=...
   DROPBOX_APP_SECRET=...
   ```

   ```bash
   docker compose up -d
   ```

A new app is in development status and connects only to your own Dropbox account. For another account in the household, press **Enable additional users** on the **Settings** tab.

### Connect (4 steps)

1. In Relio, open **Settings**, **Backup**, and choose **Dropbox**.
2. Press **Open Dropbox**, sign in and press **Allow**.
3. Copy the code Dropbox shows.
4. Paste it into Relio and press **Connect**.

The copy goes to **Apps**, then the folder named after your app, then **backup**. Relio can reach nothing outside that folder. The sign-in lasts until someone removes it in Dropbox.

The free Dropbox plan is small. Relio says "Storage is full" when the copy no longer fits.

## Other storage

Any storage that speaks S3 works. Create a bucket, and a key that can reach only that bucket, then type four things into Relio: **Settings**, **Backup**, **Other storage**.

| Field in Relio | Backblaze B2 | Cloudflare R2 |
|---|---|---|
| Address | `https://` followed by the bucket's **Endpoint** | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` |
| Bucket | The bucket's name | The bucket's name |
| Key ID | **keyID** | **Access Key ID** |
| Secret key | **applicationKey** | **Secret Access Key** |
| Region | Leave empty | Leave empty |

Relio works the region out from the address. Fill it in only if your storage refuses the keys without it.

### Backblaze B2

1. Sign in to Backblaze. Under **B2 Cloud Storage**, open **Buckets** and press **Create a Bucket**.
2. Type a name, choose **Private**, and press **Create a Bucket**. Copy the value in the bucket's **Endpoint** field.
3. Open the bucket's **Lifecycle Settings** and choose to keep only the last version of each file. Otherwise what Relio deletes stays, hidden, and is billed.
4. Under **B2 Cloud Storage**, open **Application Keys** and press **Add a New Application Key**.
5. Type a name. Under **Allow Access to Bucket(s)** choose the bucket you made. Choose **Read and Write**. Leave the rest as it is and press **Create New Key**.
6. Copy the **keyID** and the **applicationKey** now. The applicationKey is shown once.

### Cloudflare R2

1. In the Cloudflare dashboard, open **R2 object storage** and create a bucket. Names use lowercase letters, digits and hyphens.
2. On the R2 overview, under **Account Details**, press **Manage** beside **API Tokens**.
3. Press **Create Account API token**.
4. Under **Permissions** choose **Object Read & Write**, and limit the token to the bucket you made.
5. Create the token. Copy the **Access Key ID** and the **Secret Access Key** now. The secret is shown once.
6. The address is `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, with your account ID from the same page.

### Connect (2 steps)

1. In Relio, open **Settings**, **Backup**, choose **Other storage** and fill in the fields.
2. Press **Connect**.

## What happens after you connect

Relio sends and removes a test file, then copies the backup. **Check connection** repeats the file check. **Back up now** makes a local snapshot and sends changes off-site. **Test restore** reads the whole latest off-site snapshot through restic without extracting it. Download charges may apply. This does not test a database import or the document key.

**Protected** requires both copies within 48 hours, a passing restore test within 30 days, no current failure and the recovery reminder marked saved. **Recent runs** keeps up to 120 entries on this server starting with the update. Local runs and the current connection appear here. The summary size covers the remote repository. Run sizes are snapshot data sizes when available. Missing measurements are omitted. Account labels and free space appear when the provider supplies them.

Relio keeps the latest 10, hourly copies for 48 hours, 14 daily, 8 weekly and 12 monthly and removes older snapshots locally and at app-connected destinations. On Google Drive these skip the trash. Dropbox manages its own deleted files. The weekly partial check reads a different thirteenth of the remote data each week. To protect against someone taking over the server and deleting backups, use [a target that refuses deletion](#a-target-that-refuses-deletion).

Use **Reconnect** for expired access or new keys. **Switch** replaces the destination. **Disconnect** forgets its sign-in. Existing copies stay there. If storage fills, free space or raise the quota. A failed daily backup retries hourly. If the copy is damaged, preserve it and make a fresh copy in another location before considering removal.

## Keep these two off the server

The installer sets two different values in the server’s .env file. Relio does not generate or rotate them.

- **BACKUP_PASSWORD** unlocks both restic repositories. Without it the off-site copy cannot be restored. In **Settings → Safety → Backup → Backup password**, press **Show**, confirm with the Relio sign-in password and press **Show backup password**. Press **Copy**, paste into a password manager, then clear the clipboard. **Hide** closes it. It also hides after one minute or when you leave the tab. If the backup service is down, use .env.
- **ENCRYPTION_KEY** opens the documents and saved provider credentials. Save this separately from .env too. The restore command cannot check it for you.

Keep both in a password manager or on paper, away from this server and the cloud account holding the backup. Press **I have saved it** once you have both. **Remind me again** reverses this. Keep the provider registration and account access for a new server.

## Lost password

If the server runs, use **Show** or recover the original from .env. Save it before restarting or changing anything. Changing BACKUP_PASSWORD alone leaves the existing repositories locked. There is no in-app rotation.

If the original is irretrievable but the running app can still open your records, make a separate new backup. Preserve the old repositories and ENCRYPTION_KEY. Disconnect the current destination, stop the backup service, and remove any off-site override from .env. Set BACKUP_DIR to a new empty directory and BACKUP_PASSWORD to a fresh random password in .env. Keep a safe copy. Run these in the Relio folder.

```sh
docker compose stop backup
# After editing .env
docker compose run --rm --no-deps backup backup.sh --new
docker compose up -d
```

Connect a new empty destination, save both recovery values and run **Test restore**. Do not reuse a repository locked with the old password.

## Restore commands

Run commands from the Relio Compose folder. Keep these instructions open outside the app. No restore command runs from the browser.

### This server

1. Keep an independent backup first. Stop the app and list copies.

   ```sh
   docker compose stop web backup
   docker compose run --rm restore --list
   ```

2. Check the date. To read from off-site, add `--offsite` to both restore commands. The next command replaces the current database with the latest copy and restores documents. Add `--snapshot ID` to choose an older one. Known later deletions still apply. To go back, restore your saved copy.

   ```sh
   docker compose run --rm restore --force
   ```

3. After success, run `docker compose up -d` and open a document.

### New server

1. Install Relio without starting it. Set the original BACKUP_PASSWORD and ENCRYPTION_KEY in .env. For a local restore, bring over BACKUP_DIR and run `docker compose run --rm restore`. For an off-site restore, use one row below.

   | Source | Settings in .env | Command |
   |---|---|---|
   | Google Drive | Original GOOGLE_BACKUP_CLIENT_ID and GOOGLE_BACKUP_CLIENT_SECRET | `docker compose run --rm restore --from google` |
   | Dropbox | Original DROPBOX_APP_KEY and DROPBOX_APP_SECRET | `docker compose run --rm restore --from dropbox` |
   | S3 | BACKUP_OFFSITE_REPOSITORY=`s3:https://ADDRESS/BUCKET/relio`, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and AWS_DEFAULT_REGION if needed | `docker compose run --rm restore --offsite` |
   | Server-managed | Original BACKUP_OFFSITE_REPOSITORY and its credentials | `docker compose run --rm restore --offsite` |

2. Add `--list` first to check the dates. Run again without it for the latest, or add `--snapshot ID`. Use the same provider account each time. Enter the Google code at the address shown, or paste the Dropbox approval code into the terminal. An occupied database stops the restore.
3. Remove temporary S3 settings if you normally choose storage in the app. Start with `docker compose up -d` and open a document.

## A target that refuses deletion

Instead of choosing a place in the app, you can name any restic repository in `.env` as `BACKUP_OFFSITE_REPOSITORY`, with the sign-in it uses. It wins over the choice in the app, which then shows **Server-managed storage**.

Relio only ever adds to such a target and never deletes from it. That lets you use storage that refuses deletion, for example a restic rest-server started with `--append-only`, so that someone who takes over the server cannot destroy the copy. You then remove old backups there yourself.
