# Store screenshots

Lift's native app (the Exact app in `mobile/`), rendered by Exact's web (DOM) host in headless
Chromium, against Lift's real backend running in memory (`mobile/server.ts`, the
stand-in), with a demo person, Alex, seeded by `tools/store-demo.mjs`. Nothing here talks to
production: the stand-in is on 127.0.0.1, and the browser can reach only 127.0.0.1 and the exercise
thumbnails' CDN.

## The set

Upload the first six of each folder, in this order. 07 and 08 are light-theme alternates.

| #   | Screen                               | Caption                          | App Store (`ios-6.9/`) | Google Play (`play-phone/`) |
| --- | ------------------------------------ | -------------------------------- | ---------------------- | --------------------------- |
| 01  | Today: clock, WHOOP, the day's blocks | Plan the day around training     | `01-today.png`         | `01-today.png`              |
| 02  | Workout: logged sets, rest timer      | Log every set. Rest is timed.    | `02-workout.png`       | `02-workout.png`            |
| 03  | Train: today's session, the week      | Train with your recovery in view | `03-train.png`         | `03-train.png`              |
| 04  | Progress: muscle coverage, records    | See every record                 | `04-records.png`       | `04-records.png`            |
| 05  | Plan: the day's timeline              | Your whole day, in time blocks   | `05-plan.png`          | `05-plan.png`               |
| 06  | Settings → AI access                  | Works with Claude and ChatGPT    | `06-ai-access.png`     | `06-ai-access.png`          |
| 07  | Today, light theme                    | Plan the day around training     | `07-today-light.png`   | `07-today-light.png`        |
| 08  | Workout, light theme                  | Log every set. Rest is timed.    | `08-workout-light.png` | `08-workout-light.png`      |

Sizes (all PNG, opaque RGB, no alpha):

- `ios-6.9/*.png`: 1320×2868, the iPhone 6.9" display size (iPhone only; no iPad set).
- `play-phone/*.png`: 1080×1920 (9:16, within Play's 2:1 limit).
- `play-feature-graphic.png`: 1024×500, the Play feature graphic: Lift's mark, the name, "Your
  training and your day, in one quiet app." and the top of the Today screen.
- `raw/ios-*.png`: 1320×2868, the bare captures (440×956 points at 3×; uploadable as they are).
- `raw/play-*.png`: 1080×2160, the bare captures (412×824 points, a 412-point-wide Android phone,
  at 2.62×; exactly 2:1, so uploadable as they are).
  Raw only: `04-progress` (consistency chart) and `07-history`.

## The demo data

`tools/store-demo.mjs` seeds any fresh stand-in by port (see its header): Alex on the 4-Day Upper /
Lower program (Mon Upper B, Tue Lower B, Thu Upper A, Fri Lower A), ten weeks of sessions with
weights that climb in waves (a few records a week), body weight easing from about 79.4 to 76.8 kg,
a planned weekday (walk, deep work, standup, reviews, gym at 18:00, side project, wind-down), WHOOP
scores, and two AI-access tokens named Claude and ChatGPT. The shots are on the coming Thursday, in
Asia/Kolkata: Train, Progress, History and AI access at 07:20; Today, the workout and Plan at about
18:24, with Upper A under way (bench at a new best, two sets of rows done, the rest timer running).

## Regenerate

From the repository root, with dependencies installed (`npm install`, and `bun install` in `mobile/`)
and ImageMagick's `magick` on the path:

```sh
node docs/launch/store/screenshots/shoot.mjs --port 3240   # raw/: starts and stops its own stand-in (3240) and app (3242), ~7 min
node docs/launch/store/screenshots/compose.mjs              # ios-6.9/, play-phone/, play-feature-graphic.png
magick identify docs/launch/store/screenshots/{ios-6.9,play-phone}/*.png docs/launch/store/screenshots/play-feature-graphic.png
```

`shoot.mjs` refuses ports that already answer; pick another with `--port <n>` (it uses n and n+2).
`--only ios` or `--only play` captures one device.
Dates follow the day you run it (the coming Thursday), so the screens' dates change between runs.

## Caveats

- These are the web host's rendering of the same `.contract` screens the iOS and Android apps
  build from, not captures from UIKit or Android views. Layout, colours, icons and the bundled Inter
  font are the app's own; what differs is platform chrome: no iOS status bar or home indicator, no
  Android system bars, web-drawn controls in place of native ones (switches, sheets), and web text
  rendering. The sign-in screen's web wording ("approve this browser") is not shown in any shot.
- AI access shows the stand-in's MCP endpoint in a dev build; `shoot.mjs` rewrites that text to
  `https://lift.ankithans.com/mcp`, which is what the production build shows (`mobile/data/settings.ts`).
- The workout's elapsed time and rest countdown come from the page's own clock, so they read a few
  seconds differently on each run.
- WHOOP numbers come from the stand-in's fixed-seed generator (`seedWhoop` in `mobile/server.ts`);
  `store-demo.mjs` asks for 49 days because that seed gives a score on every day this week and a
  green 89% today. If `seedWhoop` changes, pick the day count again (the comment in `store-demo.mjs` says how).
