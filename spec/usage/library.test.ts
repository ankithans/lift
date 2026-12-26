/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { TEMPLATES } from '../../convex/data/templates';
import schema from '../../convex/schema';
import { Meter } from './meter';

const modules = import.meta.glob('../../convex/**/*.ts');
const KB = 1000;

async function training() {
  const meter = new Meter();
  const t = convexTest(schema, meter.modules(modules) as typeof modules);
  await t.mutation(internal.seed.syncLibrary, {});
  const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'ann@example.com' }));
  const as = t.withIdentity({ subject: `${userId}|s` });
  await as.mutation(api.profile.ensure, {});
  const own = await as.mutation(api.library.create, { name: 'A row of their own', primaryGroups: ['Back'] });
  await as.mutation(api.programs.startFromTemplate, { template: TEMPLATES[0].key });
  const program = await as.query(api.programs.active, {});
  const day = program?.days.find((d) => d.exercises.length > 3);
  const work = async () => {
    const workoutId = await as.mutation(api.workouts.start, { programDayId: day?._id });
    await as.mutation(api.workouts.addExercise, { workoutId, exerciseId: own });
    const active = await as.query(api.workouts.active, {});
    for (const set of (active?.exercises ?? []).flatMap((e) => e.sets))
      await as.mutation(api.workouts.completeSet, { setId: set._id, weightKg: 40, reps: 8 });
    return workoutId;
  };
  const done = await work();
  await as.mutation(api.workouts.finish, { workoutId: done });
  await work();
  const forgetCards = () =>
    t.run(async (ctx) => {
      for (const card of await ctx.db.query('exerciseCards').collect()) await ctx.db.delete(card._id);
    });
  const reads = async (ask: () => Promise<unknown>) => {
    meter.tally.clear();
    const answer = await ask();
    return { answer, bytes: [...meter.tally.values()].reduce((sum, x) => sum + x.read, 0) };
  };
  return { as, done, forgetCards, reads };
}

test('the library, a workout and its history answer the same with cards as without, and the library reads a third as much', async () => {
  const { as, done, forgetCards, reads } = await training();
  const asks = {
    library: () => as.query(api.library.search, {}),
    chest: () => as.query(api.library.search, { group: 'Chest' }),
    recent: () => as.query(api.library.recent, {}),
    history: () => as.query(api.workouts.list, { paginationOpts: { numItems: 20, cursor: null } }),
    past: () => as.query(api.workouts.get, { workoutId: done }),
    active: () => as.query(api.workouts.active, {}),
    muscles: () => as.query(api.progress.muscles, { from: 0, to: 4e12 }),
    records: () => as.query(api.progress.prs, {}),
    program: () => as.query(api.programs.active, {}),
  };
  const all = async () => {
    const seen: Partial<Record<keyof typeof asks, { answer: unknown; bytes: number }>> = {};
    for (const name of Object.keys(asks) as (keyof typeof asks)[]) seen[name] = await reads(asks[name]);
    return seen;
  };
  const withCards = await all();
  await forgetCards();
  const without = await all();
  for (const name of Object.keys(asks) as (keyof typeof asks)[]) {
    expect(withCards[name]?.answer, name).toEqual(without[name]?.answer);
    expect(withCards[name]?.answer, name).toBeTruthy();
  }
  expect(withCards.library?.bytes).toBeLessThan(180 * KB);
  expect(withCards.library?.bytes).toBeLessThan((without.library?.bytes ?? 0) / 3);
});
