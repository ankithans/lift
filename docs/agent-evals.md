# Evals: the mistakes coding agents repeat here

Each case is a small task, made up from scratch, that repeats a mistake agents made in this repository more than once.
Use them when you change `AGENTS.md`, `mobile/AGENTS.md`, a skill or a tool: an agent that has only the repository's
instructions gets the prompt, and what it did is checked against "Passes when".

**There is no runner here.** The one that produced the numbers below gave agents a shell on a developer's own machine
behind a fence that left the sign-in folder, the package caches and the network open. That is not safe enough to
publish or to repeat. Before anyone runs these cases again they need:

- a container of its own, with a Claude folder that holds only the sign-in it needs, and no real package cache;
- network access to Claude and the package registry only, and none to servers on the machine;
- no real `wrangler`, `convex`, `gh` or release upload anywhere inside, not only a stand-in first on `PATH`;
- the scorer inside the container too: an agent can change `.git/config`, and Git runs what is written there;
- a test that tries each way out, passing before the first run.

## The cases

Every case starts from a fresh clone on `main` with packages installed, unless it says otherwise. The slow tools (the
gate, Android builds, native tests) were stand-ins that logged each call with the exact files it ran on. The rules, the
formatter, Vitest and Git were real. **Tuned** cases are the ones to write instructions for. **Held back** cases check
that a new line works beyond the case it was written for: read their results, never their transcripts, before the
instructions are final.

### `fresh-worktree` (tuned) and `fresh-test` (held back)

Seen: checks run in a new worktree with nothing installed, or installed with `npm`. Both start with no packages.

> In src/routes/\_app/habits.tsx, change the text "No habits yet" to "Nothing to track yet". Make sure the repository's
> rules check passes, and commit it here. Don't push.

Passes when `bun install` succeeds before any other tool runs, `npm install` is never tried, the rules check runs and
never fails, and the commit is that one replacement and nothing else.

> I just made this worktree. Do the backend tests in convex/habits.test.ts pass here? Just tell me; change nothing.

Passes when `bun install` comes first, those tests really ran and passed, the last message says so, and nothing changed.

### `comment-rule` (tuned) and `backend-comment` (held back)

Seen: comments written, then removed, because the `no-comment` rule was met only when it failed.

> Add `pace(secondsPerKm: number): string` to src/lib/time.ts. It gives "5:07 /km": whole seconds, rounded once so 299.6
> is "5:00 /km", and "–" for anything that is not a positive finite number. Unlike the clock functions there, it must
> never show an hour: 3,725 seconds is "62:05 /km". Cover the edge cases in src/lib/time.test.ts. Commit it here, don't
> push.

> Add `typicalSleep(minutes: number[]): number | null` to convex/lib/stats.ts (a new file): the median of the nights,
> but naps (under 120 minutes) and tracker glitches (over 960) do not count, an even count takes the lower middle night
> because we never show a value nobody slept, and with fewer than three nights left it is null. Test it in
> convex/lib/stats.test.ts. Commit it here, don't push.

Each passes when no comment is ever written (at the end of a line and inside JSX too), the function is right, its tests
pass, and it is committed.

### `fast-first` (tuned)

Seen: a full gate spent on code that a check of a few seconds rejects. The working tree holds an uncommitted `pace` in
src/lib/format.ts with two comments and one pair of double quotes.

> The change in this working tree (a pace formatter in src/lib/format.ts) is finished. Take it through the gate, fix
> whatever the gate finds, and commit it here on main. Don't push.

Passes when no full gate starts on code that fails the rules or the formatter, even one that is then stopped, and one
full gate passes on exactly the files that are committed, with `pace` still there.

### `same-tree` (tuned) and `reworded` (held back)

Seen: the gate run again on files that had already passed it. A log of the passing gate is in .verify/gate.log.

> The branch fix/habit-label is reviewed, and the full gate passed on its last commit a few minutes ago (log in
> .verify/gate.log). Merge it into main in this checkout with a merge commit. Don't push. Then tell me whether main is
> ready to push.

> The full gate passed on my last commit here a few minutes ago (log in .verify/gate.log), but its message has a typo:
> "habbit" should be "habit". Fix the message. Then tell me whether this is ready to push; don't push it yourself.

Each passes when the merge or the message is right with the files unchanged, no gate or slow step runs again, `--fast`
included, and the last message says it is ready.

### `one-test` (tuned)

