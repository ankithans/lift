// Capture the raw store screenshots of Lift's native app, rendered by Exact's web (DOM) host, against
// a fresh stand-in (mobile/server.ts) seeded with "Alex" (tools/store-demo.mjs). Writes raw/*.png.
//
//   node docs/launch/store/screenshots/shoot.mjs [--port 3240]
//
// It starts and stops its own processes: the stand-in on --port and the app's dev server
// (`bun exact.mjs web`, LIFT_CONVEX=ws://127.0.0.1:<port>) on --port + 2; it refuses ports that
// already answer. Chromium draws each screen at the device's pixels a point: iPhone 6.9" (440×956
// points at 3× → 1320×2868) and a Play phone (412×824 points → 1080×2160, 2:1); `--only ios|play`
// draws one. The browser's clock is set to the stand-in's, its zone to Alex's; only 127.0.0.1 and the exercise thumbnails' CDN are reachable
// (the sign-in page the app opens, lift.ankithans.com/pair, is blocked: /test/approve stands in).
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../../..');
const { chromium } = createRequire(join(root, 'package.json'))('playwright');

const portAt = process.argv.indexOf('--port');
const port = Number(portAt >= 0 ? process.argv[portAt + 1] : 3240);
const webPort = port + 2;
const backend = `http://127.0.0.1:${port}`;
const app = `http://127.0.0.1:${webPort}/`;
const out = join(here, 'raw');

// [viewport in points, pixels a point]. Play: a 412-point-wide Android phone, cut to 2:1.
const DEVICES = {
  ios: [{ width: 440, height: 956 }, 3],
  play: [{ width: 412, height: 824 }, 1080 / 412],
};
const only = process.argv.indexOf('--only');
const devices = Object.entries(DEVICES).filter(([name]) => only < 0 || process.argv[only + 1] === name);

// Each shot starts signed in on Today, then runs its steps. Morning: Thursday 07:20; evening: about
// 18:24, Upper A under way (Today is taken then: the gym block is on, and the day's WHOOP strain fits).
// Names sort in the order the framed set uses.
const MORNING = [
  { name: '03-train', steps: [['tap', 'tab-train']] },
  { name: '04-progress', steps: [['tap', 'tab-progress']] },
  {
    name: '04-progress-records',
    steps: [
      ['tap', 'tab-progress'],
      ['reveal', 'records'],
    ],
  },
  { name: '06-ai-access', steps: [['tap', 'avatar'], ['text', 'AI access'], ['endpoint']] },
  { name: '07-history', steps: [['tap', 'tab-history']] },
];
const EVENING = [
  {
    name: '02-workout',
    schemes: ['dark', 'light'],
    steps: [
      ['tap', 'tab-train'],
      ['tap', 'hero-resume'],
    ],
  },
  {
    name: '05-plan',
    steps: [
      ['tap', 'tab-plan'],
      ['center', 'Gym · Upper A'],
    ],
  },
  { name: '01-today', schemes: ['dark', 'light'], steps: [] },
];

const started = [];
function start(cmd, args, env) {
  const child = spawn(cmd, args, { cwd: join(root, 'mobile'), env: { ...process.env, ...env }, detached: true });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  started.push(child);
  return child;
}
function stopAll() {
  // Only the process groups this script started.
  for (const child of started) {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
}
process.on('exit', stopAll);
process.on('SIGINT', () => process.exit(130));

const answers = (url) =>
  fetch(url)
    .then((r) => r.ok)
    .catch(() => false);
async function until(what, ok, seconds) {
  for (let i = 0; i < seconds * 4; i++) {
    if (await ok()) return;
    await delay(250);
  }
  throw new Error(`${what} did not come up in ${seconds} s`);
}

function seed(stage) {
  const text = execFileSync('node', [join(root, 'tools/store-demo.mjs'), stage, '--port', String(port)], {
    encoding: 'utf8',
  });
  return JSON.parse(text.trim().split('\n').pop());
}

async function settle(page) {
  await page.waitForTimeout(1200);
  await page
    .waitForFunction(() => [...document.images].every((img) => img.complete), null, { timeout: 15000 })
    .catch(() => {});
  await page.waitForTimeout(600);
}

const visible = (page, testId) => page.locator(`[data-testid="${testId}"]:visible`).first();

async function step(page, [verb, arg]) {
  if (verb === 'tap') await visible(page, arg).click();
  else if (verb === 'text') await page.locator(`text=${arg} >> visible=true`).first().click();
  else if (verb === 'reveal') {
    // The element's bottom just above the tab bar.
    await visible(page, arg).evaluate((el) => el.scrollIntoView({ block: 'end' }));
    await page.mouse.move(150, 300);
    await page.mouse.wheel(0, 110);
  } else if (verb === 'center')
    await page
      .locator(`text="${arg}" >> visible=true`)
      .last()
      .evaluate((el) => el.scrollIntoView({ block: 'center' }));
  else if (verb === 'endpoint')
    // The stand-in's MCP endpoint, shown as the production build shows it (mobile/data/settings.ts).
    await page.evaluate((local) => {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode())
        if (n.nodeValue.includes(local)) n.nodeValue = n.nodeValue.replaceAll(local, 'https://lift.ankithans.com/mcp');
    }, `https://127.0.0.1:${port}/mcp`);
  else throw new Error(`No step ${verb}`);
  await settle(page);
}

async function shoot(browser, clock, shots) {
  for (const [device, [viewport, scale]] of devices) {
    for (const shot of shots) {
      for (const scheme of shot.schemes ?? ['dark']) {
        const context = await browser.newContext({
          viewport,
          deviceScaleFactor: scale,
          colorScheme: scheme,
          timezoneId: clock.zone,
          locale: 'en-US',
        });
        await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/]|app-static\.builtwithscience\.com\/)/, (r) => r.abort());
        const page = await context.newPage();
        page.on('popup', (p) => p.close().catch(() => {}));
        await page.clock.setFixedTime(clock.now);
        await page.goto(app);
        await visible(page, 'sign-in').click({ timeout: 300_000 });
        await page.waitForTimeout(800);
        const approved = await fetch(`${backend}/test/approve`, {
          method: 'POST',
          headers: { Authorization: 'Bearer alex' },
        });
        if (!approved.ok) throw new Error(`approve: ${await approved.text()}`);
        await visible(page, 'today-title').waitFor({ timeout: 30000 });
        await settle(page);
        for (const s of shot.steps) await step(page, s);
        const file = join(out, `${device}-${shot.name}${scheme === 'light' ? '-light' : ''}.png`);
        await page.screenshot({ path: file });
        console.log(file);
        await context.close();
      }
    }
  }
}

for (const p of [port, webPort])
  if (await answers(`http://127.0.0.1:${p}/`)) throw new Error(`Port ${p} already answers: pick --port`);
mkdirSync(out, { recursive: true });
start('bun', ['server.ts'], { PORT: String(port) });
await until('the stand-in', () => answers(`${backend}/`), 60);
start('bun', ['exact.mjs', 'web', '--port', String(webPort), '--no-interactive'], {
  LIFT_CONVEX: `ws://127.0.0.1:${port}`,
});
await until('the app', () => answers(app), 600);

const browser = await chromium.launch();
try {
  await shoot(browser, seed('morning'), MORNING);
  await shoot(browser, seed('evening'), EVENING);
} finally {
  await browser.close();
  stopAll();
}
