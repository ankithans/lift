import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { discardWorkout } from '../../convex/core/workouts';
import { runMutationCommand } from '../../convex/lib/commands';
import { DAY, HOUR, workoutFixture, type Fixture } from '../../convex/workouts.fixture';
import { Meter } from './meter';

const T0 = Date.parse('2026-06-01T08:00:00Z');
const KB = 1000;
const SETS = 3;
afterEach(() => vi.useRealTimers());

async function sixExercises(f: Fixture) {
  return await f.t.run(async (ctx) => {
    const { _id, _creationTime, ...press } = (await ctx.db.get(f.press))!;
    const ids: Id<'exercises'>[] = [];
    for (let i = 0; i < 6; i++) ids.push(await ctx.db.insert('exercises', { ...press, slug: `exercise-${i}` }));
    return ids;
  });
}

async function trainedFor(f: Fixture, exercises: Id<'exercises'>[], sessions: number) {
  await f.t.run(async (ctx) => {
    for (let i = 0; i < sessions; i++) {
      const startedAt = T0 - (sessions - i) * DAY;
      const own = { userId: f.me };
      const workoutId = await ctx.db.insert('workouts', {
        ...own,
        title: 'Session',
        status: 'completed',
        startedAt,
        finishedAt: startedAt + HOUR,
        source: 'user',
        stats: { durationSec: 3600, sets: 18, reps: 90, volumeKg: 9000, prs: 0 },
      });
      for (const [order, exerciseId] of exercises.entries()) {
        const we = { ...own, workoutId, exerciseId };
        const workoutExerciseId = await ctx.db.insert('workoutExercises', { ...we, order, restSec: 90 });
        for (let k = 0; k < SETS; k++)
          await ctx.db.insert('sets', {
            ...we,
            workoutExerciseId,
            order: k,
            kind: 'working',
            weightKg: 100,
            reps: 5,
            done: true,
            doneAt: startedAt + (order * SETS + k + 1) * 60_000,
            isPr: false,
          });
      }
    }
  });
  await f.t.mutation(internal.importer.rebuildStats, { email: 'me@example.com' });
  await f.t.run(async (ctx) => {
    for (const row of await ctx.db.query('exerciseStats').collect())
      await ctx.db.patch(row._id, { countedBy: undefined });
  });
}

async function train(f: Fixture, exercises: Id<'exercises'>[], weightKg: number) {
  vi.setSystemTime(Date.now() + DAY);
  const workoutId = await f.user.mutation(api.workouts.start, {});
  for (const exerciseId of exercises)
    await f.user.mutation(api.workouts.addExercise, { workoutId, exerciseId, sets: SETS });
  const active = (await f.user.query(api.workouts.active, {}))!;
  for (const s of active.exercises.flatMap((e) => e.sets)) {
    vi.setSystemTime(Date.now() + 60_000);
    await f.user.mutation(api.workouts.completeSet, { setId: s._id, weightKg, reps: 5 });
  }
  return workoutId;
}

async function bytesRead(sessions: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  const meter = new Meter();
  const f = await workoutFixture((glob) => meter.modules(glob) as typeof glob);
  const exercises = await sixExercises(f);
  await trainedFor(f, exercises, sessions);
  const reading = async (name: string, run: () => Promise<unknown>) => {
    const read = () => meter.tally.get(name)?.read ?? 0;
    const before = read();
    await run();
    return read() - before;
  };
  const finish = async (weightKg: number) => {
    const workoutId = await train(f, exercises, weightKg);
    return {
      workoutId,
      read: await reading('./workouts:finish', () => f.user.mutation(api.workouts.finish, { workoutId })),
    };
  };
  const first = await finish(90);
  const second = await finish(95);
  const record = await finish(120);
  const light = await finish(90);
  const deleted = await reading('./workouts:remove', () =>
    f.user.mutation(api.workouts.remove, { workoutId: light.workoutId }),
  );
  const workoutId = await train(f, exercises, 90);
  await f.t.run((ctx) =>
    runMutationCommand(ctx, discardWorkout, { userId: f.me, actor: 'agent', actorName: 'Claude' }, { workoutId }),
  );
  const [change] = (await f.user.query(api.activity.feed, {})).items;
  const undone = await reading('./activity:undo', () => f.user.mutation(api.activity.undo, { id: change._id }));
  return { first: first.read, later: { second: second.read, record: record.read, deleted, undone } };
}

describe('what one workout of 6 exercises and 18 sets reads', () => {
  test('grows with the years only at the first finish after the deploy', { timeout: 120_000 }, async () => {
    const [few, many] = [await bytesRead(4), await bytesRead(80)];
    expect(many.later).toEqual(few.later);
    expect(many.later.second).toBeLessThan(45 * KB);
    expect(many.later.record).toBeLessThan(45 * KB);
    expect(many.later.deleted).toBeLessThan(65 * KB);
    expect(many.first).toBeGreaterThan(5 * many.later.second);
  });
});
