# Lift

A strength-training log and day planner: a Convex backend (`convex/`), a web app (`src/`,
TanStack Start on Cloudflare), a native app for iOS, Android and the web (`mobile/`, Expo's Exact;
its own guide is `mobile/AGENTS.md`), and an MCP endpoint so agents can use it (`convex/tools/`).

## Done

**`npm run gate` passes.** It runs every check below, the quick ones first, and stops there when one of those fails;
`npm run gate -- --all` goes on, to report every failure in one run. `npm run gate -- --fast` skips the web smoke, the
native app's tests, and the TLA+ models and Lean proofs (`spec/README.md`). A change also shows its proof: the test that
failed before and passes now, or a screenshot of the screen it changed.

- **A new worktree has nothing installed.** Run `bun install --frozen-lockfile` before anything else, never
  `npm install`. Until then the rules check calls good files "stale", and `npx` fetches the wrong tools.
- **Write no comments.** Say it in a name or a test. Only a link, or a quirk of something outside the code tagged
  `Vendor:`, `Platform:` or `Protocol:`, may stay.
- **Finish the edits, then `npm run check && npx prettier --check .`** (seconds). Start the full gate (minutes) only
  when both pass, and start it whole: its steps run by hand do not count.

## The web app: see it work

`tools/verify-web.mjs` drives `src/` in headless Chromium against Lift's real backend in memory
(`mobile/server.ts`; Vite gets `VITE_CONVEX_URL=http://127.0.0.1:<port>`), signed in as a test person
(`<name>@example.com`). Each command prints JSON; screenshots and the session log go to `.verify/`.

```sh
node tools/verify-web.mjs help                 # every command
node tools/verify-web.mjs seed program         # an onboarded test person (seed workout: a past session)
node tools/verify-web.mjs signin               # as that person: /train opened before this shows /signin
node tools/verify-web.mjs open /train          # waits until every query and request is answered
node tools/verify-web.mjs tap "Start Push"     # a data-testid, else a button, link or text by name
node tools/verify-web.mjs shot train           # .verify/train.png
node tools/verify-web.mjs console              # errors and warnings since the session started
node tools/verify-web.mjs stop                 # stops only the processes the session started
```

`--port <n>` picks the stand-in's port (Vite is n+1; default 3220). A change to a screen is done with
a screenshot of it, and with `console` empty.

A route is a file in `src/routes/` (signed in: `src/routes/_app/`) and its parts are in `src/components/<area>/`; its
`api.*` calls lead into `convex/`. Four are not named after what they show: `/` is Today and the planner
(`src/components/plan/`), `/display/$token` the partners TV, `/screen/$token` the wall display, `/pair` the native
app's sign-in. How they should behave: `docs/partners.md`, `docs/notes.md`, `docs/ux/task-flows.md` (quick add).

The signed-in shell (tab bar, redirects to `/signin` and `/welcome`) is `src/routes/_app.tsx` and
`src/components/AppShell.tsx`; the Convex client is `src/lib/convex.ts`.

## Rules live in code, not in this file

`tools/check.mjs` holds the rules a compiler does not enforce, each failing with the fix it wants;
`eslint.config.js` adds TypeScript's and React's (hooks and React Compiler) rules. A rule that old
code still breaks is a ratchet: `tools/check-baseline.json` holds its count, which may fall and
never rise (`node tools/check.mjs --ratchet` writes a lower floor; `--show <rule>` lists the lines).
When a mistake happens twice, add a check for it here, proven on the mistake, rather than a sentence.

Run by: the pre-commit hook (`.githooks/`, set by `bun install`), the Claude Code Stop hook
(`.claude/settings.json`), CI (`.github/workflows/ci.yml`), and `npm run gate`.

## Never

- Point a test, drive or build at production by accident: the native app defaults to the local
  stand-in (`mobile/server.ts`); production is `LIFT_CONVEX=wss://ardent-butterfly-982.convex.cloud`.
- Deploy, or write to production data, without the person's go-ahead.
- Disable a lint rule or raise a baseline to make a change pass.
- Kill processes by name; stop only the PIDs you started.

## Convex deployments and data

These hold whatever a skill or a guide says.

- Before `npx convex deploy`, `run`, `env`, `import` or `export`, or an MCP server that reaches production, name the
  deployment it will reach. If you can't tell, stop. **`deploy` goes to production when `CONVEX_DEPLOYMENT` names a dev
  deployment**; a `CONVEX_DEPLOY_KEY` goes where the key says.
- Production needs a new yes for each action, saying what changes. An earlier yes does not count.
- To look at production, the Convex MCP server gets `--cautiously-allow-production-pii` alone.
  `--dangerously-enable-production-deployments` can change data: only when the person asked for a change. In a read-only
  session add `--disable-tools run,envSet,envRemove`.
- Rehearse a live migration first on a copy: a preview deployment filled from a snapshot. Never import a rehearsal into
  production. Keep the production snapshot until the change is proven; restoring it loses every later write.
- An exported snapshot is private data. It never goes into Git, wherever it was saved; delete it when it is not needed.
- Secrets live in Convex's environment, never in Git, and neither they nor private data are seeded into a shared
  deployment. List names only (`npx convex env list --names-only`), never values.
- Schedule only `internal.*` functions: a public one can be called by anyone.
- `convex.json` keeps Convex's agent skills out, so `npx convex ai-files install` adds none here.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->
