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
   deletion; a source's disconnect removes its tokens and says what it keeps.
6. **Empty states.** First run, nothing synced yet, a source disconnected, an error: each has words
   and a next step, never a blank panel or a zero that looks like a measurement.
7. **Native and web parity.** A feature ships in `src/` and `mobile/` together, or says in its PR
   which side follows and when.
8. **Dark and light.** Colors come from the theme tokens; screenshots of both themes go with the PR.

## Naming

"Lift" is a working name and may change. New user-facing strings that name the product go through
one constant per app (to be added with the first module that needs it, e.g. `src/lib/brand.ts` and
`mobile/data/brand.ts`), never a literal in a component, a command description or an email.

## Sensitive data

Money, email (inbox) and notes are **sensitive modules** (`SENSITIVE_MODULES`).

- **Encrypted fields.** Amounts, counterparties, message bodies, note text and source tokens are
  stored encrypted (`convex/lib/crypto.ts`); only the fields an index needs stay in the clear.
- **Read-only for agents by default.** A sensitive command declares `'read'`. Letting agents write
  needs `access('money', 'write', '<why>')`: the third argument is the opt-in; the gate fails without it.
- **Agent reads are logged.** Reading a sensitive module through MCP writes an `activity` row, like
  a write does, so the person can see what an agent looked at (built with the first sensitive module).
- **Least exposure.** Agents get summaries before raw records, never secrets (tokens, account
  numbers), and nothing sensitive goes into a notification, widget or wall screen without an opt-in.
- **No new data leaves.** No sensitive field is sent to a third party, a log line or an error message.
