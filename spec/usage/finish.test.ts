import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { DAY, HOUR, workoutFixture, type Fixture } from '../../convex/workouts.fixture';
import { Meter } from './meter';

const T0 = Date.parse('2026-06-01T08:00:00Z');
afterEach(() => vi.useRealTimers());

async function trainedFor(f: Fixture, sessions: number) {
  const exercises = [f.press, f.squat, f.plank];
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
        stats: { durationSec: 3600, sets: 6, reps: 30, volumeKg: 3000, prs: 0 },
      });
      for (const [order, exerciseId] of exercises.entries()) {
        const we = { ...own, workoutId, exerciseId };
        const workoutExerciseId = await ctx.db.insert('workoutExercises', { ...we, order, restSec: 90 });
        for (const k of [0, 1])
          await ctx.db.insert('sets', {
            ...we,
            workoutExerciseId,
            order: k,
            kind: 'working',
            weightKg: 100,
            reps: 5,
            done: true,
            doneAt: startedAt + (order * 2 + k + 1) * 60_000,
            isPr: false,
          });
      }
    }
  });
  await f.t.mutation(internal.importer.rebuildStats, { email: 'me@example.com' });
}

async function train(f: Fixture, weightKg: number) {
  const workoutId = await f.user.mutation(api.workouts.start, {});
  for (const exerciseId of [f.press, f.squat, f.plank])
    await f.user.mutation(api.workouts.addExercise, { workoutId, exerciseId, sets: 2 });
  const active = (await f.user.query(api.workouts.active, {}))!;
  for (const s of active.exercises.flatMap((e) => e.sets)) {
    vi.setSystemTime(Date.now() + 60_000);
    await f.user.mutation(api.workouts.completeSet, { setId: s._id, weightKg, reps: 5 });
  }
  return workoutId;
}

async function bytesRead(sessions: number, weightKg: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  const meter = new Meter();
  const f = await workoutFixture((glob) => meter.modules(glob) as typeof glob);
  await trainedFor(f, sessions);
  const workoutId: Id<'workouts'> = await train(f, weightKg);
  await f.user.mutation(api.workouts.finish, { workoutId });
  await f.user.mutation(api.workouts.remove, { workoutId });
  const read = (name: string) => meter.tally.get(name)!.read;
  return { finish: read('./workouts:finish'), remove: read('./workouts:remove') };
}

describe('what one workout reads does not grow with the years behind it', () => {
  test('finishing, with a new record in every exercise', { timeout: 60_000 }, async () => {
    const [few, many] = [await bytesRead(4, 120), await bytesRead(80, 120)];
    expect(few.finish).toBeGreaterThan(0);
    expect(many.finish).toBe(few.finish);
  });

  test('finishing without a record, then deleting it', { timeout: 60_000 }, async () => {
    const [few, many] = [await bytesRead(4, 90), await bytesRead(80, 90)];
    expect(few.remove).toBeGreaterThan(0);
    expect(many).toEqual(few);
  });
});
