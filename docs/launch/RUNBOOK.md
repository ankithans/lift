# Lift launch runbook: from "enrolled" to TestFlight external and a Play closed test

For Ankit. Every step is a command or a click, in order. Steps marked **(you)** need your login, money, or
approval; nothing in this runbook was run against a store, and nothing was deployed. The store copy, privacy
answers and screenshots this refers to are in [`store/`](store/).

How the native app builds: through **Exact's own release path** (no EAS, no Expo account). The Android App
Bundle builds on this Linux machine. The iOS `.ipa` must be **signed and uploaded on the MacBook**: Exact signs
Apple bundles with macOS `codesign` and the login keychain, and uploads with Xcode's `altool`, neither of which
exists on Linux. Linux can still compile an *unsigned* iOS archive (`bun exact.mjs ios --device --release
--unsigned --archive out.ipa`) to check packaging, but it cannot produce the store build. One wrapper does both:
[`mobile/tools/release.mjs`](../../mobile/tools/release.mjs) (`check`, `android`, `ios`, `ios --upload`).

| Fact | Value |
|---|---|
| Bundle id / applicationId | `com.ankithans.lift` (unchanged: the sideloaded APKs, the widgets and the App Group already use it) |
| iOS widget extension | `com.ankithans.lift.widgets`, App Group `group.com.ankithans.lift` |
| Version | `1.0.0` ([`mobile/release.json`](../../mobile/release.json)); raise it per store release |
| Build number | from the clock, UTC `yyMMddHH` + minute/6: `261201153` = 15:30 on 1 Dec 2026. Always rises, fits Play's 2.1 billion cap. `node tools/release.mjs number` shows it |
| Devices | iPhone only (iOS 17+; iPad dropped for 1.0, its layout is the phone's), Android 12+ (minSdk 31, **targetSdk 36**, which meets Play's 2026 requirement) |
| Backend | production `wss://ardent-butterfly-982.convex.cloud`, set only by `release.mjs` |
| Encryption | HTTPS and the OS keychain only, so exempt: `ITSAppUsesNonExemptEncryption = false` is written by the build |
| Permissions | iOS: none needing a usage string (local notifications only). Android, from the built 1.0.0 APK: `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS` (runtime), `POST_PROMOTED_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED`, `VIBRATE`. No exact alarms, foreground service or advertising ID, so there is nothing extra to declare in Play Console |

## 0. Before anything is submitted

These block submission. Each is owned elsewhere or is a decision only you can make.

1. **Merge and deploy the sibling branches** this one depends on:
   - `launch/accounts`: Sign in with Apple (App Review guideline 4.8, since Google sign-in is offered), in-app
     account deletion (5.1.1(v)) and `/delete-account`, which the privacy, terms and support pages link to.
   - `os/day-2`: OAuth tokens encrypted at rest, JSON export and complete deletion. The new privacy policy
     describes these. **Don't deploy the new `/privacy` before they're live**, or soften those sentences first.
   - `launch/mcp-oauth`, if the listing and the support page are to say "connect ChatGPT/Claude" for
     non-developers.
2. **Exercise content rights.** The exercise instructions, the 321 images (hot-linked from
   `app-static.builtwithscience.com`) and the YouTube links come from the Built With Science library. You need
   their written permission or a licence, or you have to replace the content, before answering App Store
   Connect's "content rights" question with Yes. See `store/ratings-and-compliance.md`.
3. **Decide the store name.** "Lift" alone is taken on the App Store. The recommendation is **"Lift: Training &
   Day Planner"** (see `store/listing.md`). The home-screen name stays "Lift".
