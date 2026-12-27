<!-- exact:begin (exact new writes this block; bun exact.mjs update rewrites it) -->
# mobile: an Exact app

Run `bun exact.mjs --help` first to create `.exact/checkout`; set `EXACT=<checkout>` if needed.

`app.contract` is the view, `app.ts` the data module, `app.test.contract` the tests, `app.json`
the manifest: set `app.name` and `app.id` before building. The app uses Exact at
`.exact/checkout` by path (`EXACT` overrides it).

Start from the nearest pattern: `bun exact.mjs
pattern` lists them and `pattern <name>` writes one, tested. .exact/checkout/docs/start-here-site.md (a site) or
.exact/checkout/docs/start-here.md is the only required reading. `bun exact.mjs contract vocab <name>` answers a
name (none: the card); `bun exact.mjs docs <heading words>` a guide's
section. Run `bun exact.mjs verify` when the features work, and `verify ios|android` at the end for a
phone app. When an iPhone app is ready to try, run `bun exact.mjs share` and send its link;
repeat for each change the person should see. `bun exact.mjs help` lists the verbs, including
app.json's `"commands"`.
`bun exact.mjs update` refreshes files. Native verbs (`ios`, `mac`, `linux`, `android`, `windows`)
name their platform in app.json on first use and build in a generated workspace;
`update --without <platform>` stops shipping it.
`bun .exact/checkout/scripts/exact.mjs setup --check` names what a native build lacks (`--platform ios --device` for a phone's: `share`, `ios --device`).

Generated, so don't edit: `exact.mjs` and this block.

## Feedback (required)

When a doc was wrong or missing, a workaround was needed, something took several tries or a
command confused you, record it: `bun exact.mjs feedback note "<what happened>"`. It attaches
exact2's commit and the last exit code, never output or code. `bun exact.mjs feedback status` says
whether notes are sent and whether to keep a diary; under `never`, skip all of this.
<!-- exact:end -->

# Lift's native app: instructions for agents

`mobile/` is Lift for iOS, Android and the web, built with Exact. It is the same account and the
same features as lift.ankithans.com. Read this file, then `.exact/checkout/docs/start-here.md`.

## The loop

```sh
npm run gate                 # from the repository root: everything (rules, build, every test)
npm run gate -- --fast       # without the web smoke and the app's tests
npm run check                # the rules alone (../tools/check.mjs)
node tools/api.mjs           # after changing a Convex function the app calls: rewrites data/api.gen.ts
bun exact.mjs test web habits.test.contract --only "gym habit"   # one test, by part of its name: seconds, not the file
node tools/release.mjs android --apk   # a production APK for testers, signed with the upload key; first: release.mjs check android
source ~/.local/opt/exact-ios-env.sh; bun exact.mjs ios   # the iOS Simulator app, cross-compiled
```

The gate is the definition of done. Three fix rounds per problem, then report what remains.

## How it works

- **One door to Lift.** `data/core.ts` holds Exact's Convex client (`@exact/convex`): one socket,
  live queries. A source reads with `read(rev, api.x.y, args, shape)` and writes with
  `write` / `mutate` / `act`. `rev` is the root's `live.rev`; every screen gets it as a prop.
  A change from anywhere shows on every screen in one commit: nothing polls, and nothing
  refreshes after a write.
- **A tick shows before Lift answers.** A habit, a step, and Done on Today are mutations that `refreshes` their
  resource; `overlay` in `app.ts` lays them over its answer (`overlays` in `data/habits.ts`, `data/today.ts`) and a
  refusal takes them back with its reason. A write names what it sets, never "flip", so showing it twice is harmless.
  Reminders, widgets and Plan read Lift's answer, so nothing is scheduled from an unconfirmed tick.
- **Typed.** `data/api.gen.ts` is the backend's API, generated from `convex/` (Exact builds only
  what is inside `mobile/`, so the app cannot import `convex/_generated`).
