import { getFunctionName, type FunctionReference } from 'convex/server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Storage, Store } from '../../mobile/app.contract.d.ts';
import { setZone } from '../../mobile/data/core.ts';

type Set = { _id: string; done: boolean; order: number; reps?: number; weightKg?: number };
type Ex = { _id: string; sets: Set[]; repLow?: number; exercise: { tracking: string } };

const lift = vi.hoisted(() => ({
  online: true,
  ran: [] as { name: string; args: Record<string, unknown> }[],
  failNext: '' as string,
  workout: { _id: 'w1', exercises: [] as Ex[] },
  made: 0,
}));

vi.mock('../../mobile/data/core.ts', async (load) => {
  const core = await load<typeof import('../../mobile/data/core.ts')>();
  const mutate = async (ref: FunctionReference<'mutation'>, args: Record<string, unknown>) => {
    const name = getFunctionName(ref);
    if (!lift.online || lift.failNext === name) {
      lift.failNext = '';
      throw new core.LiftError('offline', 'Can’t reach Lift.');
    }
    lift.ran.push({ name, args });
    if (name === 'workouts:addSet') {
      const id = `new${++lift.made}`;
      const we = lift.workout.exercises.find((x) => x._id === args.workoutExerciseId);
      we?.sets.push({ _id: id, done: false, order: we.sets.length });
      return id;
    }
    if (name === 'workouts:addExercise') {
      const id = `we-new${++lift.made}`;
      lift.workout.exercises.push({
        _id: id,
        repLow: 10,
        exercise: { tracking: 'reps' },
        sets: [{ _id: `${id}-s`, done: false, order: 0 }],
      });
      return id;
    }
    if (name === 'workouts:completeSet') {
      for (const s of lift.workout.exercises.flatMap((x) => x.sets)) if (s._id === args.setId) s.done = true;
    }
    return null;
  };
  return {
    ...core,
    mutate,
    write: (ref: FunctionReference<'mutation'>, args: Record<string, unknown>) => core.replyOf(mutate(ref, args)),
    read: <T>(_rev: number, _ref: unknown, _args: unknown, shape: (v: never) => T) =>
      shape(structuredClone(lift.workout) as never),
  };
});

const store = {} as Store;
const storage = {} as Storage;
const history = async () => (await import('../../mobile/data/history.ts')).sources;

beforeEach(() => {
  lift.online = true;
  lift.ran = [];
  lift.failNext = '';
  lift.made = 0;
  lift.workout = {
    _id: 'w1',
    exercises: [
      {
        _id: 'we1',
        repLow: 8,
        exercise: { tracking: 'weight_reps' },
        sets: [{ _id: 's1', done: true, order: 0, reps: 8, weightKg: 60 }],
      },
    ],
  };
});

test('new times are the clock times of that day there, daylight saving or not', async () => {
  setZone('America/New_York', Date.UTC(2026, 2, 1));
  const app = await history();
  await app.historyRetime(['w1', '2026-03-08', '12:00', '13:00'], store, storage);
  expect(lift.ran.at(-1)?.args).toMatchObject({
    startedAt: Date.UTC(2026, 2, 8, 16),
    finishedAt: Date.UTC(2026, 2, 8, 17),
  });
});

test('a finish before the start is that time on the next day there, across a clock change', async () => {
  setZone('America/New_York', Date.UTC(2026, 2, 1));
  const app = await history();
  await app.historyRetime(['w1', '2026-03-07', '23:00', '03:00'], store, storage);
  expect(lift.ran.at(-1)?.args).toMatchObject({
    startedAt: Date.UTC(2026, 2, 8, 4),
    finishedAt: Date.UTC(2026, 2, 8, 7),
  });
});

test('a new title is sent alone, so it never carries an older note back', async () => {
  const app = await history();
  await app.historyRename(['w1', 'title', 'Heavy Push'], store, storage);
  await app.historyRename(['w1', 'notes', 'Felt strong'], store, storage);
  expect(lift.ran.map((r) => r.args)).toEqual([
    { workoutId: 'w1', title: 'Heavy Push' },
    { workoutId: 'w1', notes: 'Felt strong' },
  ]);
});

test('a set added to a past workout whose completion failed is finished on retry, not added twice', async () => {
  const app = await history();
  lift.failNext = 'workouts:completeSet';
  const first = await app.historyAddSet(['w1', 'we1', 1], store, storage);
  expect(first.ok).toBe(false);
  const again = await app.historyAddSet(['w1', 'we1', 2], store, storage);
  expect(again.ok).toBe(true);
  expect(lift.ran.filter((r) => r.name === 'workouts:addSet')).toHaveLength(1);
  expect(lift.workout.exercises[0].sets.map((s) => [s._id, s.done])).toEqual([
    ['s1', true],
    ['new1', true],
  ]);
  expect(lift.ran.at(-1)).toMatchObject({
    name: 'workouts:completeSet',
    args: { setId: 'new1', reps: 8, weightKg: 60 },
  });
});

test('an exercise added to a past workout whose set failed to finish is finished on retry, not added twice', async () => {
  const app = await history();
  lift.failNext = 'workouts:completeSet';
  const first = await app.historyAddExercise(['w1', 'ex9', 1], store, storage);
  expect(first.ok).toBe(false);
  const again = await app.historyAddExercise(['w1', 'ex9', 2], store, storage);
  expect(again.ok).toBe(true);
  expect(lift.ran.filter((r) => r.name === 'workouts:addExercise')).toHaveLength(1);
  expect(lift.workout.exercises.flatMap((x) => x.sets.map((s) => [s._id, s.done]))).toEqual([
    ['s1', true],
    ['we-new1-s', true],
  ]);
});
