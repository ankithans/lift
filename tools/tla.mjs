// Model-checks every TLA+ model in spec/tla with TLC (spec/README.md). `Name.cfg` checks
// Name.tla and must find no error; `Name_<variant>.cfg` starts with `\* expect: <Invariant>` and
// must find that invariant violated, which keeps each model's teeth. The Java runtime and TLA+'s
// tools are fetched into spec/.tools the first time.
//
//   node tools/tla.mjs            every model
//   node tools/tla.mjs Outbox     the configs whose name starts with Outbox
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { java, root, tlaJar } from './spec-tools.mjs';

const dir = join(root, 'spec/tla');
const only = process.argv[2] ?? '';
const configs = readdirSync(dir)
  .filter((f) => f.endsWith('.cfg') && f.startsWith(only))
  .sort();
const bin = java();
const jar = tlaJar();
const failed = [];

for (const cfg of configs) {
  const model = cfg.replace(/(_.*)?\.cfg$/, '');
  const expect = readFileSync(join(dir, cfg), 'utf8').match(/^\\\* expect: (\w+)$/m)?.[1] ?? null;
  const meta = mkdtempSync(join(tmpdir(), 'tlc-'));
  const started = Date.now();
  const r = spawnSync(
    bin,
    [
      '-Xmx1g',
      '-XX:+UseParallelGC',
      '-cp',
      jar,
      'tlc2.TLC',
      '-workers',
      expect ? '1' : '2',
      '-noGenerateSpecTE',
      '-metadir',
      meta,
      '-config',
      cfg,
      `${model}.tla`,
    ],
    { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  rmSync(meta, { recursive: true, force: true });
  const out = `${r.stdout}${r.stderr}`;
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const violated = out.match(/Invariant (\w+) is violated/)?.[1] ?? null;
  const states = out.match(/([\d,]+) distinct states found, 0 states left/)?.[1];
  const clean = r.status === 0 && out.includes('Model checking completed. No error has been found.');
  const ok = expect ? violated === expect : clean;
  if (ok) {
    console.log(
      expect ? `ok   ${cfg}: ${expect} violated, as expected (${secs}s)` : `ok   ${cfg}: ${states} states (${secs}s)`,
    );
  } else {
    failed.push(cfg);
    console.log(out);
    console.log(
      expect
        ? `FAIL ${cfg}: expected ${expect} violated, got ${violated ?? 'no violation'}`
        : `FAIL ${cfg}: TLC found an error (above)`,
    );
  }
}
if (!configs.length) failed.push(`no configs match "${only}"`);
console.log(failed.length ? `tla: FAILED (${failed.join(', ')})` : `tla: ok (${configs.length} configs)`);
process.exit(failed.length ? 1 : 0);
