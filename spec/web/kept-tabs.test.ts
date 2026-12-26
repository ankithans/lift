import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';

type Change = { person?: string; tab?: string; date?: string; online?: boolean };
type Lift = {
  show: (change: Change) => string;
  answer: () => string;
  fail: () => string;
  connect: (change: Change) => string;
  server: () => { asked: number; live: string[] };
};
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
      lib: { entry: join(root, 'spec/web/kept-tabs.page.tsx'), formats: ['iife'], name: 'page' },
    },
  });
  const [chunk] = [built].flat().flatMap((one) => ('output' in one ? one.output : []));
  script = chunk?.type === 'chunk' ? chunk.code : '';
  browser = await chromium.launch();
}, 60_000);
afterAll(() => browser.close());

async function open() {
  const page = await browser.newPage();
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({ content: script });
  const lift = <K extends keyof Lift>(what: K, change: Change = {}) =>
    page.evaluate(([w, c]) => (window as unknown as Lift)[w](c), [what, change] as const) as Promise<
      ReturnType<Lift[K]>
    >;
  expect(await lift('answer')).toBe('Ann on Monday');
  return lift;
}

test('going back to a tab draws the live answer in the first frame and asks the server nothing', async () => {
  const lift = await open();
  expect(await lift('show', { tab: 'train' })).toBe('another tab');
  expect(await lift('show', { tab: 'today' })).toBe('Ann on Monday');
  expect(await lift('server')).toEqual({ asked: 1, live: ['Monday'] });
});

test('coming back after midnight shows the new day, never the old one', async () => {
  const lift = await open();
  await lift('show', { tab: 'train' });
  expect(await lift('show', { tab: 'today', date: 'Tuesday' })).toBe('waiting');
  expect(await lift('answer')).toBe('Ann on Tuesday');
});

test('midnight on an open tab ends the old day’s subscription', async () => {
  const lift = await open();
  await lift('show', { date: 'Tuesday' });
  expect((await lift('server')).live).toEqual(['Tuesday']);
});

test('another person on the same page sees nothing of the first, whose subscriptions have ended', async () => {
  const lift = await open();
  await lift('show', { tab: 'train' });
  await lift('show', { person: 'Bob' });
  expect((await lift('server')).live).toEqual([]);
  expect(await lift('show', { tab: 'today' })).toBe('waiting');
  expect(await lift('answer')).toBe('Bob on Monday');
});

test('a question that failed while its tab was away is waited for on return, and never breaks the screen', async () => {
  const lift = await open();
  await lift('show', { tab: 'train' });
  expect(await lift('fail')).toBe('another tab');
  expect((await lift('server')).live).toEqual([]);
  expect(await lift('show', { tab: 'today' })).toBe('waiting');
  expect(await lift('answer')).toBe('Ann on Monday');
});

test('a question that fails again on return breaks the screen, as any failed question does', async () => {
  const lift = await open();
  await lift('show', { tab: 'train' });
  await lift('fail');
  await lift('show', { tab: 'today' });
  expect(await lift('fail')).toBe('');
});

test.each(['the tab was left', 'the connection was lost'])(
  'a tab opened offline waits for a new answer, so no form starts from an old one: first %s',
  async (first) => {
    const lift = await open();
    const steps = [() => lift('show', { tab: 'train' }), () => lift('connect', { online: false })];
    for (const step of first === 'the tab was left' ? steps : steps.reverse()) await step();
    expect(await lift('show', { tab: 'today' })).toBe('waiting');
    expect(await lift('connect', { online: true })).toBe('waiting');
    expect(await lift('show', { tab: 'today' })).toBe('waiting');
    expect(await lift('answer')).toBe('Ann on Monday');
  },
);
