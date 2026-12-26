# Lift for iOS, Android and the web (Exact)

An experiment: Lift rebuilt with [Exact](https://github.com/expo/exact), Expo's all-platform
framework. One source (`app.contract` for the UI, `app.ts` for the data) builds a native UIKit app
for iOS, a Material 3 app for Android, and a DOM web app.

It is the same account as lift.ankithans.com. The app asks Lift's own Convex functions over one
live socket (Exact's `@exact/convex`), signed in with a session of its own, so every screen shows a
change from anywhere (this phone, the web, an agent) as it lands, with no polling.
`mobile/AGENTS.md` is the working guide: the loop, the feature map, and the rules to know before you start.

## What's in it

The same app as the web, screen for screen, in the web's design language. It is drawn natively on each platform, and it has a light theme as well as the dark one.

| Area | Screens |
|---|---|
| **Today** | Greeting header. The web's nine clock faces, with the day's blocks on the dial. What exactly to do now. Energy check-in, low-tank and minimum-day banners, Close the day, WHOOP readiness. The agenda: now, free gaps, calendar events, done and skipped blocks, tomorrow, this week's rings. Block detail and edit, New block, Adjust the day (push, minimum day, day off, reset), and Undo on every change. Display-screen remote (`/today/screen`). |
| **Plan** | Day timeline: lanes, Google Calendar events, now line. Long-press a block to drag or resize it, or tap an empty slot to add one. Week strip. Block, Adjust and Close-day screens. The usual week (Rhythm) with standard and minimum variants, its blocks and areas. Google Calendar status, connect and sync. |
| **Train** | Today's card: start, resume, done, rest day. The week, with arrange (drag a handle, or a Move sheet) and "this week only" changes, plus WHOOP. Day preview. Program editor: days, exercises, sets, reps, rest, supersets, replace, rename, switch program. Welcome (first-run template pick). Library and exercise detail. |
| **Workout** | Cards for each exercise with Set, Previous, KG, Reps and RIR columns, and the web's keypad. Warm-up, drop and failure sets. Supersets. Inline PRs with Undo. Rest timer with ±15, Skip, and a "Rest over" notification. Exercise and set menus. Add or replace an exercise with the picker. Finish summary, then "Workout complete". Discard. An offline outbox: sets logged without a connection survive a relaunch. Music in the header. |
| **Music** | Spotify (Connect playback, devices, liked songs, top, playlists, recent, queue) and YouTube Music (an embedded player that moves between the header chip and the sheet). Connect and disconnect, in Settings. |
| **Progress** | Consistency, the week's sets per muscle, records, body weight (chart, log, delete). Each exercise's trend chart (top set, estimated 1RM, volume) and sessions. |
| **History** | Sessions by month with PRs and WHOOP. Session detail with the WHOOP card and sets. Editing a past workout: sets, kinds, exercises, title, times, notes. Delete. |
| **Settings** | Profile, unit, week start and default rest. Usual week, clock style. Google Calendar, WHOOP, music, the display screen. AI access: tokens (listed and revoked here, created on the web), MCP setup snippets. Privacy. Appearance (System, Dark, Light). Sign out, which ends this device's session on Lift (or, offline, on this phone only). |

Still not done:
- **Creating an API token stays on the web,** on purpose. An MCP tool that mints tokens would let a leaked token create more.
- **Spotify's in-browser player** (Web Playback SDK) and lock-screen media controls have no native equivalent here, so Spotify plays through Spotify Connect.
- **Desktop layouts** (two columns, the week grid, keyboard shortcuts) are not ported. This is the phone layout.

## Signing in

1. **Sign In** starts a pairing (`api.pairing.start`, `convex/pairing.ts`) and opens
   `lift.ankithans.com/pair/<code>` in the in-app browser. On a computer instead, open
   lift.ankithans.com/pair and type the code.
2. You approve it there while signed in with Google.
3. The app watches the pairing live (`api.pairing.status`) and, once approved, signs in with
   Convex Auth's `device` provider (`convex/auth.ts`), which redeems the approval once. That opens
   an ordinary session: a JWT that lives an hour, renewed every ten minutes with a refresh token
   that rotates on each use. The refresh token is kept in the Keychain (iOS) or Android's
   Keystore-backed secret store; the web build keeps it in memory only, so a reload signs out.

Signing out ends the session on Lift. The phone never holds an API token.

## Building

Exact is pre-1.0 and builds from a checkout. `mobile/.exact/checkout` links to it, and `EXACT=`
overrides that link. Everything here was built on Linux (aarch64), with the Mac used only for its
iOS Simulator and Android emulator.

```sh
npm run gate                           # from the repository root: rules, build, the app's tests on Lift's backend in memory, backend tests
npm run check                          # from the repository root: the rules alone (tools/check.mjs)
cd mobile
node tools/android.mjs --no-install    # APK (arm64); before_build applies patches/ to Exact first
bun exact.mjs ios                      # iOS Simulator .app (cross-compiled)
bun exact.mjs web                      # dev server
```

`LIFT_CONVEX` points a build at a Convex deployment's socket. The default is the local stand-in,
`ws://127.0.0.1:3210` (`server.ts`, Lift's backend in memory), which the tests and the gate use, so
nothing reaches production by accident. Production is named explicitly:
`LIFT_CONVEX=wss://ardent-butterfly-982.convex.cloud`, or `node tools/android.mjs --prod`.
Use the dev deployment to try writes safely:
`LIFT_CONVEX=wss://giddy-goldfish-291.convex.cloud node tools/android.mjs --no-install`.

### Store builds

`node tools/release.mjs` builds what goes to the stores, through Exact's own release path: a signed Android
App Bundle (on Linux or a Mac) and a signed App Store `.ipa` (on a Mac only, since Apple signing needs
`codesign`). It takes the version from `release.json`, a build number from the clock, and production as the
backend; `node tools/release.mjs check` names what is missing without printing a secret.
`docs/launch/RUNBOOK.md` is the whole procedure, from enrolment to TestFlight and Play testing.

### Exact patch (Android Back)

Some Android builds (vivo's OriginOS 7) keep an app's `OnBackInvokedCallback` off even when the manifest asks for it, and send Back the old way, to `onBackPressed()`. Exact's Android host only takes that path before Android 13, so on those phones Back left the app from every screen. `patches/exact-android-legacy-back.patch` makes the host take `onBackPressed()` on every release. `tools/android.mjs` applies it before every Android build. It belongs upstream in expo/exact.

## How the app is put together

| File | What it is |
|---|---|
| `app.contract` | The root. It owns the socket (`live`, whose `rev` every resource takes), the session, the clock (`now`, epoch ms: every 15 s, every second while a clock with seconds shows), the routes, the tab bar, the workout button and appearance. It hands each route to its area's component. |
| `shapes.contract` | Shapes shared across files: Account, ActiveBrief, Reply and others. |
| `parts.contract` | The design parts: PageTitle, TopBar, SectionLabel, Card, PrimaryButton, SmallPrimary, SecondaryButton, TextButton, IconButton, Tag, Thumb, Avatar, Empty, Loading, ErrorLine, and the `hm` / `elapsed` / `dur` / `plural` fns. |
| `app.forma` | Colour tokens, each with a light side and a dark side. The dark side is the web's palette from `src/styles.css`. Also the icons: `symbol:icon.<lucide-name>`, filled outlines in `assets/icons/`. |
| `screens/<area>.contract` | One area's screens. Its component switches on `route` and owns its resources and mutations. |
| `data/<area>.ts` | That area's sources: live reads with `read()` and writes with `write()` / `mutate()` / `act()` from `data/core.ts`. |
| `data/api.gen.ts` | The Convex functions the app calls, typed; `node tools/api.mjs` writes it from `convex/`. |
| `server.ts` | The tests' Convex: Lift's real backend in memory (convex-test) behind the sync protocol. |
| `tools/` | `api.mjs` (writes `data/api.gen.ts`), `android.mjs`, and `patches.mjs` (app.json's `before_build`: applies `patches/` to Exact before every build). The gate and the rules are the repository's: `../tools/gate.mjs` (`npm run gate`) and `../tools/check.mjs` (`npm run check`). |

### Building a screen

- **Match the web, or do better.** The source of truth is the web route and components in `src/`. Port every feature and state, and keep the visual language:
  - The canvas is `canvas`; panels are `surface` with a 20 px radius; controls on a panel are `raised`.
  - Primary actions are mint pills (`accent.fill` with `accent.ink`).
  - Big titles are `-exact-large-title`, weight 700, letter-spacing −0.03em. Eyebrows are `-exact-subheadline` `muted`. Section labels are `-exact-footnote` small caps. Type is a text style or rem, never px, so it follows the person's text size.
  - Numbers use `font-variant-numeric="tabular-nums"`.
  - Never use stock platform styling: a control that should look like Lift says `appearance="none"` and is drawn here.
- **Light and dark.** Use tokens only, never a hex value, so both modes work.
- **Routes.** Every route is declared in `app.contract`'s `routes nav`, under its area's tab. The root picks a route's screen by its **name**, not its tab, because `open()` can push a route onto any tab. So a new route's name must start with its area's prefix: `today…`, `plan…`/`rhythm…`, `train…`/`day…`/`program…`, `workout…`, `progress…`, `history…`/`session…`, `library…`/`exercise…`, `settings…`. Its params are named only `id`, `date`, `key` or `slug`; the root passes `key` to the screen as `bkey`. A screen pushes a location with `link href=…` or by calling `open(url)`, and pops with `back`. A sheet is a route with `navigationPresentation="modal"`, or a `dialog`.
- **Data.**
  - Each resource takes `rev` (the root's `live.rev`): its query is live, so a write anywhere shows without a refresh.
  - A form closes only on an ok reply; a refusal keeps what was typed and shows Lift's reason.
  - Prefix each source and shape with the area's name (`planWeek`, `PlanBlock`) so files never collide.
  - Sources may not read the clock. Pass `now` or `today` in from the view.
- **Testing.**
  - Each area has its tests (`<area>.test.contract`), run against `server.ts` by `npm run gate` from the repository root, or one file with `bun exact.mjs test web <area>.test.contract`.
  - Signed in against production, an agent may only read. Writes by hand go to the dev deployment: `LIFT_CONVEX=wss://giddy-goldfish-291.convex.cloud`.
