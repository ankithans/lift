// Frame the raw captures (raw/*.png, from shoot.mjs) into store-ready screenshots, and draw the
// Play feature graphic. Each is an HTML page drawn by Chromium at its exact size, then flattened to
// an opaque PNG by ImageMagick (`magick`; App Store screenshots may not have alpha).
//
//   node docs/launch/store/screenshots/compose.mjs
//
// Writes ios-6.9/*.png (1320×2868), play-phone/*.png (1080×1920) and play-feature-graphic.png
// (1024×500). Captions say only what their screen shows.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../../..');
const { chromium } = createRequire(join(root, 'package.json'))('playwright');

// [raw capture, caption, output name]. The first six are the set, in store order; the rest, light.
const SET = [
  ['01-today', 'Plan the day around training', '01-today'],
  ['02-workout', 'Log every set. Rest is timed.', '02-workout'],
  ['03-train', 'Train with your recovery in view', '03-train'],
  ['04-progress-records', 'See every record', '04-records'],
  ['05-plan', 'Your whole day, in time blocks', '05-plan'],
  ['06-ai-access', 'Works with Claude and ChatGPT', '06-ai-access'],
  ['01-today-light', 'Plan the day around training', '07-today-light'],
  ['02-workout-light', 'Log every set. Rest is timed.', '08-workout-light'],
];

const FRAMES = {
  ios: { dir: 'ios-6.9', width: 1320, height: 2868, top: 140, caption: 92, shot: 1060, radius: 64 },
  play: { dir: 'play-phone', width: 1080, height: 1920, top: 90, caption: 64, shot: 700, radius: 42 },
};

const dataUrl = (file, type) => `data:${type};base64,${readFileSync(file).toString('base64')}`;
const font = dataUrl(join(root, 'mobile/assets/fonts/InterVariable.ttf'), 'font/ttf');
const LOGO = `<svg viewBox="0 0 32 32" fill="none"><rect width="32" height="32" rx="9" fill="#B8F4D0"/><rect x="7.5" y="17" width="4" height="8" rx="2" fill="#07110B"/><rect x="14" y="12" width="4" height="13" rx="2" fill="#07110B"/><rect x="20.5" y="7" width="4" height="18" rx="2" fill="#07110B"/></svg>`;

const base = (width, height, body, light = false) => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: Inter; src: url(${font}); font-weight: 100 900; }
* { margin: 0; box-sizing: border-box; }
html, body { width: ${width}px; height: ${height}px; overflow: hidden; }
body { font-family: Inter, sans-serif; -webkit-font-smoothing: antialiased; position: relative;
  color: ${light ? '#0c0f0d' : '#f4f6f5'};
  background:
    radial-gradient(ellipse 80% 38% at 50% 4%, ${light ? 'rgba(184,244,208,.75)' : 'rgba(184,244,208,.16)'}, transparent 70%),
    linear-gradient(180deg, ${light ? '#f6f7f5, #e9ece8' : '#101010, #000'}); }
</style></head><body>${body}</body></html>`;

function framed(f, raw, caption, light) {
  const shotHeight = Math.round(f.shot * (raw.height / raw.width));
  const shotTop = f.height - shotHeight - Math.round((f.width - f.shot) / 2);
  return base(
    f.width,
    f.height,
    `<h1 style="position:absolute;left:${f.width * 0.08}px;right:${f.width * 0.08}px;top:${f.top}px;bottom:${f.height - shotTop + 40}px;
        display:flex;align-items:center;justify-content:center;text-align:center;
        font-size:${f.caption}px;font-weight:680;letter-spacing:-0.025em;line-height:1.08;text-wrap:balance">${caption}</h1>
     <img src="${raw.src}" style="position:absolute;left:${(f.width - f.shot) / 2}px;top:${shotTop}px;width:${f.shot}px;height:${shotHeight}px;
        border-radius:${f.radius}px;outline:${light ? '2px solid rgba(0,0,0,.10)' : '2px solid rgba(255,255,255,.12)'};outline-offset:0;
        box-shadow:0 ${f.radius / 2}px ${f.radius * 2}px ${light ? 'rgba(0,0,0,.18)' : 'rgba(0,0,0,.7)'}">`,
    light,
  );
}

function featureGraphic(raw) {
  return base(
    1024,
    500,
    `<div style="position:absolute;left:72px;top:0;bottom:0;width:470px;display:flex;flex-direction:column;justify-content:center;gap:22px">
       <div style="display:flex;align-items:center;gap:22px">
         <div style="width:84px;height:84px">${LOGO}</div>
         <div style="font-size:84px;font-weight:760;letter-spacing:-0.04em">Lift</div>
       </div>
       <div style="font-size:33px;font-weight:560;line-height:1.22;letter-spacing:-0.015em;color:#c9cfcc;text-wrap:balance">Your training and your day, in one quiet app.</div>
     </div>
     <div style="position:absolute;left:612px;top:52px;width:340px;height:520px;border-radius:34px;overflow:hidden;
        outline:2px solid rgba(255,255,255,.12);box-shadow:0 20px 70px rgba(0,0,0,.8)">
       <img src="${raw.src}" style="width:340px;display:block">
     </div>`,
  );
}

const browser = await chromium.launch();
async function render(html, width, height, file) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const tmp = `${file}.tmp.png`;
  await page.screenshot({ path: tmp });
  await page.close();
  execFileSync('magick', [tmp, '-background', 'black', '-alpha', 'remove', '-alpha', 'off', `PNG24:${file}`]);
  rmSync(tmp);
  console.log(file);
}

try {
  for (const [device, f] of Object.entries(FRAMES)) {
    const dir = join(here, f.dir);
    mkdirSync(dir, { recursive: true });
    for (const [name, caption, outName] of SET) {
      const file = join(here, 'raw', `${device}-${name}.png`);
      const [width, height] = execFileSync('magick', ['identify', '-format', '%w %h', file], { encoding: 'utf8' })
        .split(' ')
        .map(Number);
      const raw = { src: dataUrl(file, 'image/png'), width, height };
      await render(framed(f, raw, caption, name.endsWith('-light')), f.width, f.height, join(dir, `${outName}.png`));
    }
  }
  const today = { src: dataUrl(join(here, 'raw/ios-01-today.png'), 'image/png') };
  await render(featureGraphic(today), 1024, 500, join(here, 'play-feature-graphic.png'));
} finally {
  await browser.close();
}
