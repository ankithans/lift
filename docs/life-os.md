# The life OS: rules for every module

Lift is growing from training and a day planner into a personal operating system: money, notes, an
inbox, outside sources, all usable by agents through MCP. This page is the contract a module signs
before it ships. Where a rule can be checked, the gate checks it (`node tools/gate.mjs`).

## The core model

```
sources ─▶ items ─▶ modules ─▶ Daily Brief (morning) / Daily Close (night)
              every write: a command ─▶ logged to `activity`
```

- **Sources** bring data in: Google Calendar, WHOOP, Spotify today; banks, mail, files later. A source
  only syncs; it never decides anything.
- **Items** are the owned records a source or a person creates: a workout, a block, a transaction,
  a note, a message.
- **Modules** give items meaning: training, plan, health, music, screen, money, notes, inbox.
- **Today** is where modules meet: the morning Daily Brief and the nightly Daily Close read every
  module's card. A module with nothing for Today is not finished.
- **Every write is a command** (`convex/lib/commands.ts`): named, described, validated, the same
  object for the app (a Convex function) and for agents (an MCP tool). Agent writes, and any command
  marked `audit`, append a row to `activity` with who did it (`list_activity` reads it back).

## What a new module must provide

1. **Owner index on every table.** Each row carries `userId` and each table an index starting with
   it (`by_user…`); every query reads through it. No table scans, no cross-person reads.
2. **Commands with declared access.** Every command is defined with `access(module, agent)`
   (`convex/lib/access.ts`). `agent` says what an MCP agent may do: `'write'` runs it, `'read'` runs
   it only if it only reads, `'none'` keeps it for the app. The gate fails on a command without it.
3. **One MCP namespace.** The module's name is added to `MODULES`, its commands live in
   `convex/core/<module>.ts`, and their names share the module's noun (`list_transactions`,
   `add_transaction`), so agents see one coherent set.
4. **A card or feed into Today**, and its lines in the Daily Brief and Daily Close.
5. **Export and delete coverage.** Every table is in the person's export and is erased by account
   deletion; a source's disconnect removes its tokens and says what it keeps. A new table gets a line in
   `OWNED` (`convex/lib/owned.ts`, an owner index) and a seeded row in `convex/account.test.ts`, which
   fails for any table that is neither owned nor a child of an owned table.
6. **Empty states.** First run, nothing synced yet, a source disconnected, an error: each has words
   and a next step, never a blank panel or a zero that looks like a measurement.
7. **Native and web parity.** A feature ships in `src/` and `mobile/` together, or says in its PR
   which side follows and when.
8. **Dark and light.** Colors come from the theme tokens; screenshots of both themes go with the PR.

## What your AI did: activity and undo

Settings → What your AI did (web `/activity`, native `activity`) reads `activity.feed`: each row is a
sentence, the actor's name plus the command's `summarize` ("Claude moved Push A to Thursday").

- **Every agent-writable command says what it did**, in the past tense, naming things as the person
  sees them; `summarize(args, result, look)` can read what a write changed (`look.get` returns a
  document as it was before the call). `convex/activity.test.ts` fails for a command without one.
