# Store listing: App Store and Google Play (Lift 1.0.0)

Character counts were measured with Python `len()` on the exact strings below. Apple and Google count
Unicode characters the same way for these fields.

## Needs Ankit / legal skim

1. **The store name can't be plain "Lift".** It's taken on the App Store (see the clash check), and Apple
   requires a unique name. Pick one of the names below; the in-app brand and home-screen name stay "Lift".
2. **Every claim in the description is checked against code**, except two that depend on sibling branches:
   "delete your account" (`launch/accounts`) and assistants you connect with OAuth (`launch/mcp-oauth`). The
   description deliberately says "AI assistants that support the Model Context Protocol" rather than naming
   ChatGPT. Today the app only uses bearer tokens, which work in developer tools such as Claude Code and Codex,
   not in the ChatGPT or claude.ai connectors. Add the names once OAuth ships.
3. **The exercise library content comes from Built With Science.** The description says "exercise library
   with step-by-step instructions". Only keep that line once the licence question in
   `ratings-and-compliance.md` is settled.
4. **WHOOP / Spotify / YouTube / Google Calendar** are named in the description and promo text as
   integrations, with a non-affiliation line. They're kept out of the keywords on purpose (guideline 2.3.7).
   Check each brand's guidelines if you also put their logos in screenshots.
5. **The support and marketing URLs must be live** before submission. `public/support.html`,
   `public/terms.html` and `public/privacy.html` are being written in this worktree and aren't committed or
   deployed yet. Check that `https://lift.ankithans.com` works as a marketing page for someone who isn't
   signed in (today `/` is the signed-in app and redirects to `/signin`). If it doesn't, use
   `https://lift.ankithans.com/beta` or the support page as the marketing URL, or leave that field blank.
6. **Screenshots aren't covered here.** iPhone 6.9" is required; iPad 13" is also required if `ipad` stays in
   `deviceFamily` (see `ratings-and-compliance.md`). Play needs phone screenshots and a 1024×500 feature
   graphic.

## Name clash check (searched 1 Dec 2026)

I searched the iTunes Search API (`term=lift`, US and India storefronts, plus "lift log", "lift planner",
"lift day", "lift train") and Google Play search (`q=lift`, `q=lift workout`).

**App Store: exact "Lift" is taken**

