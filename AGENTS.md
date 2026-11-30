# Lift

A strength-training log and day planner: a Convex backend (`convex/`), a web app (`src/`,
TanStack Start on Cloudflare), a native app for iOS, Android and the web (`mobile/`, Expo's Exact;
its own guide is `mobile/AGENTS.md`), and an MCP endpoint so agents can use it (`convex/tools/`).

## Done

**`npm run gate` passes.** It runs every check below and reports every failure in one run.
`npm run gate -- --fast` skips the native app's tests and the TLA+ models and Lean proofs
(`spec/README.md`). A change also shows its proof: the test that failed before and passes now, or a screenshot of the
screen it changed.

## Rules live in code, not in this file

`tools/check.mjs` holds the rules a compiler does not enforce, each failing with the fix it wants;
`eslint.config.js` adds TypeScript's and React's (hooks and React Compiler) rules. A rule that old
code still breaks is a ratchet: `tools/check-baseline.json` holds its count, which may fall and
never rise (`node tools/check.mjs --ratchet` writes a lower floor; `--show <rule>` lists the lines).
When a mistake happens twice, add a check for it here, proven on the mistake, rather than a sentence.

Run by: the pre-commit hook (`.githooks/`, set by `npm install`), the Claude Code Stop hook
(`.claude/settings.json`), CI (`.github/workflows/ci.yml`), and `npm run gate`.

## Never

- Point a test, drive or build at production by accident: the native app defaults to the local
  stand-in (`mobile/server.ts`); production is `LIFT_CONVEX=wss://ardent-butterfly-982.convex.cloud`.
- Deploy, or write to production data, without the person's go-ahead.
- Disable a lint rule or raise a baseline to make a change pass.
- Kill processes by name; stop only the PIDs you started.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->