- **Undo for 24 hours.** For an agent's call, `runMutationCommand` records each document it wrote
  (`Recorder` in `convex/lib/undo.ts`) and keeps the reverse change in `activityChanges` (forgotten
  after 48 hours). `undo_activity` reverts only the fields and the keyed list items (a day's blocks)
  the agent changed, so the person's later edits elsewhere stay; it refuses, saying which change to
  undo first, when the same thing changed since, or when the person added to something the agent made.
- **Say when it can't be undone.** A command whose effect can't be put back declares
  `irreversible: '<what to do instead>'` (disconnects, revokes, syncs); actions happen outside Lift and
  are never undoable. Only tables in `UNDOABLE_TABLES` are restored, and nothing in `REDACTED_FIELDS`
  is copied into the undo log.
- **The chip.** `activity.marks` lists ids an agent created or changed in the last 30 days (documents,
  and the `touches` a command reports, like a block's key); the web's `AgentChip` and the app show
  "by Claude" on them.

## Naming

"Lift" is a working name and may change. New user-facing strings that name the product go through
one constant per app (to be added with the first module that needs it, e.g. `src/lib/brand.ts` and
`mobile/data/brand.ts`), never a literal in a component, a command description or an email.

## Sensitive data

Money, email (inbox) and notes are **sensitive modules** (`SENSITIVE_MODULES`).

- **Encrypted fields.** Amounts, counterparties, message bodies, note text and source tokens are
  stored encrypted by the vault (`convex/lib/vault.ts`, below); only the fields an index needs stay in
  the clear.
- **Read-only for agents by default.** A sensitive command declares `'read'`. Letting agents write
  needs `access('money', 'write', '<why>')`: the third argument is the opt-in; the gate fails without it.
- **Agent reads are logged.** Reading a sensitive module through MCP writes an `activity` row, like
  a write does, so the person can see what an agent looked at: the MCP endpoint runs such a query
  through `runLoggedQueryTool` (`runLoggedQuery`), and its `summarize` says what was read
  ("looked at your November statements").
- **Least exposure.** Agents get summaries before raw records, never secrets (tokens, account
  numbers), and nothing sensitive goes into a notification, widget or wall screen without an opt-in.
- **No new data leaves.** No sensitive field is sent to a third party, a log line or an error message.

## The vault

Secrets Lift keeps for a person (today: every OAuth token for WHOOP, Google Calendar, Spotify and
YouTube) are sealed field by field with AES-256-GCM (`convex/lib/vault.ts`).

- **One key per person.** Each person's data key lives in `userKeys`, wrapped (AES-GCM) by the master
  key `LIFT_VAULT_KEY`, a deployment environment variable (base64 of 32 bytes) that is never in the
  database. Deleting the `userKeys` row makes everything sealed for that person unreadable.
- **Bound to its place.** A sealed value is `enc1:<iv>:<ciphertext>`; its additional data is the
  owner and `<table>.<field>`, so a value copied to another row, field or person does not open.
- **Sealed on write, opened on hand-off.** The internal mutations that store tokens seal them
  (`sealTokens`); the internal queries and mutations that pass a connection to an action open them
  (`openTokens`). Nothing sealed or opened is returned to a client.
- **A new secret field** is added to `SECRET_FIELDS`, so the audit and the migration cover it.
- **Operating it** (`scripts/vault.mjs`, never prints a token or the key): `key` sets
  `LIFT_VAULT_KEY` once; `migrate` seals legacy plain-text tokens in place; `audit` counts token fields
  still readable and exits 1 if any are (add `--prod` for production). Before the migration runs,
  plain-text tokens still open as they are, so a deploy never breaks a connection.

## Agent tokens and scopes

An API token carries scopes, checked at the tool boundary (`convex/agent.ts`: `runQueryTool`,
`runMutationTool`, and `checkScope` for actions; `tools/list` shows only what the token may call).

- `all`: every tool an agent may run (the default, and every token made before scopes).
- `<module>:read`: the module's tools that only read. `<module>:write` or `<module>:*`: all of them.
- A command's module is its `access(module, …)`, so a new module's scopes exist the moment it ships
  (`money:read`, `inbox:read`, `notes:*`, …). Agents still never get what `access` keeps from them.

## Export and account deletion

- **Export** (`export_my_data`, Settings → Export your data): one JSON document with every owned table
  (`OWNED`), the person's rows only; OAuth tokens, token hashes and link secrets show as `[withheld]`.
- **Delete** (`delete_account`, Settings → Delete account, confirmed by typing DELETE): Lift takes the
  OAuth grants (fencing every sync), revokes them at WHOOP and Google (Calendar and YouTube), erases
  every owned row, its children and the auth rows in batches, then the person. Spotify gives apps no
  way to revoke a grant, so the result links to spotify.com/account/apps. A provider that is down does
  not block deletion; the result says which grant to remove by hand.
- Agents can do neither: both are `access('account', 'none')`.
