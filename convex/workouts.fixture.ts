/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import type { Id } from './_generated/dataModel';

const modules = import.meta.glob('./**/*.ts');

export const HOUR = 3600_000;
export const DAY = 24 * HOUR;

export async function workoutFixture(wrap = (glob: typeof modules): typeof modules => glob) {
  const t = convexTest(schema, wrap(modules));
  rateLimiter.register(t);
  const ids = await t.run(async (ctx) => {
    const me = await ctx.db.insert('users', { email: 'me@example.com' });
    const other = await ctx.db.insert('users', { email: 'other@example.com' });
    for (const userId of [me, other])
      await ctx.db.insert('profiles', { userId, unit: 'kg', weekStartsOn: 0, defaultRestSec: 120, onboardedAt: 1 });
    const exercise = (slug: string, primaryGroups: string[], secondaryGroups: string[], timed = false) =>
      ctx.db.insert('exercises', {
        slug,
        name: slug,
        aliases: [],
        muscles: [],
        primaryGroups,
        secondaryGroups,
        categories: [],
        equipment: [],
        kind: 'compound',
        tracking: timed ? 'duration' : 'weight_reps',
        unilateral: false,
        steps: [],
        cues: [],
        defaults: { sets: 3, repLow: 8, repHigh: 12, restSec: 90 },
        listed: true,
        searchText: slug,
        source: 'test',
      });
    return {
      me,
      other,
      press: await exercise('press', ['Chest'], ['Triceps']),
      squat: await exercise('squat', ['Quads'], ['Glutes']),
      plank: await exercise('plank', ['Abs'], [], true),
    };
  });
  return {
    t,
    ...ids,
    user: t.withIdentity({ subject: `${ids.me}|session` }),
    stranger: t.withIdentity({ subject: `${ids.other}|session` }),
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
