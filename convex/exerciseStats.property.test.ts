import fc from 'fast-check';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { DAY, HOUR, trainingState, workoutFixture, type Fixture } from './workouts.fixture';

afterEach(() => vi.useRealTimers());

const T0 = Date.parse('2026-06-01T08:00:00Z');
const MINUTE = 60_000;

const set = fc.record({
  kind: fc.constantFrom('working' as const, 'working' as const, 'working' as const, 'warmup' as const),
  value: fc.constantFrom(
    { weightKg: 100, reps: 5 },
    { weightKg: 120, reps: 15 },
    { weightKg: 135, reps: 10 },
    { weightKg: 60, reps: 8 },
    { reps: 12 },
    { durationSec: 90 },
    {},
  ),
});
const slot = fc.record({ exercise: fc.nat(), sets: fc.array(set, { minLength: 1, maxLength: 3 }) });
const slots = fc.array(slot, { minLength: 1, maxLength: 3 });
const pick = fc.nat();
const hours = fc.integer({ min: -30, max: 30 });
const step = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({ op: fc.constant('train' as const), slots, wait: fc.constantFrom(0, 1, 9), finish: pick }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      op: fc.constant('log' as const),
      slots,
      hoursAgo: fc.integer({ min: 0, max: 60 }),
      lasts: fc.constantFrom(-1, 0, 1, 20, 40),
    }),
  },
  { weight: 3, arbitrary: fc.record({ op: fc.constant('delete' as const), at: pick }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant('deleteNewest' as const) }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant('move' as const), at: pick, by: hours, lasts: hours }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant('edit' as const), at: pick, set }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant('removeSet' as const), at: pick }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant('untick' as const), at: pick }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant('tick' as const), at: pick }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant('swap' as const), at: pick, exercise: pick }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant('forgetBestScore' as const), exercise: pick }) },
);
type Step = typeof step extends fc.Arbitrary<infer S> ? S : never;
type Slots = Extract<Step, { op: 'log' }>['slots'];

const choose = <T>(xs: T[], i: number): T | null => (xs.length ? xs[i % xs.length] : null);

async function mine(f: Fixture) {
  return await f.t.run(async (ctx) => {
    const workouts = await ctx.db.query('workouts').collect();
    return {
      active: workouts.find((w) => w.status === 'active') ?? null,
      completed: workouts.filter((w) => w.status === 'completed').sort((a, b) => a.startedAt - b.startedAt),
      sets: await ctx.db.query('sets').collect(),
      slots: await ctx.db.query('workoutExercises').collect(),
      stats: await ctx.db.query('exerciseStats').collect(),
    };
  });
}

async function train(f: Fixture, now: { at: number }, e: Extract<Step, { op: 'train' }>) {
  const exercises = [f.press, f.squat];
  const workoutId = await f.user.mutation(api.workouts.start, {});
  for (const s of e.slots) {
    const exerciseId = exercises[s.exercise % 2];
    const weId = await f.user.mutation(api.workouts.addExercise, { workoutId, exerciseId, sets: s.sets.length });
    const added = (await mine(f)).sets.filter((x) => x.workoutExerciseId === weId);
    for (const [i, wanted] of s.sets.entries()) {
      vi.setSystemTime((now.at += e.wait * MINUTE));
      await f.user.mutation(api.workouts.updateSet, { setId: added[i]._id, kind: wanted.kind });
      await f.user.mutation(api.workouts.completeSet, { setId: added[i]._id, ...wanted.value });
    }
  }
  if (e.finish % 4) await f.user.mutation(api.workouts.finish, { workoutId });
}

const logged = (f: Fixture, wanted: Slots) =>
  wanted.map((s) => ({
    exerciseId: [f.press, f.squat][s.exercise % 2],
    sets: s.sets.map((x) => ({ kind: x.kind, ...x.value })),
  }));

