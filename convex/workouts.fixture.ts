import type { Id } from './_generated/dataModel';
import { exercise, lift, signedIn, type Glob } from './lift.fixture';

export const HOUR = 3600_000;
export const DAY = 24 * HOUR;

export async function workoutFixture(wrap = (glob: Glob): Glob => glob) {
  const t = lift(wrap);
  const ids = await t.run(async (ctx) => {
    const me = await ctx.db.insert('users', { email: 'me@example.com' });
    const other = await ctx.db.insert('users', { email: 'other@example.com' });
    for (const userId of [me, other])
      await ctx.db.insert('profiles', { userId, unit: 'kg', weekStartsOn: 0, defaultRestSec: 120, onboardedAt: 1 });
    const ex = (slug: string, primaryGroups: string[], secondaryGroups: string[], tracking?: 'duration') =>
      exercise(ctx, slug, { primaryGroups, secondaryGroups, ...(tracking && { tracking }) });
    return {
      me,
      other,
      press: await ex('press', ['Chest'], ['Triceps']),
      squat: await ex('squat', ['Quads'], ['Glutes']),
      plank: await ex('plank', ['Abs'], [], 'duration'),
    };
  });
  return {
    t,
    ...ids,
    user: signedIn(t, ids.me),
    stranger: signedIn(t, ids.other),
  };
}

export type Fixture = Awaited<ReturnType<typeof workoutFixture>>;
export type SetValues = { weightKg?: number; reps?: number; durationSec?: number; kind?: 'warmup' | 'working' };

export async function trainingState(t: Fixture['t'], userId: Id<'users'>) {
  return await t.run(async (ctx) => {
    const stats = await ctx.db
      .query('exerciseStats')
      .withIndex('by_userId_and_exerciseId', (q) => q.eq('userId', userId))
      .collect();
    const workouts = await ctx.db
      .query('workouts')
      .withIndex('by_userId_and_startedAt', (q) => q.eq('userId', userId))
      .collect();
    const sets = [];
    for (const w of workouts)
      for (const s of await ctx.db
        .query('sets')
        .withIndex('by_workoutId', (q) => q.eq('workoutId', w._id))
        .collect())
        sets.push({ id: s._id, isPr: Boolean(s.isPr) });
    return {
      stats: stats
        .filter((s) => s.totalSets > 0)
        .map(({ _id, _creationTime, ...rest }) => rest)
        .sort((a, b) => a.exerciseId.localeCompare(b.exerciseId)),
      workouts: workouts.map((w) => ({ id: w._id, status: w.status, stats: w.stats })),
      sets: sets.sort((a, b) => a.id.localeCompare(b.id)),
    };
  });
}
