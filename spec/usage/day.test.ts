/// <reference types="vite/client" />
import { afterEach, expect, test, vi } from 'vitest';
import { SCREEN_BEAT_MS } from '../../src/components/screen/planAt';
import { runDay, total, type Clients } from './day';

const modules = import.meta.glob('../../convex/**/*.ts');
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const DAYS = 31;
const FREE = { mb: 1000, calls: 1_000_000 };
const SHARE = { mb: 0.25, calls: 0.2 };

const clients: Clients = {
  beatMinutes: SCREEN_BEAT_MS / 60_000,
  hostMinutes: 8,
  screen: { query: 'screenView:plan', args: () => ({ weekStart: '2026-12-02' }) },
  forgottenTab: false,
};
const measure = async (c: Clients) => {
  const day = total(await runDay(modules, c));
  if (process.env.USAGE_TABLE) console.log(`${day.mb.toFixed(2)} MB, ${day.calls} calls\n${day.table}`);
  return day;
};

test(
  'a day with the wall screen always on and a phone in use stays under a quarter of Convex’s free month',
  { timeout: 120_000 },
  async () => {
    const day = await measure(clients);
    expect(day.mb * DAYS, day.table).toBeLessThan(FREE.mb * SHARE.mb);
    expect(day.calls * DAYS, day.table).toBeLessThan(FREE.calls * SHARE.calls);
  },
);
