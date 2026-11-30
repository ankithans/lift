import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { ConvexClient } from 'convex/browser';
import { anyApi } from 'convex/server';

const run = promisify(execFile);
const convexUrl = process.env.LIFT_CONVEX_URL ?? '';
const link =
  process.env.LIFT_SCREEN_URL ??
  readFileSync(process.env.LIFT_SCREEN_URL_FILE ?? `${homedir()}/.config/rpi-display-default-url`, 'utf8');
const token = /\/screen\/([A-Za-z0-9_-]{20,80})/.exec(link)?.[1];
if (!convexUrl || !token) {
  console.error('screen-host: set LIFT_CONVEX_URL, and LIFT_SCREEN_URL (or its file) to the /screen/<token> link');
  process.exit(2);
}

const client = new ConvexClient(convexUrl);
const ddc = async (...args) => (await run('ddcutil', args, { timeout: 20_000 })).stdout;

// Protocol: MCCS VCP 0x10 is luminance; `--brief` prints "VCP 10 C <current> <max>".
async function readBrightness() {
  const m = /\bC (\d+) (\d+)/.exec(await ddc('getvcp', '10', '--brief'));
  return m ? Math.round((Number(m[1]) * 100) / Number(m[2])) : null;
}

let have = null;
let want = null;
let busy = false;

async function report() {
  await client.mutation(anyApi.screenView.hostReport, { token, brightness: have });
}

async function apply() {
  if (busy) return;
  busy = true;
  try {
    while (want !== null && want !== have) {
      const target = want;
      await ddc('setvcp', '10', String(target));
      have = await readBrightness();
      await report();
      if (have !== target && want === target) {
        console.error(`screen-host: asked the monitor for ${target}, it reports ${have}`);
        break;
      }
    }
  } catch (e) {
    console.error(`screen-host: brightness: ${e.message}`);
  } finally {
    busy = false;
  }
}

async function check() {
  try {
    have = await readBrightness();
    await report();
  } catch (e) {
    console.error(`screen-host: reading the monitor: ${e.message}`);
  }
}

await check();
client.onUpdate(anyApi.screenView.meta, { token }, (meta) => {
  const b = meta?.control.brightness ?? null;
  if (b === null) return;
  want = b;
  void apply();
});
setInterval(() => void (busy ? undefined : check()), 5 * 60_000);
console.log(`screen-host: following the screen's remote at ${new URL(convexUrl).host}`);
