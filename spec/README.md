# spec: what Lift promises, checked

Tests say what one run did. These say what every run does:

- `props/`: property tests (fast-check) over pure logic: the planner's `pushRest`, kg/lb display.
- `drift.test.ts`: hand-kept name lists against the code they name.
- `mobile/`: the native app's data logic under vitest, run after the app build (it needs Exact's
  packages): time zones, and the set outbox when saving on the phone fails.
- `tla/`: TLA+ models of the concurrent parts, model-checked by TLC (`node tools/tla.mjs`).

`npm run gate` runs all of them; `--fast` skips the models. The tools (a Java runtime and
`tla2tools.jar`) are fetched into `spec/.tools/`, which git ignores, the first time.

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
`OneInFlight`, `Ordered`. Not modelled: refusals, stale ops (`expire`), sign-out (`forgetOutbox`)
and `workoutRemoveSet`, which drop ops on purpose.

`Outbox_writefail.cfg` is a finding: if a save can fail, `NoLoss` and `NewestWins` both break,
because `saveOutbox` swallows the error. `mobile/outbox.test.ts` reproduces both (`test.fails`).

### `Pairing.tla`: signing the native app in (`convex/pairing.ts`, `convex/auth.ts`)

| Action    | Code                                                                        |
| --------- | --------------------------------------------------------------------------- |
| `Start`   | `start` → `insert`: a random code (it may equal a live one), `createdAt`    |
| `Approve` | `approve` / `approveForUser` → `approveAs`                                   |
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
