import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import * as training from '../../convex/core/workouts';
import { runMutationCommand } from '../../convex/lib/commands';
import { DAY, HOUR, workoutFixture, type Fixture, type SetValues } from '../../convex/workouts.fixture';
import { everything, history, play, type Move } from './history';
import * as main from './main';

const T0 = Date.parse('2026-06-01T08:00:00Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

const rowsOf = (f: Fixture) => f.t.run((ctx) => ctx.db.query('exerciseStats').collect());
const asWrittenByMain = (f: Fixture) =>
  f.t.run(async (ctx) => {
    for (const row of await ctx.db.query('exerciseStats').collect())
      await ctx.db.patch(row._id, { countedBy: undefined });
  });
const trusted = async (f: Fixture) => (await rowsOf(f)).filter((r) => r.countedBy !== undefined);

async function sameAsMainAtEveryStep(moves: Move[], stepsBeforeTheDeploy: number) {
  vi.setSystemTime(T0);
  const [ours, mains] = [await workoutFixture(), await workoutFixture()];
  let seen = 0;
  for (const [i, move] of moves.entries()) {
    const at = T0 + (i + 1) * 7 * HOUR;
    await asWrittenByMain(mains);
    if (i <= stepsBeforeTheDeploy) await asWrittenByMain(ours);
    const answers = [];
    for (const f of [ours, mains]) {
      vi.setSystemTime(at);
      answers.push(await play(f, move));
    }
    expect(answers[0]).toEqual(answers[1]);
    const rows = await trusted(ours);
    seen += rows.length;
    await mains.t.run(async (ctx) => {
      for (const r of rows) await main.recomputeExerciseStats(ctx, r.userId, r.exerciseId);
    });
    expect(await everything(ours)).toEqual(await everything(mains));
  }
  await ours.t.mutation(internal.importer.rebuildStats, { email: 'me@example.com' });
  const recounted = await rowsOf(ours);
  await mains.t.run(async (ctx) => {
    for (const { userId, exerciseId } of recounted) {
      await main.rebuildPrs(ctx, userId, exerciseId);
      await main.recomputeExerciseStats(ctx, userId, exerciseId);
    }
  });
  expect(await everything(ours)).toEqual(await everything(mains));
  return seen;
}

const log = (f: Fixture, startedAt: number, exercises: { exerciseId: Id<'exercises'>; sets: SetValues[] }[]) =>
  f.user.mutation(api.workouts.log, {
    workout: { title: 'Log', startedAt, finishedAt: startedAt + HOUR, exercises },
  });
const pressed = (f: Fixture, startedAt: number, ...kg: number[]) =>
  log(f, startedAt, [{ exerciseId: f.press, sets: kg.map((weightKg) => ({ weightKg, reps: 5 })) }]);
const agent = { actor: 'agent', actorName: 'Claude' } as const;
const importOne = (f: Fixture, slug: string, set: SetValues) =>
  f.t.mutation(internal.importer.importHistory, {
    email: 'me@example.com',
    source: 'test',
    sessions: [
      {
        externalId: '1',
        title: 'Old',
        startedAt: T0 - 9 * DAY,
        finishedAt: T0 - 9 * DAY + HOUR,
        exercises: [{ slug, sets: [set] }],
      },
    ],
  });
const undoLatest = async (f: Fixture) => {
  const change = (await f.user.query(api.activity.feed, {})).items.find((i) => i.undo === 'ready')!;
  return await f.user.mutation(api.activity.undo, { id: change._id });
};
async function startWith(f: Fixture, exerciseId: Id<'exercises'>, set: SetValues) {
  const workoutId = await f.user.mutation(api.workouts.start, {});
  const workoutExerciseId = await f.user.mutation(api.workouts.addExercise, { workoutId, exerciseId, sets: 1 });
  const setId = (await f.user.query(api.workouts.active, {}))!.exercises[0].sets[0]._id;
  const { isPr } = await f.user.mutation(api.workouts.completeSet, { setId, ...set });
  return { workoutId, workoutExerciseId, setId, isPr };
}
async function rowOf(f: Fixture, exerciseId: Id<'exercises'>) {
  const row = (await rowsOf(f)).find((r) => r.exerciseId === exerciseId)!;
  await f.t.run((ctx) => main.recomputeExerciseStats(ctx, f.me, exerciseId));
  const { countedBy, ...kept } = row;
  expect(kept).toEqual((await rowsOf(f)).find((r) => r.exerciseId === exerciseId));
  await f.t.run((ctx) => ctx.db.patch(row._id, { countedBy }));
  return row;
}
const records = async (f: Fixture) => (await everything(f)).sets.filter((s) => s.isPr).map((s) => s.weightKg);

describe('exercise stats, record marks and what a set answers', () => {
  test('are main’s after every step of any history, from any deploy on', { timeout: 300_000 }, async () => {
    let seen = 0;
    await fc.assert(
      fc.asyncProperty(history, fc.integer({ min: -1, max: 6 }), async (moves, deploy) => {
        seen += await sameAsMainAtEveryStep(moves, deploy);
      }),
      { numRuns: 150 },
    );
    expect(seen).toBeGreaterThan(300);
  });

  test('a set the person moved to another exercise is recounted there once the agent’s edit is undone', async () => {
    const f = await workoutFixture();
    const { workoutId, workoutExerciseId, setId } = await startWith(f, f.press, { weightKg: 100, reps: 5 });
    await f.t.run((ctx) =>
      runMutationCommand(ctx, training.updateSet, { userId: f.me, ...agent }, { setId, weightKg: 120 }),
    );
    await f.user.mutation(api.workouts.swapExercise, { workoutExerciseId, exerciseId: f.squat });
    await f.user.mutation(api.workouts.finish, { workoutId });
    await undoLatest(f);
    for (const [i, weightKg] of [90, 105].entries())
      await log(f, T0 + (i + 1) * DAY, [{ exerciseId: f.squat, sets: [{ weightKg, reps: 5 }] }]);
    expect(await rowOf(f, f.squat)).toMatchObject({ bestWeightKg: 105, totalSets: 3 });
    expect(await records(f)).toEqual([105]);
  });

  test('a row main left stale is recounted by the first finish after the deploy', async () => {
    const f = await workoutFixture();
    await pressed(f, T0 - 8 * DAY, 100);
    const [{ _id, ...stale }] = await rowsOf(f);
    await importOne(f, 'press', { weightKg: 120, reps: 5 });
    await f.t.run((ctx) => ctx.db.replace(_id, { ...stale, countedBy: undefined }));
    await pressed(f, T0 - 3 * DAY, 90);
    await pressed(f, T0 - 2 * DAY, 105);
    expect(await rowOf(f, f.press)).toMatchObject({ bestWeightKg: 120, totalSets: 4 });
    expect(await records(f)).toEqual([]);
  });

  test('a row counted by another version is recounted, so a new version repairs what a roll back left', async () => {
    const f = await workoutFixture();
    await pressed(f, T0 - 8 * DAY, 100);
    await f.t.run(async (ctx) => {
      const [row] = await ctx.db.query('exerciseStats').collect();
      await ctx.db.patch(row._id, { bestScore: 9999, bestWeightKg: 900, countedBy: row.countedBy! - 1 });
    });
    await pressed(f, T0 - 3 * DAY, 90);
    expect(await rowOf(f, f.press)).toMatchObject({ bestWeightKg: 100, totalSets: 2 });
  });

  test('a timed set shorter than the best is no record after an older import', async () => {
    const f = await workoutFixture();
    await log(f, T0 - 8 * DAY, [{ exerciseId: f.plank, sets: [{ durationSec: 90 }] }]);
    await importOne(f, 'plank', { durationSec: 30 });
    expect(await startWith(f, f.plank, { durationSec: 45 })).toMatchObject({ isPr: false });
  });

  test('an import nobody rebuilt after is counted by the next delete, and by the next finish', async () => {
    const f = await workoutFixture();
    await pressed(f, T0 - 8 * DAY, 100);
    const newest = await pressed(f, T0 - 7 * DAY, 90);
    await importOne(f, 'press', { weightKg: 120, reps: 5 });
    await f.user.mutation(api.workouts.remove, { workoutId: newest });
    expect(await rowOf(f, f.press)).toMatchObject({ bestWeightKg: 120, totalSets: 2 });

    const g = await workoutFixture();
    await pressed(g, T0 - 8 * DAY, 100);
    await importOne(g, 'press', { weightKg: 120, reps: 5 });
    await pressed(g, T0 - 6 * DAY, 90);
    expect(await rowOf(g, g.press)).toMatchObject({ bestWeightKg: 120, totalSets: 3 });
  });

  test('an agent’s finish can still be undone after an import made its rows wait for a recount', async () => {
    const f = await workoutFixture();
    const { workoutId } = await startWith(f, f.press, { weightKg: 120, reps: 5 });
    await f.t.run((ctx) => runMutationCommand(ctx, training.finishWorkout, { userId: f.me, ...agent }, { workoutId }));
    expect(await trusted(f)).toHaveLength(1);
    await importOne(f, 'squat', { weightKg: 60, reps: 5 });
    await undoLatest(f);
    expect(await rowsOf(f)).toEqual([]);
  });

  test('a set put back into a slot that was swapped since stops counting when the slot is removed', async () => {
    const f = await workoutFixture();
    await pressed(f, T0 - 8 * DAY, 80);
    const { workoutId, workoutExerciseId, setId } = await startWith(f, f.press, { weightKg: 120, reps: 5 });
    await f.user.mutation(api.workouts.addSet, { workoutExerciseId });
    const second = (await everything(f)).sets.at(-1)!._id;
    await f.user.mutation(api.workouts.completeSet, { setId: second, weightKg: 70, reps: 5 });
    await f.t.run((ctx) => runMutationCommand(ctx, training.removeSet, { userId: f.me, ...agent }, { setId }));
    await f.user.mutation(api.workouts.swapExercise, { workoutExerciseId, exerciseId: f.squat });
    await f.user.mutation(api.workouts.finish, { workoutId });
    await undoLatest(f);
    await pressed(f, T0 + DAY, 90);
    expect(await rowOf(f, f.press)).toMatchObject({ bestWeightKg: 120, totalSets: 3 });
    await f.user.mutation(api.workouts.removeExercise, { workoutExerciseId });
    await pressed(f, T0 + 2 * DAY, 95);
    expect(await rowOf(f, f.press)).toMatchObject({ bestWeightKg: 95, totalSets: 3 });
  });

  describe('an exercise only after the 400th set of a workout, once it is trained again', () => {
    const DAY_OF_LONG = T0 - 9 * DAY;
    const afterLong = async (change: (f: Fixture, workoutId: Id<'workouts'>) => Promise<unknown>) => {
      const f = await workoutFixture();
      await pressed(f, T0 - 12 * DAY, 100);
      const sets = Array.from({ length: 400 }, () => ({ weightKg: 60, reps: 5 }));
      const workoutId = await log(f, DAY_OF_LONG, [
        { exerciseId: f.squat, sets },
        { exerciseId: f.press, sets: [{ weightKg: 130, reps: 5 }] },
      ]);
      await change(f, workoutId);
      await pressed(f, T0 - DAY, 95);
      return await rowOf(f, f.press);
    };

    test('counts it', async () => {
      expect(await afterLong(async () => null)).toMatchObject({ bestWeightKg: 130, totalSets: 3 });
    });

    test('forgets it when that workout was deleted', async () => {
      const row = await afterLong(async (f, workoutId) => {
        await pressed(f, T0 - 11 * DAY, 90);
        await f.user.mutation(api.workouts.remove, { workoutId });
      });
      expect(row).toMatchObject({ bestWeightKg: 100, totalSets: 3 });
    });

    test('has when that workout ended after it was moved', async () => {
      const f = await workoutFixture();
      const sets = Array.from({ length: 400 }, () => ({ weightKg: 60, reps: 5 }));
      const press = { exerciseId: f.press, sets: [{ weightKg: 130, reps: 5 }] };
      const workoutId = await log(f, DAY_OF_LONG, [{ exerciseId: f.squat, sets }, press]);
      const warm = { exerciseId: f.press, sets: [{ weightKg: 40, reps: 5, kind: 'warmup' as const }] };
      await log(f, T0 - 8 * DAY, [warm]);
      await f.user.mutation(api.workouts.update, { workoutId, finishedAt: DAY_OF_LONG + 2 * HOUR });
      await log(f, T0 - 7 * DAY, [warm]);
      expect(await rowOf(f, f.press)).toMatchObject({ lastDoneAt: DAY_OF_LONG + 2 * HOUR, totalSets: 1 });
    });

    const longWithAWarmUpAfter = async (f: Fixture) => {
      const sets = Array.from({ length: 400 }, () => ({ weightKg: 60, reps: 5 }));
      const press = { exerciseId: f.press, sets: [{ weightKg: 100, reps: 5 }] };
      await log(f, DAY_OF_LONG, [{ exerciseId: f.squat, sets }, press]);
      await log(f, T0 - 8 * DAY, [warm(f)]);
    };
    const warm = (f: Fixture) => ({
      exerciseId: f.press,
      sets: [{ weightKg: 40, reps: 5, kind: 'warmup' as const }],
    });
    const removeFirstSquat = async (f: Fixture) => {
      const first = (await everything(f)).sets.find((s) => s.exerciseId === f.squat)!;
      await f.user.mutation(api.workouts.removeSet, { setId: first._id });
    };

    test('shows its sets as the last ones once a set before them is removed', async () => {
      const f = await workoutFixture();
      await longWithAWarmUpAfter(f);
      await removeFirstSquat(f);
      await log(f, T0 - 7 * DAY, [warm(f)]);
      expect(await rowOf(f, f.press)).toMatchObject({ lastSets: [{ weightKg: 100, reps: 5 }], totalSets: 1 });
    });

    test('shows them too when a delete made that workout the last one again', async () => {
      const f = await workoutFixture();
      await longWithAWarmUpAfter(f);
      const newest = await pressed(f, T0 - 6 * DAY, 50);
      await f.user.mutation(api.workouts.remove, { workoutId: newest });
      await removeFirstSquat(f);
      await log(f, T0 - 5 * DAY, [warm(f)]);
      expect(await rowOf(f, f.press)).toMatchObject({ lastSets: [{ weightKg: 100, reps: 5 }], totalSets: 1 });
    });
  });

  test('a workout finished while the account is being deleted counts only what is left', async () => {
    const f = await workoutFixture();
    const squats = { exerciseId: f.squat, sets: Array.from({ length: 200 }, () => ({ weightKg: 60, reps: 5 })) };
    const press = { exerciseId: f.press, sets: [{ weightKg: 100, reps: 5 }] };
    await log(f, T0 - 9 * DAY, [press, squats]);
    await log(f, T0 - 8 * DAY, [squats]);
    expect(await f.t.mutation(internal.account.erase, { userId: f.me })).toMatchObject({ done: false });
    expect((await everything(f)).workouts).toEqual([]);
    await pressed(f, T0 - DAY, 50);
    expect(await rowOf(f, f.press)).toMatchObject({ bestWeightKg: 50, totalSets: 1 });
  });

  test('past 3,000 sets are those of the newest sets', { timeout: 60_000 }, async () => {
    const f = await workoutFixture();
    const many = (n: number) => Array.from({ length: n }, () => 100);
    await pressed(f, T0 - 30 * DAY, 300);
    for (let i = 0; i < 9; i++) await pressed(f, T0 - (20 - i) * DAY, ...many(333));
    expect(await rowOf(f, f.press)).toMatchObject({ bestWeightKg: 300, totalSets: 2998 });
    await pressed(f, T0 - 3 * DAY, ...many(1));
    await pressed(f, T0 - 2 * DAY, ...many(2));
    expect(await rowOf(f, f.press)).toMatchObject({ bestWeightKg: 300, totalSets: 3001 });
    const newest = await pressed(f, T0 - DAY, 50, 50);
    expect(await rowOf(f, f.press)).toMatchObject({ bestWeightKg: 100, totalSets: 3001 });
    await f.user.mutation(api.workouts.remove, { workoutId: newest });
    expect(await rowOf(f, f.press)).toMatchObject({ bestWeightKg: 300, totalSets: 3001 });
  });
});
