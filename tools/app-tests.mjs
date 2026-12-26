// The native app's tests (mobile/*.test.contract), split into parts that run side by side. `bun exact.mjs test web`
// runs its files one after another; each file starts its own backend and browser, so files do not share state.
//
//   bun tools/app-tests.mjs                 every test, in 4 parts at once (--jobs <n>)
//   bun tools/app-tests.mjs --shard 2/6     one part of 6, alone: CI runs each on a machine of its own
//   bun tools/app-tests.mjs --list 6        which files each of 6 parts runs
//
// The files are the ones Exact itself finds. Each belongs to exactly one part, whatever the number of parts, and a part
// fails unless as many tests pass as its files declare. One file alone stays `bun exact.mjs test web <file>`.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { authoredTests } from '../mobile/.exact/checkout/scripts/app.mjs';

const mobile = join(dirname(fileURLToPath(import.meta.url)), '../mobile');
const option = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);

/** The files in `n` parts of about the same time: the longest first, each to the part with the least so far. A
 * file's time is about its steps (its lines) and what starting its backend and browser costs (30 lines' worth). */
function split(n) {
  const files = authoredTests(mobile)
    .map((path) => {
      const lines = readFileSync(path, 'utf8').split('\n');
      return {
        file: relative(mobile, path),
        weight: 30 + lines.filter((l) => l.trim()).length,
        tests: lines.filter((l) => /^\s*test\s+"/.test(l)).length,
      };
    })
    .sort((a, b) => b.weight - a.weight);
  if (!files.length || !(n >= 1)) throw new Error(`${files.length} test files in ${n} parts: nothing would run`);
  const parts = Array.from({ length: n }, () => ({ files: [], weight: 0, tests: 0 }));
  for (const f of files) {
    const part = parts.reduce((a, b) => (b.weight < a.weight ? b : a));
    part.files.push(f.file);
    part.weight += f.weight;
    part.tests += f.tests;
  }
  return parts.filter((p) => p.files.length);
}

/** `n` free ports, all held until the last is found, so that no two are the same. */
async function freePorts(n) {
  const probes = await Promise.all(
    Array.from(
      { length: n },
      () =>
        new Promise((done, fail) => {
          const probe = createServer().once('error', fail);
          probe.listen(0, '127.0.0.1', () => done(probe));
        }),
    ),
  );
  return Promise.all(
    probes.map((probe) => {
      const { port } = probe.address();
      return new Promise((done) => probe.close(() => done(port)));
    }),
  );
}

/** Runs one part and answers whether every test its files declare passed. */
async function run(part, name, env) {
  const child = spawn('bun', ['exact.mjs', 'test', 'web', ...part.files], {
    cwd: mobile,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let passed = 0;
  for (const stream of [child.stdout, child.stderr])
    createInterface({ input: stream }).on('line', (line) => {
      if (stream === child.stdout) passed += Number(line.match(/^(\d+) passed, \d+ failed/)?.[1] ?? 0);
      console.log(`${name}${line}`);
    });
  const code = await new Promise((done) => child.on('error', () => done(1)).on('close', done));
  const ok = code === 0 && passed === part.tests;
  console.log(
    `${name}app tests: ${ok ? 'ok' : 'FAILED'} (${passed} of ${part.tests} passed, ${part.files.length} files)`,
  );
  return ok;
}

const [index, of] = option('--shard')?.split('/').map(Number) ?? [];
const parts = split(of ?? Number(option('--list') ?? option('--jobs') ?? 4));
if (option('--list')) {
  for (const [i, p] of parts.entries()) console.log(`${i + 1}: ${p.tests} tests, ${p.files.join(' ')}`);
} else if (of) {
  if (!parts[index - 1]) throw new Error(`--shard ${index}/${of}: there are ${parts.length} parts`);
  process.exitCode = (await run(parts[index - 1], '', {})) ? 0 : 1;
} else {
  // Every build puts Exact's patches on and writes the note editor's page: done here once, the parts find it done.
  execFileSync('node', ['tools/patches.mjs'], { cwd: mobile, stdio: 'inherit' });
  // Each part has its own backend; Exact gives each its own build, which holds that backend's address.
  const ports = await freePorts(parts.length);
  const runs = parts.map((part, i) => run(part, `[${i + 1}] `, { LIFT_CONVEX: `ws://127.0.0.1:${ports[i]}` }));
  process.exitCode = (await Promise.all(runs)).every(Boolean) ? 0 : 1;
}
