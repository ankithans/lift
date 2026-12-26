# Lift

A strength-training log and day planner: a Convex backend (`convex/`), a web app (`src/`,
TanStack Start on Cloudflare), a native app for iOS, Android and the web (`mobile/`, Expo's Exact;
its own guide is `mobile/AGENTS.md`), and an MCP endpoint so agents can use it (`convex/tools/`).

## Done

**`npm run gate` passes.** It runs every check below, the quick ones first, and stops there when one of those fails;
`npm run gate -- --all` goes on, to report every failure in one run. `npm run gate -- --fast` skips the web smoke, the
native app's tests, and the TLA+ models and Lean proofs (`spec/README.md`). A change also shows its proof: the test that
failed before and passes now, or a screenshot of the screen it changed.

- **A new worktree has nothing installed.** Run `bun install --frozen-lockfile` before anything else, never
  `npm install`. Until then the rules check calls good files "stale", and `npx` fetches the wrong tools.
- **Write no comments.** Say it in a name or a test. Only a link, or a quirk of something outside the code tagged
  `Vendor:`, `Platform:` or `Protocol:`, may stay.
- **Finish the edits, then `npm run check && npx prettier --check .`** (seconds). Start the full gate (minutes) only
  when both pass, and start it whole: its steps run by hand do not count.

## The web app: see it work

`tools/verify-web.mjs` drives `src/` in headless Chromium against Lift's real backend in memory
(`mobile/server.ts`; Vite gets `VITE_CONVEX_URL=http://127.0.0.1:<port>`), signed in as a test person
(`<name>@example.com`). Each command prints JSON; screenshots and the session log go to `.verify/`.

```sh
node tools/verify-web.mjs help                 # every command
node tools/verify-web.mjs seed program         # an onboarded test person (seed workout: a past session)
node tools/verify-web.mjs signin               # through /signin, as tester@example.com
node tools/verify-web.mjs open /train          # waits until every query and request is answered
node tools/verify-web.mjs tap "Start Push"     # a data-testid, else a button, link or text by name
node tools/verify-web.mjs type Email a@b.c     # a field by label or placeholder
node tools/verify-web.mjs keys note-body "# Plan"   # real keystrokes (an editor that formats as you type); see <text> waits for it
node tools/verify-web.mjs shown tabbar          # fails unless it is on screen; hidden <text|testid> is the opposite
node tools/verify-web.mjs text                 # the screen's text; shot <name>: .verify/<name>.png
node tools/verify-web.mjs console              # errors and warnings since the session started
node tools/verify-web.mjs stop                 # stops only the processes the session started
node tools/verify-web.mjs run tools/web-smoke.json --fresh   # the gate's web smoke
```

`--port <n>` picks the stand-in's port (Vite is n+1; default 3220). A change to a screen is done with
a screenshot of it, and with `console` empty.

