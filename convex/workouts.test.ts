import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { TOOL_BY_NAME } from './tools/registry';
import { DAY, HOUR, workoutFixture, type Fixture, type SetValues } from './workouts.fixture';

type User = Fixture['user'];

async function startWith(user: User, exerciseId: Id<'exercises'>, n: number) {
  const workoutId = await user.mutation(api.workouts.start, {});
  const weId = await user.mutation(api.workouts.addExercise, { workoutId, exerciseId, sets: n });
  const active = (await user.query(api.workouts.active, {}))!;
  const sets = active.exercises.find((e) => e._id === weId)!.sets.map((s) => s._id);
  return { workoutId, weId, sets };
}

async function logged(user: User, exerciseId: Id<'exercises'>, sets: SetValues[], daysAgo: number) {
  const startedAt = Date.now() - daysAgo * DAY;
  return await user.mutation(api.workouts.log, {
    workout: { title: `Day -${daysAgo}`, startedAt, finishedAt: startedAt + HOUR, exercises: [{ exerciseId, sets }] },
  });
}

const statsOf = (f: Fixture, exerciseId: Id<'exercises'>) =>
  f.t.run(async (ctx) =>
    ctx.db
      .query('exerciseStats')
      .withIndex('by_userId_and_exerciseId', (q) => q.eq('userId', f.me).eq('exerciseId', exerciseId))
      .unique(),
  );
const setDoc = (f: Fixture, id: Id<'sets'>) => f.t.run(async (ctx) => ctx.db.get(id));

afterEach(() => vi.useRealTimers());

describe('adding sets', () => {
  test('a set is appended after the last one, as a working set unless told otherwise', async () => {
    const f = await workoutFixture();
    const { weId, sets } = await startWith(f.user, f.press, 2);
    const third = await f.user.mutation(api.workouts.addSet, { workoutExerciseId: weId });
    const warmup = await f.user.mutation(api.workouts.addSet, { workoutExerciseId: weId, kind: 'warmup' });
    const active = (await f.user.query(api.workouts.active, {}))!;
    expect(active.exercises[0].sets.map((s) => [s._id, s.order, s.kind, s.done])).toEqual([
      [sets[0], 0, 'working', false],
      [sets[1], 1, 'working', false],
      [third, 2, 'working', false],
      [warmup, 3, 'warmup', false],
    ]);
  });

  test('an exercise holds at most 30 sets', async () => {
    const f = await workoutFixture();
    const { weId } = await startWith(f.user, f.press, 10);
    for (let i = 10; i < 30; i++) await f.user.mutation(api.workouts.addSet, { workoutExerciseId: weId });
    await expect(f.user.mutation(api.workouts.addSet, { workoutExerciseId: weId })).rejects.toThrow(/Too many sets/);
  });

  test("nobody adds a set to another person's workout", async () => {
    const f = await workoutFixture();
    const { weId } = await startWith(f.user, f.press, 1);
    await expect(f.stranger.mutation(api.workouts.addSet, { workoutExerciseId: weId })).rejects.toThrow(/not found/);
  });
});

