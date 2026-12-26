// Builds the Android app (before_build applies patches/): node tools/android.mjs [--prod] [--thin-lto: less memory, a larger app] [exact.mjs android flags…]
// --prod builds against production; without it the app talks to the local stand-in (data/core.ts).
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseEnv } from './memory.mjs';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const PRODUCTION = 'wss://ardent-butterfly-982.convex.cloud';
const prod = process.argv.includes('--prod');
const thin = process.argv.includes('--thin-lto');
const flags = process.argv.slice(2).filter((a) => a !== '--prod' && a !== '--thin-lto');
let env = { ...process.env, ...(prod ? { LIFT_CONVEX: PRODUCTION } : {}) };
try {
  if (flags.includes('--release') || flags.includes('--bundle')) env = releaseEnv(env, thin);
} catch (e) {
  console.error(`android: ${e.message}`);
  process.exit(1);
}
const r = spawnSync('bun', ['exact.mjs', 'android', ...flags], { cwd: app, stdio: 'inherit', env });
process.exit(r.status ?? 1);
