/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import type { OptimisticLocalStore } from 'convex/browser';
import { getFunctionName, type FunctionReference } from 'convex/server';
import { convexToJson, type Value } from 'convex/values';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { addDays } from '../../convex/calendar/render';
import schema from '../../convex/schema';
import { weekArgs } from '../../src/components/plan/weekAt';
import { tickBlock, tickHabit } from '../../src/lib/ticks';

const modules = import.meta.glob('../../convex/**/*.ts');
const TODAY = '2026-12-03';
const MONDAY = '2026-11-30';

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(`${TODAY}T10:00:00+05:30`) }));
afterEach(() => vi.useRealTimers());

function random(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return (s >> 8) % n;
  };
}

class Page {
  private readonly shown = new Map<string, { query: FunctionReference<'query'>; args: Value; value: unknown }>();
  private key = (query: FunctionReference<'query'>, args: Value) =>
    JSON.stringify([getFunctionName(query), convexToJson(args)]);
  show(query: FunctionReference<'query'>, args: Value, value: unknown) {
    this.shown.set(this.key(query, args), { query, args, value });
  }
  see = (query: FunctionReference<'query'>, args: Value) => this.shown.get(this.key(query, args))?.value;
  store = {
    getQuery: (query: FunctionReference<'query'>, args: Value) => this.see(query, args),
    setQuery: (query: FunctionReference<'query'>, args: Value, value: unknown) => this.show(query, args, value),
    getAllQueries: (query: FunctionReference<'query'>) =>
      [...this.shown.values()].filter((q) => getFunctionName(q.query) === getFunctionName(query)),
  } as unknown as OptimisticLocalStore;
}

async function person() {
  const t = convexTest(schema, modules);
  const userId = await t.run((ctx) => ctx.db.insert('users', {}));
  return { t, userId, user: t.withIdentity({ subject: `${userId}|session` }) };
}

test.each(Array.from({ length: 25 }, (_, seed) => seed))(
  'a ticked habit shows at once what Lift then answers (history %i)',
  async (seed) => {
    const pick = random(seed + 1);
    const { t, userId, user } = await person();
    const ids = await t.run(async (ctx) => {
      const ids: Id<'habits'>[] = [];
      const missed = pick(9);
      for (let order = 0; order <= pick(5); order++) {
        const id = await ctx.db.insert('habits', {
          userId,
          name: `Habit ${order}`,
          icon: 'book',
          colorId: '9',
          order,
          schedule: { days: pick(3) ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 5] },
          startDate: addDays(TODAY, -pick(12)),
          ...(pick(4) === 0 && { link: 'workout' as const }),
        });
        ids.push(id);
        for (let back = 1; back < 12; back++)
          if (back !== missed)
            await ctx.db.insert('habitCheckins', { userId, habitId: id, date: addDays(TODAY, -back), at: 1 });
      }
      if (pick(3) === 0)
        await ctx.db.insert('workouts', {
          userId,
          title: 'Push',
          status: 'completed',
          source: 'user',
          startedAt: Date.now(),
          finishedAt: Date.now(),
        });
      return ids;
    });
    const page = new Page();
    const args = { today: TODAY };
    page.show(api.habits.week, args, await user.query(api.habits.week, args));
    for (let i = 0; i < 12; i++) {
      const habitId = ids[pick(ids.length)];
      const ticked = pick(3) > 0;
      tickHabit(TODAY, ticked)(page.store, { habitId, date: TODAY });
      const save = user.mutation(ticked ? api.habits.check : api.habits.uncheck, { habitId, date: TODAY });
      await save.catch((e: unknown) => expect(String(e)).toContain('A workout is logged today'));
      expect(page.see(api.habits.week, args)).toEqual(await user.query(api.habits.week, args));
    }
  },
);

test('a tick for another day than the one on screen changes nothing', async () => {
  const { user } = await person();
  await user.mutation(api.habits.create, { name: 'Read', icon: 'book-open', today: TODAY });
  const page = new Page();
  const week = await user.query(api.habits.week, { today: TODAY });
  page.show(api.habits.week, { today: TODAY }, week);
  tickHabit(TODAY, true)(page.store, { habitId: week.habits[0]._id, date: addDays(TODAY, -1) });
  expect(page.see(api.habits.week, { today: TODAY })).toBe(week);
});

test('a block marked done, skipped or back on shows at once what Lift then answers, on the day and in the week', async () => {
  const { user } = await person();
  await user.mutation(api.planner.setup, {});
  const { areas } = await user.query(api.planner.rhythm, {});
  const key = await user.mutation(api.planner.addBlock, {
    date: TODAY,
    areaId: areas[0]._id,
    title: 'Deep work',
    start: 5,
    end: 65,
  });
  const page = new Page();
  const day = { date: TODAY };
  const week = weekArgs(MONDAY, TODAY);
  page.show(api.planner.day, day, await user.query(api.planner.day, day));
  page.show(api.planner.week, week, await user.query(api.planner.week, week));
  for (const status of ['done', 'planned', 'skipped'] as const) {
    const args = { date: TODAY, key, status };
    tickBlock(page.store, args);
    await user.mutation(api.planner.updateBlock, args);
    const { nowKey: _now, nextKey: _next, ...answered } = await user.query(api.planner.day, day);
    expect(page.see(api.planner.day, day)).toMatchObject(answered);
    const { days } = page.see(api.planner.week, week) as { days: unknown };
    expect(days).toEqual((await user.query(api.planner.week, week)).days);
  }
});