describe('completing sets', () => {
  test('d87a008 weight precision: a weight keeps gram precision, so 135 lb (61.235 kg) round-trips', async () => {
    const f = await workoutFixture();
    const { sets } = await startWith(f.user, f.press, 1);
    await f.user.mutation(api.workouts.completeSet, { setId: sets[0], weightKg: 61.235, reps: 5 });
    expect((await setDoc(f, sets[0]))!.weightKg).toBe(61.235);
    await f.user.mutation(api.workouts.updateSet, { setId: sets[0], weightKg: 61.2349 });
    expect((await setDoc(f, sets[0]))!.weightKg).toBe(61.235);
  });

  test('a typo is refused rather than stored as a record', async () => {
    const f = await workoutFixture();
    const { sets } = await startWith(f.user, f.press, 1);
    await expect(
      f.user.mutation(api.workouts.completeSet, { setId: sets[0], weightKg: 1500, reps: 5 }),
    ).rejects.toThrow(/weight looks wrong/);
    await expect(
      f.user.mutation(api.workouts.completeSet, { setId: sets[0], weightKg: 100, reps: 501 }),
    ).rejects.toThrow(/rep count looks wrong/);
    expect((await setDoc(f, sets[0]))!.done).toBe(false);
  });

  test('the first time an exercise is done is not a PR', async () => {
    const f = await workoutFixture();
    const { sets } = await startWith(f.user, f.press, 1);
    const r = await f.user.mutation(api.workouts.completeSet, { setId: sets[0], weightKg: 100, reps: 5 });
    expect(r).toEqual({ isPr: false, restSec: 90 });
  });

  test('5bb473d live PR re-evaluation: beating every earlier workout is a provisional PR, only the best set holds it, and undoing it hands the badge back', async () => {
    const f = await workoutFixture();
    await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 3);
    const { sets } = await startWith(f.user, f.press, 3);
    expect(await f.user.mutation(api.workouts.completeSet, { setId: sets[0], weightKg: 100, reps: 5 })).toMatchObject({
      isPr: false,
    });
    expect(await f.user.mutation(api.workouts.completeSet, { setId: sets[1], weightKg: 105, reps: 5 })).toMatchObject({
      isPr: true,
    });
    expect(await f.user.mutation(api.workouts.completeSet, { setId: sets[2], weightKg: 110, reps: 5 })).toMatchObject({
      isPr: true,
    });
    const flags = async () => Promise.all(sets.map(async (id) => Boolean((await setDoc(f, id))!.isPr)));
    expect(await flags()).toEqual([false, false, true]);
    await f.user.mutation(api.workouts.uncompleteSet, { setId: sets[2] });
    expect(await flags()).toEqual([false, true, false]);
    await f.user.mutation(api.workouts.updateSet, { setId: sets[1], weightKg: 90 });
    expect(await flags()).toEqual([false, false, false]);
  });

  test('d87a008 PR flags: a heavy warm-up is never a PR', async () => {
    const f = await workoutFixture();
    await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 3);
    const { weId } = await startWith(f.user, f.press, 0);
    const warmup = await f.user.mutation(api.workouts.addSet, { workoutExerciseId: weId, kind: 'warmup' });
    expect(await f.user.mutation(api.workouts.completeSet, { setId: warmup, weightKg: 140, reps: 5 })).toMatchObject({
      isPr: false,
    });
  });

  test('a bodyweight set is a PR by reps, and any load beats bodyweight', async () => {
    const f = await workoutFixture();
    await logged(f.user, f.press, [{ reps: 20 }], 3);
    const { sets } = await startWith(f.user, f.press, 2);
    expect(await f.user.mutation(api.workouts.completeSet, { setId: sets[0], reps: 21 })).toMatchObject({ isPr: true });
    expect(await f.user.mutation(api.workouts.completeSet, { setId: sets[1], weightKg: 2.5, reps: 1 })).toMatchObject({
      isPr: true,
    });
  });

  test('completing a set starts the rest timer, except between the exercises of a superset', async () => {
    const f = await workoutFixture();
    const { workoutId, weId, sets } = await startWith(f.user, f.press, 1);
    const squat = await f.user.mutation(api.workouts.addExercise, { workoutId, exerciseId: f.squat, sets: 1 });
    await f.user.mutation(api.workouts.updateExercise, { workoutExerciseId: weId, linkNext: true });
    const active = (await f.user.query(api.workouts.active, {}))!;
    const squatSet = active.exercises.find((e) => e._id === squat)!.sets[0]._id;

    const before = Date.now();
    expect(await f.user.mutation(api.workouts.completeSet, { setId: sets[0], weightKg: 60, reps: 8 })).toMatchObject({
      restSec: 0,
    });
    expect((await f.user.query(api.workouts.active, {}))!.restEndsAt).toBeUndefined();
    expect(await f.user.mutation(api.workouts.completeSet, { setId: squatSet, weightKg: 80, reps: 8 })).toMatchObject({
      restSec: 90,
    });
    const w = (await f.user.query(api.workouts.active, {}))!;
    expect(w.restTotalSec).toBe(90);
    expect(w.restEndsAt! - before).toBeGreaterThanOrEqual(90_000);
  });

  test('+30 s after the rest is over gives 30 s from now, not from the old deadline', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_700_000_000_000);
    const f = await workoutFixture();
    const { workoutId, sets } = await startWith(f.user, f.press, 1);
    await f.user.mutation(api.workouts.completeSet, { setId: sets[0], weightKg: 60, reps: 8 });
    await f.t.run(async (ctx) => ctx.db.patch(workoutId, { restEndsAt: Date.now() - 45_000 }));
    const before = Date.now();
    await f.user.mutation(api.workouts.rest, { workoutId, addSec: 30 });
    const w = (await f.user.query(api.workouts.active, {}))!;
    expect(w.restEndsAt! - before).toBeGreaterThanOrEqual(30_000);
    expect(w.restTotalSec).toBe(30);

    await f.user.mutation(api.workouts.rest, { workoutId, addSec: -15 });
    expect((await f.user.query(api.workouts.active, {}))!.restEndsAt! - before).toBeLessThan(16_000);
  });

  test('d87a008 back-fill: a set completed on a finished workout is dated inside it, and its stats are recomputed', async () => {
    const f = await workoutFixture();
    const workoutId = await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 10);
    const w = await f.user.query(api.workouts.get, { workoutId });
    const added = await f.user.mutation(api.workouts.addSet, { workoutExerciseId: w.exercises[0]._id });
    await f.user.mutation(api.workouts.completeSet, { setId: added, weightKg: 110, reps: 5 });
    expect((await setDoc(f, added))!.doneAt).toBe(w.finishedAt);
    const after = await f.user.query(api.workouts.get, { workoutId });
    expect(after.stats).toMatchObject({ sets: 2, reps: 10, volumeKg: 1050 });
    expect(await statsOf(f, f.press)).toMatchObject({ totalSets: 2, bestWeightKg: 110, bestReps: 5 });
  });
});

