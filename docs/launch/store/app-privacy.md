# App Store Connect: App Privacy answers (Lift 1.0.0)

These answers describe the binary being submitted: iOS app `com.ankithans.lift`, built from `mobile/`, and
the Convex backend it talks to (`convex/`). The Google Play answers are in `data-safety.md` and must stay
consistent with this file.

## Needs Ankit / legal skim

1. **Account deletion is not in this branch yet.** `/delete-account` and Settings → Account → Delete account
   are being built on a sibling branch (`launch/accounts`). The current privacy page
   (`src/routes/privacy.tsx`) still says "email ankithans1947@gmail.com". Don't submit until in-app deletion
   ships (guideline 5.1.1(v)).
2. **The privacy policy is being rewritten in this worktree.** The edits are uncommitted:
   `src/routes/privacy.tsx` is deleted and `public/privacy.html` is modified. The new text covers everything
   this label declares. It also describes features that aren't in this branch yet: Sign in with Apple,
   in-app deletion, JSON export, OAuth connectors for ChatGPT and Claude, and "reads of sensitive data are
   logged". Ship the policy and the app together so they match on submission day; Apple and Google both
   compare them.
3. **Encryption at rest for OAuth tokens is still on a sibling branch.** The new policy already says "Tokens
   for connected services are stored encrypted". Make that true (deploy the sibling branch) before
   submitting, or soften the sentence. The store forms don't ask about encryption at rest, so nothing in
   these answers depends on it.
4. **"Product Interaction" is a conservative choice** (see Usage Data below). Ankit: keep it or drop it, and
   match the Play answer either way.
5. **Profile picture.** When someone signs in with Google, Convex Auth stores their Google avatar *URL* in
   `users.image`. Lift stores a link to the image, not the photo itself, so this label doesn't declare
   "Photos or Videos". Confirm you're comfortable with that, or declare it to be safe.
6. **PrivacyInfo.xcprivacy.** I couldn't find where Exact generates the privacy manifest. `mobile/app.json`
   has `"data": ["privacy"]`, but its meaning is unverified and the `.exact/checkout` isn't in this worktree.
   Check the built `.app` for `PrivacyInfo.xcprivacy`: it needs the collected types below **and** the
   Required Reason API entries (`NSPrivacyAccessedAPITypes`, e.g. UserDefaults `CA92.1`) for whatever Exact's
   runtime calls.
7. **Finance module.** It isn't in this binary, so nothing here declares Financial Info. When it ships, add
   Financial Info → "Other Financial Info" (linked, App Functionality, no tracking) **before** releasing that
   build.

## Top-level answers

| Question | Answer |
|---|---|
| Do you or your third-party partners collect data from this app? | **Yes** |
| Is any data used to track users? | **No**. No ad SDKs, no analytics SDKs, no IDFA, no data brokers, no sharing with other companies' apps for advertising. `grep` for sentry/posthog/firebase/amplitude/mixpanel/segment/crashlytics across `package.json`, `mobile/package.json`, `src/` and `mobile/` returns nothing. |
| App Tracking Transparency prompt needed? | **No** (no tracking). |
| Privacy policy URL | https://lift.ankithans.com/privacy |
| User privacy choices URL (optional) | https://lift.ankithans.com/delete-account (once the sibling branch ships), else leave blank |

"Linked to the user" is **Yes** for every type: everything is stored against the Convex `users` id
(`convex/schema.ts`: every table is scoped by `userId`).

The purpose of every type is **App Functionality only**. Lift has no analytics, no developer advertising, no
third-party advertising, no personalization beyond the person's own data, and no "Other purposes".

## Data types, one by one

### Contact Info

| Type | Collected? | Linked | Tracking | Purpose | Source in code |
|---|---|---|---|---|---|
| **Name** | Yes | Yes | No | App Functionality | Google sign-in profile (`@auth/core` Google provider), optional name on email sign-up (`convex/auth.ts` `Password.profile`), `profiles.displayName` |
| **Email Address** | Yes | Yes | No | App Functionality | sign-in identity (`convex/auth.ts`); connected Google Calendar account's email (`calendarConnections.email`) |
| Phone Number | No | | | | |
| Physical Address | No | | | | |
| Other Contact Info | No | | | | |

