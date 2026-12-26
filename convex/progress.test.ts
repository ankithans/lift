/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import { describe, expect, test } from 'vitest';
import schema from './schema';
import { api, internal } from './_generated/api';
import exercises from './data/exercises.json';
const modules = import.meta.glob('./**/*.ts');

describe('kinds the schema names', () => {
  test('a body metric of a kind Lift does not know is refused, not stored', async () => {
    const t = convexTest(schema, modules);
    const userId = await t.run(async (ctx) => await ctx.db.insert('users', {}));
    const me = t.withIdentity({ subject: `${userId}|session` });
    await me.mutation(api.progress.logBodyMetric, { kind: 'waist', value: 82 });
    const untyped = makeFunctionReference<'mutation'>('progress:logBodyMetric');
    await expect(me.mutation(untyped, { kind: 'wiast', value: 82 })).rejects.toThrow(/wiast/);
    const rows = await t.run(async (ctx) => await ctx.db.query('bodyMetrics').collect());
    expect(rows.map((r) => r.kind)).toEqual(['waist']);
  });

  test('every exercise in the library has a kind the schema allows', async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.seed.syncLibrary, {});
    const kinds = await t.run(async (ctx) => (await ctx.db.query('exercises').collect()).map((e) => e.kind));
    expect(kinds).toHaveLength(exercises.length);
  });
});

test('measurement percentages cannot exceed 100 or round to zero', async () => {
  const t = convexTest(schema, modules);
  const userId = await t.run(async (ctx) => await ctx.db.insert('users', {}));
  const me = t.withIdentity({ subject: `${userId}|session` });
  for (const value of [150, 0.01])
    await expect(me.mutation(api.progress.logBodyMetric, { kind: 'bodyFat', value })).rejects.toThrow(/body fat/i);
  await me.mutation(api.progress.logBodyMetric, { kind: 'bodyFat', value: 19.62 });
  expect((await me.query(api.progress.bodyMetrics, { kind: 'bodyFat' })).map((r) => r.value)).toEqual([19.6]);
});

describe('the training summary', () => {
  const DAY = 86_400_000;
  const WEEK = 7 * DAY;
  const END = Date.parse('2026-12-07T00:00:00+05:30');
  type Row = {
    startedAt: number;
    status: 'active' | 'completed' | 'discarded';
    source: 'user' | 'agent' | 'import';
    stats?: { durationSec: number; sets: number; reps: number; volumeKg: number; prs: number };
  };
  const row = (startedAt: number, more: Partial<Row> = {}): Row => ({
    startedAt,
    status: 'completed',
    source: 'user',
    stats: { durationSec: 3630, sets: 10, reps: 100, volumeKg: 1000, prs: 0 },
    ...more,
  });

  async function person(rows: Row[]) {
    const t = convexTest(schema, modules);
    const userId = await t.run(async (ctx) => {
      const [me, other] = [await ctx.db.insert('users', {}), await ctx.db.insert('users', {})];
      for (const r of rows) await ctx.db.insert('workouts', { userId: me, title: 'Push', ...r });
      await ctx.db.insert('workouts', { userId: other, title: 'Not mine', ...row(END - 400 * DAY) });
      return me;
    });
    return t.withIdentity({ subject: `${userId}|session` });
  }

  const history = [
    row(END - 1),
    row(END - 2 * DAY, { status: 'active', stats: undefined }),
    row(END - 3 * DAY, { status: 'discarded' }),
    row(END - WEEK, { source: 'agent' }),
    row(END - WEEK - 1),
    row(END - 2 * WEEK, { stats: undefined }),
    row(END - 4 * WEEK + DAY, { status: 'discarded' }),
    row(END - 5 * WEEK),
    row(END + DAY),
    row(END - 300 * DAY, { source: 'import' }),
    row(END - 200 * DAY),
    row(END - 390 * DAY, { status: 'active' }),
    row(END - 380 * DAY, { status: 'discarded' }),
  ];

  test('counts finished sessions only, of any source, and the first is the earliest by date, not by entry', async () => {
    const me = await person(history);
    const summary = await me.query(api.progress.summary, { weekEnd: END, weeks: 5 });
    const week = (ago: number, workouts: number, timed = workouts) => ({
      start: END - ago * WEEK,
      workouts,
      sets: timed * 10,
      volumeKg: timed * 1000,
      minutes: timed * 61,
    });
    expect(summary).toEqual({
      weeks: [week(5, 1), week(4, 0), week(3, 0), week(2, 2, 1), week(1, 2)],
      streakWeeks: 2,
      totalWorkouts: 8,
      firstWorkoutAt: END - 300 * DAY,
    });
    expect((await me.query(api.progress.summary, { weekEnd: END })).weeks).toHaveLength(12);
    expect((await me.query(api.progress.summary, { weekEnd: END, weeks: 99 })).weeks).toHaveLength(52);
  });

  test('a week still empty does not end the streak; with nothing finished there is no first workout', async () => {
    const quiet = await person([
      row(END - WEEK - DAY),
      row(END - 2 * WEEK - DAY),
      row(END - DAY, { status: 'active' }),
    ]);
    expect(await quiet.query(api.progress.summary, { weekEnd: END, weeks: 6 })).toMatchObject({ streakWeeks: 2 });
    const fresh = await person([row(END - DAY, { status: 'active' }), row(END - DAY, { status: 'discarded' })]);
    expect(await fresh.query(api.progress.summary, { weekEnd: END, weeks: 1 })).toEqual({
      weeks: [{ start: END - WEEK, workouts: 0, sets: 0, volumeKg: 0, minutes: 0 }],
      streakWeeks: 0,
      totalWorkouts: 0,
      firstWorkoutAt: null,
    });
  });

  test("the weeks alone are the summary's weeks, whatever is asked", async () => {
    const me = await person(history);
    for (const [weekEnd, weeks] of [
      [END, 1],
      [END, 5],
      [END, 60],
      [END, 0],
      [END - 3 * WEEK, 1],
      [END + DAY + 1, 2],
    ])
      expect(await me.query(api.progress.weeks, { weekEnd, weeks })).toEqual(
        (await me.query(api.progress.summary, { weekEnd, weeks })).weeks,
      );
  });

  test('part of a week is refused, not counted from the wrong day', async () => {
    const me = await person(history);
    for (const ask of [api.progress.summary, api.progress.weeks])
      await expect(me.query(ask, { weekEnd: END, weeks: 1.5 })).rejects.toThrow('weeks must be a whole number.');
  });
});
