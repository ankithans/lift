# Google Play: Data safety form answers (Lift 1.0.0)

These cover the Android app `com.ankithans.lift` (built from `mobile/`) and its Convex backend. They match
`app-privacy.md` type for type: anything declared on Apple's label is declared here, and the other way round.

## Needs Ankit / legal skim

1. **Delete-account URL is a blocker.** Play requires a web link where people can ask for their account and
   data to be deleted. `https://lift.ankithans.com/delete-account` is on the sibling branch `launch/accounts`.
   Don't submit until it's live, and until in-app deletion (Settings → Account → Delete account) has shipped.
2. **YouTube embedded player.** The app runs YouTube's official IFrame player in a WebView it controls
   (`mobile/screens/music.contract`). Play says data collected in a WebView the app controls is in scope.
   Google, through that player, receives playback and device information, and the player can show ads. Below
   I treat this as the "user-initiated action" exception: the person connected YouTube and tapped play on a
   YouTube video, so they expect YouTube to receive the request. If you want to be stricter, declare App
   activity › App interactions as **shared** with the purpose "App functionality".
3. **"Contains ads": answered No.** Lift serves no ads. The YouTube player may show YouTube's own ads in
   videos the person chooses to play. Confirm you're comfortable with No (see `ratings-and-compliance.md`).
4. **Optional vs required** is my reading of the form's definition ("users can choose whether the data is
   collected"). Change any row you disagree with, but keep Apple consistent.
5. **Profile picture URL** from Google sign-in isn't declared as Photos (Lift stores the link, not the image).
   Same decision as on Apple.
6. **Finance module.** It isn't in this build. When it ships, add Financial info › Other financial info (and
   possibly Purchase history), and update the Financial features declaration **in the same release**.

## Overview section

| Question | Answer | Why |
|---|---|---|
| Does your app collect or share any of the required user data types? | **Yes** | |
| Is all of the user data collected by your app encrypted in transit? | **Yes** | Every connection is HTTPS or WSS: the Convex socket (`wss://…convex.cloud`), `lift.ankithans.com` on Cloudflare, and Google, WHOOP and Spotify APIs over HTTPS. Android's default network security config blocks cleartext on targetSdk 28+. |
| Which account creation methods does your app support? | **Username and password** (email + password) and **OAuth** (Google; plus Apple once the sibling branch lands) | Accounts are created on lift.ankithans.com, inside the app's in-app browser during pairing. |
| Delete account URL | `https://lift.ankithans.com/delete-account` | Blocked: see Needs Ankit #1 |
| Do you provide a way for users to request that some or all of their data is deleted, without deleting their account? | **Yes** | Delete any workout, set, body measurement or block in the app; disconnect WHOOP, Google Calendar, Spotify or YouTube (disconnecting WHOOP also erases its synced data: `convex/core/whoop.ts` `disconnectWhoop`); revoke API tokens and the display link. |
| Has your app undergone an independent security review (MASA)? | **No** | |
| Committed to Play Families Policy? | **No** (not designed for children; target audience 18+) | |

## Shared? No data type is "shared" under Play's definitions

Play defines sharing as transferring data collected by the app to a third party. Four kinds of transfer are
excluded: to **service providers** processing on your behalf, for **legal** purposes, on a **user-initiated
action** (or with prominent consent), and of **anonymous** data. Every outbound flow in Lift falls under one
of those:

| Recipient | What goes there | Why it's not "sharing" |
|---|---|---|
| Convex (database, functions, auth, US) | Everything Lift stores | Service provider |
| Cloudflare (web hosting, CDN) | Web requests from the in-app browser (pairing, sign-in pages) | Service provider |
| Google Calendar | The person's planner blocks (titles, times), written to **their own** calendar | User-initiated: they connect Google Calendar in Settings and turn on the sync. Writing to their own calendar is the feature they asked for. |
| Spotify | Playback commands (play, pause, skip, choose a device) | User-initiated: each command is a tap. Spotify is also where the data comes from. |
| YouTube (Google) | The video the person plays, through YouTube's own player | User-initiated (see Needs Ankit #2) |
| WHOOP | Only the OAuth request. Lift *reads* from WHOOP and sends no user data to it. | Not a transfer of Lift's data |
| AI assistants (Claude, Codex, ChatGPT etc. over MCP) | What the assistant reads through Lift's tools | User-initiated: the person creates an access token on the web (or, once the sibling branch lands, approves an OAuth connection) and points their own assistant at Lift. Each change the assistant makes is logged and shown to them. |
| Wall-display link (`/screen/$token`) | The day's plan and readiness, to whoever opens the link | User-initiated: the person creates the link, chooses where to show it, and can revoke it. No third-party company receives it. |
| `app-static.builtwithscience.com` | Image requests (IP address, user agent) for exercise pictures | No user data is transferred. It's a static image fetch and the CDN sees what any web server sees. |

Data that flows **into** Lift from Google (sign-in profile, calendar events), WHOOP and Spotify is
**collection** by Lift, declared below, not sharing.

## Data types

Every collected type is stored (not ephemeral) and linked to the account.

