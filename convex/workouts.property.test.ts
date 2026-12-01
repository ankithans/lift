import fc from 'fast-check';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { DAY, HOUR, trainingState, workoutFixture, type Fixture } from './workouts.fixture';

afterEach(() => vi.useRealTimers());

const weight = fc.oneof(
  fc.integer({ min: 0, max: 800 }).map((quarters) => quarters / 4),
  fc.integer({ min: 0, max: 200_000 }).map((grams) => grams / 1000),
);
const reps = fc.integer({ min: 0, max: 20 });
const kind = fc.constantFrom('working' as const, 'working' as const, 'warmup' as const);
const values = fc.record({ weightKg: fc.option(weight, { nil: undefined }), reps });
const pick = fc.nat();

const edit = fc.oneof(
  { weight: 2, arbitrary: fc.record({ op: fc.constant('start' as const) }) },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant('addExercise' as const),
      exercise: pick,
      sets: fc.integer({ min: 1, max: 3 }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ op: fc.constant('addSet' as const), at: pick, kind }) },
  { weight: 6, arbitrary: fc.record({ op: fc.constant('complete' as const), at: pick, values }) },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant('update' as const),
      at: pick,
      values,
      kind: fc.option(kind, { nil: undefined }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ op: fc.constant('uncomplete' as const), at: pick }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant('remove' as const), at: pick }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant('finish' as const) }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant('discardActive' as const) }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant('deleteCompleted' as const), at: pick }) },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant('logPast' as const),
      exercise: pick,
      daysAgo: fc.integer({ min: 1, max: 30 }),
      weightKg: weight,
      reps: fc.integer({ min: 1, max: 20 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant('log' as const),
      exercise: pick,
      sets: fc.array(fc.record({ weightKg: weight, reps: fc.integer({ min: 1, max: 20 }), kind }), {
        minLength: 1,
        maxLength: 4,
      }),
    }),
  },
);
type Edit = typeof edit extends fc.Arbitrary<infer E> ? E : never;

const T0 = Date.parse('2026-06-01T08:00:00Z');

async function play(f: Fixture, edits: Edit[]) {
  const exercises = [f.press, f.squat];
  const choose = <T>(xs: T[], i: number) => (xs.length ? xs[i % xs.length] : null);
  const sets = () =>
    f.t.run(async (ctx) =>
      (await ctx.db.query('sets').collect()).filter((s) => s.userId === f.me).sort((a, b) => a.order - b.order),
    );
  for (const [i, e] of edits.entries()) {
    vi.setSystemTime(T0 + i * HOUR);
    const active = await f.user.query(api.workouts.active, {});
    switch (e.op) {
      case 'start':
        await f.user.mutation(api.workouts.start, {});
        break;
      case 'addExercise':
        if (active)
          await f.user.mutation(api.workouts.addExercise, {
            workoutId: active._id,
            exerciseId: choose(exercises, e.exercise)!,
            sets: e.sets,
          });
        break;
      case 'addSet': {
        const s = choose(await sets(), e.at);
        if (s && (await sets()).filter((x) => x.workoutExerciseId === s.workoutExerciseId).length < 30)
          await f.user.mutation(api.workouts.addSet, { workoutExerciseId: s.workoutExerciseId, kind: e.kind });
        break;
      }
      case 'complete': {
        const s = choose(await sets(), e.at);
        if (s) await f.user.mutation(api.workouts.completeSet, { setId: s._id, ...e.values });
        break;
      }
      case 'update': {
        const s = choose(await sets(), e.at);
        if (s) await f.user.mutation(api.workouts.updateSet, { setId: s._id, ...e.values, kind: e.kind });
        break;
      }
      case 'uncomplete': {
        const s = choose(await sets(), e.at);
        if (s) await f.user.mutation(api.workouts.uncompleteSet, { setId: s._id });
        break;
      }
      case 'remove': {
        const s = choose(await sets(), e.at);
        if (s) await f.user.mutation(api.workouts.removeSet, { setId: s._id });
        break;
      }
      case 'finish':
        if (active) await f.user.mutation(api.workouts.finish, { workoutId: active._id });
        break;
      case 'discardActive':
        if (active) await f.user.mutation(api.workouts.remove, { workoutId: active._id });
        break;
      case 'deleteCompleted': {
        const completed = await f.t.run(async (ctx) =>
          (await ctx.db.query('workouts').collect()).filter((w) => w.userId === f.me && w.status === 'completed'),
        );
        const w = choose(completed, e.at);
        if (w) await f.user.mutation(api.workouts.remove, { workoutId: w._id });
        break;
      }
      case 'logPast': {
        const startedAt = T0 - e.daysAgo * DAY;
        await f.user.mutation(api.workouts.log, {
          workout: {
            title: 'Backfilled',
            startedAt,
            finishedAt: startedAt + HOUR,
            exercises: [{ exerciseId: choose(exercises, e.exercise)!, sets: [{ weightKg: e.weightKg, reps: e.reps }] }],
          },
        });
        break;
      }
      case 'log':
        if (!active)
          await f.user.mutation(api.workouts.log, {
            workout: {
              title: 'Logged',
              startedAt: Date.now() - HOUR / 2,
              finishedAt: Date.now() - 60_000,
              exercises: [{ exerciseId: choose(exercises, e.exercise)!, sets: e.sets }],
            },
          });
        break;
    }
  }
}

async function rebuilt(f: Fixture) {
  await f.t.mutation(internal.importer.rebuildStats, { email: 'me@example.com' });
  return await trainingState(f.t, f.me);
}