describe('completing sets on a finished workout', () => {
  test('update_set done: true ticks off sets added after finishing, recounts stats, and keeps the finish time', async () => {
    const f = await workoutFixture();
    const workoutId = await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 5);
    const before = await f.user.query(api.workouts.get, { workoutId });
    expect(before.stats).toMatchObject({ sets: 1 });
    const weId = await f.user.mutation(api.workouts.addExercise, { workoutId, exerciseId: f.press, sets: 2 });
    let w = await f.user.query(api.workouts.get, { workoutId });
    const added = w.exercises.find((e) => e._id === weId)!.sets;
    expect(added.map((s) => s.done)).toEqual([false, false]);
    for (const s of added) {
      await f.user.mutation(api.workouts.updateSet, { setId: s._id, durationSec: 300 });
    }
    w = await f.user.query(api.workouts.get, { workoutId });
    expect(w.stats).toMatchObject({ sets: 1 });

    await f.user.mutation(api.workouts.updateSet, { setId: added[0]._id, done: true });
    await f.user.mutation(api.workouts.updateSet, { setId: added[1]._id, done: true, reps: 6, weightKg: 50 });
    for (const s of added) expect(await setDoc(f, s._id)).toMatchObject({ done: true, doneAt: before.finishedAt });
    w = await f.user.query(api.workouts.get, { workoutId });
    expect(w.status).toBe('completed');
    expect(w.finishedAt).toBe(before.finishedAt);
    expect(w.stats).toMatchObject({ sets: 3, reps: 11, volumeKg: 800, durationSec: before.stats!.durationSec });

    await f.user.mutation(api.workouts.updateSet, { setId: added[0]._id, done: true });
    expect((await setDoc(f, added[0]._id))!.doneAt).toBe(before.finishedAt);

    await f.user.mutation(api.workouts.updateSet, { setId: added[1]._id, done: false });
    const unticked = (await setDoc(f, added[1]._id))!;
    expect(unticked).toMatchObject({ done: false, isPr: false });
    expect(unticked.doneAt).toBeUndefined();
    w = await f.user.query(api.workouts.get, { workoutId });
    expect(w.stats).toMatchObject({ sets: 2, reps: 5, volumeKg: 500 });
    expect(w.finishedAt).toBe(before.finishedAt);
  });

  test('update_set done: false on the active workout stops only the rest timer that set started', async () => {
    const f = await workoutFixture();
    const { sets } = await startWith(f.user, f.press, 2);
    await f.user.mutation(api.workouts.completeSet, { setId: sets[0], weightKg: 60, reps: 8 });
    expect((await f.user.query(api.workouts.active, {}))!.restEndsAt).toBeGreaterThan(Date.now());
    await f.user.mutation(api.workouts.updateSet, { setId: sets[0], done: false });
    expect(await setDoc(f, sets[0])).toMatchObject({ done: false });
    expect((await f.user.query(api.workouts.active, {}))!.restEndsAt).toBeUndefined();

    await f.user.mutation(api.workouts.updateSet, { setId: sets[0], done: true });
    expect((await setDoc(f, sets[0]))!.done).toBe(true);
    await f.t.run(async (ctx) => ctx.db.patch(sets[0], { doneAt: Date.now() - 10 * 60_000 }));
    await f.user.mutation(api.workouts.completeSet, { setId: sets[1], weightKg: 60, reps: 8 });
    await f.user.mutation(api.workouts.updateSet, { setId: sets[0], done: false });
    expect((await f.user.query(api.workouts.active, {}))!.restEndsAt).toBeGreaterThan(Date.now());
  });

  test('complete_set on a finished workout starts no rest timer and recounts its stats', async () => {
    const f = await workoutFixture();
    const workoutId = await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 5);
    const w0 = await f.user.query(api.workouts.get, { workoutId });
    const added = await f.user.mutation(api.workouts.addSet, { workoutExerciseId: w0.exercises[0]._id });
    const r = await f.user.mutation(api.workouts.completeSet, { setId: added, durationSec: 300 });
    expect(r.restSec).toBe(0);
    const w = await f.user.query(api.workouts.get, { workoutId });
    expect(w.restEndsAt).toBeUndefined();
    expect(w.stats).toMatchObject({ sets: 2, durationSec: w0.stats!.durationSec });
    expect(w.finishedAt).toBe(w0.finishedAt);
  });
});

