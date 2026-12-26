import { convexTest } from 'convex-test';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Result, Write } from '../../mobile/app.contract.d.ts';
import { tickHabit, weekOf, overlays as habitOverlays } from '../../mobile/data/habits.ts';
import { offsetAt } from '../../mobile/data/core.ts';
import { tickStep } from '../../mobile/data/plan.ts';
import { overlays as todayOverlays, shapeDay } from '../../mobile/data/today.ts';
import rateLimiter from '@convex-dev/rate-limiter/test';
import { api } from '../../convex/_generated/api';
import schema from '../../convex/schema';

const modules = import.meta.glob('../../convex/**/*.ts');
const TODAY = '2026-01-07';
const BEFORE = ['2026-01-05', '2026-01-06'];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T06:30:00Z`) });
  return () => vi.useRealTimers();
});

async function person() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const userId = await t.run((ctx) => ctx.db.insert('users', { name: 'Ann' }));
  const user = t.withIdentity({ subject: `${userId}|web` });
  await user.mutation(api.profile.ensure, {});
  return Object.assign(user, { userId, t });
}

describe('a habit tick shows exactly what Lift answers', () => {
  const EVERY = [0, 1, 2, 3, 4, 5, 6];
  const REST_TODAY = [1, 2];
  test.each([
    ['one habit', [EVERY]],
    ['two habits', [EVERY, EVERY]],
    ['one of them resting today', [EVERY, REST_TODAY, EVERY]],
    ['nothing due today', [REST_TODAY, REST_TODAY]],
    ['six habits, a segmented ring', [EVERY, EVERY, EVERY, EVERY, EVERY, EVERY]],
  ])('%s', async (_name, schedules) => {
    const user = await person();
    const ids = [];
    for (const [i, days] of schedules.entries())
      ids.push((await user.mutation(api.habits.create, { name: `Habit ${i}`, days, today: BEFORE[0] })).habitId);
    for (const date of BEFORE) for (const habitId of ids) await user.mutation(api.habits.check, { habitId, date });

    const card = async () => weekOf(await user.query(api.habits.week, { today: TODAY }));
    const order = [...ids, ids[0], ...ids.slice().reverse()];
    let shown = await card();
    const seen = new Set<number>([shown.streak]);
    for (const [i, habitId] of order.entries()) {
      const done = i < ids.length + 1;
      shown = tickHabit(shown, habitId, done);
      await user.mutation(done ? api.habits.check : api.habits.uncheck, { habitId, date: TODAY });
      expect(shown).toEqual(await card());
      seen.add(shown.streak);
    }
    expect([...seen]).toEqual(schedules.every((s) => s === REST_TODAY) ? [2] : [2, 3]);
  });

  test('a habit done by a workout, or not on the card, is left alone', async () => {
    const user = await person();
    const { habitId } = await user.mutation(api.habits.create, { name: 'Gym', link: 'workout', days: EVERY });
    await user.mutation(api.workouts.log, { workout: { title: 'Push', startedAt: Date.now(), exercises: [] } });
    const shown = weekOf(await user.query(api.habits.week, { today: TODAY }));
    expect(tickHabit(shown, habitId, false)).toBe(shown);
    expect(tickHabit(shown, 'gone', true)).toBe(shown);
  });
});

const sent = (w: Pick<Write, 'source' | 'args'> & { reply?: unknown; answered?: boolean }) =>
  ({ id: 1, mutation: 'm', answered: false, keep: () => {}, ...w }) as Write;

describe('which writes show', () => {
  test('a refused one, an answered one and one for another date do not', async () => {
    const user = await person();
    const { habitId } = await user.mutation(api.habits.create, { name: 'Read' });
    const card = weekOf(await user.query(api.habits.week, { today: TODAY }));
    const tick = { source: 'habitsToggle' as const, args: [habitId, TODAY, true] as [string, string, boolean] };
    const show = (w: Write) => habitOverlays.habitsWeek([TODAY, 1], card, [w]);
    expect(show(sent(tick)).allDone).toBe(true);
    expect(show(sent({ ...tick, reply: { ok: true, error: '', allDone: true, streak: 1 } })).allDone).toBe(true);
    expect(show(sent({ ...tick, reply: { ok: false, error: 'No', allDone: false, streak: 0 } }))).toBe(card);
    expect(show(sent({ ...tick, answered: true }))).toBe(card);
    expect(show(sent({ ...tick, args: [habitId, BEFORE[1], true] }))).toBe(card);
  });
});

describe('a step or a status on a block shows exactly what Lift answers', () => {
  async function planned() {
    const user = await person();
    await user.mutation(api.planner.setup, {});
    const { areas } = await user.query(api.planner.rhythm, {});
    const key = await user.mutation(api.planner.addBlock, {
      date: TODAY,
      areaId: areas[0]._id,
      title: 'Deep focus',
      start: 720,
      end: 780,
      todos: ['a', 'b', 'a'].map((text) => ({ text, done: false })),
    });
    const day = async () => shapeDay(await user.query(api.planner.day, { date: TODAY }));
    const { blocks } = await day();
    const { timezone } = (await user.query(api.profile.me, {}))?.profile ?? {};
    const midnight = Date.parse(`${TODAY}T00:00:00Z`) - offsetAt(timezone ?? 'UTC', Date.now()) * 60_000;
    await user.t.run(async (ctx) => {
      for (const { title, start, end } of blocks) {
        const at = { startAt: midnight + start * 60_000, endAt: midnight + end * 60_000 };
        await ctx.db.insert('calendarBusy', { userId: user.userId, date: TODAY, title: `Copy of ${title}`, ...at });
      }
    });
    expect((await day()).busy).toEqual([]);
    return { user, key, day };
  }
  const show = (day: Result<'todayDay'>, ...writes: Write[]) => todayOverlays.todayDay([TODAY, 1], day, writes);

  test.each(['done', 'planned'] as const)('%s', async (status) => {
    const { user, key, day } = await planned();
    const before = await day();
    await user.mutation(api.planner.updateBlock, { date: TODAY, key, status });
    expect(show(before, sent({ source: 'planStatus', args: [TODAY, key, status, 'Deep focus'] }))).toEqual(await day());
  });

  test('a skipped block put back on', async () => {
    const { user, key, day } = await planned();
    await user.mutation(api.planner.updateBlock, { date: TODAY, key, status: 'skipped' });
    const before = await day();
    expect(before.items.filter((x) => x.busy)).toHaveLength(1);
    await user.mutation(api.planner.updateBlock, { date: TODAY, key, status: 'planned' });
    expect(show(before, sent({ source: 'planStatus', args: [TODAY, key, 'planned', ''] }))).toEqual(await day());
  });

  test('a block of the usual week, the first time its day is bent', async () => {
    const user = await person();
    await user.mutation(api.planner.setup, {});
    const day = async () => shapeDay(await user.query(api.planner.day, { date: TODAY }));
    const before = await day();
    const key = before.blocks[0].key;
    await user.mutation(api.planner.updateBlock, { date: TODAY, key, status: 'done' });
    const shown = show(before, sent({ source: 'planStatus', args: [TODAY, key, 'done', ''] }));
    expect({ ...shown, custom: true }).toEqual(await day());
  });

  test('steps, one after another, on top of a status', async () => {
    const { user, key, day } = await planned();
    const before = await day();
    const step = (i: number, text: string, done: boolean) =>
      sent({ source: 'planTickStep', args: [TODAY, key, i, text, done] });
    const shown = show(
      before,
      step(0, 'a', true),
      step(2, 'a', true),
      step(0, 'a', false),
      sent({ source: 'planStatus', args: [TODAY, key, 'done', ''] }),
    );
    const todos = [
      { text: 'a', done: false },
      { text: 'b', done: false },
      { text: 'a', done: true },
    ];
    await user.mutation(api.planner.updateBlock, { date: TODAY, key, todos, status: 'done' });
    expect(shown).toEqual(await day());
    expect(before.blocks.find((b) => b.key === key)?.todos.some((t) => t.done)).toBe(false);
  });

  test('a write for another date, a refused one, an answered one and a changed step show nothing', async () => {
    const { key, day } = await planned();
    const before = await day();
    const args = [TODAY, key, 'done', ''] as [string, string, string, string];
    expect(show(before, sent({ source: 'planStatus', args: [BEFORE[1], key, 'done', ''] }))).toBe(before);
    expect(show(before, sent({ source: 'planStatus', args, reply: { ok: false, error: 'No' } }))).toBe(before);
    expect(show(before, sent({ source: 'planStatus', args, answered: true }))).toBe(before);
    expect(show(before, sent({ source: 'planTickStep', args: [TODAY, key, 0, 'renamed', true] }))).toEqual(before);
  });
});

test('a step is set, not flipped, and only where its words still are', () => {
  const steps = [
    { text: 'a', done: false },
    { text: 'b', done: true },
  ];
  expect(tickStep(steps, 0, 'a', true)).toEqual([{ text: 'a', done: true }, steps[1]]);
  expect(tickStep(steps, 1, 'b', true)).toEqual(steps);
  expect(tickStep(steps, 0, 'b', true)).toBeNull();
  expect(tickStep(steps, 2, 'c', true)).toBeNull();
});