| Category › Type | Collected | Shared | Ephemeral | Required / optional | Purposes | What |
|---|---|---|---|---|---|---|
| Location › Approximate / Precise | No | No | | | | Only a timezone setting is stored; no location API is used |
| Personal info › **Name** | **Yes** | No | No | Optional (email sign-up can skip it) | App functionality, Account management | From Google sign-in or the sign-up form; display name in profile |
| Personal info › **Email address** | **Yes** | No | No | Required | App functionality, Account management | Sign-in email; connected Google Calendar account's email |
| Personal info › **User IDs** | **Yes** | No | No | Required | App functionality, Account management | Lift account id; Google account id (Convex Auth); WHOOP member id if connected |
| Personal info › Address, Phone, Race, Beliefs, Sexual orientation, Other info | No | | | | | |
| Financial info (all) | No | | | | | Not in this build (Needs Ankit #6) |
| Health and fitness › **Health info** | **Yes** | No | No | Optional | App functionality | Body weight, body fat, waist, chest, arm and thigh measurements; WHOOP recovery, HRV, resting HR, SpO2, skin temperature, respiratory rate, sleep and sleep stages (if connected) |
| Health and fitness › **Fitness info** | **Yes** | No | No | Required (logging training is the app's purpose) | App functionality | Programs, workouts, sets (weight, reps, RIR, duration), records; WHOOP strain, workouts and heart-rate zones (if connected) |
| Messages (all) | No | | | | | |
| Photos and videos | No | | | | | Needs Ankit #5 |
| Audio files (all) | No | | | | | Lift controls playback but stores no audio |
| Files and docs | No | | | | | |
| Calendar › **Calendar events** | **Yes** | No | No | Optional | App functionality | If Google Calendar is connected: titles and times of the person's events, shown in the plan (`calendarBusy`), and the events Lift creates from planner blocks (`calendarEvents`) |
| Contacts | No | | | | | |
| App activity › **App interactions** | **Yes** | No | No | Required | App functionality | Activity log: which command ran, by whom (the person or a named AI assistant), when, and a short summary (`activity` table) |
| App activity › In-app search history | No | | | | | Library search isn't stored |
| App activity › Installed apps | No | | | | | |
| App activity › **Other user-generated content** | **Yes** | No | No | Required | App functionality | Workout notes, planner blocks, intents and to-dos, energy check-ins, daily close notes, display-screen note, custom exercises, API token names |
| App activity › **Other actions** | **Yes** | No | No | Optional | App functionality | If Spotify or YouTube is connected: top tracks, recently played, liked songs and playlists, fetched to show the music picker and cached for 5 minutes (`musicCache`) |
| Web browsing › Web browsing history | No | | | | | |
| App info and performance (crash logs, diagnostics, other) | No | | | | | No crash or analytics SDK; the app sends no client logs |
| Device or other IDs | No | | | | | No AAID or Android ID. The pairing record keeps a device label (e.g. "Pixel 8") for at most 10 minutes. |

**Consistency with Apple:** Name ↔ Name; Email address ↔ Email Address; User IDs ↔ User ID; Health info ↔
Health; Fitness info ↔ Fitness; Calendar events + Other user-generated content ↔ Other User Content (Apple has
no calendar type); App interactions + Other actions ↔ Product Interaction.

## Health apps declaration (App content → Health apps)

Select:

- **Activity and Fitness.** Workout logging, programs, rest timer, WHOOP strain and activities.
- **Nutrition and Weight Management.** Body weight and body measurements are logged and charted.
- **Sleep Management.** Only if WHOOP sleep shown in a widget and on Today counts in your judgment. Lift
  displays sleep data and doesn't manage or coach sleep. Recommendation: **select it**, to be safe, since the
  Sleep widget and readiness screen exist.

Don't select any medical category. One borderline item: the exercise library has 28 exercises tagged
"Rehab" (knee, elbow, shoulder, triceps; `convex/data/exercises.json`), and some steps include pain-monitoring
cues ("monitor pain so intensity does not exceed 3–4/10"). That's exercise instruction, not therapy
management, so **Physical Therapy and Rehabilitation is not selected**. Ankit: confirm, or select it if you
want to be maximally cautious.

Not a medical device. No health research.

## Health Connect

**Not used.** The Android manifest requests only `android.permission.ACCESS_NETWORK_STATE`
(`mobile/app.json`), plus whatever Exact adds for notifications. Lift asks for no Health Connect
permissions, so the Health Connect permissions declaration doesn't apply. Lift also doesn't read Apple
Health. WHOOP data comes server to server from WHOOP's API with the person's OAuth consent.

## Also on the App content page

| Item | Answer |
|---|---|
| Privacy policy | https://lift.ankithans.com/privacy |
| Ads | **No** (Needs Ankit #3) |
| App access | Restricted: instructions and demo account in `reviewer-notes.md` |
| Content rating | IARC questionnaire in `ratings-and-compliance.md` |
| Target audience | 18+ (see `ratings-and-compliance.md`) |
| News app | No |
| COVID-19 contact tracing/status | No |
| Data safety | This file |
| Government apps | No |
| Financial features | "My app doesn't provide any financial features" (this build) |
| Health apps | Above |
| Advertising ID | **No**: the app doesn't use the advertising ID. Check the merged manifest has no `com.google.android.gms.permission.AD_ID`. |
