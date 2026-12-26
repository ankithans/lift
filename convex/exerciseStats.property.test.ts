import type { GenericValidator, ObjectType, PropertyValidators } from 'convex/values';
import fc from 'fast-check';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import * as training from './core/workouts';
import { runMutationCommand, type MutationCommand } from './lib/commands';
import { DAY, HOUR, trainingState, workoutFixture, type Fixture } from './workouts.fixture';

afterEach(() => vi.useRealTimers());

const T0 = Date.parse('2026-06-01T08:00:00Z');
const MINUTE = 60_000;

const set = fc.record({
  kind: fc.constantFrom('working' as const, 'working' as const, 'working' as const, 'warmup' as const),
  value: fc.constantFrom<{ weightKg?: number; reps?: number; durationSec?: number }>(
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
  {
    weight: 2,
    arbitrary: fc.record({ op: fc.constant('import' as const), slots, hoursAgo: fc.integer({ min: 0, max: 60 }) }),
  },
  { weight: 4, arbitrary: fc.record({ op: fc.constant('undo' as const), at: pick }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant('forgetBestScore' as const), exercise: pick }) },
);
const steps = fc.array(fc.record({ step, agent: fc.boolean() }), { minLength: 2, maxLength: 14, size: 'large' });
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

type Act = ReturnType<typeof actor>;
const actor =
  (f: Fixture, agent: boolean) =>
  async <A extends PropertyValidators, V extends GenericValidator>(cmd: MutationCommand<A, V>, args: ObjectType<A>) =>
    await f.t.run((ctx) =>
      runMutationCommand(ctx, cmd, { userId: f.me, actor: agent ? 'agent' : 'user', actorName: 'Claude' }, args),
    );

async function train(f: Fixture, act: Act, now: { at: number }, e: Extract<Step, { op: 'train' }>) {
  const exercises = [f.press, f.squat];
  const workoutId = await act(training.startWorkout, {});
  for (const s of e.slots) {
    const exerciseId = exercises[s.exercise % 2];
    const weId = await act(training.addWorkoutExercise, { workoutId, exerciseId, sets: s.sets.length });
    const added = (await mine(f)).sets.filter((x) => x.workoutExerciseId === weId);
    for (const [i, wanted] of s.sets.entries()) {
      vi.setSystemTime((now.at += e.wait * MINUTE));
      await act(training.updateSet, { setId: added[i]._id, kind: wanted.kind });
      await act(training.completeSet, { setId: added[i]._id, ...wanted.value });
    }
  }
  if (e.finish % 4) await act(training.finishWorkout, { workoutId });
}

async function undoOne(f: Fixture, at: number) {
  const changes = (await f.user.query(api.activity.feed, {})).items.filter((i) => i.undo === 'ready');
  const change = choose(changes, at);
  if (!change) return false;
  try {
    await f.user.mutation(api.activity.undo, { id: change._id });
    return true;
  } catch (error) {
    if (!/changed again since|first: it changed|no longer there/.test(String(error))) throw error;
    return false;
  }
}

const asLogged = (wanted: Slots) => wanted.map((s) => s.sets.map((x) => ({ kind: x.kind, ...x.value })));

async function importOne(f: Fixture, startedAt: number, wanted: Slots) {
  await f.t.mutation(internal.importer.importHistory, {
    email: 'me@example.com',
    source: 'test',
    sessions: [
      {
        externalId: `at-${startedAt}`,
        title: 'Imported',
        startedAt,
        finishedAt: startedAt + HOUR,
        exercises: asLogged(wanted).map((sets, i) => ({ slug: ['press', 'squat'][wanted[i].exercise % 2], sets })),
      },
    ],
  });
}

async function changeSet(act: Act, setId: Id<'sets'>, e: Step) {
  if (e.op === 'edit') await act(training.updateSet, { setId, kind: e.set.kind, ...e.set.value });
  if (e.op === 'removeSet') await act(training.removeSet, { setId });
  if (e.op === 'untick') await act(training.uncompleteSet, { setId });
  if (e.op === 'tick') await act(training.completeSet, { setId });
}

async function play(f: Fixture, wanted: { step: Step; agent: boolean }[]) {
  const now = { at: Date.now() };
  const exercises = [f.press, f.squat];
  for (const { step: e, agent } of wanted) {
    const act = actor(f, agent);
    vi.setSystemTime((now.at += 7 * HOUR));
    const { active, completed, sets, slots: rows, stats } = await mine(f);
    if (e.op === 'train') await train(f, act, now, e);
    else if (e.op === 'undo') await undoOne(f, e.at);
    else if (e.op === 'import') await importOne(f, now.at - e.hoursAgo * HOUR, e.slots);
    else if (e.op === 'log') {
      const startedAt = now.at - e.hoursAgo * HOUR;
      const logged = asLogged(e.slots).map((s, i) => ({
        exerciseId: exercises[e.slots[i].exercise % 2],
        sets: s,
      }));
      await act(training.logWorkout, {
        workout: { title: 'Log', startedAt, finishedAt: startedAt + e.lasts * HOUR, exercises: logged },
      });
    } else if (e.op === 'delete' || e.op === 'deleteNewest') {
      const w = e.op === 'delete' ? choose(active ? [...completed, active] : completed, e.at) : completed.at(-1);
      if (w) await act(training.discardWorkout, { workoutId: w._id });
    } else if (e.op === 'move') {
      const w = choose(completed, e.at);
      const startedAt = (w?.startedAt ?? 0) + e.by * HOUR;
      if (w) await act(training.updateWorkout, { workoutId: w._id, startedAt, finishedAt: startedAt + e.lasts * HOUR });
    } else if (e.op === 'swap') {
      const row = choose(rows, e.at);
      if (row)
        await act(training.swapWorkoutExercise, {
          workoutExerciseId: row._id,
          exerciseId: exercises[e.exercise % 2],
        });
    } else if (e.op === 'forgetBestScore') {
      const row = choose(stats, e.exercise);
      if (row) await f.t.run((ctx) => ctx.db.patch(row._id, { bestScore: undefined }));
    } else {
      const inHistory = (s: (typeof sets)[number]) => completed.some((w) => w._id === s.workoutId);
      const inActive = (s: (typeof sets)[number]) => s.done && s.workoutId === active?._id;
      const set = choose(
        sets.filter((s) => inActive(s) || inHistory(s)),
        e.at,
      );
      if (set) await changeSet(act, set._id, e);
    }
  }
}

async function counted(f: Fixture) {
  const { stats, workouts, sets } = await trainingState(f.t, f.me);
  const exerciseOf = new Map((await mine(f)).sets.map((s) => [s._id, s.exerciseId]));
  return { stats, workouts, sets: sets.map((s) => ({ ...s, exerciseId: exerciseOf.get(s.id)! })) };
}

async function expectSameAsFullRecount(f: Fixture) {
  const kept = await counted(f);
  const rows = (await mine(f)).stats;
  const isTrusted = (id: Id<'exercises'>) => rows.find((r) => r.exerciseId === id)?.bestScore !== undefined;
  const trusted = <T extends { exerciseId: Id<'exercises'> }>(xs: T[]) => xs.filter((x) => isTrusted(x.exerciseId));
  await f.t.mutation(internal.importer.rebuildStats, { email: 'me@example.com' });
  const full = await counted(f);
  expect(trusted(kept.stats)).toEqual(trusted(full.stats));
  expect(trusted(kept.sets)).toEqual(trusted(full.sets));
  if (kept.sets.every((s) => isTrusted(s.exerciseId))) expect(kept.workouts).toEqual(full.workouts);
  return trusted(kept.stats);
}

async function history(run: (f: Fixture) => Promise<void>) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  const f = await workoutFixture();
  await run(f);
  return await expectSameAsFullRecount(f);
}

