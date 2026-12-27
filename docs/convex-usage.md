# Staying inside Convex's free plan

The free plan allows, each month and for the whole team (every project, development deployments included), 1 GB of
database reads and writes, 1 million function calls, 20 GB-hours of actions and 0.5 GB of storage. Convex switches
**every** deployment off when one of them runs out, until the 1st of the next month. A page that stays open all day
is what spends it: a query is charged for every document it reads, each time it runs, not for what it returns.

**The budget is a test.** `spec/usage/day.test.ts` plays one day against the real functions: a wall screen on for 24
hours, two people with WHOOP and Google Calendar, ten visits to the web app, a phone opened every two hours and kept in
hand for an hour of training, edits, a note, a workout and agents. It fails when a month of such days passes 25% of the
free reads and writes or 20% of the calls. In December 2026 real days cost about 1.5 times what this test counted. To see each function's share:

```sh
USAGE_TABLE=1 npx vitest run spec/usage/day.test.ts --reporter=verbose
```

`spec/usage/meter.ts` counts the bytes of each document read or written and runs a live query again when a write
touches what it read, as Convex does. It is an estimate: it leaves out index bytes, WHOOP webhooks, the screen's health and
training pages, and tabs that still run an older build. The dashboard's usage page is the bill.

**A warning comes first.** `.github/workflows/usage.yml` reads production's own meter twice a day, which costs nothing,
and fails when one day takes 5% of a free limit, when half of one is gone, when the pace since the 1st would take 60%, or when
Convex says its count is not complete (`tools/usage-watch.mjs`). A normal day takes about 1%. GitHub mails a failed run
to whoever last changed its schedule. It sees production alone: other projects and deployments of the team come on top.
By hand: `npx convex deployment usage`.

## What keeps it small

| Where | How it works |
|---|---|
| The wall screen's plan (`screenView.plan`, `src/components/screen/planAt.ts`) | The query takes no clock. It runs again only when the plan or the date changes; the page works out the time of day itself. `screenView.view` is the old query, kept for pages opened before. |
| The by-Claude chips (`convex/lib/marks.ts`) | One small `agentMarks` row per person and UTC day, kept as agents write and undo, instead of 30 days of the activity log. It reads no clock, so Convex answers from its cache. The daily prune drops days past 30. |
| Calendar sync (`convex/calendarSync.ts`, `convex/calendar/trigger.ts`) | A connection remembers a fingerprint of what its last whole sync was planned from. An edit to one date plans that date; an edit that names none clears the fingerprint, and the next sync plans every day. The fingerprint is also cleared while a sync runs, so one that dies half way is followed by a whole one. A command says what it can change with `calendarScope`; without it, everything. `recomputeExerciseStats` asks too, because an event shows the last sets of each exercise. |
| WHOOP (`convex/whoopSync.ts`) | One run asks for all four kinds of record and sends only those the last run did not see. After an outage it goes back to a day before the last good sync, at most 60 days. |
| The exercise library (`exerciseLoader` in `convex/lib/util.ts`) | `exerciseCards` holds what a list shows of each library exercise, a quarter of the full row (steps, cues, search words). A deploy's `syncLibrary` is its only writer. A custom exercise has no card and is read whole, and so is any exercise whose card is missing. |
| The usual week (`loadUsualWeek` in `convex/core/planner.ts`) | A day nobody changed is drawn from the usual week, so only the blocks of that week are read. The minimum day’s blocks are read when someone picks a minimum day. |
| The rest timer (`convex/lib/rest.ts`) | A running rest has its own `restTimers` row, so logging a set does not make every open plan read its week again because the workout changed. Queries still return it as part of the workout. |
| Notes (`retext` in `convex/core/notes.ts`) | Saving a note reads only the search words that came or went. |
| A forgotten tab (`src/lib/parkedSocket.ts`) | A browser slows a hidden tab until Convex's client thinks its socket died; it then reconnects every minute or two and asks for every query again. A socket opened after two minutes hidden now waits until the page is looked at. |
| Going back to a tab (`src/lib/kept.tsx`) | What Today, Plan, Train and Progress asked stays live for five minutes after the tab is left, at most 24 queries, so going back asks nothing for them. One that changes twice unseen, or fails, is let go, and so are all of them when the connection drops. A logged set changes muscle coverage, so `/workout` lets that go at once. `spec/usage/tabs.test.ts` compares it with asking again: a quarter of the calls for looking round, 54 to 92% of them around a workout. Starting a workout changes Today and Plan, so kept tabs read about 32 KB once if nobody goes back to them. |
| Check-ins | A screen checks in every 150 seconds and its host every 8 minutes; the remote calls them live for 3 and 10 minutes. |
| A deploy (`convex/seed.ts`, `convex/activity.ts`) | `appliedVersions` remembers which exercise library and which backfill the database already has, so a deploy that changes neither reads one small row for each. |
| Development deployments | `npx convex env set BACKGROUND_SYNC off` stops the hourly WHOOP and calendar syncs there; a sync someone asks for still runs. |

## When adding a query to a screen that stays open

Do not read `Date.now()` in it or pass it the time: Convex then cannot reuse its answer. Read by an index that ends
where the answer ends. Keep what changes every minute (check-ins, leases) in another table from what the screen reads.

## Taking back the quick finish

A finished workout is added to each exercise's `exerciseStats` row instead of recounting years of sets. It does so
only while the row's `countedBy` equals `COUNTED_BY` (`convex/core/workouts.ts`), which says the row equals a full
recount. Going back to the code before it is not a plain redeploy of the old commit:

1. Keep `countedBy` in `convex/schema.ts`. Convex refuses a schema without it once one row has the field.
2. Keep `NOT_IN_SNAPSHOTS` and its use in `convex/lib/undo.ts`. Without it, some undos from the last 24 hours fail with
   "changed again since".
3. Before the quick finish goes out again, raise `COUNTED_BY`. The old code changes rows and leaves the field as it
   was, so with the same number a wrong row would be trusted. A higher one recounts each row once.

After changing sets or stats by hand in Convex's dashboard, run `importer:rebuildStats` for that person: a finish no
longer repairs such a change by itself.
