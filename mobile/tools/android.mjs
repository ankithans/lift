// Builds the Android app with the Exact patches this app needs applied first, so a build never
// depends on someone remembering them. exact.mjs first links .exact/checkout to the checkout it picks
// (EXACT= overrides it); each patch in patches/ is applied to that checkout unless it already is, and
// the build runs against the same one. A patch that applies neither way stops the build.
//
//   node tools/android.mjs [--prod] [exact.mjs android flags…]   e.g. --prod --no-install --release
// --prod builds against production; without it the app talks to the local stand-in (data/core.ts).
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const linked = spawnSync('bun', ['exact.mjs', '--help'], { cwd: app, stdio: ['ignore', 'ignore', 'inherit'] });
if (linked.status !== 0) {
  console.error('exact.mjs could not link the Exact checkout: set EXACT= to it.');
  process.exit(linked.status ?? 1);
}
const checkout = realpathSync(join(app, '.exact/checkout'));
const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { stdio: 'pipe' });

for (const name of readdirSync(join(app, 'patches'))
  .filter((f) => f.endsWith('.patch'))
  .sort()) {
  const patch = join(app, 'patches', name);
  try {
    git('apply', '--reverse', '--check', patch);
    continue;
  } catch {}
  try {
    git('apply', patch);
    console.log(`applied patches/${name} to the Exact checkout`);
  } catch (e) {
    console.error(
      `patches/${name} does not apply to the Exact checkout (${checkout}): ${String(e.stderr).trim()}\nUpdate the patch, or drop it if Exact has taken the fix.`,
    );
    process.exit(1);
  }
}

const PRODUCTION = 'wss://ardent-butterfly-982.convex.cloud';
const prod = process.argv.includes('--prod');
const env = { ...process.env, EXACT: checkout, ...(prod ? { LIFT_CONVEX: PRODUCTION } : {}) };
const flags = process.argv.slice(2).filter((a) => a !== '--prod');
const r = spawnSync('bun', ['exact.mjs', 'android', ...flags], { cwd: app, stdio: 'inherit', env });
process.exit(r.status ?? 1);
