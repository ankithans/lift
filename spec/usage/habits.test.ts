/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, expect, test, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { addDays } from '../../convex/calendar/render';
import schema from '../../convex/schema';
import { Meter } from './meter';

const modules = import.meta.glob('../../convex/**/*.ts');
const TODAY = '2026-12-04';
const HABITS = 5;
const HISTORY = 200;
const KB = 1000;
afterEach(() => vi.useRealTimers());

async function checkIn(streak: number) {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(`${TODAY}T10:00:00+05:30`) });
  const meter = new Meter();
  const t = convexTest(schema, meter.modules(modules) as typeof modules);
  const { userId, ids } = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {});
    const ids: Id<'habits'>[] = [];
    for (let order = 0; order < HABITS; order++)
      ids.push(
        await ctx.db.insert('habits', {
          userId,
          name: `Habit number ${order}`,
          icon: 'book',
          colorId: '9',
          order,
          schedule: { days: [0, 1, 2, 3, 4, 5, 6] },
          startDate: addDays(TODAY, -HISTORY),
        }),
      );
    for (let back = 1; back <= HISTORY; back++)
      for (const [i, habitId] of ids.entries())
        if (back !== streak + 1 || i > 0)
          await ctx.db.insert('habitCheckins', { userId, habitId, date: addDays(TODAY, -back), at: 1 });
    return { userId, ids };
  });
  const user = t.withIdentity({ subject: `${userId}|session` });
  const result = await user.mutation(api.habits.check, { habitId: ids[0] });
  const week = await user.query(api.habits.week, { today: TODAY });
  const read = (name: string) => meter.tally.get(name)!.read;
  return { streaks: [result.streak, week.streak], read: read('habits:check') + read('habits:week') };
}

test.each([0, 1, 3, 4, 5, 10, 11, 12, 25, 60, 190])(
  'a tap on a habit finds a %i-day streak, reading a few weeks around it and not months',
  async (streak) => {
    const { streaks, read } = await checkIn(streak);
    expect(streaks).toEqual([streak, streak]);
    if (process.env.USAGE_TABLE) console.log(`${streak} days: ${(read / KB).toFixed(1)} KB`);
    expect(read).toBeLessThan(35 * KB + streak * 2 * KB);
  },
);
