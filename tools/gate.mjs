// The one gate before a commit, for the whole repository: the rules (tools/check.mjs, with ESLint),
// every command's access declaration (convex/access.test.ts, rules in docs/life-os.md), formatting, the backend's tests and types, the web app's types and smoke (tools/web-smoke.json), the
// native app's build and tests against Lift's real backend in memory (mobile/server.ts), and the models
// and proofs (spec/README.md). Done means this passes.
//
//   npm run gate            everything (a few minutes); the slow steps start once every quick one has passed
//   npm run gate -- --all   everything, also after a quick step has failed: every failure in one run
//   npm run gate -- --fast  the quick steps alone: no web smoke, native app's tests, models or proofs
//
// Steps run side by side, a few at a time (6 to 7 GB of memory in all); what a step says is printed when it ends, with
// its time.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mobile = join(root, 'mobile');
const env = { ...process.env, LIFT_CONVEX: 'ws://127.0.0.1:3210' };

/** What this machine lacks to run the steps, each with its fix: found in a second, not by a step minutes later. */
function missing() {
  const lock = readFileSync(join(root, 'bun.lock'), 'utf8');
  const manifest = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const { dependencies, devDependencies } = manifest(root);
  const stale = Object.keys({ ...dependencies, ...devDependencies }).filter((name) => {
    const dir = join(root, 'node_modules', name);
    if (!existsSync(join(dir, 'package.json'))) return true;
    const locked = lock.split(`"${name}": ["${name}@`)[1]?.split('"')[0];
    return /^\d/.test(locked ?? '') && manifest(dir).version !== locked;
  });
  const absent = Object.keys(manifest(mobile).dependencies).filter(
    (name) => !existsSync(join(mobile, 'node_modules', name, 'package.json')),
  );
  const found = [];
  if (stale.length)
    found.push(`packages not as bun.lock has them (${stale.join(', ')}): bun install --frozen-lockfile`);
  if (absent.length)
    found.push(`the app lacks packages (${absent.join(', ')}): cd mobile && bun exact.mjs --help && bun install`);
  return found;
}
const lacks = missing();
if (lacks.length) {
  console.log(`gate: this machine is not ready\n${lacks.map((l) => `- ${l}`).join('\n')}`);
  process.exit(1);
}

const isFree = (port) =>
  new Promise((done) => {
    const probe = createServer().once('error', () => done(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => done(true)));
  });
/** The web smoke's port and the next one: 3220, or the first pair that nothing else holds. */
async function smokePort() {
  for (let port = 3220; port < 3320; port += 2)
    if ((await isFree(port)) && (await isFree(port + 1))) return String(port);
  throw new Error('no free pair of ports from 3220 to 3319 for the web smoke');
}

const APP_BUILD = 'app build';
// The app's build comes first: the steps that name it last wait for it.
const quick = [
  [APP_BUILD, 'bun', ['exact.mjs', 'contract', 'build', 'app.contract', '--errors-only'], mobile],
  ['web types', 'npx', ['tsc', '--noEmit', '-p', '.'], root],
  ['rules', 'node', ['tools/check.mjs'], root],
  ['backend tests', 'npx', ['vitest', 'run'], root],
  ['command access', 'npx', ['vitest', 'run', 'convex/access.test.ts'], root],
  ['format', 'npx', ['prettier', '--check', '--log-level', 'warn', '.'], root],
  ['backend types', 'npx', ['tsc', '--noEmit', '-p', 'convex'], root],
  ['app data properties', 'npx', ['vitest', 'run', '-c', 'spec/mobile/vitest.config.ts'], root, APP_BUILD],
  ['app data property types', 'npx', ['tsc', '--noEmit', '-p', 'spec/mobile'], root, APP_BUILD],
];
// Not beside the quick ones: the web smoke's server writes src/routeTree.gen.ts, which the web types read.
const slow = [
  ['web size', 'node', ['tools/web-size.mjs'], root],
  ['app tests', 'bun', ['tools/app-tests.mjs'], root],
  ['web smoke', 'node', ['tools/verify-web.mjs', 'run', 'tools/web-smoke.json', '--fresh'], root],
  ['models (TLA+)', 'node', ['tools/tla.mjs'], root],
  ['proofs (Lean)', 'node', ['tools/lean.mjs'], root],
];
const AT_ONCE = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 3)));

const children = new Map();
function run([name, cmd, args, cwd]) {
  const started = Date.now();
  // Each step leads a process group, so that stopping the gate stops what the step started too.
  const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  children.set(name, child);
  const said = [];
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => said.push(chunk));
  return new Promise((done) => {
    child.on('error', (e) => done(e.message));
    child.on('close', (code, signal) => done(code === 0 ? null : (signal ?? `exit ${code}`)));
  }).then((failure) => {
    children.delete(name);
    const took = `${((Date.now() - started) / 1000).toFixed(0)}s`;
    process.stdout.write(`\n== ${name}: ${cmd} ${args.join(' ')}\n${Buffer.concat(said)}`);
    console.log(`== ${name}: ${failure ? `FAILED (${failure})` : 'ok'}, ${took}`);
    return !failure;
  });
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.once(signal, () => {
    for (const child of children.values()) {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGTERM');
      } catch (e) {
        if (e.code !== 'ESRCH') throw e;
      }
    }
    console.log(`\ngate: stopped (${signal}) during ${[...children.keys()].join(', ')}`);
    process.exit(1);
  });

const failed = [];
async function runAll(steps) {
  const waiting = [...steps];
  const ended = new Set();
  const running = new Set();
  while (waiting.length || running.size) {
    const ready = running.size < AT_ONCE ? waiting.findIndex((step) => !step[4] || ended.has(step[4])) : -1;
    if (ready < 0) {
      if (!running.size) throw new Error(`${waiting[0][0]} waits for ${waiting[0][4]}, which is not among its steps`);
      await Promise.race(running);
      continue;
    }
    const [step] = waiting.splice(ready, 1);
    const job = run(step).then((ok) => {
      if (!ok) failed.push(step[0]);
      ended.add(step[0]);
      running.delete(job);
    });
    running.add(job);
  }
}

await runAll(quick);
const fast = process.argv.includes('--fast');
const skipped = !fast && failed.length > 0 && !process.argv.includes('--all');
if (!fast && !skipped) {
  env.VERIFY_WEB_PORT ||= await smokePort();
  await runAll(slow);
}
console.log(failed.length ? `\ngate: FAILED (${failed.join(', ')})` : '\ngate: ok');
if (skipped) console.log(`The slow steps did not run (${slow.map(([name]) => name).join(', ')}); --all runs them too.`);
process.exit(failed.length ? 1 : 0);