async function play(f: Fixture, steps: Step[]) {
  const now = { at: T0 };
  for (const e of steps) {
    vi.setSystemTime((now.at += 7 * HOUR));
    const { active, completed, sets, slots: rows, stats } = await mine(f);
    const old = sets.filter((s) => completed.some((w) => w._id === s.workoutId));
    if (e.op === 'train') await train(f, now, e);
    else if (e.op === 'log') {
      const startedAt = now.at - e.hoursAgo * HOUR;
      await f.user.mutation(api.workouts.log, {
        workout: { title: 'Log', startedAt, finishedAt: startedAt + e.lasts * HOUR, exercises: logged(f, e.slots) },
      });
    } else if (e.op === 'delete' || e.op === 'deleteNewest') {
      const w = e.op === 'delete' ? choose(active ? [...completed, active] : completed, e.at) : completed.at(-1);
      if (w) await f.user.mutation(api.workouts.remove, { workoutId: w._id });
    } else if (e.op === 'move') {
      const w = choose(completed, e.at);
      const startedAt = (w?.startedAt ?? 0) + e.by * HOUR;
      if (w)
        await f.user.mutation(api.workouts.update, {
          workoutId: w._id,
          startedAt,
          finishedAt: startedAt + e.lasts * HOUR,
        });
    } else if (e.op === 'swap') {
      const row = choose(rows, e.at);
      const exerciseId = [f.press, f.squat][e.exercise % 2];
      if (row) await f.user.mutation(api.workouts.swapExercise, { workoutExerciseId: row._id, exerciseId });
    } else if (e.op === 'forgetBestScore') {
      const row = choose(stats, e.exercise);
      if (row) await f.t.run((ctx) => ctx.db.patch(row._id, { bestScore: undefined }));
    } else {
      const setId = choose(old, e.at)?._id;
      if (!setId) continue;
      if (e.op === 'edit') await f.user.mutation(api.workouts.updateSet, { setId, kind: e.set.kind, ...e.set.value });
      if (e.op === 'removeSet') await f.user.mutation(api.workouts.removeSet, { setId });
      if (e.op === 'untick') await f.user.mutation(api.workouts.uncompleteSet, { setId });
      if (e.op === 'tick') await f.user.mutation(api.workouts.completeSet, { setId });
    }
  }
}

const statsNow = async (f: Fixture) => (await trainingState(f.t, f.me)).stats;

async function expectSameAsFullWalk(f: Fixture) {
  const rows = await statsNow(f);
  const kept = rows.filter((r) => r.bestScore !== undefined || r.bestSetAt === undefined);
  const forgotten = new Set(rows.filter((r) => !kept.includes(r)).map((r) => r.exerciseId));
  await f.t.mutation(internal.importer.rebuildStats, { email: 'me@example.com' });
  expect(kept).toEqual((await statsNow(f)).filter((r) => !forgotten.has(r.exerciseId)));
  return kept;
}

async function history(run: (f: Fixture) => Promise<void>) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  const f = await workoutFixture();
  await run(f);
  return await expectSameAsFullWalk(f);
}

type Log = { startedAt: number; finishedAt?: number; sets: { weightKg?: number; reps?: number; kind?: 'warmup' }[] };
const log = (f: Fixture, { startedAt, finishedAt = startedAt + HOUR, sets }: Log) =>
  f.user.mutation(api.workouts.log, {
    workout: { title: 'Log', startedAt, finishedAt, exercises: [{ exerciseId: f.press, sets }] },
  });
const statsRow = (f: Fixture) => f.t.run((ctx) => ctx.db.query('exerciseStats').first());

