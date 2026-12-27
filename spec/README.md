# spec: what Lift promises, checked

Tests say what one run did. These say what every run does:

- `props/`: property tests (fast-check) over pure logic: the planner's `pushRest`, kg/lb display.
- `mobile/`: the native app's data logic under vitest, run after the app build (it needs Exact's
  packages): time zones, and the set outbox when saving on the phone fails.
- `tla/`: TLA+ models of the concurrent parts, model-checked by TLC (`node tools/tla.mjs`).
- `lean/`: Lean 4 proofs about the planner's `pushRest` (`node tools/lean.mjs`).

`npm run gate` runs all of them; `--fast` skips the models and the proofs. Their tools (a Java
runtime, `tla2tools.jar` and Lean) are fetched the first time into `~/.cache/lift/spec-tools`, which
every checkout on the machine shares: no sudo, about 3 GB with Lean. A `spec/.tools/` from before can go.

## TLA+ models (`tla/`)

`Name.cfg` checks `Name.tla` and must find no error. `Name_<variant>.cfg` begins
`\* expect: <Invariant>` and must find that invariant violated: a deliberate bug (`Mutant`) that
proves the invariants can fail, or a finding. Bounds are small so each config runs in seconds.

### `Outbox.tla`: the native app's set outbox (`mobile/data/workout.ts`)

| Action      | Code                                                                                    |
| ----------- | --------------------------------------------------------------------------------------- |
| `Make`      | `send`: push the op, `saveOutbox` (issued in the same turn)                             |
| `Accept`    | `send`'s `await saveOutbox` returns: the screen's reply says it is kept                 |
| `Land`      | Exact's storage queue completes the oldest `atomicWriteFile`                            |
| `FailWrite` | a save fails and `saveOutbox` catches it (only with `WriteCanFail`)                     |
| `SendHead`  | `drain`'s loop sends `outbox[0]` (`sendOp`); `chain` keeps one loop at a time           |
| `Run`       | Lift runs `updateSet` / `completeSet` / `uncompleteSet` (they set values)               |
| `Answer`    | `drain` gets the answer: `outbox.filter(...)`, `saveOutbox`                             |
| `Saved`     | `drain`'s `await saveOutbox` after the removal returns, and the loop goes on            |
| `Drop`      | the socket ends: `explain` says `offline`, the op stays and `drain` stops (`break`)     |
| `Crash`     | the app is killed: memory, the socket and incomplete saves are gone                     |
| `Relaunch`  | `loadOutbox` reads `app:/data/workout-outbox.json` back                                 |

Invariants: `NoLoss` (an edit the screen kept is run by Lift or still in the outbox), `NewestWins`
(each set ends with the newest edit Lift ran, so a resend never lands over a later edit),
`OneInFlight`, `Ordered`. Not modelled: refusals, sets kept as not sent (`keepUnsent`), sign-out
(`forgetOutbox`) and `workoutRemoveSet`, which drop ops on purpose.

`Outbox_writefail.cfg` keeps the old finding as teeth: if a failed save were swallowed, `NoLoss` and
`NewestWins` would both break. The app now acknowledges an edit only once the outbox is on disk
and refuses it otherwise; `spec/mobile/outbox.test.ts` checks both cases.

### `Pairing.tla`: signing the native app in (`convex/pairing.ts`, `convex/auth.ts`)

| Action    | Code                                                                        |
| --------- | --------------------------------------------------------------------------- |
| `Start`   | `start` → `insert`: a random code (it may equal a live one), `createdAt`    |
| `Approve` | `approve` → `approveAs`                                                      |
| `Redeem`  | the `device` provider's `authorize` → `redeem`                              |
| `Expire`  | `expire`, scheduled `PAIRING_TTL_MS` after `insert` (it may run late)       |
| `Tick`    | time passes                                                                 |

Invariants: `OneSessionPerPairing`, `SessionIsApproved`, `NothingAfterExpiry`, `OneApprover`,
`CodePairsOne` (two live pairings that share a code are never both approved). Teeth:
`Pairing_redeemIgnoresExpiry`, `Pairing_redeemKeepsRow`, `Pairing_approveOverwrites`.

### `ScreenLink.tla`: the display screen's link (`convex/screen.ts`, `convex/core/screen.ts`)

| Action      | Code                                                                    |
| ----------- | ----------------------------------------------------------------------- |
| `MakeToken` | `createLink` / `create_screen_link` make a random token (an action)     |
| `Store`     | `store`: delete the person's links (`.take(10)`), insert the new one    |
| `Revoke`    | `revokeLink` / `revoke_screen_link`                                     |
| `View`      | an open screen's `view` / `meta` (`ownerOf`)                            |

Invariants: `OneLinkEach`, `DeadStaysDead` (a replaced or revoked token answers nothing),
`OwnPlanOnly`. Teeth: `ScreenLink_noDelete`.

## Lean proofs (`lean/`)

`Lift/PushRest.lean` is `pushRest` (`convex/planner/engine.ts`, behind `shift_day` and
`extend_block`) line for line: the stable `byStart` sort, the `moving` and `anchors` filters, the
inner `for (;;)` as `fit` and the outer loop as `step`. `Lift/Proofs.lean` proves, for every day
whose blocks do not run backwards (`start ≤ end`):

| Theorem                   | Says                                                                        |
| ------------------------- | --------------------------------------------------------------------------- |
| `kept_unchanged`          | a block that does not move (before the cutoff, fixed, done, skipped) is returned as it was |
| `nothing_lost`            | every block comes back once, kept or in the overflow                        |
| `overflow_moves`          | the overflow holds only blocks that were to move                            |
| `moved_spec`              | a moved block is its old self at a new time: from `max(from, start + delta)`, no longer than before, at least `min(30, length)`, ending by 23:30 |
| `moved_in_order`          | moved blocks keep their order                                               |
| `moved_apart`             | each moved block ends before the next starts                                |
| `moved_clear_of_anchors`  | a moved block overlaps nothing that stays                                   |
| `shift_exact`             | with no overlaps, nothing in the way and room before 23:30, every block after the cutoff moves by exactly `delta` |

The proof bounds the start by the cutoff. The `shift_day` command checks the cutoff is within
the day before calling the engine. A regression test in `convex/planner.test.ts` covers a
negative cutoff that previously put a block before midnight.

The build fails on any `sorry` or warning. `lean/agree.test.ts` runs the model (built as
`pushrest`) and the TypeScript on 5,000 generated days and requires the same answer, so the proofs
are about the code that runs: a model that sorted ties differently still proves every theorem, and
this test catches it.