- [Lift (Christo Moltzen, Games)](https://apps.apple.com/us/app/lift/id1184704670)
- [LIFT (Lift Mobility LLC, Travel; India storefront)](https://apps.apple.com/in/app/lift/id6759650622)

**App Store: workout apps that start with "Lift"** (these are the ones people would confuse with us)

- [Lift: Workout Tracker Gym Log (Alex Duval)](https://apps.apple.com/us/app/lift-workout-tracker-gym-log/id6745340505)
- [Lift: Gym Workout Tracker (Zima Logistics LLC)](https://apps.apple.com/us/app/lift-gym-workout-tracker/id6760431697), also on Play
- [Lift: Gym Tracker Workout Log (YunLong Zhang)](https://apps.apple.com/us/app/lift-gym-tracker-workout-log/id6783653531)
- [Lift: Workout Tracker (Steven Miller)](https://apps.apple.com/us/app/lift-workout-tracker/id6749783723)
- [Lift: Workout Tracker & Log (Garrett Post)](https://apps.apple.com/us/app/lift-workout-tracker-log/id6816311011)
- [LIFT: Strength Training Log (Muneeb Hameed)](https://apps.apple.com/us/app/lift-strength-training-log/id6774804850)
- [Lift: Training & Rehab (Brent Campbell)](https://apps.apple.com/us/app/lift-training-rehab/id6786132134)
- [LIFT: Personal Training (Starways)](https://apps.apple.com/us/app/lift-personal-training/id1566838592)
- [LIFT: Workout Tracker (Kartar Singh Jabanda; India)](https://apps.apple.com/in/app/lift-workout-tracker/id1598799062)
- [Lift - Workout Log Gym Tracker (older iPad app)](https://apps.apple.com/us/app/-/id1119050507)
- [Lift Log: #1 Weightlifting Log (FitnessAI Inc.)](https://apps.apple.com/us/app/lift-log-1-weightlifting-log/id1078162186), plus "Lift Log: Lifting Tracker", "Lift Log: Workout Journal", "Lift Log — Gym Tracker", "LiftLog" (×3). **"Lift Log" is not usable.**
- [Lift Planner (Alexey Vinnik)](https://apps.apple.com/us/app/lift-planner/id6756910702). **"Lift Planner" is taken exactly.**
- [LiftDay – Workout Streak Habit](https://apps.apple.com/us/app/liftday-workout-streak-habit/id6771871132) and [DayLift – Habit Tracker](https://apps.apple.com/app/id6765821768). Avoid "LiftDay" / "DayLift".
- [Lift OS — Strength Coach](https://apps.apple.com/us/app/lift-os-strength-coach/id6772805636). Avoid "Lift OS".

**Google Play: "Lift" titles** (Play doesn't require unique names, but they show up in search)

- Lift (Lift Community, `pe.com.lift.app`); LIFT (Action Dev., `com.action.lift`); Lift (eugene.kt,
  `com.eugene.lift`); LIFT (LIFT LLC, `com.lift.passenger`); Lift (Lift Mobility); Lift (Satsuma Media)
- **LIFT (MyStrengthBook, `com.mystrengthbook.liftworkout`)**: a strength app, the closest clash on Play
- Lift: Gym Workout Tracker (Zima Logistics, `com.zimalogistics.lift`); Lift App: Weightlifting (Athletic AI,
  `com.liftapp.android`); Lift App (Trainerize, `com.trainerize.lift`); LIFT Training (Ignite Engagement,
  `com.trainerize.liftwisconsin`); Lift X - Gym & Workout Tracker
- Source: https://play.google.com/store/search?q=lift&c=apps

**Takeaway:** a bare "Lift", "Lift Log", "Lift Planner" or "LiftDay" won't work. There are about a dozen
"Lift: <something> Tracker/Log" fitness apps. What sets Lift apart is the **day planner**, and no Lift app
puts it in its name.

### Five store-name options (≤30 characters)

| # | Name | Chars | Notes |
|---|---|---|---|
| 1 | **Lift: Training & Day Planner** | 28 | No match found. Says both halves of the product plainly. Nearest neighbours: "Lift: Training & Rehab" and Play's "LIFT Training", which are different enough after the colon. |
| 2 | Lift — Train & Plan Your Day | 28 | No match found. Reads as a tagline; weaker for search ("train" ≠ "training"). |
| 3 | Lift: Strength & Day Planner | 28 | No match found; close to "LIFT: Strength Training Log". |
| 4 | Lift: Gym Log & Day Planner | 27 | Strong search words, but very close to "Lift: Workout Tracker Gym Log" and "Lift: Gym Tracker Workout Log". |
| 5 | Lift: Train, Plan, Repeat | 25 | Distinctive but vague; wastes name keywords. |

**Recommendation: "Lift: Training & Day Planner"** on both stores. It's unique on the App Store as far as
search shows, it's honest about what the app is, and it puts "planner" in the name, which is where none of the
competing Lift apps are. Reserve it early: create the App Store Connect record, since names are first come,
first served. The home-screen name (`CFBundleDisplayName` / Android label) stays **Lift**.

## Apple App Store

| Field | Value | Chars / limit |
|---|---|---|
| Name | `Lift: Training & Day Planner` | 28 / 30 |
| Subtitle | `Gym log & time-block schedule` | 29 / 30 |
| Primary category | Health & Fitness | |
| Secondary category | Productivity | |
| Support URL | https://lift.ankithans.com/support | |
| Marketing URL | https://lift.ankithans.com/beta | `/` redirects signed-out visitors to sign-in; `/beta` is the public landing page |
| Privacy Policy URL | https://lift.ankithans.com/privacy | |
| Copyright | `2026 Ankit Hans` | Apple's format: year + owner, no © needed |
| Version | 1.0.0 | |

The subtitle uses no words from the name, so the keywords field can spend all its characters elsewhere.

### Promotional text (170 max): 167

```
Log sets with a big keypad, rest on the Lock Screen, and plan your day in time blocks. Connect Google Calendar, WHOOP and Spotify if you use them. No ads, no tracking.
```

### Keywords (100 max): 99

```
workout,strength,weightlifting,reps,rir,rest,timer,routine,program,progress,1rm,pr,calendar,tracker
```

There are no spaces after commas, and no words that are already in the name (lift, training, day, planner)
or the subtitle (gym, log, time, block, schedule). Apple indexes name + subtitle + keywords together, so
repeating a word adds nothing. There are no trademarks (whoop, spotify), as guideline 2.3.7 requires.

### What's New in 1.0.0: 226 (4000 max)

```
First release. Log workouts with a keypad and rest timer, follow a program, plan your day in time blocks, and connect Google Calendar, WHOOP, Spotify and YouTube if you use them. Widgets, Live Activities and Controls included.
```

App Store Connect doesn't show "What's New" for a first version. Keep this for Play's release notes and for
1.0.1.

### Description (4000 max): 3285

```
Lift is a strength-training log and a day planner in one app. Plan the week, block out the day, and log every set without leaving the screen you train from.

TRAIN
• Start from a program template (3-day full body, 4-day upper/lower, 5-day upper/lower/push/pull/legs) or build your own days, exercises, sets, reps and rest.
• Log each set with a large keypad: weight, reps and reps in reserve (RIR). Mark warm-up, drop and failure sets, and pair exercises into supersets.
• See what you lifted last time next to every set, and get a record the moment you beat it.
• A rest timer starts when you finish a set and tells you when rest is over. On iPhone it also runs as a Live Activity on the Lock Screen and Dynamic Island.
• Change one day without touching your program: swap an exercise or move a session just for this week.
• Browse an exercise library with step-by-step instructions and the muscles each exercise works, and add your own exercises.

PROGRESS
• History of every session, which you can edit or delete.
• Sets per muscle for the week, personal records, and each exercise's trend: top set, estimated one-rep max and volume.
• Body weight, logged in a tap and charted over time.

PLAN YOUR DAY
• Set up your usual week once as time blocks: work, gym, meals, rest. Each day starts from it.
• Bend a single day without changing the week: push everything back when you're running late, extend a block that ran over, switch to a minimum day or take the day off.
• Check in your energy, mark blocks done or skipped, and close the day with a note and tomorrow's first step.
• Your gym block shows the session your program has planned for that day.

CONNECT WHAT YOU ALREADY USE (all optional)
• Google Calendar: your blocks appear in your calendar, and your calendar's events appear in your plan.
• WHOOP: recovery, HRV, resting heart rate, sleep and strain next to your training.
• Spotify (Premium, through Spotify Connect) and YouTube: play and control music from the workout screen.

ON YOUR HOME SCREEN AND LOCK SCREEN
• Widgets for what's on now and next, today's plan, your next session, the training week, body weight, a 24-hour clock, and (with WHOOP) readiness and sleep.
• Controls to start today's workout, mark a block done, add 30 seconds of rest, or log your weight.
• A display link that shows your day on a spare monitor, TV or tablet.

WORKS WITH AI ASSISTANTS
Lift has an MCP endpoint, so AI assistants that support the Model Context Protocol can read your training and plan and make changes for you, using access you grant and can revoke at any time. Every change an assistant makes is recorded in your activity log.

ONE ACCOUNT, EVERY DEVICE
Your account lives at lift.ankithans.com. The app signs in by showing a code that you approve on the web, and changes from any device appear on the others as they happen. Sets you log without a connection are kept and sent when you are back online.

PRIVACY
No ads and no tracking. Your data is used only to run the app. You can delete individual workouts and measurements at any time, disconnect any service, or delete your account.

Lift is a training log and planner, not medical advice. WHOOP, Spotify, YouTube and Google Calendar are trademarks of their owners; Lift is not affiliated with or endorsed by them.
```

Where each claim comes from: templates (`convex/data/templates.ts`); keypad, RIR, set kinds, supersets,
inline PRs, rest notification, offline outbox (`mobile/README.md` Workout row); "this week only" changes
(`override_day`, `arrange_week`); custom exercises (`mobile/screens/library.contract`); per-muscle sets,
records and e1RM trend (Progress row); planner bending (`shift_day`, `extend_block`, `set_day_mode`,
`close_day`, check-ins); calendar both ways (`calendarEvents`, `calendarBusy`); WHOOP fields
(`convex/whoop/model.ts`); Spotify Connect and the YouTube embed (`mobile/screens/music.contract`); widgets and
controls (`mobile/app.json`); activity log (`convex/lib/commands.ts`); display link (`/screen/$token`).

## Google Play

| Field | Value | Chars / limit |
|---|---|---|
| App name | `Lift: Training & Day Planner` | 28 / 30 |
| Short description | `Strength-training log + day planner: log sets with RIR and time-block your day.` | 79 / 80 |
| App category | Health & Fitness | |
| Tags (pick up to 5 in Console) | Workout tracker, Strength training, Planner, Fitness, Productivity (whichever of these Play offers) | |
| Website | https://lift.ankithans.com | |
| Email | Ankit's support address (required, shown publicly) | |
| Privacy policy | https://lift.ankithans.com/privacy | |
| Release notes 1.0.0 | Same as What's New above (226 / 500) | |

### Full description (4000 max): 3152

This is the iOS text with three changes for Android: the rest-timer line describes Android's live
notification instead of Live Activities and Dynamic Island, the "Lock Screen" heading becomes "Home screen",
and the Controls line is removed (Controls are iOS-only).

```
Lift is a strength-training log and a day planner in one app. Plan the week, block out the day, and log every set without leaving the screen you train from.

TRAIN
• Start from a program template (3-day full body, 4-day upper/lower, 5-day upper/lower/push/pull/legs) or build your own days, exercises, sets, reps and rest.
• Log each set with a large keypad: weight, reps and reps in reserve (RIR). Mark warm-up, drop and failure sets, and pair exercises into supersets.
• See what you lifted last time next to every set, and get a record the moment you beat it.
• A rest timer starts when you finish a set and tells you when rest is over, with a live notification that shows your set or rest countdown.
• Change one day without touching your program: swap an exercise or move a session just for this week.
• Browse an exercise library with step-by-step instructions and the muscles each exercise works, and add your own exercises.

PROGRESS
• History of every session, which you can edit or delete.
• Sets per muscle for the week, personal records, and each exercise's trend: top set, estimated one-rep max and volume.
• Body weight, logged in a tap and charted over time.

PLAN YOUR DAY
• Set up your usual week once as time blocks: work, gym, meals, rest. Each day starts from it.
• Bend a single day without changing the week: push everything back when you're running late, extend a block that ran over, switch to a minimum day or take the day off.
• Check in your energy, mark blocks done or skipped, and close the day with a note and tomorrow's first step.
• Your gym block shows the session your program has planned for that day.

CONNECT WHAT YOU ALREADY USE (all optional)
• Google Calendar: your blocks appear in your calendar, and your calendar's events appear in your plan.
• WHOOP: recovery, HRV, resting heart rate, sleep and strain next to your training.
• Spotify (Premium, through Spotify Connect) and YouTube: play and control music from the workout screen.

ON YOUR HOME SCREEN
• Widgets for what's on now and next, today's plan, your next session, the training week, body weight, a 24-hour clock, and (with WHOOP) readiness and sleep.
• A display link that shows your day on a spare monitor, TV or tablet.

WORKS WITH AI ASSISTANTS
Lift has an MCP endpoint, so AI assistants that support the Model Context Protocol can read your training and plan and make changes for you, using access you grant and can revoke at any time. Every change an assistant makes is recorded in your activity log.

ONE ACCOUNT, EVERY DEVICE
Your account lives at lift.ankithans.com. The app signs in by showing a code that you approve on the web, and changes from any device appear on the others as they happen. Sets you log without a connection are kept and sent when you are back online.

PRIVACY
No ads and no tracking. Your data is used only to run the app. You can delete individual workouts and measurements at any time, disconnect any service, or delete your account.

Lift is a training log and planner, not medical advice. WHOOP, Spotify, YouTube and Google Calendar are trademarks of their owners; Lift is not affiliated with or endorsed by them.
```

Play metadata policy check: no ranking or award claims ("best", "#1"), no emoji or ALL-CAPS in the title,
no prices or "free" in the title, no other apps' names used to rank. The section headings are in caps,
which Play allows in the description.