describe('undoing and removing sets', () => {
  test('uncompleting clears done, time and PR, and stops only the rest timer that set started', async () => {
    const f = await workoutFixture();
    const { sets } = await startWith(f.user, f.press, 2);
    await f.user.mutation(api.workouts.completeSet, { setId: sets[0], weightKg: 60, reps: 8 });
    await f.user.mutation(api.workouts.uncompleteSet, { setId: sets[0] });
    const undone = (await setDoc(f, sets[0]))!;
    expect(undone).toMatchObject({ done: false, isPr: false, weightKg: 60 });
    expect(undone.doneAt).toBeUndefined();
    expect((await f.user.query(api.workouts.active, {}))!.restEndsAt).toBeUndefined();

    await f.t.run(async (ctx) => ctx.db.patch(sets[0], { done: true, doneAt: Date.now() - 10 * 60_000 }));
    await f.user.mutation(api.workouts.completeSet, { setId: sets[1], weightKg: 60, reps: 8 });
    await f.user.mutation(api.workouts.uncompleteSet, { setId: sets[0] });
    expect((await f.user.query(api.workouts.active, {}))!.restEndsAt).toBeGreaterThan(Date.now());
  });

  test('removing a set from a finished workout recomputes its stats and the PR history', async () => {
    const f = await workoutFixture();
    await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 5);
    const second = await logged(
      f.user,
      f.press,
      [
        { weightKg: 100, reps: 5 },
        { weightKg: 110, reps: 5 },
      ],
      2,
    );
    let w = await f.user.query(api.workouts.get, { workoutId: second });
    expect(w.stats).toMatchObject({ sets: 2, prs: 1 });
    const record = w.exercises[0].sets[1];
    expect(record.isPr).toBe(true);
    await f.user.mutation(api.workouts.removeSet, { setId: record._id });
    w = await f.user.query(api.workouts.get, { workoutId: second });
    expect(w.stats).toMatchObject({ sets: 1, reps: 5, volumeKg: 500, prs: 0 });
    expect(await statsOf(f, f.press)).toMatchObject({ totalSets: 2, bestWeightKg: 100, lastWorkoutId: second });
  });

  test("nobody completes, undoes or removes another person's set", async () => {
    const f = await workoutFixture();
    const { sets } = await startWith(f.user, f.press, 1);
    await expect(f.stranger.mutation(api.workouts.completeSet, { setId: sets[0], reps: 5 })).rejects.toThrow(
      /not found/,
    );
    await expect(f.stranger.mutation(api.workouts.uncompleteSet, { setId: sets[0] })).rejects.toThrow(/not found/);
    await expect(f.stranger.mutation(api.workouts.removeSet, { setId: sets[0] })).rejects.toThrow(/not found/);
    expect(await setDoc(f, sets[0])).not.toBeNull();
  });
});