### Health & Fitness

| Type | Collected? | Linked | Tracking | Purpose | What, exactly |
|---|---|---|---|---|---|
| **Health** | Yes | Yes | No | App Functionality | Body metrics (`bodyMetrics`: weight, body fat, waist, chest, arm, thigh), `profiles.bodyweightKg`. If WHOOP is connected (optional): recovery, HRV, resting heart rate, SpO2, skin temperature, respiratory rate, sleep duration and stages (`convex/whoop/model.ts`). |
| **Fitness** | Yes | Yes | No | App Functionality | Programs, workouts, sets (weight, reps, duration, RIR), personal records and exercise stats, custom exercises. If WHOOP is connected: strain, energy (kJ), workout activities with average and max heart rate and heart-rate zones. |

Lift does not use HealthKit. Apple's Health type also covers "user provided health data", which is why the
body metrics count here.

### Financial Info, Location, Sensitive Info, Contacts

**Not collected.** The profile stores an IANA timezone string (`profiles.timezone`, e.g. `Asia/Kolkata`) so
"today" matches the device. That's a setting, not Coarse Location: no location API is used and no
coordinates are derived from it.

### User Content

| Type | Collected? | Linked | Tracking | Purpose | What |
|---|---|---|---|---|---|
| Emails or Text Messages | No | | | | |
| Photos or Videos | No | | | | See "Needs Ankit" #5 on the avatar URL |
| Audio Data | No | | | | |
| Gameplay Content | No | | | | |
| Customer Support | No | | | | Support is by email/web, outside the app |
| **Other User Content** | Yes | Yes | No | App Functionality | Workout and session notes; the planner (`convex/planner/model.ts`: time blocks with titles, intents, to-dos, areas, energy check-ins, daily close notes); the wall-display note; names of API tokens. If Google Calendar is connected: titles and times of the person's own calendar events, read into the plan (`calendarBusy`), and the planner blocks Lift writes to their calendar (`calendarEvents`). |

### Browsing History, Search History

**Not collected.** Exercise library search runs as a query and nothing is stored.

### Identifiers

| Type | Collected? | Linked | Tracking | Purpose | What |
|---|---|---|---|---|---|
| **User ID** | Yes | Yes | No | App Functionality | Lift's account id (Convex `users._id`); the WHOOP member id when WHOOP is connected (`whoopConnections.whoopUserId`); the Google account id held by Convex Auth's `authAccounts` |
| Device ID | No | | | | No IDFA/IDFV is sent. Pairing stores the device's display name (e.g. "iPhone") for at most 10 minutes (`devicePairings`, deleted on redeem or expiry). That's a label, not an identifier. |

### Purchases

**Not collected.** There are no in-app purchases.

### Usage Data

| Type | Collected? | Linked | Tracking | Purpose | What |
|---|---|---|---|---|---|
| **Product Interaction** | Yes (conservative) | Yes | No | App Functionality | The `activity` table records each command an AI agent runs, plus some audited user commands: who, which command, a short summary, and when (`convex/lib/commands.ts` `runMutationCommand`, `convex/agent.ts` `logAction`). The person sees it as their activity log. If Spotify or YouTube is connected, Lift fetches top tracks, recently played, liked songs and playlists and caches the list for 5 minutes (`musicCache`). Apple names "music listening data" under this type. |
| Advertising Data | No | | | | |
| Other Usage Data | No | | | | |