4. **Decide the age rating.** The terms say 18+ (India's DPDP Act treats anyone under 18 as a child), so the App
   Store rating is overridden to 18+ and Play's target audience is 18+. Lowering it means changing the terms.
5. **A legal read** of `/privacy` and `/terms`. These points are flagged in the PR: the ₹1,000 liability cap,
   governing law "India" without a city, the 30-day backup window, the Google Limited Use wording for AI
   assistants, and whether you want a dedicated support address instead of your personal Gmail.
6. **The review demo account** (`store/reviewer-notes.md`): create `review@lift.ankithans.com` on production,
   onboard it, add a little history. The password goes only into App Store Connect and Play Console.

## P. Ship the web pages and the beta backend (you approve)

After this PR is merged into `exact-app`, and with your go-ahead:

```sh
cd ~/Documents/personal/lift && git pull
./node_modules/.bin/convex deploy -y                         # adds the betaSignups table and convex/beta.ts
./node_modules/.bin/convex env set LIFT_ADMINS ankithans1947@gmail.com --prod
VITE_CONVEX_URL=https://ardent-butterfly-982.convex.cloud \
VITE_CONVEX_SITE_URL=https://ardent-butterfly-982.convex.site \
VITE_MCP_URL=https://lift.ankithans.com/mcp npm run build
./node_modules/.bin/wrangler deploy --profile personal        # never a bare `wrangler deploy` (wrong account)
```

Check: https://lift.ankithans.com/privacy, `/terms`, `/support` and `/beta` load signed out, in light and
dark; `/admin/beta` shows the waitlist when signed in as you. `BETA_TESTFLIGHT_URL` and `BETA_PLAY_URL` are set
in steps A6 and B9.

## A. Google Play: closed test (Linux)

**A1. Create the app (you).** Play Console → Create app: name "Lift: Training & Day Planner", default language
English (United States), App, Free. Accept the declarations.

**A2. Make the upload key (you, once).** It never goes in the repository or a chat:

```sh
mkdir -p ~/.config/lift && chmod 700 ~/.config/lift
keytool -genkeypair -v -keystore ~/.config/lift/lift-upload.jks -alias lift-upload \
  -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Ankit Hans, C=IN"
```

Save the keystore file and both passwords in your password manager. Losing them means asking Google for an
upload-key reset. Then create `~/.config/lift/release.env` with `chmod 600`, which `release.mjs` reads:

```sh
EXACT_KEYSTORE=~/.config/lift/lift-upload.jks
EXACT_KEYSTORE_PASSWORD=…
EXACT_KEY_ALIAS=lift-upload
EXACT_KEY_PASSWORD=…
```

Check the installed signing certificate before switching channels. A Play app-signing key can differ from
the upload key used for a signed APK. If a change of key requires a fresh install, sync offline sets and
save local drafts first. Confirm the next sign-in method while the current installation is still available.

**A3. Build the bundle.** On a machine with 16 GB, nothing else heavy may run beside it. With less than 7 GB of memory available
it refuses to start; `--thin-lto` needs about 4.5 GB, for an app about 9 MB larger. The cap stops the build, not the laptop:

```sh
cd ~/Documents/personal/lift/mobile
node tools/release.mjs check android            # every row "ok"
. ~/.local/opt/exact-android-env.sh
systemd-run --user --scope -q -p MemoryMax=7G \
  env CARGO_BUILD_JOBS=2 GRADLE_OPTS="-Dorg.gradle.workers.max=1 -Xmx1024m" \
  node tools/release.mjs android > /tmp/lift-aab.log 2>&1
tail -1 /tmp/lift-aab.log                        # {"path": ".../mobile/dist/release/lift-1.0.0-<build>.aab", …}
```

The Android manifest currently requests `READ_SMS` for optional bank alerts. Check the [SMS declaration](../play-sms-declaration.md), the signed manifest and device consent flow before submitting to Play. Verify on a shared phone that enabling alerts for one person never scans messages for another.

**A4. App content (you), in Play Console → Policy → App content.** Paste the answers from
`store/data-safety.md` (Data safety), `store/ratings-and-compliance.md` (content rating questionnaire, target
audience 18+, ads: no, government, financial features including bank and investment snapshots, health apps declaration), and
`store/reviewer-notes.md` (App access: login required, with demo credentials). Use these URLs:

- privacy policy: `https://lift.ankithans.com/privacy`
- delete account: `https://lift.ankithans.com/delete-account`

**A5. Store listing (you).** Grow → Store listing: the short description, full description, app icon (512 px:
`mobile/assets/icon-1024.png` scaled down), feature graphic (`store/screenshots/play-feature-graphic.png`),
phone screenshots (`store/screenshots/play-phone/`), category Health & Fitness, contact email and website. All
the copy is in `store/listing.md`.

**A6. Closed test (you).**

1. Test and release → Testing → **Internal testing** → Create release. Accept **Play App Signing** (Google
   keeps the app-signing key; you keep only the upload key). Upload the `.aab`, paste "What's new" and roll out
   to yourself.
2. Install it from the internal-testing link and do a quick smoke test on your phone: sign in, log a set, the
   widgets, the rest notification.
3. **Closed testing** → Create track "Beta" → Countries: all → Testers: an email list. Paste the addresses from
   `/admin/beta` (select, then **Addresses**), or use a Google Group.
4. Promote the same release to "Beta" and send it for review. Reviews of new personal accounts can take several
   days.
5. Copy the **opt-in link** from the Testers tab, then set it on Convex:
   `./node_modules/.bin/convex env set BETA_PLAY_URL '<link>' --prod`.

A personal developer account needs **at least 12 testers opted in for 14 days in a row** before it can apply
for production. Invite 15 to 20 people, so a few dropping out doesn't reset the clock.

## B. App Store: TestFlight external (MacBook)

**B1. Identifiers (you)**, at developer.apple.com → Certificates, Identifiers & Profiles:

- App Group `group.com.ankithans.lift`.
- App ID `com.ankithans.lift`, with capability App Groups (that group). Add **Sign in with Apple** only if
  `launch/accounts` adds native Apple sign-in; Apple sign-in on the web pairing page doesn't need it. Push
  notifications are not needed: Lift's notifications and Live Activity are local.
- App ID `com.ankithans.lift.widgets`, with capability App Groups (the same group).

**B2. Distribution certificate (you).** On the Mac: Xcode → Settings → Accounts → your team → Manage
Certificates → + → **Apple Distribution**. This puts it in the login keychain. Its SHA-1 is
`EXACT_IDENTITY`:

```sh
security find-identity -v -p codesigning | grep "Apple Distribution"
```

**B3. Provisioning profiles (you).** Profiles → + → **App Store Connect** distribution, one for each App ID:
"Lift App Store" (`com.ankithans.lift`) and "Lift Widgets App Store" (`com.ankithans.lift.widgets`), both with
the certificate from B2. Download both and double-click each to install it. The app's profile path is
`EXACT_PROFILE`; Exact finds the widgets' profile among the installed profiles by its id.

**B4. API key for uploads (you).** App Store Connect → Users and Access → Integrations → App Store Connect API →
Team Keys → + (role App Manager). Download `AuthKey_<KEYID>.p8` (it can only be downloaded once) to
`~/.appstoreconnect/private_keys/` on the Mac, and note the Key ID and Issuer ID.

**B5. Create the app (you).** App Store Connect → Apps → + New App: iOS, name "Lift: Training & Day Planner",
English (U.S.), bundle ID `com.ankithans.lift`, SKU `lift-ios`, full access.

**B6. Set up the Mac once.** You need Xcode 27.1 or newer, Bun 1.4.2, rustup and Node:

```sh
cd ~/src && git clone https://github.com/ankithans/lift && cd lift && git checkout exact-app
bun install && (cd mobile && bun install)
git clone https://github.com/expo/exact ~/src/exact && git -C ~/src/exact checkout e63fcbb05
mkdir -p mobile/.exact && ln -sfn ~/src/exact mobile/.exact/checkout
bun mobile/.exact/checkout/scripts/exact.mjs setup --check --platform ios --device   # installs and names what's missing
```

Then create `~/.config/lift/release.env` on the Mac with `chmod 600`:

```sh
EXACT_IDENTITY=<SHA-1 from B2>
EXACT_PROFILE=~/Downloads/Lift_App_Store.mobileprovision
EXACT_ASC_KEY_ID=<Key ID>
EXACT_ASC_ISSUER_ID=<Issuer ID>
```

**B7. Build, sign and upload:**

```sh
cd ~/src/lift/mobile && git pull
node tools/release.mjs check ios        # every row "ok"
node tools/release.mjs ios --upload     # dist/release/lift-1.0.0-<build>.ipa, then altool uploads it
```

If `altool` refuses, open **Transporter** (Mac App Store), sign in, and drag in the same `.ipa`.

**B8. TestFlight (you).** The build appears under TestFlight after 10 to 30 minutes of processing. Export
compliance is already answered by the build.

1. Test Information: beta app description, feedback email, privacy policy URL, and Beta App Review sign-in (the
   demo account and the notes from `store/reviewer-notes.md`).
2. **Internal Testing** → add yourself and install it on your iPhone: sign in, log a set, the widgets, the Live
   Activity, the Control Center controls.
3. **External Testing** → + group "Beta" → add the build → Submit for Beta App Review. The first build is
   reviewed, usually within a day.

**B9. Public link (you).** In the "Beta" group, enable the **Public Link** (cap it, say, at 200). Then:

```sh
./node_modules/.bin/convex env set BETA_TESTFLIGHT_URL '<link>' --prod
```

**B10. App Store review (you, when ready).** On the 1.0 page:

- Paste the copy from `store/listing.md` and the screenshots from `store/screenshots/ios-6.9/` (6.9" covers
  every iPhone size).
- App Privacy: from `store/app-privacy.md`.
- Age rating: from `store/ratings-and-compliance.md`.
- Price: free. Choose availability.
- App Review Information: from `store/reviewer-notes.md`.
- Choose the TestFlight build, then Submit for Review.

Release manually, so you pick the moment.

## C. Run the beta

- People join at https://lift.ankithans.com/beta (`?ref=<source>` tags where they came from). The list is at
  https://lift.ankithans.com/admin/beta, for accounts in `LIFT_ADMINS`.
- To invite: filter Waiting and the platform, select people, then **Addresses** (for BCC, and for the Play
  testers list) and **Copy email**. Send it from your own mail. Lift sends nothing. Then **Mark invited**, and
  later **Joined**. **Export CSV** downloads what is shown.
- Android first: add their addresses to the closed test's tester list (A6), then send the email.

## D. Where every secret lives

Nothing below is in the repository, a commit, a log or a chat.

| Secret | Where it lives | Used by |
|---|---|---|
| Android upload keystore and passwords | `~/.config/lift/lift-upload.jks` and `~/.config/lift/release.env` on the Linux box (600), plus your password manager | `release.mjs android` |
| Android app-signing key | Google (Play App Signing) | Play |
| Apple Distribution certificate and private key | login keychain on the MacBook (export a `.p12` backup to your password manager) | `release.mjs ios` (`EXACT_IDENTITY`) |
| App Store provisioning profiles (2) | `~/Library/MobileDevice/Provisioning Profiles` on the Mac | `EXACT_PROFILE`, and the widgets' by id |
| App Store Connect API key | `~/.appstoreconnect/private_keys/AuthKey_<id>.p8` on the Mac, plus ids in its `release.env` | `release.mjs ios --upload` |
| Admin list, invite links | Convex prod env: `LIFT_ADMINS`, `BETA_TESTFLIGHT_URL`, `BETA_PLAY_URL` (not secret) | `convex/beta.ts` |
| Review demo password | App Store Connect and Play Console fields only | reviewers |

## E. Every later release

1. Raise `version` in `mobile/release.json` (for example `1.0.1`) and commit.
2. Android: run A3, then upload to the track in Play Console.
3. iOS: run B7.

The build number takes care of itself.