- **A session per device.** The sign-in screen (`screens/signin.contract`, `data/signin.ts`) offers
  Sign in with Apple (iOS), Google (Android's Credential Manager), email with a 6-digit code and
  password reset, and pairing with the web (`convex/pairing.ts`: the person approves a code at
  lift.ankithans.com/pair). Each opens an ordinary Convex Auth session (`data/account.ts`); see
  `docs/accounts.md`. The refresh token rotates and is kept in the Keychain or Android's
  Keystore-backed store, never on the web. Sign-out ends the session on Lift.
- **It opens on what the phone last heard.** `data/answers.ts` keeps the latest answer of the everyday
  queries in `app:/data/answers.json` (native only; tied to the session, emptied on sign-out), and `read`
  stands it in until Lift answers. `shown` in the root draws the screens; `ready` (the session is open) gates
  what writes or schedules. Notes, money, medical and nutrition never reach the disk: add a query to `KEPT` only
  if it may sit there. `SEEN` holds the last answers of Notes, the Library and Money in memory alone, for going back
  to them; sign-out and the person's own writes drop them. Never add one whose answer a form saves back, or the
  trash, which deletes for good, and name its screen in `saysOffline` (`app.contract`), so an old answer never passes for
  a live one (`remembered.test.contract`). Until the session opens, `mutate` waits for it and the workout outbox keeps the set.
  `live` is `transient`: Exact otherwise restores last launch's "ready" and the app believes a dead socket.
- **The root** (`app.contract`) owns the socket, the session, the clock (every 15 s; every second
  while a clock with seconds shows), the routes and the tab bar. It picks a route's screen by
  the route's **name prefix**.
- **Tests run against Lift's real backend.** `server.ts` runs `convex/` in memory (convex-test)
  behind Convex's sync protocol; `bun exact.mjs test` starts it, empty, for each test, when
  `LIFT_CONVEX` is `ws://127.0.0.1:<port>`. Email sign-up and reset take the code `123456` there, and
  Apple or Google sign in with any token naming an email. `request POST "/test/approve" {} as ann` approves
  the pairing; `/test/program` gives that person a program; `/test/call` runs any function as them;
  `/test/expect {path, args, has}` fails the step unless the query's answer has those fields (what
  the backend saw); `/test/host {brightness}` reports as the screen host on their display-screen link;
  `/test/habits {name: [dates]}` checks their habits off, by name, on past dates;
  `/test/agent {tool, args, agent}` runs an MCP tool as an agent ("Claude"), so it lands in the activity feed with Undo;
  `/test/partner {with, share, theirs}` makes that person and `with` partners through an invite link, each sharing
  those categories; `/test/verified` marks their email as proved (an invite by email reaches only a proved address);
  `/test/hold` keeps every mutation unanswered until `/test/release`;
  `/test/away` refuses every connection until `/test/away {"away": false}` (end the open one with `drop stream`);
  `/test/clock {at}` moves the backend's clock forward to an epoch (never back: a function's time is never earlier than
  the last write), for a screen that sends the device's time, so such a test pins an `epoch` years ahead.

## Building a screen

- **Match the web route in `src/`,** every feature and state. Build from `parts.contract`: the page is `canvas`,
  panels are `surface` with a 20 px radius, controls on a panel are `raised`, primary actions are mint
  (`accent.fill` with `accent.ink`). Big titles are `-exact-large-title`, weight 700, letter-spacing −0.03em; eyebrows are muted `-exact-subheadline`;
  section labels are `-exact-footnote`. Numbers use `font-variant-numeric="tabular-nums"`. A control says
  `appearance="none"` and is drawn here, never in stock platform style.
- **Routes** are declared in `app.contract`'s `routes nav`. `open()` can push a route onto any tab, so its name starts
  with its area's prefix (`today…`, `plan…`, `train…`, `money…`). Its params are named only `id`, `date`, `key` or
  `slug`; the root passes `key` on as `bkey`. A sheet is a route with `navigationPresentation="modal"`, or a `dialog`.
- **Sources and shapes** start with their area's name (`planWeek`, `PlanBlock`), so files never collide. A source may
  not read the clock: the view passes `now` or `today`.
- **Writes by hand go to the dev deployment:**
  `LIFT_CONVEX=wss://giddy-goldfish-291.convex.cloud node tools/android.mjs --no-install`. Signed in against
  production, an agent may only read.
- **Left out on purpose:** the app lists and revokes API tokens but cannot make one, and no MCP tool may, or a leaked
  token could make more. Spotify plays through Connect: its Web Playback SDK and lock-screen controls have no native
  equivalent here.

## Feature map

