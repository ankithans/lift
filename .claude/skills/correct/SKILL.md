---
name: correct
description: "Make a mistake agents repeat in Lift impossible: architecture first, then types, then a check in tools/check.mjs whose error names the fix, then a test, docs last. Prove each check fails on a real past mistake. Use when the person corrects an agent, or for /correct."
disable-model-invocation: true
---

# Correct

Adapted for Lift from Lauren Tan's pstack `correct` skill (github.com/cursor/plugins, MIT).

Assume every contributor is an agent that sees only the files it opened, copies the nearest
example, and takes the shortest path that compiles. Change the repo so the next one can't make
the mistake you were corrected for.

## Find the class

Read recent commits, reverts, review comments and comments that explain workarounds. Group the
mistakes into classes; a class counts once it has happened twice.

## Fix it at the highest level that works

1. **Architecture.** One owner per piece of state, one supported way per task, the old way
   deleted. Replace hand-synced lists with one source of truth.
2. **Types**, so the bad state can't be written (`enum<…>` in contracts, validators in Convex,
   unions not `string`).
3. **A check** in `tools/check.mjs` (or a rule in `eslint.config.js`) whose message names the
   file, type or function to use instead. If the pattern is already common, make it a ratchet:
   it fails only when a change adds more, and `--ratchet` lowers the floor as it falls.
4. **A behaviour test** that fails when the behaviour breaks, not when internals change.
5. **Docs last**, only for judgment calls: nothing fails when an agent skips prose.

## Prove it

Show the new check fails on the real past mistake (`git show <sha>` it would have caught, or a
fixture you add and remove), then fix every existing case in the same change when you can.
Run `npm run gate`. If knowing the rule first saves a failed run, add one line to `AGENTS.md` (root
or `mobile/`).

**Reply:** each class with its evidence, the level picked, and why a higher level didn't work.
