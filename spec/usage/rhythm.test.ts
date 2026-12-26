/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, expect, test, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import schema from '../../convex/schema';
import { Meter } from './meter';

const modules = import.meta.glob('../../convex/**/*.ts');
const MONDAY = '2026-12-07';
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
afterEach(() => vi.useRealTimers());

async function week(minimumBlocks: number, usualBlocks = 6) {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(`${MONDAY}T06:00:00Z`) });
  const meter = new Meter();
  const t = convexTest(schema, meter.modules(modules) as typeof modules);
  const userId = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {});
    const areaId = await ctx.db.insert('areas', { userId, name: 'Work', colorId: '1', order: 0 });
    const add = (variant: 'standard' | 'minimum', i: number) =>
      ctx.db.insert('rhythmBlocks', {
        userId,
        variant,
        weekdays: EVERY_DAY,
        start: 400 + i,
        end: 401 + i,
        areaId,
        title: `${variant} ${i}`,
        kind: 'block',
        fixed: false,
      });
    for (let i = 0; i < minimumBlocks; i++) await add('minimum', i);
    for (let i = 0; i < usualBlocks; i++) await add('standard', i);
    return userId;
  });
  const user = t.withIdentity({ subject: `${userId}|session` });
  const titles = async () => {
    const { days } = await user.query(api.planner.week, { start: MONDAY });
    return days.map((d) => d.blocks.map((b) => b.title));
  };
  const usual = await titles();
  const read = meter.tally.get('planner:week')!.read;
  await user.mutation(api.planner.setDayMode, { date: MONDAY, mode: 'minimum', nowMin: 0 });
  const [minimumDay] = await titles();
  const { blocks } = await user.query(api.planner.rhythm, {});
  const edited = blocks.filter((b) => b.variant === 'standard').map((b) => b.title);
  return { usual, read, minimumDay, edited };
}

test('a usual week shows the same blocks and reads none of the minimum day’s, which a minimum day still gets', async () => {
  const [without, withMinimum] = [await week(0), await week(4)];
  expect(withMinimum.usual).toEqual(without.usual);
  expect(withMinimum.usual[0]).toHaveLength(6);
  expect(withMinimum.read).toBe(without.read);
  expect(withMinimum.minimumDay).toEqual(['minimum 0', 'minimum 1', 'minimum 2', 'minimum 3']);
});

test('a very full week shows every block its editor shows, however many minimum blocks came first', async () => {
  const { usual, edited, minimumDay } = await week(4, 300);
  expect(edited).toHaveLength(300);
  expect(usual[0]).toEqual(edited);
  expect(minimumDay).toHaveLength(4);
});
