# Set up Sign in with Google

This adds a **Sign in with Google** button to Relio's sign-in page. Only the Google addresses you list can use it. The household password keeps working, so nobody is locked out if Google is unavailable or a setting is wrong.

Everyone who signs in sees the same records. This only adds a way in.

## Before you start

**Relio must be open at an HTTPS address with a public domain name**, such as `https://relio.example`. Google refuses to send people back to anything else. Its [rules for redirect addresses](https://support.google.com/cloud/answer/15549257) say:

- "Redirect URIs must use the HTTPS scheme, not plain HTTP."
- "Hosts cannot be raw IP addresses." So `https://192.168.1.20` is refused.
- "Host TLDs (Top Level Domains) must belong to the public suffix list." So names such as `relio.local`, `relio.lan` or a single word are refused.

Google exempts `localhost`, but Relio does not use that exemption: other devices could not reach it.

The server does not have to be reachable from the internet. Your browser makes the trip to Google and back, so a name that only resolves on your private network works, as long as it ends in a public domain and has a certificate. The server itself must be able to reach `oauth2.googleapis.com` and `www.googleapis.com`.

**Each install needs its own Google client.** Google only sends people back to an address registered on the client, and yours is different from everyone else's. There is no shared client to borrow.

## 1. Tell Relio its address

In `.env`, set `PUBLIC_URL` to the address people open Relio at, with nothing after the name:

```
PUBLIC_URL=https://relio.example
```

## 2. Create the Google client

You need a Google account. It does not have to be one of the addresses that will sign in.

1. Open the [Google Cloud console](https://console.cloud.google.com/) and create a project, or choose one you already have. If you use Google for Relio's backups, the same project is fine. The client below is still a new, separate one.
2. Open **Google Auth Platform**. The first time, Google asks you to register the app before you can create a client:
   - **App name**: for example "Relio". People see it when they sign in.
   - **User support email**: your address.
   - **Audience**: choose **External**. **Internal** exists only for projects in a Google Cloud Organization. **Personal** allows only the Google account that created the project and cannot be changed later.
   - **Contact information**: your address. Google sends notices about the project there.
3. Open **Clients** and press **Create client**.
4. For the application type, choose **Web application**. Give it a name you will recognise, such as "Relio sign-in".
5. Under **Authorized redirect URIs**, add your address followed by `/api/auth/google/callback`:

   ```
   https://relio.example/api/auth/google/callback
   ```

   It must match exactly: `https`, the same capital letters, and no slash at the end. Leave **Authorized JavaScript origins** empty.
6. Press **Create**. Copy the **client ID** and the **client secret** now. Google shows the full secret only once.

## 3. Leave the app in Testing

Under **Audience**, the publishing status starts as **Testing**. You can leave it there.

Testing normally limits an app to listed test users and ends their access after seven days. Google makes an exception for apps that ask only for a person's name, email address and profile: "your users do not need to be in the trusted user list, they will not see a warning message, and their authorizations will not expire after 7 days." Relio asks only for the email address, so the exception applies, and `ALLOWED_EMAILS` decides who gets in.

You do not need to add test users, publish the app or submit it for verification.

## 4. Add the settings

In `.env`:

```
GOOGLE_SIGNIN_CLIENT_ID=1234567890-example.apps.googleusercontent.com
GOOGLE_SIGNIN_CLIENT_SECRET=paste-the-secret-here
ALLOWED_EMAILS=first@example.org, second@example.org
```

`ALLOWED_EMAILS` holds the only Google addresses that may sign in, separated by commas. Capital letters do not matter. Each address is matched exactly as Google reports it.

Then restart:

```bash
docker compose up -d
```

## 5. Check it

1. Sign in with the password and open **Settings**. Under **Sign-in**, Google should say **On** and list the allowed addresses. If it says **Not working**, the line under it names the setting to fix.
2. Sign out. The sign-in page now shows **Sign in with Google**.
3. Press it, choose an allowed account, and you are in.

## Add or remove someone

Edit `ALLOWED_EMAILS` in `.env` and run `docker compose up -d`.

Removing an address signs that person out everywhere, the next time their browser asks Relio for anything. Nobody else is signed out and the password does not change. To turn Google sign-in off, empty all three Google settings.

## If something goes wrong

| What you see | What to do |
|---|---|
| Google shows **redirect_uri_mismatch** | The redirect address on the client does not match `PUBLIC_URL` followed by `/api/auth/google/callback`. Check `http` against `https`, capital letters and a slash at the end. Google says changes can take "5 minutes to a few hours" to apply. |
| "This Google account is not allowed here." | The address is not in `ALLOWED_EMAILS`, or Google has not verified it. |
| "Google sign-in did not work." | Check the client secret, and that the server can reach Google. |
| "That took too long. Try again." | Sign-in was left open for more than 10 minutes, or Relio restarted in the middle. Press the button again. |
| "Too many attempts." | 10 failed sign-ins of any kind in 15 minutes. Wait, then try again. |
| No button on the sign-in page | Open **Settings**, **Sign-in**. It says which setting is missing. The server log says the same when Relio starts. |
| It worked, then stopped months later | Google deletes a client that has not been used for six months. Create a new one. |

## What Relio asks Google for

Only who you are: the `openid` and `email` scopes. It cannot read mail, files or contacts. Relio checks that Google signed the answer, that it was made for your client and for this sign-in, and that Google has verified the address. It then keeps the address in the sign-in cookie and nothing else. It stores no Google token.

## What was checked, and what was not

The console labels, redirect rules, Testing exception and client-secret behaviour above were checked against Google's public help pages on 27 December 2026:
[Manage OAuth Clients](https://support.google.com/cloud/answer/15549257),
[Manage App Audience](https://support.google.com/cloud/answer/15549945),
[Manage App Branding](https://support.google.com/cloud/answer/15549049),
[OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) and
[Using OAuth 2.0 for Web Server Applications](https://developers.google.com/identity/protocols/oauth2/web-server).

These were not checked in a live console, so the screens may differ in detail:

- The order of the registration screens in step 2, and the labels of the name and application-type fields.
- That a client left in Testing with only the email scope signs in an address that is not a test user. Google's help page says so. If it does not for you, press **Publish app** under **Audience**.
- How to replace a client secret you did not copy. Creating a new client always works.
- Whether a private network name such as a Tailscale HTTPS name passes Google's public-suffix rule.