| Area | Routes (app.contract) | Screens | Data | Backend | Tests |
|---|---|---|---|---|---|
| Sign-in, session | (root) | `app.contract`, `screens/signin.contract` | `data/account.ts`, `data/signin.ts` | `pairing`, `auth`, `signin`, `profile` | `app.test.contract` |
| Onboarding | (root, before Today) | `screens/onboarding.contract` | `data/settings.ts` | `profile`, `programs` | `app.test.contract` |
| Delete account | (sheet in `settings`) | `screens/settings.contract`, `screens/settings-goodbye.contract` | `data/settings.ts` | `account` | `settings.test.contract` |
| Today | `today`, `today*` | `screens/today*.contract`, `screens/planner.contract` | `data/today.ts` | `planner`, `programs`, `native` | `planner.test.contract`, `ticks.test.contract` |
| Quick add (the +) | `todayQuick` | `screens/quickadd.contract` | `data/plan.ts` (`planQuick`), `data/shared.gen.ts` (from `../shared/`, by `tools/shared.mjs`) | `planner`, `inbox` | `planner.test.contract`, `../shared/quickadd.test.ts` |
| Plan, the usual week | `plan*`, `rhythm*` | `screens/plan*.contract`, `screens/planner.contract` | `data/plan.ts` | `planner`, `calendar` | `planner.test.contract` |
| Train, program | `train*`, `day*`, `program*` | `screens/train*.contract` | `data/train.ts` | `programs`, `native` | `train.test.contract` |
| Library | `library`, `exercise` | `screens/library*.contract` | `data/library.ts` | `library` | `train.test.contract` |
| Workout | `workout` | `screens/workout*.contract` | `data/workout.ts` (with the offline outbox) | `workouts` | `workout.test.contract` |
| History | `history`, `session` | `screens/history*.contract` | `data/history.ts` | `workouts`, `native` | `records.test.contract` |
| Progress | `progress*` | `screens/progress*.contract` | `data/progress.ts` | `progress`, `library` | `records.test.contract` |
| Settings | `settings*` | `screens/settings*.contract` | `data/settings.ts` | `profile`, `calendar`, `native` | `settings.test.contract` |
| What your AI did, the by-Claude chip | `activity` (from Settings) | `screens/activity.contract`, `AgentChip` in `parts.contract` | `data/settings.ts` (feed, undo), `data/account.ts` (`accountMarks`) | `activity` | `activity.test.contract` |
| Music | (sheet, workout header) | `screens/music*.contract` | `data/music.ts` | `native` (Spotify, YouTube) | `settings.test.contract` |
| Habits (Today's card) | `habits` | `screens/habits.contract` | `data/habits.ts` | `habits` | `habits.test.contract`, `habits-week.test.contract`, `ticks.test.contract` |
| Money (from Settings), bank alerts | `money*` | `screens/money*.contract` | `data/money*.ts`, `modules/android/Module.kt` (bank SMS on Android) | `money` (`docs/finance-track.md`) | `money.test.contract` |
| Partners (from Settings): the daily head-to-head (you and a partner side by side), invites, what each side shares, big screens | `partners` | `screens/partners.contract` | `data/partners.ts`, `data/shared.gen.ts` (scoring, from `../shared/partners.ts`) | `partners` (`docs/partners.md`) | `partners.test.contract`, `../convex/partners.test.ts` |
| Notes (a page that saves itself, Markdown as you write: `../docs/notes.md`), the 60-second journal (from Today's card, Close the day, Settings) | `notes*` | `screens/notes.contract`, `screens/note.contract`, `screens/close-day.contract` | `data/notes.ts`, `data/notes-format.ts`, `data/plan.ts` (`planClose`), `tools/editor.mjs` (the editor's page, from `../src/components/notes/embed.ts`) | `notes` | `notes.test.contract`, `../spec/mobile/notes.test.ts`, `../spec/mobile/note-editor.test.ts`, `tools/note-drive.mjs` |

## Rules

`../tools/check.mjs` enforces these; knowing them first saves the failed run:

- No `fetch` and no `cx.*` outside `data/core.ts`.
- Calls are typed: no `any`, no new casts.
- The device's zone and locale come from `exactTime()` (`time.timeZone`), never `Intl`, in `data/`.
- After a change in `convex/` or `../shared/`, rewrite the copies: `node tools/api.mjs`, `node tools/shared.mjs`.
- Colours are `app.forma` tokens; type is a text style or rem. Text inside an svg takes a plain
  number and a colour: Android draws nothing for svg text in rem or a text style, or filled with a gradient.
- Round a time to whole minutes once, then split it (`hoursMinutes`). A local day is 23 to 25 hours: take its end from
  the calendar.
- `patches/` go on only through `tools/patches.mjs`, which app.json's `before_build` runs before every build.

A form closes only on an ok reply.

## Never

- What the root `AGENTS.md` lists. Here, production is also `tools/release.mjs` and `tools/android.mjs --prod`.
- Point a test or a drive at production, or write to its data while testing.
- Print or log a token or a refresh token (`console.log` reaches the device log in release builds).

## Pitfalls, as met

- **A hidden route covers the screen on iOS.** UIKit presents a route's screen even under
  `display="none"`: the root mounts tab screens only once signed in.
- **Lucide's stroke icons do not draw on Android.** Icons in `assets/icons/` are filled outlines.
- **Back left the app on some Android phones** (vivo's OriginOS ignores the back callback):
  `patches/exact-android-legacy-back.patch`, applied by `tools/patches.mjs`; it belongs upstream.
- **Grants are literal**: `app.ts`'s `grants` may join constants, not call code.
- **Two copies of `convex`** fail the build: `mobile/` uses the repository's.
- **`CLAUDE.md` is a symlink to this file**: write here, never through it.