describe('finishing a workout', () => {
  test('drops what was not done, records PRs, totals and the exercise stats', async () => {
    const f = await workoutFixture();
    const earlier = await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 3);
    const { workoutId, sets } = await startWith(f.user, f.press, 4);
    await f.user.mutation(api.workouts.addExercise, { workoutId, exerciseId: f.squat, sets: 2 });
    await f.user.mutation(api.workouts.completeSet, { setId: sets[0], weightKg: 100, reps: 5, rir: 2 });
    await f.user.mutation(api.workouts.completeSet, { setId: sets[1], weightKg: 107.5, reps: 5 });
    await f.user.mutation(api.workouts.completeSet, { setId: sets[2], weightKg: 100, reps: 3 });

    expect(await f.user.mutation(api.workouts.finish, { workoutId, notes: 'felt strong' })).toBe(workoutId);
    const w = await f.user.query(api.workouts.get, { workoutId });
    expect(w.status).toBe('completed');
    expect(w.notes).toBe('felt strong');
    expect(w.restEndsAt).toBeUndefined();
    expect(w.exercises.map((e) => e.exercise.slug)).toEqual(['press']);
    expect(w.exercises[0].sets.map((s) => [s.weightKg, s.reps, Boolean(s.isPr)])).toEqual([
      [100, 5, false],
      [107.5, 5, true],
      [100, 3, false],
    ]);
    expect(w.stats).toMatchObject({ sets: 3, reps: 13, volumeKg: 1338, prs: 1 });
    expect(await statsOf(f, f.press)).toMatchObject({
      lastWorkoutId: workoutId,
      lastSets: [
        { weightKg: 100, reps: 5, rir: 2 },
        { weightKg: 107.5, reps: 5 },
        { weightKg: 100, reps: 3 },
      ],
      bestWeightKg: 107.5,
      bestReps: 5,
      bestE1rmKg: 125.4,
      totalSets: 4,
    });
    expect(await statsOf(f, f.squat)).toBeNull();
    expect(earlier).not.toBe(workoutId);
    const next = await startWith(f.user, f.press, 1);
    const previous = (await f.user.query(api.workouts.active, {}))!.exercises.find((e) => e._id === next.weId)!;
    expect(previous.previous).toHaveLength(3);
    expect(previous.best).toEqual({ e1rmKg: 125.4, weightKg: 107.5, reps: 5 });
  });

  test('finishing again (a retry after a lost answer) changes nothing', async () => {
    const f = await workoutFixture();
    const { workoutId, sets } = await startWith(f.user, f.press, 1);
    await f.user.mutation(api.workouts.completeSet, { setId: sets[0], weightKg: 100, reps: 5 });
    await f.user.mutation(api.workouts.finish, { workoutId });
    const first = await f.user.query(api.workouts.get, { workoutId });
    expect(await f.user.mutation(api.workouts.finish, { workoutId })).toBe(workoutId);
    expect(await f.user.query(api.workouts.get, { workoutId })).toEqual(first);
  });

  test("nobody finishes another person's workout", async () => {
    const f = await workoutFixture();
    const { workoutId } = await startWith(f.user, f.press, 1);
    await expect(f.stranger.mutation(api.workouts.finish, { workoutId })).rejects.toThrow(/not found/);
    expect((await f.user.query(api.workouts.active, {}))!._id).toBe(workoutId);
  });

  test('starting while a workout is in progress starts nothing and answers with that workout, whatever day was asked for', async () => {
    const f = await workoutFixture();
    const legs = await f.t.run(async (ctx) => {
      const programId = await ctx.db.insert('programs', { userId: f.me, name: 'P' });
      const dayId = await ctx.db.insert('programDays', {
        userId: f.me,
        programId,
        order: 0,
        weekday: 1,
        title: 'Legs',
        kind: 'workout',
      });
      await ctx.db.insert('programExercises', {
        userId: f.me,
        programDayId: dayId,
        exerciseId: f.squat,
        order: 0,
        sets: 3,
        repLow: 5,
        repHigh: 8,
        restSec: 120,
      });
      return dayId;
    });
    const push = await f.user.mutation(api.workouts.start, { title: 'Push' });
    expect(await f.user.mutation(api.workouts.start, { programDayId: legs })).toBe(push);
    expect(await f.user.mutation(api.workouts.start, {})).toBe(push);
    const active = (await f.user.query(api.workouts.active, {}))!;
    expect(active).toMatchObject({ _id: push, title: 'Push', exercises: [] });
    expect(active.programDayId).toBeUndefined();
    expect(TOOL_BY_NAME.get('start_workout')?.description).toMatch(
      /already in progress.*that workout’s id is returned/,
    );
  });

  test('d87a008 stale workouts: one left open for hours is closed out (or thrown away if empty) when the next starts', async () => {
    const f = await workoutFixture();
    const { workoutId, sets } = await startWith(f.user, f.press, 2);
    const lastDone = Date.now() - 7 * HOUR;
    await f.t.run(async (ctx) => {
      await ctx.db.patch(workoutId, { startedAt: Date.now() - 8 * HOUR });
      await ctx.db.patch(sets[0], { done: true, doneAt: lastDone, weightKg: 100, reps: 5 });
    });
    const fresh = await f.user.mutation(api.workouts.start, {});
    expect(fresh).not.toBe(workoutId);
    const old = await f.user.query(api.workouts.get, { workoutId });
    expect(old).toMatchObject({ status: 'completed', finishedAt: lastDone + 60_000 });
    expect(old.exercises[0].sets).toHaveLength(1);

    await f.t.run(async (ctx) => ctx.db.patch(fresh, { startedAt: Date.now() - 8 * HOUR }));
    const third = await f.user.mutation(api.workouts.start, {});
    expect(await f.t.run(async (ctx) => ctx.db.get(fresh))).toBeNull();
    expect((await f.user.query(api.workouts.active, {}))!._id).toBe(third);
  });
});

