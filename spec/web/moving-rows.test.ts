import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

const root = join(import.meta.dirname, '../..');
let browser: Browser;
let script = '';

beforeAll(async () => {
  const built = await build({
    root,
    configFile: false,
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"development"' },
    build: {
      write: false,
      lib: { entry: join(root, 'spec/web/moving-rows.page.tsx'), formats: ['iife'], name: 'page' },
    },
  });
  const [chunk] = [built].flat().flatMap((one) => ('output' in one ? one.output : []));
  script = chunk?.type === 'chunk' ? chunk.code : '';
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser.close();
});

async function list(reducedMotion: 'reduce' | 'no-preference') {
  const page = await browser.newPage({ reducedMotion });
  await page.setContent('<body style="margin:0"><div id="root"></div></body>');
  await page.addScriptTag({ content: script });
  return page;
}

async function show(page: Page, rows: string[], at: number) {
  await page.getByLabel('rows').fill(rows.join(' '));
  await page.evaluate((ms) => {
    for (const move of document.getAnimations()) {
      move.pause();
      move.currentTime = ms;
    }
  }, at);
}
const seen = (page: Page, text: string) =>
  page.evaluate((name) => {
    const row = [...document.querySelectorAll('#root button')].find((el) => el.textContent === name);
    return row ? { top: row.getBoundingClientRect().top, opacity: Number(getComputedStyle(row).opacity) } : null;
  }, text);

const longest = (page: Page) =>
  page.evaluate(() =>
    Math.max(...document.getAnimations().map((move) => Number(move.effect?.getComputedTiming().duration))),
  );

describe('rows that move (the habits card)', () => {
  test('a row taken away while it still slides leaves from where it is, not from where it was going', async () => {
    const page = await list('no-preference');
    await show(page, ['b', 'c'], 60);
    const sliding = await seen(page, 'b');
    expect(sliding?.top).toBeGreaterThan(5);
    await show(page, ['c'], 0);
    const leaving = await seen(page, 'b');
    expect(leaving?.top).toBeCloseTo(sliding?.top ?? NaN, 1);
    expect(leaving?.opacity).toBe(1);
  });

  test('a row taken away while it still fades in leaves from that faintness', async () => {
    const page = await list('no-preference');
    await show(page, ['a', 'b', 'c', 'd'], 60);
    const entering = await seen(page, 'd');
    expect(entering?.opacity).toBeLessThan(0.9);
    await show(page, ['a', 'b', 'c'], 0);
    const leaving = await seen(page, 'd');
    expect(leaving?.opacity).toBeCloseTo(entering?.opacity ?? NaN, 2);
    expect(leaving?.top).toBeCloseTo(entering?.top ?? NaN, 1);
  });

  test('with reduced motion rows fade and never move', async () => {
    const page = await list('reduce');
    await show(page, ['b', 'c'], 110);
    expect(await seen(page, 'b')).toEqual({ top: 0, opacity: 1 });
    const leaving = await seen(page, 'a');
    expect(leaving?.top).toBe(0);
    expect(leaving?.opacity).toBeLessThan(1);
  });

  test('reduced motion swaps a long bounce for a short fade', async () => {
    const bouncing = await list('no-preference');
    await show(bouncing, ['a', 'b', 'c', 'd'], 0);
    expect(await longest(bouncing)).toBeGreaterThan(700);
    const still = await list('reduce');
    await show(still, ['a', 'b', 'c', 'd'], 0);
    expect(await longest(still)).toBeLessThanOrEqual(220);
  });

  test('a row that is leaving lets a tap through to the row under it', async () => {
    const page = await list('no-preference');
    await show(page, ['b', 'c'], 219);
    expect(await page.evaluate(() => document.elementFromPoint(5, 20)?.textContent)).toBe('b');
  });
});
