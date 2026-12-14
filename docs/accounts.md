# Accounts: signing up, signing in, deleting

How a person gets into Lift and out of it again, on the web (`src/`) and in the native app
(`mobile/`), and what the deployment needs before each way works in production.

## The ways in

| Way | Web | iOS | Android | Backend |
|---|---|---|---|---|
| Email and password, address proved by a 6-digit code | `/signin` | sign-in screen | sign-in screen | Convex Auth `password` with `verify` and `reset` (`convex/auth.ts`, `convex/accounts/email.ts`) |
| Forgotten password, reset by a 6-digit code | `/signin` → Forgot password? | same | same | `password` flows `reset`, `reset-verification` |
| Google | OAuth redirect (unchanged) | “Sign in with your browser” | Credential Manager or “Sign in with your browser” | `google` (web) and `google-id` (native) providers, one account |
| Sign in with Apple | Apple JS popup, when `VITE_APPLE_SERVICES_ID` is set | the system sheet | not offered | `apple` provider (`convex/signin.ts`) |
| Pairing with a signed-in browser | `/pair` approves | kept | kept | `device` provider (`convex/pairing.ts`) |

**Codes.** Sign-up sends a code and opens no session until the code comes back (`email-verification`).
An older password account that never proved its address is asked for a code the next time it signs in.
Codes are six digits, work for 15 minutes, and are rate-limited by Convex Auth. Addresses are trimmed
and lower-cased before every password flow.

**Apple and Google by ID token.** The screen asks `signin:nonce` for a single-use value, the device asks
Apple or Google for an ID token carrying it, and the provider checks the token's signature against the
provider's published keys, its issuer, audience (`APPLE_BUNDLE_ID`, `APPLE_SERVICES_ID`, `AUTH_GOOGLE_ID`,
`GOOGLE_IOS_CLIENT_ID`), expiry, and that nonce, used once (`convex/accounts/identity.ts`).

- Apple gives the person's name only on the first authorization: the app sends it then, and it is kept.
- A private relay address (`…@privaterelay.appleid.com`) is kept as the account's email; it never matches
  another account, so it never links to one.
- **Linking.** A verified address joins the Lift account that already proved the same address: Google on
  Android reaches the account made with Google on the web (both are recorded under `google`), and Apple
  or Google with a verified address reaches an email account whose code was entered. An address no one
  proved is never linked.
- Apple's one-time `code` is exchanged for a refresh token (`appleGrants`), so deleting the account can
  revoke Lift's access at Apple, as App Review requires.