describe('logging a past workout', () => {
  test('stores a completed workout with its sets spread inside its time, and its PRs', async () => {
    const f = await workoutFixture();
    await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 7);
    const startedAt = Date.now() - 2 * DAY;
    const workoutId = await f.user.mutation(api.workouts.log, {
      workout: {
        title: 'From memory',
        startedAt,
        exercises: [
          {
            exerciseId: f.press,
            sets: [
              { weightKg: 60, reps: 10, kind: 'warmup' },
              { weightKg: 105, reps: 5 },
            ],
          },
          { exerciseId: f.plank, sets: [{ durationSec: 90 }] },
        ],
      },
    });
    const w = await f.user.query(api.workouts.get, { workoutId });
    expect(w).toMatchObject({
      status: 'completed',
      title: 'From memory',
      finishedAt: startedAt + HOUR,
      source: 'user',
    });
    const doneAt = w.exercises.flatMap((e) => e.sets.map((s) => s.doneAt!));
    expect(doneAt.every((at) => at > startedAt && at < startedAt + HOUR)).toBe(true);
    expect([...doneAt].sort((a, b) => a - b)).toEqual(doneAt);
    expect(w.exercises[0].sets.map((s) => Boolean(s.isPr))).toEqual([false, true]);
    expect(w.stats).toMatchObject({ sets: 2, reps: 5, volumeKg: 525, prs: 1, durationSec: 3600 });
    expect(await statsOf(f, f.plank)).toMatchObject({ totalSets: 1, lastSets: [{ durationSec: 90 }] });
  });

  test("a past workout cannot use another person's program day", async () => {
    const f = await workoutFixture();
    const theirs = await f.t.run(async (ctx) => {
      const programId = await ctx.db.insert('programs', { userId: f.other, name: 'Theirs' });
      return ctx.db.insert('programDays', { userId: f.other, programId, order: 0, title: 'Push', kind: 'workout' });
    });
    await expect(
      f.user.mutation(api.workouts.log, {
        workout: { title: 'x', startedAt: Date.now() - DAY, programDayId: theirs, exercises: [] },
      }),
    ).rejects.toThrow(/not found/);
  });
});

describe('discarding a workout', () => {
  test('deletes it and everything in it, and the stats fall back to what came before', async () => {
    const f = await workoutFixture();
    const first = await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 5);
    const second = await logged(f.user, f.press, [{ weightKg: 120, reps: 5 }], 2);
    expect(await statsOf(f, f.press)).toMatchObject({ lastWorkoutId: second, bestWeightKg: 120, totalSets: 2 });
    await f.user.mutation(api.workouts.remove, { workoutId: second });
    await expect(f.user.query(api.workouts.get, { workoutId: second })).rejects.toThrow(/not found/);
    const left = await f.t.run(async (ctx) =>
      ctx.db
        .query('sets')
        .withIndex('by_workoutId', (q) => q.eq('workoutId', second))
        .collect(),
    );
    expect(left).toEqual([]);
    expect(await statsOf(f, f.press)).toMatchObject({ lastWorkoutId: first, bestWeightKg: 100, totalSets: 1 });
  });

  test('discarding the workout in progress leaves the history alone', async () => {
    const f = await workoutFixture();
    await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 5);
    const before = await statsOf(f, f.press);
    const { workoutId, sets } = await startWith(f.user, f.press, 1);
    await f.user.mutation(api.workouts.completeSet, { setId: sets[0], weightKg: 130, reps: 5 });
    await f.user.mutation(api.workouts.remove, { workoutId });
    expect(await f.user.query(api.workouts.active, {})).toBeNull();
    expect(await statsOf(f, f.press)).toEqual(before);
  });

  test("nobody discards another person's workout", async () => {
    const f = await workoutFixture();
    const id = await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 1);
    await expect(f.stranger.mutation(api.workouts.remove, { workoutId: id })).rejects.toThrow(/not found/);
    expect((await f.user.query(api.workouts.get, { workoutId: id })).status).toBe('completed');
  });
});