describe('stats upkeep', () => {
  test('after any sequence of edits, rebuilding from scratch changes nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await fc.assert(
      fc.asyncProperty(fc.array(edit, { minLength: 10, maxLength: 60, size: 'large' }), async (edits) => {
        vi.setSystemTime(T0 - HOUR);
        const f = await workoutFixture();
        await play(f, edits);
        const kept = await trainingState(f.t, f.me);
        expect(await rebuilt(f)).toEqual(kept);
      }),
      { numRuns: 150 },
    );
  }, 120_000);
});

async function past(f: Fixture, exerciseId: Id<'exercises'>, weightKg: number, daysAgo: number) {
  const startedAt = T0 - daysAgo * DAY;
  return await f.user.mutation(api.workouts.log, {
    workout: {
      title: 'Past',
      startedAt,
      finishedAt: startedAt + HOUR,
      exercises: [{ exerciseId, sets: [{ weightKg, reps: 5 }] }],
    },
  });
}

const prFlags = async (f: Fixture) => (await trainingState(f.t, f.me)).sets.filter((s) => s.isPr);

describe('PR flags follow the history in time order', () => {
  test('logging a workout older than the history re-flags PRs in time order (the first workout is never a PR)', async () => {
    const f = await workoutFixture();
    await past(f, f.press, 100, 2);
    await past(f, f.press, 110, 1);
    expect(await prFlags(f)).toHaveLength(1);
    await past(f, f.press, 120, 3);
    expect(await prFlags(f)).toEqual([]);
  });

  test('a backfill that starts earlier but whose sets are timed later still re-flags in start order', async () => {
    const f = await workoutFixture();
    const at = T0 - 2 * DAY;
    const short = await f.user.mutation(api.workouts.log, {
      workout: {
        title: 'Short',
        startedAt: at + HOUR,
        finishedAt: at + 2 * HOUR,
        exercises: [{ exerciseId: f.press, sets: [{ weightKg: 110, reps: 5 }] }],
      },
    });
    expect(await prFlags(f)).toEqual([]);
    const long = await f.user.mutation(api.workouts.log, {
      workout: {
        title: 'Long, started first',
        startedAt: at,
        finishedAt: at + 10 * HOUR,
        exercises: [{ exerciseId: f.press, sets: [{ weightKg: 100, reps: 5 }] }],
      },
    });
    const prSetsOf = async (workoutId: typeof short) =>
      (await f.user.query(api.workouts.get, { workoutId })).exercises.flatMap((e) => e.sets).filter((x) => x.isPr);
    expect(await prSetsOf(short)).toHaveLength(1);
    expect(await prSetsOf(long)).toEqual([]);
  });

  test('deleting an earlier workout takes the PR away from the one that only beat it', async () => {
    const f = await workoutFixture();
    const first = await past(f, f.press, 100, 2);
    const second = await past(f, f.press, 110, 1);
    await f.user.mutation(api.workouts.remove, { workoutId: first });
    expect(await prFlags(f)).toEqual([]);
    expect((await f.user.query(api.workouts.get, { workoutId: second })).stats?.prs).toBe(0);
  });
});

describe('a workout has at most one PR per exercise, the one a rebuild picks', () => {
  async function completeHourlyAtSameLoad(f: Fixture, setIds: Id<'sets'>[]) {
    const results = [];
    for (const [i, setId] of setIds.entries()) {
      vi.setSystemTime(T0 + (i + 1) * HOUR);
      results.push((await f.user.mutation(api.workouts.completeSet, { setId, weightKg: 110, reps: 5 })).isPr);
    }
    return results;
  }
  const setsOfSlot = async (f: Fixture, workoutId: Id<'workouts'>, weId: Id<'workoutExercises'>) =>
    (await f.user.query(api.workouts.get, { workoutId })).exercises.find((e) => e._id === weId)!.sets;

  test('the same exercise in two slots of one workout: one PR, on the best set done first', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    const f = await workoutFixture();
    await past(f, f.press, 100, 1);
    const workoutId = await f.user.mutation(api.workouts.start, {});
    const first = await f.user.mutation(api.workouts.addExercise, { workoutId, exerciseId: f.press, sets: 1 });
    const second = await f.user.mutation(api.workouts.addExercise, { workoutId, exerciseId: f.press, sets: 1 });
    const [a] = await setsOfSlot(f, workoutId, first);
    const [b] = await setsOfSlot(f, workoutId, second);
    expect(await completeHourlyAtSameLoad(f, [b._id, a._id])).toEqual([true, false]);
    expect((await prFlags(f)).map((s) => s.id)).toEqual([b._id]);
    vi.setSystemTime(T0 + 3 * HOUR);
    await f.user.mutation(api.workouts.finish, { workoutId });
    expect((await prFlags(f)).map((s) => s.id)).toEqual([b._id]);
    expect((await f.user.query(api.workouts.get, { workoutId })).stats?.prs).toBe(1);
    const kept = await trainingState(f.t, f.me);
    expect(await rebuilt(f)).toEqual(kept);
  });

  test('a tie within one slot goes to the set done first, not the one listed first', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    const f = await workoutFixture();
    await past(f, f.press, 100, 1);
    const workoutId = await f.user.mutation(api.workouts.start, {});
    const weId = await f.user.mutation(api.workouts.addExercise, { workoutId, exerciseId: f.press, sets: 2 });
    const [top, bottom] = await setsOfSlot(f, workoutId, weId);
    expect(await completeHourlyAtSameLoad(f, [bottom._id, top._id])).toEqual([true, false]);
    vi.setSystemTime(T0 + 3 * HOUR);
    await f.user.mutation(api.workouts.finish, { workoutId });
    expect((await prFlags(f)).map((s) => s.id)).toEqual([bottom._id]);
    const kept = await trainingState(f.t, f.me);
    expect(await rebuilt(f)).toEqual(kept);
  });
});
