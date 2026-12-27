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

Relio then says "Google sign-in expired" with **Sign in again**.

### When Relio says Google Drive is switched off

Relio says "Google Drive is switched off for your Google project" when the Google Drive API is not enabled in the Google Cloud project that owns the client in `.env` (step 2 above). Google lets you sign in without it, so it shows a few seconds after connecting, when Relio sends the test file.

1. Open the [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) page in the Google Cloud console. Check that the project named at the top is the one the client belongs to.
2. Press **Enable**.
3. Wait a minute or two, then press **Try now** in Relio.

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

- Relio sends a small test file at once, deletes it again, and says how that went. Then it sends the first copy.
- After every daily backup the new part goes to the place you chose. **Settings** shows where the copy is, when the last one arrived and how large it is.
- The copy is encrypted with `BACKUP_PASSWORD` before it leaves the server. The provider sees files with random names, their sizes and when they arrived.
- Relio keeps the same copies there as on the server (the last 10, one an hour for the two days before the newest, then 14 daily, 8 weekly and 12 monthly) and deletes older ones for good, so the copy does not grow for ever. On Google Drive they skip the trash, where they would count against your storage for 30 more days. Dropbox keeps deleted files for a while by itself, without counting them against your space. Under the line about the last copy, **Settings** says how large the copy is and how many are kept, for example "Google Drive · 212 MB · 34 copies kept". The price: anyone who took over the server could delete the copy too. If that matters more to you than the size, use [a target that refuses deletion](#a-target-that-refuses-deletion) instead.
- Once a week Relio reads part of the copy back and checks it, and all of it within about three months.
- If a copy fails, Relio says why in **Settings**, warns on Home, and tries again every hour. **Try now** does not wait for the hour. For a failure Relio has no name for, **Technical details** under the line shows what the provider said, and the backup log has the same line.
- If the weekly check finds the copy damaged, **Settings** names the folder to delete where the copy is kept. Delete it and press **Try now**: Relio sends a complete fresh copy.
- **Disconnect** makes Relio forget the sign-in. The copies already there stay until you delete the folder or bucket yourself.

## Keep these two off the server

A restore on another server needs the copy and two values from `.env`:

- `ENCRYPTION_KEY`
- `BACKUP_PASSWORD`

Keep both in a password manager or on paper. Never keep them only on the server, and never in the same cloud account as the copy. Without them nobody can open the copy, including you.

To restore, see [Restore](../README.md#restore).

## A target that refuses deletion

Instead of choosing a place in the app, you can name any restic repository in `.env` as `BACKUP_OFFSITE_REPOSITORY`, with the sign-in it uses. It wins over the choice in the app, which then shows "the storage set in .env".

Relio only ever adds to such a target and never deletes from it. That lets you use storage that refuses deletion, for example a restic rest-server started with `--append-only`, so that someone who takes over the server cannot destroy the copy. You then remove old backups there yourself.
