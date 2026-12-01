// The one gate before a commit, for the whole repository: the rules (tools/check.mjs, with ESLint),
// every command's access declaration (convex/access.test.ts, rules in docs/life-os.md), formatting, the backend's tests and types, the web app's types and smoke (tools/web-smoke.json), the
// native app's build and tests against Lift's real backend in memory (mobile/server.ts), and the models
// and proofs (spec/README.md). Each step runs even when an earlier one fails, so one run reports every
// failure. Done means this passes.
//
//   npm run gate            everything (a few minutes)
//   npm run gate -- --fast  without the web smoke, the native app's tests, the models and the proofs
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mobile = join(root, 'mobile');
const env = { ...process.env, LIFT_CONVEX: 'ws://127.0.0.1:3210' };
const fast = process.argv.includes('--fast');
const steps = [
  ['rules', 'node', ['tools/check.mjs'], root],
  ['command access', 'npx', ['vitest', 'run', 'convex/access.test.ts'], root],
  ['format', 'npx', ['prettier', '--check', '--log-level', 'warn', '.'], root],
  ['backend tests', 'npx', ['vitest', 'run'], root],
  ['backend types', 'npx', ['tsc', '--noEmit', '-p', 'convex'], root],
  ['web types', 'npx', ['tsc', '--noEmit', '-p', '.'], root],
  ['app build', 'bun', ['exact.mjs', 'contract', 'build', 'app.contract', '--errors-only'], mobile],
  ['app data properties', 'npx', ['vitest', 'run', '-c', 'spec/mobile/vitest.config.ts'], root],
  ['app data property types', 'npx', ['tsc', '--noEmit', '-p', 'spec/mobile'], root],
  ...(fast
    ? []
    : [
        ['web smoke', 'node', ['tools/verify-web.mjs', 'run', 'tools/web-smoke.json', '--fresh'], root],
        ['app tests', 'bun', ['exact.mjs', 'test', 'web'], mobile],
        ['models (TLA+)', 'node', ['tools/tla.mjs'], root],
        ['proofs (Lean)', 'node', ['tools/lean.mjs'], root],
      ]),
];
const failed = [];
for (const [name, cmd, args, cwd] of steps) {
  process.stdout.write(`\n== ${name}: ${cmd} ${args.join(' ')}\n`);
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit' });
  if (r.status !== 0) failed.push(name);
}
console.log(failed.length ? `\ngate: FAILED (${failed.join(', ')})` : '\ngate: ok');
process.exit(failed.length ? 1 : 0);
