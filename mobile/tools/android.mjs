// Builds the Android app with the Exact patches this app needs applied first, so a build never
// depends on someone remembering them. Each patch in patches/ is applied to the Exact checkout
// (.exact/checkout) unless it already is; one that applies neither way stops the build.
//
//   node tools/android.mjs [--prod] [exact.mjs android flags…]   e.g. --prod --no-install --release
// --prod builds against production; without it the app talks to the local stand-in (data/core.ts).
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const checkout = join(app, '.exact/checkout');
const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { stdio: 'pipe' });

for (const name of readdirSync(join(app, 'patches'))
  .filter((f) => f.endsWith('.patch'))
  .sort()) {
  const patch = join(app, 'patches', name);
  try {
    git('apply', '--reverse', '--check', patch);
    continue; // already applied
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
const env = prod ? { ...process.env, LIFT_CONVEX: PRODUCTION } : process.env;
const flags = process.argv.slice(2).filter((a) => a !== '--prod');
const r = spawnSync('bun', ['exact.mjs', 'android', ...flags], { cwd: app, stdio: 'inherit', env });
process.exit(r.status ?? 1);
