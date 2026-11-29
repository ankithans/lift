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