Why declare it: Apple's examples (taps, clicks, music listening data) are close enough to an audit log of
commands and to Spotify's recently played that leaving it out could look like under-disclosure. Over-declaring
a linked, functionality-only type costs nothing. Ankit can drop it (Needs Ankit #4).

### Diagnostics

| Type | Collected? |
|---|---|
| Crash Data | No |
| Performance Data | No |
| Other Diagnostic Data | No |

There's no crash or performance SDK, and the native app doesn't send client errors to the server. Convex and
Cloudflare keep their own request logs (which include IP addresses) as the hosting providers. Lift doesn't
use these to identify, profile or locate anyone, so they aren't declared as a collected type.

### Surroundings, Body, Other Data

**Not collected.** No camera, microphone, ARKit or Vision features.

## Things Lift handles that are **not** "collected" by this app

- **Beta waitlist** (name, email, platform, AI-assistant use, WHOOP owner). It's a form on the website, not in
  the app, so it doesn't go on the app's label. It **must** be in the privacy policy.
- **API tokens** are stored only as a SHA-256 hash (`apiTokens.tokenHash`). They're created on the web; the
  app lists and revokes them.
- **OAuth tokens** for WHOOP, Google Calendar, Spotify and YouTube are stored server-side on Convex and never
  on the phone. Disconnecting deletes the connection; for WHOOP the synced data is erased too
  (`convex/core/whoop.ts` `disconnectWhoop`, `convex/whoopStore.ts`).
- **Session**: a rotating refresh token kept in the iOS Keychain (`mobile/README.md`, "Signing in"). This is
  on-device storage and isn't sent anywhere except Lift's own auth endpoint.
- **Third parties the app's traffic reaches**: Convex (database and functions), Cloudflare (web pages
  opened in the in-app browser), Google (sign-in page, Calendar API, YouTube embed player), WHOOP, Spotify,
  and `app-static.builtwithscience.com` (exercise images; it sees only the device's IP address and a normal
  image request). None of them receive data for tracking.

## PrivacyInfo.xcprivacy: keys that must mirror this label

```xml
<key>NSPrivacyTracking</key>
<false/>
<key>NSPrivacyTrackingDomains</key>
<array/>
<key>NSPrivacyCollectedDataTypes</key>
<array>
  <!-- one dict per type; all six/seven share Linked=true, Tracking=false, Purpose=AppFunctionality -->
  <dict>
    <key>NSPrivacyCollectedDataType</key><string>NSPrivacyCollectedDataTypeName</string>
    <key>NSPrivacyCollectedDataTypeLinked</key><true/>
    <key>NSPrivacyCollectedDataTypeTracking</key><false/>
    <key>NSPrivacyCollectedDataTypePurposes</key>
    <array><string>NSPrivacyCollectedDataTypePurposeAppFunctionality</string></array>
  </dict>
  <!-- repeat the dict for each of: -->
  <!-- NSPrivacyCollectedDataTypeEmailAddress -->
  <!-- NSPrivacyCollectedDataTypeHealth -->
  <!-- NSPrivacyCollectedDataTypeFitness -->
  <!-- NSPrivacyCollectedDataTypeOtherUserContent -->
  <!-- NSPrivacyCollectedDataTypeUserID -->
  <!-- NSPrivacyCollectedDataTypeProductInteraction   (only if kept; see Needs Ankit #4) -->
</array>
```

| Label row | `NSPrivacyCollectedDataType` value |
|---|---|
| Contact Info › Name | `NSPrivacyCollectedDataTypeName` |
| Contact Info › Email Address | `NSPrivacyCollectedDataTypeEmailAddress` |
| Health & Fitness › Health | `NSPrivacyCollectedDataTypeHealth` |
| Health & Fitness › Fitness | `NSPrivacyCollectedDataTypeFitness` |
| User Content › Other User Content | `NSPrivacyCollectedDataTypeOtherUserContent` |
| Identifiers › User ID | `NSPrivacyCollectedDataTypeUserID` |
| Usage Data › Product Interaction | `NSPrivacyCollectedDataTypeProductInteraction` |
| (future) Financial Info › Other Financial Info | `NSPrivacyCollectedDataTypeOtherFinancialInfo`, not in 1.0.0 |

Each entry: `NSPrivacyCollectedDataTypeLinked` = `true`, `NSPrivacyCollectedDataTypeTracking` = `false`,
`NSPrivacyCollectedDataTypePurposes` = `[NSPrivacyCollectedDataTypePurposeAppFunctionality]`.

Widget and Live Activity extensions read data the app saved on the device (App Group). They make no network
calls of their own beyond Lift's backend, so they need the same `NSPrivacyTracking=false`, and their own
`NSPrivacyAccessedAPITypes` if they use UserDefaults. Verify this in the built extensions.
