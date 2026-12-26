import type { GenericValidator, ObjectType, PropertyValidators } from 'convex/values';
import fc from 'fast-check';
import { vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import * as training from '../../convex/core/workouts';
import { runMutationCommand, type MutationCommand } from '../../convex/lib/commands';
import { HOUR, type Fixture } from '../../convex/workouts.fixture';

const MINUTE = 60_000;

const set = fc.record({
  kind: fc.constantFrom('working' as const, 'working' as const, 'working' as const, 'warmup' as const),
  value: fc.constantFrom<{ weightKg?: number; reps?: number; durationSec?: number }>(
    { weightKg: 100, reps: 5 },
    { weightKg: 110, reps: 5 },
    { weightKg: 120, reps: 15 },
    { weightKg: 135, reps: 10 },
    { weightKg: 60 },
    { reps: 12 },
    { durationSec: 90 },
    { durationSec: 45 },
    {},
  ),
});
const slots = fc.array(fc.record({ exercise: fc.nat(), sets: fc.array(set, { minLength: 1, maxLength: 3 }) }), {
  minLength: 1,
  maxLength: 3,
});
const pick = fc.nat();
const hours = fc.integer({ min: -30, max: 30 });
const hoursAgo = fc.integer({ min: 0, max: 60 });
const op = <T extends string>(name: T) => ({ op: fc.constant(name) });

const step = fc.oneof(
  { weight: 7, arbitrary: fc.record({ ...op('train'), slots, wait: fc.constantFrom(0, 1, 9), finish: pick }) },
  { weight: 3, arbitrary: fc.record({ ...op('log'), slots, hoursAgo, lasts: fc.constantFrom(-1, 0, 1, 20, 40) }) },
  { weight: 2, arbitrary: fc.record({ ...op('import'), slots, hoursAgo }) },
  { weight: 1, arbitrary: fc.record({ ...op('rebuild') }) },
  { weight: 2, arbitrary: fc.record({ ...op('delete'), at: pick }) },
  { weight: 2, arbitrary: fc.record({ ...op('deleteNewest') }) },
  { weight: 2, arbitrary: fc.record({ ...op('move'), at: pick, by: hours, lasts: hours }) },
  { weight: 3, arbitrary: fc.record({ ...op('edit'), at: pick, set }) },
  { weight: 2, arbitrary: fc.record({ ...op('removeSet'), at: pick }) },
  { weight: 1, arbitrary: fc.record({ ...op('untick'), at: pick }) },
  { weight: 1, arbitrary: fc.record({ ...op('tick'), at: pick }) },
  { weight: 3, arbitrary: fc.record({ ...op('swap'), at: pick, exercise: pick }) },
  { weight: 1, arbitrary: fc.record({ ...op('removeSlot'), at: pick }) },
  { weight: 5, arbitrary: fc.record({ ...op('undo'), at: pick }) },
);
export type Step = typeof step extends fc.Arbitrary<infer S> ? S : never;
export type Move = { step: Step; agent: boolean };
type Slots = Extract<Step, { op: 'log' }>['slots'];
export const history = fc.array(fc.record({ step, agent: fc.boolean() }), {
  minLength: 3,
  maxLength: 16,
  size: 'large',
});

const choose = <T>(xs: T[], i: number): T | null => (xs.length ? xs[i % xs.length] : null);
const exercisesOf = (f: Fixture) => [f.press, f.squat, f.plank];
const SLUGS = ['press', 'squat', 'plank'];

export async function everything(f: Fixture) {
  return await f.t.run(async (ctx) => ({
    workouts: await ctx.db.query('workouts').collect(),
    slots: await ctx.db.query('workoutExercises').collect(),
    sets: await ctx.db.query('sets').collect(),
    stats: (await ctx.db.query('exerciseStats').collect()).map(({ countedBy: _, ...row }) => row),
    activity: await ctx.db.query('activity').collect(),
    snapshots: await ctx.db.query('activityChanges').collect(),
  }));
}

function actor(f: Fixture, agent: boolean) {
  const caller = { userId: f.me, actor: agent ? ('agent' as const) : ('user' as const), actorName: 'Claude' };
  return async <A extends PropertyValidators, V extends GenericValidator>(
    cmd: MutationCommand<A, V>,
    args: ObjectType<A>,
  ) => await f.t.run((ctx) => runMutationCommand(ctx, cmd, caller, args));
}
type Act = ReturnType<typeof actor>;

async function train(f: Fixture, act: Act, e: Extract<Step, { op: 'train' }>) {
  const answers = [];
  const workoutId = await act(training.startWorkout, {});
  for (const s of e.slots) {
    const exerciseId = exercisesOf(f)[s.exercise % 3];
    const weId = await act(training.addWorkoutExercise, { workoutId, exerciseId, sets: s.sets.length });
    const added = (await everything(f)).sets.filter((x) => x.workoutExerciseId === weId);
    for (const [i, wanted] of s.sets.entries()) {
      vi.setSystemTime(Date.now() + e.wait * MINUTE);
      await act(training.updateSet, { setId: added[i]._id, kind: wanted.kind });
      answers.push(await act(training.completeSet, { setId: added[i]._id, ...wanted.value }));
    }
  }
  if (e.finish % 4) await act(training.finishWorkout, { workoutId });
  return answers;
}

async function undo(f: Fixture, at: number) {
  const change = choose(
    (await f.user.query(api.activity.feed, {})).items.filter((i) => i.undo === 'ready'),
    at,
  );
  if (!change) return 'nothing to undo';
  try {
    return await f.user.mutation(api.activity.undo, { id: change._id });
  } catch (error) {
    if (!/changed again since|first: it changed|no longer there/.test(String(error))) throw error;
    return String(error);
  }
}

const valuesOf = (s: Slots[number]) => s.sets.map((x) => ({ kind: x.kind, ...x.value }));

async function importOne(f: Fixture, startedAt: number, wanted: Slots) {
  const exercises = wanted.map((s) => ({ slug: SLUGS[s.exercise % 3], sets: valuesOf(s) }));
  const session = { externalId: `at-${startedAt}`, title: 'Imported', startedAt, finishedAt: startedAt + HOUR };
  await f.t.mutation(internal.importer.importHistory, {
    email: 'me@example.com',
    source: 'test',
    sessions: [{ ...session, exercises }],
  });
}

async function changeSet(act: Act, setId: Id<'sets'>, e: Step) {
  if (e.op === 'edit') return await act(training.updateSet, { setId, kind: e.set.kind, ...e.set.value });
  if (e.op === 'removeSet') return await act(training.removeSet, { setId });
  if (e.op === 'untick') return await act(training.uncompleteSet, { setId });
  return await act(training.completeSet, { setId });
}

export async function play(f: Fixture, { step: e, agent }: Move): Promise<unknown> {
  const act = actor(f, agent);
  const now = Date.now();
  const { workouts, slots: rows, sets } = await everything(f);
  const live = new Set(workouts.map((w) => w._id));
  const completed = workouts.filter((w) => w.status === 'completed').sort((a, b) => a.startedAt - b.startedAt);
  switch (e.op) {
    case 'train':
      return await train(f, act, e);
    case 'undo':
      return await undo(f, e.at);
    case 'import':
      return await importOne(f, now - e.hoursAgo * HOUR, e.slots);
    case 'rebuild':
      return await f.t.mutation(internal.importer.rebuildStats, { email: 'me@example.com' });
    case 'log': {
      const startedAt = now - e.hoursAgo * HOUR;
      const exercises = e.slots.map((s) => ({ exerciseId: exercisesOf(f)[s.exercise % 3], sets: valuesOf(s) }));
      const workout = { title: 'Log', startedAt, finishedAt: startedAt + e.lasts * HOUR, exercises };
      return await act(training.logWorkout, { workout });
    }
    case 'delete':
    case 'deleteNewest': {
      const w = e.op === 'delete' ? choose(workouts, e.at) : completed.at(-1);
      return w ? await act(training.discardWorkout, { workoutId: w._id }) : null;
    }
    case 'move': {
      const w = choose(completed, e.at);
      const startedAt = (w?.startedAt ?? 0) + e.by * HOUR;
      const finishedAt = startedAt + e.lasts * HOUR;
      return w ? await act(training.updateWorkout, { workoutId: w._id, startedAt, finishedAt }) : null;
    }
    case 'swap':
    case 'removeSlot': {
      const row = choose(rows, e.at);
      if (!row || !live.has(row.workoutId)) return null;
      const workoutExerciseId = row._id;
      if (e.op === 'removeSlot') return await act(training.removeWorkoutExercise, { workoutExerciseId });
      const exerciseId = exercisesOf(f)[e.exercise % 3];
      return await act(training.swapWorkoutExercise, { workoutExerciseId, exerciseId });
    }
    default: {
      const set = choose(
        sets.filter((s) => live.has(s.workoutId)),
        e.at,
      );
      return set ? await changeSet(act, set._id, e) : null;
    }
  }
}