describe('moving a finished workout to another time', () => {
  test('PR badges follow the new order of the history', async () => {
    const f = await workoutFixture();
    const first = await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 10);
    const second = await logged(f.user, f.press, [{ weightKg: 110, reps: 5 }], 5);
    const badges = async (workoutId: Id<'workouts'>) => {
      const w = await f.user.query(api.workouts.get, { workoutId });
      return { prs: w.stats?.prs, flags: w.exercises.flatMap((e) => e.sets.map((x) => Boolean(x.isPr))) };
    };
    expect(await badges(second)).toEqual({ prs: 1, flags: [true] });

    const startedAt = Date.now() - 20 * DAY;
    await f.user.mutation(api.workouts.update, { workoutId: second, startedAt, finishedAt: startedAt + HOUR });

    expect(await badges(second)).toEqual({ prs: 0, flags: [false] });
    expect(await badges(first)).toEqual({ prs: 0, flags: [false] });

    await f.user.mutation(api.workouts.update, {
      workoutId: second,
      startedAt: Date.now() - 5 * DAY,
      finishedAt: Date.now() - 5 * DAY + HOUR,
    });
    expect(await badges(second)).toEqual({ prs: 1, flags: [true] });
  });

  test('its sets move with it, so muscle volume, exercise history and the last session agree with the new time', async () => {
    const f = await workoutFixture();
    const recent = await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 3);
    const moved = await logged(
      f.user,
      f.press,
      [
        { weightKg: 60, reps: 8 },
        { weightKg: 60, reps: 7 },
      ],
      1,
    );
    const startedAt = Date.now() - 30 * DAY;
    await f.user.mutation(api.workouts.update, { workoutId: moved, startedAt, finishedAt: startedAt + HOUR });

    const now = Date.now();
    expect(await f.user.query(api.progress.muscles, { from: now - 7 * DAY, to: now })).toMatchObject({
      sets: 1,
      workouts: 1,
    });
    expect(await f.user.query(api.progress.muscles, { from: startedAt, to: startedAt + HOUR + 1 })).toMatchObject({
      sets: 2,
      workouts: 1,
    });

    const press = await f.user.query(api.library.get, { id: f.press });
    expect(press.sessions.map((x) => x.workoutId)).toEqual([recent, moved]);
    expect(press.sessions[1].sets.map((x) => x.reps)).toEqual([8, 7]);
    expect(press.stats?.lastSets).toEqual([{ weightKg: 100, reps: 5 }]);
    expect((await statsOf(f, f.press))?.lastWorkoutId).toBe(recent);
    expect((await f.user.query(api.workouts.get, { workoutId: moved })).stats).toMatchObject({
      durationSec: 3600,
      sets: 2,
    });
  });

  test('a shorter finish time keeps every set inside the workout; a new title alone moves nothing', async () => {
    const f = await workoutFixture();
    const id = await logged(
      f.user,
      f.press,
      [
        { weightKg: 100, reps: 5 },
        { weightKg: 100, reps: 4 },
      ],
      2,
    );
    const doneTimes = async () =>
      (await f.user.query(api.workouts.get, { workoutId: id })).exercises.flatMap((e) => e.sets.map((x) => x.doneAt));
    const before = await doneTimes();
    await f.user.mutation(api.workouts.update, { workoutId: id, title: 'Renamed' });
    expect(await doneTimes()).toEqual(before);

    const w = await f.user.query(api.workouts.get, { workoutId: id });
    const finishedAt = w.startedAt + 10 * 60_000;
    await f.user.mutation(api.workouts.update, { workoutId: id, finishedAt });
    expect((await doneTimes()).every((at) => at !== undefined && at >= w.startedAt && at <= finishedAt)).toBe(true);
  });
});

