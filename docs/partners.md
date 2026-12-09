# Partners: a daily head-to-head between Lift accounts

Two to nine people who each already have a Lift account link up and see, side by side, what each did
today: the schedule and the block they are in now, WHOOP recovery, sleep and strain, the tasks done,
the workout, the habits, protein and calories. Each person chooses, per partner and per category, what
the other may see. A big-screen view puts the same split on a TV.

This page is the contract: the design, the data model, the privacy model and the scoring formula.
The module follows `docs/life-os.md`.

## Design brief

Research was done on Mobbin; each decision below names the screen it came from.

| Decision | From |
|---|---|
| A Today / Week segmented control; chips with rank, name and one accent score to pick the partner | [WHOOP strain leaderboard](https://mobbin.com/screens/95150fa0-40f2-4f3a-9e1b-19c7fa4072b8) |
| A Mon–Sun strip with each day's winner, and "wins this week" as the weekly number | [Jomo squads](https://mobbin.com/screens/7a616de2-4608-496a-84b6-7aecd8ff3d9c) |
| A personal invite link with Copy, beside inviting by email | [Sweatcoin friends](https://mobbin.com/screens/d75ba64e-f4c7-4b0d-873d-647c3facbc9c), [Fitbit add friends](https://mobbin.com/flows/5a368d5f-52e3-4073-aa88-e7a95d3e7d27) |
| An empty state that sells the feature in one line and one button | [Future "Let your friends pull you forward"](https://mobbin.com/screens/4e336fac-48a9-4d27-ae90-2b4cd96e875c) |
| The accept screen says exactly what will be shared, offers Not now beside Accept, and states what never is | [Fitbit "Accept friend invite?"](https://mobbin.com/flows/b2881af0-a860-49ed-af4b-930183d5abe1) |
| You against a partner, mirrored: the same rows on each half, the leader tinted; medal tint for the top three | [Duolingo Friends Quest](https://mobbin.com/screens/db515e34-0a3a-4369-93ba-d2224676d4cf), [league podium](https://mobbin.com/screens/aea875c3-ba2c-4a72-928c-1cef67817142), [friend streaks](https://mobbin.com/screens/e570e5bb-54f0-4621-adac-5cd9171c9e58) |
| One switch per category with a caption saying what it reveals; "Sharing with … · Stop sharing" | [Meetup](https://mobbin.com/screens/e50ddb9b-03b7-4103-869c-0c617427c316), [Garmin](https://mobbin.com/flows/bcba178a-d578-4884-a61d-964be95cb938), [DoorDash](https://mobbin.com/screens/796a993d-a506-4a36-9c9c-2c2da6c6f7a7) |
| The big screen: dark, calm, huge numerals, one comparison at a time | [Apple Fitness](https://mobbin.com/screens/e7ca6eb2-7bce-43dd-92b2-c1b9cced5155), [Braintrust](https://mobbin.com/screens/b45cb9be-3e12-4cea-be00-c14c09eb3cd5) |

Principles:

- **Half and half, real values.** The main view is a split: you on the left, one partner on the right,
  the same rows on both sides so the eye reads across: "71%" against "36%", "DSA practice · 25 min
  left" against "Client call · 50 min left", the block list against the block list. Percentages and
  bars are gone from the main view; the day score stays small, in the header.
- **Whoever leads a row is tinted.** Each row carries a comparable number from the server (`rank`);
  the higher side gets a quiet accent tint. No data, or a tie: no tint.
- **Calm, not loud.** Lift's black canvas, one mint accent, type for hierarchy. Medals are a tint on
  the rank, not confetti.
- **A lock is not a zero.** A category one side has not shared keeps its rows, with a lock and "Not
  shared" on that half. It never shows 0, a dash that reads as a measurement, or an empty bar.
- **The score explains itself.** Tapping either score opens "How scoring works", which shows the same
  weights the server uses (`shared/partners.ts`).
- **Nothing is shared by accident.** Linking shares nothing. Each switch is off until the person turns
  it on, and each switch says exactly what it reveals, names included.

### The split, section by section

| Section | Rows (left value · label · right value) | Lists under the rows |
|---|---|---|
| Schedule | the block each is in now ("DSA practice · 25 min left", or what is next); blocks done | today's blocks: time, name, done / now / next / missed |
| Body | recovery %, HRV, resting HR; hours asleep, sleep performance; strain | |
| Work done | tasks done, still open; focus time (minutes of finished work blocks) | task titles: done, then open |
| Workout | session name (or "to do", or "Rest day"), duration, sets · volume, PRs | |
| Habits | habits done of due, streak | each habit due today, ticked or not |
| Nutrition | protein and calories against the targets ("118 / 150 g"), or "No data" | |

With more than one partner the phone shows chips (rank, name, score) above the split and swipes between
partners; the Week tab keeps the Mon–Sun winner strip and the weekly ranking.

### Screens

| Screen | Web | Native |
|---|---|---|
| Partners: Today (the head-to-head, a partner picker when there are several), Week (winner strip, ranking), pending invites | `/partners` | `partners` |
| Invite: by email, or a link and code to send | sheet | sheet |
| An invite to answer: what you will share, what is never shared, Not now / Accept | sheet, and `/partners/join/<code>` for a link | sheet |
| One partner: what you share with them (switches with captions), what they share, Remove | sheet | sheet |
| How scoring works | sheet | sheet |
| Big screens: create, name, QR and link (shown once), last seen, turn off | sheet | sheet |
| The big screen itself | `/display/<token>` (no sign-in) | (a TV opens the web route) |

Partners is reached from Settings → People (web and native) and from the web's desktop sidebar. Today
is left alone on purpose: two other changes are reshaping it, so a Today card follows once they land.

## Data model

Three tables (`convex/partners/model.ts`), each owned by `userId` and in `OWNED` so export and account
deletion cover them.

| Table | A row is | Fields |
|---|---|---|
| `partnerLinks` | one direction of a partnership: what `userId` shares with `partnerId` | `userId`, `partnerId`, `shares: Category[]`, `since` |
| `partnerInvites` | an invite `userId` sent | `userId`, `toEmail?`, `codeHash?`, `shares` (what the sender offers), `status` (`pending`, `declined`), `createdAt`, `expiresAt` |
| `partnerDisplays` | a big screen `userId` made | `userId`, `name`, `tokenHash`, `partnerIds?`, `createdAt`, `seenAt?` |

- A partnership is **two** `partnerLinks` rows, written and deleted together in one mutation. Access
  needs both; either person deleting either row ends it for both, at once.
- An accepted or cancelled invite is deleted. A declined one is kept until it expires (14 days) so the
  same person cannot be asked again and again; the sender still sees it as pending.
- An email invite names an address, never a user id: it is matched when the person with that
  **verified** address opens Partners, so the row says nothing about whether the account exists.
- A link invite stores only the SHA-256 of its code; a display stores only the SHA-256 of its token.
  Both secrets are shown once, when made.
- Deleting an account also deletes the other side's rows that point at it (`forgetPartner`).

Limits: 8 partners, 10 pending invites, 5 displays per person; 10 invites an hour and 20 code tries an
hour per person (`@convex-dev/rate-limiter`).

## Privacy model

**Opt-in, per partner, per category.** The eight categories, and exactly what each reveals. A name or
a reading travels only inside its own category: block names with `plan`, task titles with `tasks`,
habit names with `habits`, HRV with `recovery`.

| Category | What the partner sees | What they never see |
|---|---|---|
| `plan` | today's blocks (name, start and end, done / now / next / missed), the block you are in now and how long is left, blocks done, focus time | a block's notes, intent or steps; the day's note; areas; other days' blocks |
| `recovery` | today's WHOOP recovery %, HRV (ms) and resting heart rate, as whole numbers | SpO2, skin temperature, respiratory rate |
| `sleep` | hours asleep and sleep performance % | bedtime, wake time, sleep stages |
| `strain` | today's WHOOP day strain | heart rate, zones, activities, energy |
| `tasks` | today's tasks by title (done, and still open and due today), and the counts | notes, links and other captured items (counted, never named); anything not due today |
| `workouts` | today's session: name, minutes, sets, total volume, PRs; or a rest day | exercises, weights per lift, notes |
| `habits` | each habit due today by name, ticked or not; the streak | habits not due today; history beyond the week's counts |
| `nutrition` | today's protein and calories, against the targets (whoever is nearer a target leads the row) | meals, supplements, caffeine, alcohol, other macros |

Plus, for every partner: the display name and its initial. Past days of the week carry only each
category's score and a short value, never names.

**Never shareable, by construction.** Money, notes, the journal, health records and progress photos
are not categories, so no switch, argument or token can turn them on: the category validator is a
closed union of the eight above. `tools/check.mjs` (`partners-private`) fails the build if the partner
code so much as names one of those tables or imports their modules; nutrition is read only as the day
totals of `get_nutrition_day`, inside the gate.

**One choke point.** Every read of another person's data goes through `sharedDays` in
`convex/partners/gate.ts`:

1. It loads both directions of the link. No link, or one direction missing: nothing.
2. For each category the owner has not switched on for this viewer it returns `{ shared: false }`:
   no score, no value, no detail. The category's formatter is never built, so a hidden category cannot
   leak through a bug in formatting. WHOOP, habits and tasks are not read at all when hidden; the plan
   and workouts share one read of the training week (a gym block is done when its workout is), which
   is made when either is shared.
3. For a shared category it returns only what the table above names: a score, a short value and a
   one-line detail for each day of the week, and for today `lines` (the aligned rows: an id, a label,
   the text and a comparable `rank`), `items` (the named list: text, a time, a state) and, for the
   plan, `now`. Every client draws the split from those three, so no client can show more than the
   gate returned.

The scoreboard (`partners.scoreboard`), the MCP tools (`list_partners`, `get_partner_scoreboard`) and the
big screen (`partnersDisplay.view`) are all built on it and on nothing else. `convex/partners.test.ts`
proves: a stranger gets nothing; a partner gets only switched-on categories; every name, time and
reading appears only when its own category is on, through the scoreboard, the display token and the
gate itself; money, notes, journal, health records, photos, meal names and unrounded biometrics appear
in no payload; a removed partner loses access; a display token shows only what its owner may see and
dies when turned off.

**Immediate.** Switches and removal are ordinary writes to `partnerLinks`; every open subscription
that read the link re-runs, so a partner's screen and a TV update in the same instant.

**Invites reveal nothing.** Inviting an email always answers "If they have a Lift account, they'll
see your invite", whether or not the account exists, was already asked, or declined. An invite
reaches only an account that has proved it owns the address. You cannot invite yourself.

**Consent says where it goes.** The accept screen and the partner sheet state that the partner sees
these on their Partners screen and on any big screen they set up.

**The big screen is the owner's view, narrowed.** A display token is read-only and scoped to its
owner. A partner's half shows what that partner shares with the owner. The owner's own half shows only
the categories the owner shares with **every** partner on that display, names and readings included,
so a TV never shows a watching partner something the owner has not shared with them.

**Agents.** `list_partners` and `get_partner_scoreboard` are readable with the `partners:read` scope
and `invite_partner` with `partners:write`; they pass through the same gate. Accepting, sharing,
removing and big screens are for the person only (`access('partners', 'none')`).

## Scoring

The formula lives in `shared/partners.ts`, used by the server and shown by "How scoring works".

Each category is normalised to 0–100:

| Category | Weight | 0–100 | Has data when |
|---|---|---|---|
| Plan | 20 | blocks done ÷ blocks planned. A block is done when marked done, or when it has ended and was not skipped (Lift's own rule); a gym block needs a finished workout | at least one block is planned |
| Recovery | 15 | WHOOP recovery % | recovery is scored today |
| Sleep | 15 | WHOOP sleep performance % | sleep is scored today |
| Workouts | 15 | 100 once a workout is finished; 0 while a planned one is not; 100 on a rest day the program names | the program has a day today, or a workout was logged |
| Habits | 15 | habits done ÷ habits due | at least one habit is due |
| Strain | 10 | a target band of 10 to 18: `strain ÷ 10` up to 100 at 10, 100 across the band, then 10 points off for each point above 18 (70 at 21) | WHOOP has a strain today |
| Tasks | 10 | `min(done ÷ 3, 1)`: three finished tasks is a full day | a task was finished, or one is still open today |
| Nutrition | not scored | shown side by side only: calories against a target are not "more is better", and a day's total is partial until dinner | |

**The score** is the weighted average of the categories that count, rounded to a whole number.

**A category counts** only when everyone being ranked (a) shares it both ways with the viewer and
(b) has data for it that day. So a person without a WHOOP is not penalised (the WHOOP categories drop
out for the whole board), and nobody is ranked on something they keep hidden. With two people this is
exactly "the categories both share and both have data for", and both see the same two scores.

- A partner with whom nothing is shared both ways is listed as "Not sharing yet", unranked, and does
  not shrink the set for everyone else.
- If no category counts, nobody has a score: the board says what to share to start.
- Cards still show every shared category's value, with the ones that did not count dimmed.

**Days** run in each person's own time zone (`profiles.timezone`): "today" is your local date, and a
partner's is theirs.

**Week.** Monday to Sunday. For each date, each person's score for their own local date. A finished
day's winner is the top score among at least two scored people, and it must be above 0 (a tie has two
winners; a day nobody did anything has none); today shows who leads. The Week tab ranks by average
score and shows wins. Habit streaks ride along on the card.

## The big screen

`/display/<token>` on the web app (`https://lift.ankithans.com/display/<token>`): the same split, full
bleed, landscape and dark. Each half has the name, rank, streak, a huge day score and, prominent, the
block that person is in now. Between them, large rows with the label in the middle: blocks done,
tasks done, focus time, recovery, HRV, resting HR, hours asleep, sleep performance, strain, the
session and its volume, habits, protein. The clock and date sit on top; a strip along the bottom is
the leaderboard (everyone's rank and day score, the pair on screen outlined) with the "updated" time.
It is drawn on a 1920×1080 stage and scaled to whatever the TV reports.

- More than one partner on a screen: it shows you against each in turn, a new pair every 30 seconds.
  Pin one head-to-head by picking exactly one partner when making the link (three partners at most).
- No interaction: it subscribes to `partnersDisplay.view` and re-renders when anyone's data or
  sharing changes. The clock argument moves every five minutes.
- Burn-in: the whole canvas drifts a few pixels each minute; nothing is pure white on pure black at
  full size for long.
- Sleep and reconnect: Convex's client resubscribes when the socket returns; the page holds a wake
  lock and reloads itself when a new build is deployed.
- Open it on a TV: Partners → Big screens → name it → Create, then scan the QR or open the link in
  the TV's browser. The link is shown once (Lift keeps only its hash); make another if it is lost.
  The sheet lists each screen with when it was last seen. Turn it off there and within a second the TV
  shows only "This big-screen link no longer works."

## MCP

| Tool | What it does |
|---|---|
| `list_partners` | partners, what each side shares, pending invites |
| `get_partner_scoreboard` | today's head-to-head values for every shared category, the scores, and the week |
| `invite_partner` | invite an email (same non-revealing answer) |

## What it looks like

Taken with `tools/verify-web.mjs` against the in-memory backend, with made-up people.

| | |
|---|---|
| The split on a phone: partner picker, scores, the block each is in now, today's blocks | ![Split](partners/screenshots/01-split-phone.png) |
| Scrolled: body and work done, task titles | ![Body and work](partners/screenshots/02-split-phone-body-work.png) |
| Scrolled: workout, habits, nutrition | ![Workout, habits, nutrition](partners/screenshots/03-split-phone-workout-habits-nutrition.png) |
| A partner who shares only some categories: the row stays, "Not shared" on their half | ![Partly shared](partners/screenshots/04-split-partly-shared.png) |
| Week | ![Week](partners/screenshots/05-week.png) |
| What one partner sees | ![Sharing](partners/screenshots/06-partner-sharing.png) |
| Answering an invite | ![Accept](partners/screenshots/07-accept-invite.png) |
| How scoring works | ![Scoring](partners/screenshots/08-how-scoring-works.png) |
| Big screens: pick who is on one | ![Big screens](partners/screenshots/09-big-screens.png) |
| The split on a desktop | ![Desktop](partners/screenshots/10-split-desktop.png) |
| The big screen, three partners: one pair… | ![TV](partners/screenshots/11-tv-pair-rohan.png) |
| …and the next, 30 seconds later | ![TV](partners/screenshots/12-tv-pair-meera.png) |
| The big screen pinned to one partner | ![TV](partners/screenshots/13-tv-pinned.png) |
| A link that was turned off | ![Off](partners/screenshots/14-big-screen-turned-off.png) |
| Inviting | ![Invite](partners/screenshots/15-invite.png) |
| An invite link, opened | ![Join](partners/screenshots/16-invite-link-page.png) |
| A new big-screen link | ![Link](partners/screenshots/17-big-screen-link.png) |
| The native app (Exact, web build): the same split | ![Native](partners/screenshots/18-native-split.png) |
| The native app, scrolled, with the sticky header | ![Native](partners/screenshots/19-native-split-scrolled.png) |
