/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { internal } from './_generated/api';

const modules = import.meta.glob('./**/*.ts');

test('the reviewer account gets a program, past workouts, body weight and a planner, once', async () => {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  await t.mutation(internal.seed.syncLibrary, {});
  await expect(t.mutation(internal.reviewer.seed, { email: 'review@lift.ankithans.com' })).rejects.toThrow(
    'No account',
  );
  const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'review@lift.ankithans.com', name: 'Riley' }));

  expect(await t.mutation(internal.reviewer.seed, { email: 'Review@lift.ankithans.com ' })).toMatch(/^Ready/);
  const count = () =>
    t.run(async (ctx) => ({
      workouts: (await ctx.db.query('workouts').collect()).filter(
        (w) => w.userId === userId && w.status === 'completed',
      ).length,
      weights: (await ctx.db.query('bodyMetrics').collect()).length,
      areas: (await ctx.db.query('areas').collect()).length,
      programs: (await ctx.db.query('programs').collect()).length,
    }));
  const first = await count();
  expect(first.workouts).toBeGreaterThanOrEqual(9);
  expect(first.weights).toBe(8);
  expect(first.areas).toBeGreaterThan(0);
  expect(first.programs).toBe(1);

  expect(await t.mutation(internal.reviewer.seed, { email: 'review@lift.ankithans.com' })).toContain(
    '0 new past workouts',
  );
  expect(await count()).toEqual(first);
});