describe('exercise stats kept up workout by workout', () => {
  test('equal a full walk of the history after any sequence of training, logging, moving, editing and deleting', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 2, maxLength: 14, size: 'large' }), async (steps) => {
        vi.setSystemTime(T0);
        const f = await workoutFixture();
        await play(f, steps);
        await expectSameAsFullWalk(f);
      }),
      { numRuns: 300 },
    );
  }, 120_000);

  test('an equal score goes to the newest workout, and in it to the set done last', async () => {
    const [row] = await history(async (f) => {
      await log(f, { startedAt: T0 - 2 * DAY, sets: [{ weightKg: 120, reps: 15 }] });
      await log(f, {
        startedAt: T0 - DAY,
        sets: [
          { weightKg: 120, reps: 15 },
          { weightKg: 135, reps: 10 },
        ],
      });
    });
    expect(row).toMatchObject({ bestWeightKg: 135, bestReps: 10, totalSets: 3 });
    expect(row.bestSetAt).toBeGreaterThan(T0 - DAY);
  });

  test('a workout started last whose sets were done before an overlapping one ended is not the last one', async () => {
    let long: Id<'workouts'> | null = null;
    const [row] = await history(async (f) => {
      long = await log(f, {
        startedAt: T0 - 20 * HOUR,
        finishedAt: T0,
        sets: [
          { weightKg: 90, reps: 5 },
          { weightKg: 90, reps: 5 },
        ],
      });
      await log(f, { startedAt: T0 - 15 * HOUR, sets: [{ weightKg: 90, reps: 5 }] });
    });
    expect(row).toMatchObject({ lastWorkoutId: long, totalSets: 3 });
  });

  test('a warm-up alone, a set with no score and a workout of no length', async () => {
    const [row] = await history(async (f) => {
      await log(f, { startedAt: T0 - 3 * DAY, sets: [{ weightKg: 100, reps: 5 }] });
      await log(f, { startedAt: T0 - 2 * DAY, sets: [{ weightKg: 200, reps: 5, kind: 'warmup' }] });
      await log(f, { startedAt: T0 - DAY, finishedAt: T0 - DAY, sets: [{}] });
      await log(f, { startedAt: T0 - HOUR, finishedAt: T0 - 2 * HOUR, sets: [{ weightKg: 80, reps: 5 }] });
    });
    expect(row).toMatchObject({ bestWeightKg: 100, totalSets: 3, lastSets: [{ weightKg: 80, reps: 5 }] });
  });

  test('a missing row is rebuilt from the whole history', async () => {
    const [row] = await history(async (f) => {
      await log(f, { startedAt: T0 - 2 * DAY, sets: [{ weightKg: 100, reps: 5 }] });
      const stale = (await statsRow(f))!;
      await f.t.run((ctx) => ctx.db.delete(stale._id));
      await log(f, { startedAt: T0 - DAY, sets: [{ weightKg: 90, reps: 5 }] });
    });
    expect(row).toMatchObject({ bestWeightKg: 100, totalSets: 2 });
  });

  test(
    'past 3,000 sets the total and the best are those of the newest sets, as before',
    { timeout: 60_000 },
    async () => {
      const [row] = await history(async (f) => {
        const big = (n: number, weightKg: number) => Array.from({ length: n }, () => ({ weightKg, reps: 5 }));
        await log(f, { startedAt: T0 - 30 * DAY, sets: big(1, 300) });
        for (let i = 0; i < 9; i++) await log(f, { startedAt: T0 - (20 - i) * DAY, sets: big(333, 100) });
        expect(await statsRow(f)).toMatchObject({ bestWeightKg: 300, totalSets: 2998 });
        await log(f, { startedAt: T0 - 2 * DAY, sets: big(3, 100) });
        expect(await statsRow(f)).toMatchObject({ bestWeightKg: 300, totalSets: 3001 });
        const newest = await log(f, { startedAt: T0 - DAY, sets: big(2, 100) });
        expect(await statsRow(f)).toMatchObject({ bestWeightKg: 100, totalSets: 3001 });
        await f.user.mutation(api.workouts.remove, { workoutId: newest });
      });
      expect(row).toMatchObject({ bestWeightKg: 300, totalSets: 3001 });
    },
  );
});
