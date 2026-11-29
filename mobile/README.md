# Lift for iOS, Android and the web (Exact)

An experiment: Lift rebuilt with [Exact](https://github.com/expo/exact), Expo's all-platform
framework. One source (`app.contract` for the UI, `app.ts` for the data) builds a native UIKit app
for iOS, a Material 3 app for Android, and a DOM web app.

It is the same account as lift.ankithans.com. `app.ts` calls Lift's MCP tools
(`convex/tools/registry.ts`) over HTTPS, so the app needs no new backend API. Each device signs in
with its own API token.

## What's in it

| Tab | Shows |
|---|---|
| Today | A live 24-hour clock with what's on now or next, WHOOP recovery and sleep, today's gym slot (Start / Resume), and the day's blocks. Tap a block to mark it done, skip it, or start its workout. |
| Train | This week's program days. A day shows its exercises, targets and last session. The live workout screen lets you edit weight and reps inline, tick a set to complete it (with a haptic), swipe a set to delete it, add sets, and Finish. It also shows elapsed time, sets done and a rest timer. |
| History | Finished workouts, each opening to its sets and PRs. |
| Me | Account, workouts logged, week streak, weekly volume, WHOOP today, and Sign out (which revokes this device's token). |

Still web-only: editing programs and the weekly rhythm, the exercise library, music, connecting
WHOOP or Google Calendar, and creating API tokens.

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
