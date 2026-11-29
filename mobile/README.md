# Lift for iOS, Android and the web (Exact)

An experiment: Lift rebuilt with [Exact](https://github.com/expo/exact), Expo's all-platform
framework. One source (`app.contract` for the UI, `app.ts` for the data) builds a native UIKit app
for iOS, a Material 3 app for Android, and a DOM web app.

It is the same account as lift.ankithans.com. `app.ts` calls Lift's MCP tools
(`convex/tools/registry.ts`) over HTTPS, so the app needs no new backend API. Each device signs in
with its own API token.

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
| **Settings** | Profile, unit, week start and default rest. Usual week, clock style. Google Calendar, WHOOP, music, the display screen. AI access: tokens with the device's own marked, revoke, MCP setup snippets. Privacy. Appearance (System, Dark, Light). Sign out, which revokes this device's token. |

Still not done:
- **Creating an API token stays on the web,** on purpose. An MCP tool that mints tokens would let a leaked token create more.
- **Spotify's in-browser player** (Web Playback SDK) and lock-screen media controls have no native equivalent here, so Spotify plays through Spotify Connect.
- **Desktop layouts** (two columns, the week grid, keyboard shortcuts) are not ported. This is the phone layout.

## Signing in

1. **Sign In** asks the backend for a pairing code (`POST /app/pair/start`, `convex/pairing.ts`)
   and opens `lift.ankithans.com/pair/<code>` in the in-app browser.
2. You approve it there while signed in with Google. That creates an API token named
   "Lift app · <device>", listed in Settings → AI access.
3. The app polls `POST /app/pair/poll` with its secret, receives the token once, and keeps it in
   the Keychain (iOS) or the app's secret store (Android).

You can also paste a token from Settings → AI access instead.

## Building

Exact is pre-1.0 and builds from a checkout. `mobile/.exact/checkout` links to it, and `EXACT=`
overrides that link. Everything here was built on Linux (aarch64), with the Mac used only for its
iOS Simulator and Android emulator.

```sh
bun exact.mjs contract build app.contract --json --errors-only   # Contract + TypeScript check
bun exact.mjs test web                                           # app.test.contract
bun exact.mjs web                                                # dev server
bun exact.mjs android --no-install                               # APK (arm64)
bun exact.mjs ios                                                # iOS Simulator .app (cross-compiled)
```

`LIFT_SITE` points a build at another Convex deployment's `.convex.site` origin. The default is
production. Use the dev deployment to try writes safely:
`LIFT_SITE=https://giddy-goldfish-291.convex.site bun exact.mjs android --no-install`.

### Exact patch (Android Back)

Some Android builds (vivo's OriginOS 7) keep an app's `OnBackInvokedCallback` off even when the manifest asks for it, and send Back the old way, to `onBackPressed()`. Exact's Android host only takes that path before Android 13, so on those phones Back left the app from every screen. `patches/exact-android-legacy-back.patch` makes the host take `onBackPressed()` on every release. Apply it to the Exact checkout before building for Android: `git -C .exact/checkout apply ../../mobile/patches/exact-android-legacy-back.patch` (or from the checkout: `git apply <path>`). It belongs upstream in expo/exact.

## How the app is put together

| File | What it is |
|---|---|
| `app.contract` | The root. It owns sign-in, the clock (`now`, epoch ms, ticking every second), `rev` (a counter that every write and a 30-second poll bump; every resource takes it), the routes, the tab bar, the workout dock and appearance. It hands each route to its area's component. |
| `shapes.contract` | Shapes shared across files: Account, ActiveBrief, Reply and others. |
| `parts.contract` | The design parts: PageTitle, TopBar, SectionLabel, Card, PrimaryButton, SmallPrimary, SecondaryButton, TextButton, IconButton, Tag, Thumb, Avatar, Empty, Loading, ErrorLine, and the `hm` / `elapsed` / `dur` / `plural` fns. |
| `app.forma` | Colour tokens, each with a light side and a dark side. The dark side is the web's palette from `src/styles.css`. Also the icons: `symbol:icon.<lucide-name>`, filled outlines in `assets/icons/`. |
| `screens/<area>.contract` | One area's screens. Its component switches on `route` and owns its resources and mutations. |
| `data/<area>.ts` | That area's sources. Each calls an MCP tool with `tool()` / `write()` from `data/core.ts`. |

### Building a screen

- **Match the web, or do better.** The source of truth is the web route and components in `src/`. Port every feature and state, and keep the visual language:
  - The canvas is `canvas`; panels are `surface` with a 20 px radius; controls on a panel are `raised`.
  - Primary actions are mint pills (`accent.fill` with `accent.ink`).
  - Big titles are 34 px, weight 700, letter-spacing −0.03em. Eyebrows are 15 px `muted`. Section labels are 13 px small caps.
  - Numbers use `font-variant-numeric="tabular-nums"`.
  - Never use stock platform styling: a control that should look like Lift says `appearance="none"` and is drawn here.
- **Light and dark.** Use tokens only, never a hex value, so both modes work.
- **Routes.** Every route is declared in `app.contract`'s `routes nav`, under its area's tab. The root picks a route's screen by its **name**, not its tab, because `open()` can push a route onto any tab. So a new route's name must start with its area's prefix: `today…`, `plan…`/`rhythm…`, `train…`/`day…`/`program…`, `workout…`, `progress…`, `history…`/`session…`, `library…`/`exercise…`, `settings…`. Its params are named only `id`, `date`, `key` or `slug`; the root passes `key` to the screen as `bkey`. A screen pushes a location with `link href=…` or by calling `open(url)`, and pops with `back`. A sheet is a route with `navigationPresentation="modal"`, or a `dialog`.
- **Data.**
  - Each resource takes `rev` as its last argument, so it refreshes after any write.
  - Call `changed` after a write lands, so every other screen refreshes too.
  - Prefix each source and shape with the area's name (`planWeek`, `PlanBlock`) so files never collide.
  - Sources may not read the clock. Pass `now` or `today` in from the view.
- **Testing.**
  - Signed in against production, the agent may only read.
  - Writes go to the dev deployment: build with `LIFT_SITE=https://giddy-goldfish-291.convex.site`.