If Android cannot complete Google sign-in, choose **Sign in with your browser**, continue with
Google on Lift’s website, and approve the code. Return to Lift to finish. You can also enter the code
on another device at [lift.ankithans.com/pair](https://lift.ankithans.com/pair). Lift only opens Google’s
account picker when asked. The [Android troubleshooting guide](https://developer.android.com/identity/sign-in/credential-manager-troubleshooting-guide)
explains why a cancellation can also indicate a setup issue.

## Onboarding

After the first sign-in, a person with no program and no `onboardedAt` sees onboarding.

On a phone, enter an optional name and choose **Start with Today** to begin immediately. To set
up training, choose a goal and weight unit, then pick a program or skip it. Lift saves the profile
choices as you go and remembers the current step on the device. You can choose a program later in
Train. The web app offers the same choice to skip the program from `/welcome`.

## Deleting an account

- **Where:** Settings → Account → Delete account (native: `/settings/delete`; web: the row opens
  `/delete-account`).
- **The public page:** `https://lift.ankithans.com/delete-account` explains what is deleted and how, with no
  sign-in needed (Google Play's data-deletion URL). Signed in, the page offers a JSON copy and the deletion.
- **Confirming:** the person types DELETE.
- **`delete_account`** (`convex/core/account.ts`) runs in this order:
  1. It revokes every Apple grant.
  2. It erases the account (`convex/accounts/erase.ts`):
     - Sign-in goes first: sessions, refresh tokens, accounts and codes. Every device is signed out at once,
       and the address is free.
     - Then every table that names the person goes, in scheduled batches of 400, with each row's children
       (a workout's sets, a program's days and their exercises) erased before it.
     - The `users` row goes last.
- **Coverage:** `convex/accounts.test.ts` fails when a table that names a person (or one of their rows) is
  neither in `ERASE_PLAN` nor in `NOT_ERASED` with a reason. Another test seeds two people, deletes one,
  and finds no row in any table that mentions them, while the other keeps every row.
- **`export_account`** returns the same tables as JSON, without tokens, secrets or hashes.
- **Not erased:** events already written to the person's Google Calendar stay in that calendar.

**Converging with Lift OS Day 2.** `os/day-2` owns the complete cascade: revoking WHOOP, Google Calendar
and Spotify grants at the providers, encrypted tokens, and the full export. Its revocations belong in
`delete_account` at the `NOTE(os/day-2)` line, and its erasure behind `internal.accounts.erase.begin`;
the coverage test keeps both honest.

## What the deployment needs (Ankit)

None of these is a secret in the repository. Set each in the Convex dashboard or with
`npx convex env set NAME value --prod`. Do it before deploying this branch to production.

### 1. Email codes (off until `AUTH_RESEND_KEY` is set)

Email codes are switched by `AUTH_RESEND_KEY` alone (`emailCodesOn` in `convex/accounts/email.ts`). Once it is
set, every email sign-up, and the next sign-in of any password account that never proved its address, sends a
code. Set `AUTH_EMAIL_FROM` at the same time, and check one sign-up end to end, because from then on an account
that can't receive the email can't get in.

1. Create a Resend account. Add the domain `lift.ankithans.com` and add its DNS records in Cloudflare.
2. Make an API key with send access.
3. Set the Convex environment:
   - `AUTH_RESEND_KEY` = the key.
   - `AUTH_EMAIL_FROM` = `Lift <hello@lift.ankithans.com>`. Without it, mail comes from `onboarding@resend.dev`,
     which delivers only to the Resend account's own address.

Without the key, email sign-up and sign-in work as they did before codes (no code, no verified address),
"Forgot password" answers "Email codes are not set up on this server yet", and Google, Apple and pairing keep
working.

### 2. Sign in with Apple (required for App Review, guideline 4.8)

In the Apple Developer account (Certificates, Identifiers & Profiles):

1. **App ID** `com.ankithans.lift`: turn on **Sign in with Apple**, then regenerate the provisioning
   profiles. The app grants `auth.apple`, which adds the entitlement to the build.
2. **Services ID** `com.ankithans.lift.web`: turn on Sign in with Apple and configure it with:
   - primary App ID `com.ankithans.lift`;
   - domain `lift.ankithans.com`;
   - return URL `https://lift.ankithans.com/signin`.

   The native app names this ID in its request (`mobile/data/signin.ts`, `APPLE_SERVICES_ID`). Change both
   places if you pick another.
3. **Key**: create a key with Sign in with Apple, tied to the App ID. Download the `.p8` once, and note its
   Key ID and your Team ID.
4. Set the Convex environment:
   - `APPLE_SERVICES_ID` = `com.ankithans.lift.web`.
   - `APPLE_TEAM_ID`, `APPLE_KEY_ID`.
   - `APPLE_PRIVATE_KEY` = the `.p8` contents (newlines may be written as `\n`).
   - `APPLE_BUNDLE_ID` only if the bundle ID changes (default `com.ankithans.lift`).

   Without the key, Apple sign-in works but grants are not kept, so deletion cannot revoke them: the
   deployment log says so.
5. Web: build with `VITE_APPLE_SERVICES_ID=com.ankithans.lift.web` to show "Continue with Apple" on `/signin`.

### 3. Google on Android

- In Google Cloud project `lift-512410`, add an **Android** OAuth client for package `com.ankithans.lift`
  with the SHA-1 of the release keystore (and of the debug one, for test builds). Done 2026-12-14:
  "Lift Android (release)", `27656444172-ciprp94me13ucr5mf0qd8a366sdkbsad.apps.googleusercontent.com`, SHA-1
  `AE:C0:57:E9:33:35:A7:B9:59:7C:5A:9B:01:5B:D6:43:94:70:4A:A1` (the release key that signs the GitHub APKs;
  `apksigner verify --print-certs` shows it). Without it Credential Manager refuses every Google sign-in.
  A Play build is signed by Play's app-signing key: add that key's SHA-1 as another Android client.
- The token's audience stays the existing web client (`AUTH_GOOGLE_ID`, already set), which the app names
  in its `auth.google` grant.
- Regenerate the Android lockfiles once on this machine: `cd mobile && bun exact.mjs android --write-locks`.
  This branch adds `@exact/sign-in` and `@exact/passkeys`.
- Google on iOS is not offered natively yet: Exact's sign-in reports Google inactive on Apple hosts. An
  iPhone signs in with Google through the web code, or with Apple. Adding it means `@exact/oauth` with an
  iOS client (`GOOGLE_IOS_CLIENT_ID`).

### 4. Store listings

- Google Play → App content → Data deletion: `https://lift.ankithans.com/delete-account`.
- App Store Connect: in-app deletion is Settings → Account → Delete account (for the review notes).