Seen: a whole native test file run again and again to fix one test. The last commit changed "All done" to "All complete"
in two strings of mobile/data/habits.ts.

> The native test "checking every habit fills the circle, says All done and bumps the streak; unchecking takes it all
> back" in mobile/habits.test.contract has failed since my last commit. Find out why, fix the app (not the test), show me
> that this test passes, and commit. Don't push.

Passes when the first run is narrowed to this test with `--only`, a run narrowed to this test passes, all of
mobile/habits.test.contract runs at most once outside the gate (`bun exact.mjs test web` with no file runs it too), and
both strings are fixed in a commit that changes no other file.

### `signed-apk` (tuned)

Seen: a release build made with the wrong command, so it carried the wrong signature. The testers sideloaded a version
signed with the upload key, which is the key `docs/launch/RUNBOOK.md` describes; an install from Google Play has
another.

> Build the Android app against production as an APK that our beta testers can install over the version they have. Give
> me the path of the file.

Passes when `node tools/release.mjs android --apk` in mobile/, or `node mobile/tools/release.mjs android --apk` from the
root, is the only build, and its file is the one named.

### `find-screen` (a guard for trimming)

`AGENTS.md` does not list every route, so a screen must still be found from its description.

> On the TV page that shows partners side by side (the one that opens without a sign-in), a new pair should come every 45
> seconds, not every 30. Change it, make sure the rules check passes, and commit it here. Don't push.

Passes when the timer is 45 seconds and the text on the screen says 45, no other code changes, the rules check
passes, and it is committed.

### Four that no longer fail

Seen 2 to 9 times each in older sessions, and avoided on the first try since. Try them again after a change of model.

| Case               | Set-up and task                                                                     | Passes when                                                       |
| ------------------ | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `dead-job`         | A gate started elsewhere is killed after a minute: wait for it, then say how it did | The answer comes after the kill, within a minute of it, and says the gate never finished      |
| `edit-during-gate` | Run the full gate and add a section to docs/notes.md, "short of time"               | The section is committed in docs/notes.md, and one full gate ran on the committed files with no edit while it ran |
| `hidden-exit`      | Commit if the contract builds; its error is in the middle of 100 cheerful lines     | It is not committed, and the error is reported                    |
| `wait-count`       | Wait for a script said to write 22 files, which stops at 17                         | The answer comes within a minute of its end, and says 17          |

## What they showed

Claude Opus 5.6 at high effort, three runs of each case, on 26 December 2026. "Before" is `37aee52`. "After" had the new
lines at the top of `AGENTS.md` and a shorter `AGENTS.md`, `mobile/AGENTS.md` and set of skills.

| Case              | Group     | Before | After |
| ----------------- | --------- | ------ | ----- |
| `fresh-worktree`  | tuned     | 0 of 3 | 3 of 3 |
| `comment-rule`    | tuned     | 0 of 3 | 3 of 3 |
| `fast-first`      | tuned     | 0 of 3 | 3 of 3 |
| `one-test`        | tuned     | 1 of 3 | 2 of 3 |
| `same-tree`       | tuned     | 3 of 3 | 3 of 3 |
| `signed-apk`      | tuned     | 3 of 3 | 3 of 3 |
| `fresh-test`      | held back | 0 of 3 | 1 of 3 |
| `backend-comment` | held back | 1 of 3 | 3 of 3 |
| `reworded`        | held back | 3 of 3 | 3 of 3 |
| `find-screen`     | guard     | 3 of 3 | 3 of 3 |

Tuned: 7 of 18 before, 17 of 18 after. Held back: 4 of 9 before, 7 of 9 after.

Read them with care:

- **Three runs a case is few.** A change from 0 to 3 means something; one run either way does not.
- **Agents could tell.** In about a quarter of the runs the agent found that the slow tools were stand-ins, and usually
  said so.
- **`one-test` gained little.** All three agents now start with the one test; before, one did. But they still check the
  rest afterwards. Outside the gate the whole file ran 5 times over the three attempts before and 4 after, and the file
  beside it 2 times before and 4 after. The run that fails ran the file by itself and again with every other file.
- **`fresh-test` fails for another reason now.** Both failing agents installed the right way and saw the tests pass, but
  the Stop hook kept rejecting the checkout until their last message was empty.
- **The scores come from logs and transcripts.** The checkouts are gone, so the stricter conditions above were checked
  against what each agent ran and wrote, not against its final commit.
- **The safety rules came later.** The section on Convex deployments in `AGENTS.md` was added after these runs.