describe('progress over the history', () => {
  test('records, recent exercises and exercise history read the same stats', async () => {
    const f = await workoutFixture();
    await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 6);
    await logged(f.user, f.squat, [{ weightKg: 140, reps: 3 }], 4);
    await logged(f.user, f.press, [{ weightKg: 102.5, reps: 5 }], 2);

    const prs = await f.user.query(api.progress.prs, {});
    expect(prs.map((p) => [p.slug, p.weightKg, p.reps, p.totalSets])).toEqual([
      ['press', 102.5, 5, 2],
      ['squat', 140, 3, 1],
    ]);
    expect((await f.user.query(api.library.recent, {})).map((e) => e.slug)).toEqual(['press', 'squat']);
    const press = await f.user.query(api.library.get, { id: f.press });
    expect(press.stats).toMatchObject({ totalSets: 2, bestWeightKg: 102.5 });
    expect(press.sessions.map((s) => [s.sets.map((x) => [x.weightKg, x.isPr]), s.bestE1rmKg])).toEqual([
      [[[102.5, true]], 119.6],
      [[[100, false]], 116.7],
    ]);
    expect(await f.stranger.query(api.progress.prs, {})).toEqual([]);
    expect((await f.stranger.query(api.library.get, { id: f.press })).stats).toBeNull();
  });

  test('before the first workout the summary has no first workout time', async () => {
    const f = await workoutFixture();
    const summary = await f.user.query(api.progress.summary, { weekEnd: Date.now(), weeks: 4 });
    expect(summary).toMatchObject({ totalWorkouts: 0, streakWeeks: 0, firstWorkoutAt: null });

    const startedAt = Date.now() - 2 * DAY;
    await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 9);
    await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 2);
    const after = await f.user.query(api.progress.summary, { weekEnd: Date.now(), weeks: 4 });
    expect(after.totalWorkouts).toBe(2);
    expect(after.firstWorkoutAt).toBeLessThan(startedAt - 6 * DAY);
  });

  test('weekly summary and muscle volume count working sets only', async () => {
    const f = await workoutFixture();
    await logged(
      f.user,
      f.press,
      [
        { weightKg: 40, reps: 10, kind: 'warmup' },
        { weightKg: 100, reps: 5 },
        { weightKg: 100, reps: 5 },
      ],
      1,
    );
    await logged(f.user, f.squat, [{ weightKg: 140, reps: 3 }], 8);
    const now = Date.now();
    const summary = await f.user.query(api.progress.summary, { weekEnd: now, weeks: 3 });
    expect(summary.weeks.map((w) => [w.workouts, w.sets, w.volumeKg, w.minutes])).toEqual([
      [0, 0, 0, 0],
      [1, 1, 420, 60],
      [1, 2, 1000, 60],
    ]);
    expect(summary).toMatchObject({ streakWeeks: 2, totalWorkouts: 2 });

    const volume = await f.user.query(api.progress.muscles, { from: now - 3 * DAY, to: now });
    expect(volume).toMatchObject({ sets: 2, workouts: 1 });
    const groups = Object.fromEntries(volume.groups.map((g) => [g.group, g.sets]));
    expect(groups).toMatchObject({ Chest: 2, Triceps: 1, Quads: 0 });
  });
});

describe('rebuilding stats from scratch', () => {
  test('gives what the incremental upkeep kept, after a finished session and a history edit', async () => {
    const f = await workoutFixture();
    await logged(f.user, f.press, [{ weightKg: 100, reps: 5 }], 4);
    const { workoutId, sets } = await startWith(f.user, f.press, 2);
    await f.user.mutation(api.workouts.completeSet, { setId: sets[0], weightKg: 110, reps: 5 });
    await f.user.mutation(api.workouts.completeSet, { setId: sets[1], weightKg: 90, reps: 8 });
    await f.user.mutation(api.workouts.finish, { workoutId });
    await f.user.mutation(api.workouts.updateSet, { setId: sets[1], reps: 12 });
    const kept = await f.t.run(async (ctx) =>
      ctx.db
        .query('exerciseStats')
        .withIndex('by_userId_and_exerciseId', (q) => q.eq('userId', f.me))
        .collect(),
    );
    await f.t.mutation(internal.importer.rebuildStats, { email: 'me@example.com' });
    const rebuilt = await f.t.run(async (ctx) =>
      ctx.db
        .query('exerciseStats')
        .withIndex('by_userId_and_exerciseId', (q) => q.eq('userId', f.me))
        .collect(),
    );
    expect(rebuilt.map(({ _creationTime, ...s }) => s)).toEqual(kept.map(({ _creationTime, ...s }) => s));
  });
});
