# Partners: a daily scoreboard between Lift accounts

Two to nine people who each already have a Lift account link up and see who did what today: WHOOP
recovery, strain and sleep, the plan they kept, tasks done, the workout, habits. Each person chooses,
per partner and per category, what the other may see. A big-screen view puts the board on a TV.

This page is the contract: the design, the data model, the privacy model and the scoring formula.
The module follows `docs/life-os.md`.

## Design brief

Research was done on Mobbin; each decision below names the screen it came from.

| Decision | From |
|---|---|
| A Today / Week segmented control over ranked cards: rank, avatar ring, one accent score, a one-line breakdown | [WHOOP strain leaderboard](https://mobbin.com/screens/95150fa0-40f2-4f3a-9e1b-19c7fa4072b8) |
| A Mon–Sun strip with each day's winner, and "wins this week" as the weekly number | [Jomo squads](https://mobbin.com/screens/7a616de2-4608-496a-84b6-7aecd8ff3d9c) |
| A personal invite link with Copy, beside inviting by email | [Sweatcoin friends](https://mobbin.com/screens/d75ba64e-f4c7-4b0d-873d-647c3facbc9c), [Fitbit add friends](https://mobbin.com/flows/5a368d5f-52e3-4073-aa88-e7a95d3e7d27) |
| An empty state that sells the feature in one line and one button | [Future "Let your friends pull you forward"](https://mobbin.com/screens/4e336fac-48a9-4d27-ae90-2b4cd96e875c) |
| The accept screen says exactly what will be shared, offers Not now beside Accept, and states what never is | [Fitbit "Accept friend invite?"](https://mobbin.com/flows/b2881af0-a860-49ed-af4b-930183d5abe1) |
| You against a partner as two bars per category; medal tint for the top three | [Duolingo Friends Quest](https://mobbin.com/screens/db515e34-0a3a-4369-93ba-d2224676d4cf), [league podium](https://mobbin.com/screens/aea875c3-ba2c-4a72-928c-1cef67817142), [friend streaks](https://mobbin.com/screens/e570e5bb-54f0-4621-adac-5cd9171c9e58) |
| One switch per category with a caption saying what it reveals; "Sharing with … · Stop sharing" | [Meetup](https://mobbin.com/screens/e50ddb9b-03b7-4103-869c-0c617427c316), [Garmin](https://mobbin.com/flows/bcba178a-d578-4884-a61d-964be95cb938), [DoorDash](https://mobbin.com/screens/796a993d-a506-4a36-9c9c-2c2da6c6f7a7) |
| The big screen: dark, calm tiles, rings and huge numerals | [Apple Fitness](https://mobbin.com/screens/e7ca6eb2-7bce-43dd-92b2-c1b9cced5155), [Braintrust](https://mobbin.com/screens/b45cb9be-3e12-4cea-be00-c14c09eb3cd5) |

Principles:

- **Calm, not loud.** Lift's black canvas, one mint accent, type for hierarchy. Medals are a tint on
  the rank, not confetti.
- **A lock is not a zero.** A category a partner has not shared shows a lock and "Not shared". It never
  shows 0, a dash that reads as a measurement, or an empty bar.
- **The score explains itself.** Every card lists the categories that counted; "How scoring works" is one
  tap away and shows the same weights the server uses (`shared/partners.ts`).
- **Nothing is shared by accident.** Linking shares nothing. Each switch is off until the person turns it on.

### Screens

| Screen | Web | Native |
|---|---|---|
| Partners: Today / Week, ranked cards, week strip, pending invites | `/partners` | `partners` |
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

**Opt-in, per partner, per category.** The seven categories, and exactly what each reveals:

| Category | What the partner sees | What they never see |
|---|---|---|
| `recovery` | today's WHOOP recovery % | HRV, resting heart rate, SpO2, skin temperature |
| `strain` | today's WHOOP day strain | heart rate, zones, activities |
| `sleep` | sleep performance % and hours asleep | bedtime, wake time, sleep stages |
| `plan` | blocks done of blocks planned, and hours done | block titles, areas, times, notes |
| `tasks` | tasks done and still open today | what the tasks are |
| `workouts` | whether today's session is done, its name, minutes, sets and PRs | exercises, weights, notes |
| `habits` | habits done of habits due, and the streak | what the habits are |

Plus, for every partner: the display name and its initial.

**Never shareable, by construction.** Money, notes, the journal, health records, progress photos,
nutrition and body measurements are not categories, so no switch, argument or token can turn them on:
the category validator is a closed union of the seven above. `tools/check.mjs` (`partners-private`)
fails the build if the partner code so much as names one of those tables.

**One choke point.** Every read of another person's data goes through `sharedDays` in
`convex/partners/gate.ts`:

1. It loads both directions of the link. No link, or one direction missing: nothing.
2. For each category the owner has not switched on for this viewer it returns `{ shared: false }`:
   no score, no value, no detail. The category's formatter is never built, so a hidden category cannot
   leak through a bug in formatting. WHOOP, habits and tasks are not read at all when hidden; the plan
   and workouts share one read of the training week (a gym block is done when its workout is), which
   is made when either is shared.
3. For a shared category it returns only the fields in the table above: a score, a short value and a
   one-line detail, all built from the numbers named there.

The scoreboard (`partners.scoreboard`), the MCP tools (`list_partners`, `get_partner_scoreboard`) and the
big screen (`partnersDisplay.view`) are all built on it and on nothing else. `convex/partners.test.ts`
proves: a stranger gets nothing; a partner gets only switched-on categories; money, notes, journal,
health records, nutrition, photos and raw biometrics appear in no payload; a removed partner loses
access; a display token shows only what its owner may see and dies when turned off.

**Immediate.** Switches and removal are ordinary writes to `partnerLinks`; every open subscription
that read the link re-runs, so a partner's screen and a TV update in the same instant.

**Invites reveal nothing.** Inviting an email always answers "If they have a Lift account, they'll
see your invite", whether or not the account exists, was already asked, or declined. An invite
reaches only an account that has proved it owns the address. You cannot invite yourself.

**Consent says where it goes.** The accept screen and the partner sheet state that the partner sees
these on their Partners screen and on any big screen they set up.

**The big screen is the owner's view, narrowed.** A display token is read-only and scoped to its
owner. A partner's column shows what that partner shares with the owner. The owner's own column shows
only the categories the owner shares with **every** partner on that display, so a TV never shows a
watching partner something the owner has not shared with them.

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

`/display/<token>` on the web app (`https://lift.ankithans.com/display/<token>`): landscape, dark, one
column per person (four at most: you and up to three partners you pick) with a huge score, category
bars, the week's winner strip, the clock and date in the owner's time zone, and the "updated" time.
It is drawn on a 1920×1080 stage and scaled to whatever the TV reports.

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
| `get_partner_scoreboard` | the board for `today` or the `week` |
| `invite_partner` | invite an email (same non-revealing answer) |

## What it looks like

Taken with `tools/verify-web.mjs` against the in-memory backend, with made-up people.

| | |
|---|---|
| Today | ![Today](partners/screenshots/01-partners-today.png) |
| Week | ![Week](partners/screenshots/02-partners-week.png) |
| Answering an invite | ![Accept](partners/screenshots/03-accept-invite.png) |
| What one partner sees | ![Sharing](partners/screenshots/04-partner-sharing.png) |
| Inviting | ![Invite](partners/screenshots/05-invite.png) |
| How scoring works | ![Scoring](partners/screenshots/06-how-scoring-works.png) |
| A new big-screen link | ![Link](partners/screenshots/07-big-screen-link.png) |
| An invite link, opened | ![Join](partners/screenshots/08-invite-link-page.png) |
| Desktop | ![Desktop](partners/screenshots/09-partners-desktop.png) |
| The big screen, four people | ![TV](partners/screenshots/10-big-screen-four.png) |
| The big screen, two people | ![TV](partners/screenshots/11-big-screen-two.png) |
| A link that was turned off | ![Off](partners/screenshots/12-big-screen-turned-off.png) |
