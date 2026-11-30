// The one gate before a commit: the rules (tools/check.mjs), the build (Contract and TypeScript),
// the app's tests against Lift's real backend in memory (server.ts), and the backend's own tests
// and types. Each step runs even when an earlier one fails, so one run reports every failure.
//
//   node tools/gate.mjs            everything (about two minutes)
//   node tools/gate.mjs --fast     skip the app's tests
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(app, '..');
const env = { ...process.env, LIFT_CONVEX: 'ws://127.0.0.1:3210' };
const steps = [
  ['rules', 'node', ['tools/check.mjs'], app],
  ['build', 'bun', ['exact.mjs', 'contract', 'build', 'app.contract', '--errors-only'], app],
  ...(process.argv.includes('--fast') ? [] : [['app tests', 'bun', ['exact.mjs', 'test', 'web'], app]]),
  ['backend tests', 'npx', ['vitest', 'run'], root],
  ['backend types', 'npx', ['tsc', '--noEmit', '-p', 'convex'], root],
  ['web types', 'npx', ['tsc', '--noEmit', '-p', '.'], root],
];
const failed = [];
for (const [name, cmd, args, cwd] of steps) {
  process.stdout.write(`\n== ${name}: ${cmd} ${args.join(' ')}\n`);
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit' });
  if (r.status !== 0) failed.push(name);
}
console.log(failed.length ? `\ngate: FAILED (${failed.join(', ')})` : '\ngate: ok');
process.exit(failed.length ? 1 : 0);