| Route | What a person does there | Files | Backend |
|---|---|---|---|
| `/signin` | Sign in or up: Google, Apple, email with a code, password reset | `src/routes/signin.tsx`, `src/lib/apple.ts` | `auth`, `signin` |
| `/delete-account` | How to delete the account (public); delete it, with a copy first | `src/routes/delete-account.tsx` | `account` |
| `/welcome` | Choose a program template and unit, or skip | `src/routes/_app/welcome.tsx` | `programs`, `profile` |
| `/` Today | Today only: habits, the inbox, the day's clock and time blocks (a row opens its block); set up the week. No sideways scroll, no Money card (check.mjs lean-home) | `src/routes/_app/index.tsx`, `src/components/plan/` | `planner` |
| the + (every tab), `Q` | Quick add: one line read into a time block or an Inbox task (`docs/ux/task-flows.md`) | `src/components/plan/QuickAdd.tsx`, `shared/quickadd.ts` | `planner`, `inbox` |
| `/plan` | The usual week (Rhythm) and bending one day | `src/routes/_app/plan.tsx`, `src/components/plan/` | `planner`, `calendar` |
| `/train` | Today's session, start it; the week, arrange it | `src/routes/_app/train.tsx` | `programs`, `workouts` |
| `/day/$dayId` | Preview a program day, start it | `src/routes/_app/day.$dayId.tsx` | `programs`, `workouts` |
| `/program` | Edit the program's days and exercises | `src/routes/_app/program.tsx`, `ExercisePicker.tsx` | `programs` |
| `/workout` | Log sets (keypad), rest timer, swap exercises, music, finish | `src/routes/_app/workout.tsx`, `Keypad.tsx`, `src/components/music/` | `workouts` |
| `/history`, `/history/$id` | Past sessions; edit or delete one | `src/routes/_app/history/` | `workouts` |
| `/progress` | Week summary, muscle coverage, records, body weight | `src/routes/_app/progress.tsx`, `LineChart.tsx` | `progress` |
| `/library`, `/library/$slug` | Browse exercises, one exercise's history | `src/routes/_app/library/`, `ExerciseDetail.tsx` | `library` |
| `/settings` | Profile, unit, rest, clock face, display screen, Money, calendar, WHOOP, music, API tokens | `src/routes/_app/settings.tsx`, `src/components/{calendar,whoop,music}/` | `profile`, `tokens` |
| `/habits` | Daily habits: add, edit, delete (the card on Today checks them off) | `src/routes/_app/habits.tsx`, `src/components/habits/` | `habits` |
| `/notes`, `/notes/$id` | Notes and the nightly journal: a list beside the page (grouped, pinned, searched as you type, Recently deleted) and an editor that formats Markdown as you write and saves itself (`docs/notes.md`) | `src/routes/_app/notes/`, `src/components/notes/`, `src/lib/autosave.ts` | `notes` |
| `/activity` | What your AI did: agent changes as sentences, undo for 24 h | `src/routes/_app/activity.tsx`, `src/components/activity/` | `activity` |
| `/pair`, `/pair/$code` | Approve the native app's sign-in | `src/routes/_app/pair.*.tsx`, `PairDevice.tsx` | `pairing` |
| `/partners`, `/partners/join/$code` | Partners head to head: you and one partner side by side with today's real values (Today), the week's winners (Week); invite, answer an invite, choose what each partner sees, big screens (`docs/partners.md`) | `src/routes/_app/partners/`, `src/components/partners/` | `partners` |
| `/screen/$token` | The wall display (no sign-in) | `src/routes/screen.$token.tsx` | `screen` |
| `/display/$token` | The partners head-to-head for a TV: one pair at a time, a new pair every 30 s (no sign-in) | `src/routes/display.$token.tsx`, `src/components/partners/DisplayBoard.tsx` | `partnersDisplay` |

The signed-in shell (tab bar, redirects to `/signin` and `/welcome`) is `src/routes/_app.tsx` and
`src/components/AppShell.tsx`; the Convex client is `src/lib/convex.ts`.

## Rules live in code, not in this file

`tools/check.mjs` holds the rules a compiler does not enforce, each failing with the fix it wants;
`eslint.config.js` adds TypeScript's and React's (hooks and React Compiler) rules. A rule that old
code still breaks is a ratchet: `tools/check-baseline.json` holds its count, which may fall and
never rise (`node tools/check.mjs --ratchet` writes a lower floor; `--show <rule>` lists the lines).
When a mistake happens twice, add a check for it here, proven on the mistake, rather than a sentence.

Run by: the pre-commit hook (`.githooks/`, set by `bun install`), the Claude Code Stop hook
(`.claude/settings.json`), CI (`.github/workflows/ci.yml`), and `npm run gate`.

## Never

- Point a test, drive or build at production by accident: the native app defaults to the local
  stand-in (`mobile/server.ts`); production is `LIFT_CONVEX=wss://ardent-butterfly-982.convex.cloud`.
- Deploy, or write to production data, without the person's go-ahead.
- Disable a lint rule or raise a baseline to make a change pass.
- Kill processes by name; stop only the PIDs you started.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->
