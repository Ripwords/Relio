# What passkeys need

A passkey lets you sign in to Relio with your device's fingerprint, face or PIN instead of the household password. The password keeps working, so a lost device never locks you out.

## What you need

1. **An HTTPS address with a name.** Browsers only keep passkeys for a name such as `relio.example`, reached over HTTPS. A plain `http://` address or an IP address such as `https://192.168.1.20` cannot have them. A private network name with a certificate, such as a Tailscale HTTPS name, has a name and uses HTTPS.
2. **`PUBLIC_URL` in `.env`**, set to that address with nothing after the name:

   ```
   PUBLIC_URL=https://relio.example
   ```

   Run `docker compose up -d` afterwards.
3. **Relio opened at exactly that address.** A passkey made at `https://relio.example` does not work at `http://127.0.0.1:3100` or under another name. When you open Relio somewhere else, **Settings** says which address passkeys work at, and the sign-in page leaves the passkey button out.
4. **A device and browser that support passkeys.** Recent versions of Chrome, Safari, Edge and Firefox do, on phones and computers.

## Add one

1. Sign in with the password.
2. Open **Settings**. Under **Sign-in**, press **Add a passkey**.
3. Type a name for the device, such as "Laptop", and press **Add a passkey**.
4. Follow your device's prompt.

Add one on each device. A password manager that syncs passkeys can carry one passkey to several devices.

## Sign in

Once one passkey exists, the sign-in page shows **Sign in with a passkey**. Press it and follow your device's prompt.

## Remove one

In **Settings**, press **Remove** beside the passkey. It stops working at once, and every device that signed in with it is signed out. **Undo**, in the message shown for about 10 seconds, puts it back. Removing the passkey you signed in with asks first and signs you out, with no Undo. Nobody else is signed out and the password does not change.

Your device may still list the passkey. Relio refuses it. Delete it from the device's password settings to tidy up.

## What to know

- **Changing the name in `PUBLIC_URL` stops every passkey.** They belong to the old name. Remove them in **Settings** and add new ones.
- **Passkeys are in the database**, so a restored backup still has them. Relio stores only the public half of each key, which cannot sign anyone in.
- **A passkey is for the household, not one person.** Whoever signs in sees the same records.
- **Failed attempts count** with wrong passwords: after 10 in 15 minutes, the page asks you to wait.
