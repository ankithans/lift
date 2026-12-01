// Builds the Android app (before_build applies patches/): node tools/android.mjs [--prod] [exact.mjs android flags…]
// --prod builds against production; without it the app talks to the local stand-in (data/core.ts).
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const PRODUCTION = 'wss://ardent-butterfly-982.convex.cloud';
const prod = process.argv.includes('--prod');
const env = { ...process.env, ...(prod ? { LIFT_CONVEX: PRODUCTION } : {}) };
const flags = process.argv.slice(2).filter((a) => a !== '--prod');
const r = spawnSync('bun', ['exact.mjs', 'android', ...flags], { cwd: app, stdio: 'inherit', env });
process.exit(r.status ?? 1);