type Log = { startedAt: number; finishedAt?: number; sets: { weightKg?: number; reps?: number; kind?: 'warmup' }[] };
const log = (f: Fixture, { startedAt, finishedAt = startedAt + HOUR, sets }: Log) =>
  f.user.mutation(api.workouts.log, {
    workout: { title: 'Log', startedAt, finishedAt, exercises: [{ exerciseId: f.press, sets }] },
  });
const statsRow = (f: Fixture) => f.t.run((ctx) => ctx.db.query('exerciseStats').first());

const easy = { kind: 'working' as const, value: { weightKg: 60, reps: 8 } };
const lastWorkoutOfBoth: Step = {
  op: 'train',
  slots: [
    { exercise: 0, sets: [easy] },
    { exercise: 1, sets: [easy] },
  ],
  wait: 1,
  finish: 1,
};

describe('exercise stats and record marks kept up workout by workout', () => {
  test('equal a full recount after any sequence of training, logging, importing, moving, editing, undoing and deleting', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await fc.assert(
      fc.asyncProperty(steps, fc.boolean(), async (wanted, finishBoth) => {
        vi.setSystemTime(T0);
        const f = await workoutFixture();
        await play(f, wanted);
        if (finishBoth) {
          await play(f, [{ step: lastWorkoutOfBoth, agent: false }]);
          expect((await mine(f)).stats.map((r) => r.bestScore === undefined)).toEqual([false, false]);
        }
        await expectSameAsFullRecount(f);
      }),
      { numRuns: 300 },
    );
  }, 120_000);

  test('and after an agent’s change is undone, whatever the person edited in between', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const weightKg = fc.integer({ min: 9, max: 12 }).map((tens) => tens * 10);
    const pressed = weightKg.map((kg) => [
      { exercise: 0, sets: [{ kind: 'working' as const, value: { weightKg: kg, reps: 5 } }] },
    ]);
    const trained = pressed.map((slots): Step => ({ op: 'train', slots, wait: 1, finish: 1 }));
    const edited = fc
      .record({ at: pick, kg: weightKg })
      .map(({ at, kg }): Step => ({ op: 'edit', at, set: { kind: 'working', value: { weightKg: kg, reps: 5 } } }));
    const deleted = pick.map((at): Step => ({ op: 'delete', at }));
    const done = (agent: boolean, max: number, ...one: fc.Arbitrary<Step>[]) =>
      fc.array(fc.record({ step: fc.oneof(...one), agent: fc.constant(agent) }), { minLength: 1, maxLength: max });
    let undone = 0;
    await fc.assert(
      fc.asyncProperty(
        done(false, 2, trained),
        done(true, 1, trained, trained, edited, deleted),
        done(false, 2, edited, edited, trained, deleted),
        done(false, 4, trained, edited),
        async (before, byAgent, since, after) => {
          vi.setSystemTime(T0);
          const f = await workoutFixture();
          await play(f, [...before, ...byAgent, ...since]);
          if (await undoOne(f, 0)) undone++;
          await play(f, after);
          await expectSameAsFullRecount(f);
        },
      ),
      { numRuns: 300 },
    );
    expect(undone).toBeGreaterThan(50);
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

  const imported = (f: Fixture, startedAt: number, weightKg: number) =>
    importOne(f, startedAt, [{ exercise: 0, sets: [{ kind: 'working', value: { weightKg, reps: 5 } }] }]);

  test('an import nobody rebuilt after is counted by the next finish, its records too', async () => {
    const [row] = await history(async (f) => {
      await log(f, { startedAt: T0 - 9 * DAY, sets: [{ weightKg: 100, reps: 5 }] });
      await imported(f, T0 - 10 * DAY, 120);
      await log(f, { startedAt: T0 - 2 * DAY, sets: [{ weightKg: 90, reps: 5 }] });
      await log(f, { startedAt: T0 - DAY, sets: [{ weightKg: 110, reps: 5 }] });
    });
    expect(row).toMatchObject({ bestWeightKg: 120, totalSets: 4 });
  });

  test('an import before the first workout is counted by the first finish', async () => {
    const [row] = await history(async (f) => {
      await imported(f, T0 - 10 * DAY, 100);
      await log(f, { startedAt: T0 - DAY, sets: [{ weightKg: 110, reps: 5 }] });
    });
    expect(row).toMatchObject({ bestWeightKg: 110, totalSets: 2 });
  });

  describe('an exercise that comes only after the 400th set of a workout', () => {
    const long = async (f: Fixture) =>
      await f.user.mutation(api.workouts.log, {
        workout: {
          title: 'Long',
          startedAt: T0 - 5 * DAY,
          finishedAt: T0 - 5 * DAY + HOUR,
          exercises: [
            { exerciseId: f.squat, sets: Array.from({ length: 400 }, () => ({ weightKg: 60, reps: 5 })) },
            { exerciseId: f.press, sets: [{ weightKg: 130, reps: 5 }] },
          ],
        },
      });
    const pressAfter = async (run: (f: Fixture, workoutId: Id<'workouts'>) => Promise<unknown>) => {
      let press: Id<'exercises'> | null = null;
      const rows = await history(async (f) => {
        press = f.press;
        await log(f, { startedAt: T0 - 9 * DAY, sets: [{ weightKg: 100, reps: 5 }] });
        await run(f, await long(f));
        await log(f, { startedAt: T0 - 2 * DAY, sets: [{ weightKg: 90, reps: 5 }] });
        await log(f, { startedAt: T0 - DAY, sets: [{ weightKg: 95, reps: 5 }] });
      });
      return rows.find((r) => r.exerciseId === press)!;
    };

    test('counts when it is finished', async () => {
      expect(await pressAfter(async () => null)).toMatchObject({ bestWeightKg: 130, totalSets: 4 });
    });

    test('stops counting when it is deleted', async () => {
      const row = await pressAfter((f, workoutId) => f.user.mutation(api.workouts.remove, { workoutId }));
      expect(row).toMatchObject({ bestWeightKg: 100, totalSets: 3 });
    });

    test('moves with it to another time', async () => {
      const startedAt = T0 - 20 * DAY;
      const row = await pressAfter((f, workoutId) =>
        f.user.mutation(api.workouts.update, { workoutId, startedAt, finishedAt: startedAt + HOUR }),
      );
      expect(row).toMatchObject({ bestWeightKg: 130, totalSets: 4 });
      expect(row.bestSetAt).toBeLessThan(T0 - 19 * DAY);
    });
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
