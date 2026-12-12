/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import { describe, expect, test } from 'vitest';
import schema from './schema';
import { api, internal } from './_generated/api';
import exercises from './data/exercises.json';
const modules = import.meta.glob('./**/*.ts');

describe('kinds the schema names', () => {
  test('a body metric of a kind Lift does not know is refused, not stored', async () => {
    const t = convexTest(schema, modules);
    const userId = await t.run(async (ctx) => await ctx.db.insert('users', {}));
    const me = t.withIdentity({ subject: `${userId}|session` });
    await me.mutation(api.progress.logBodyMetric, { kind: 'waist', value: 82 });
    const untyped = makeFunctionReference<'mutation'>('progress:logBodyMetric');
    await expect(me.mutation(untyped, { kind: 'wiast', value: 82 })).rejects.toThrow(/wiast/);
    const rows = await t.run(async (ctx) => await ctx.db.query('bodyMetrics').collect());
    expect(rows.map((r) => r.kind)).toEqual(['waist']);
  });

  test('every exercise in the library has a kind the schema allows', async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.seed.syncLibrary, {});
    const kinds = await t.run(async (ctx) => (await ctx.db.query('exercises').collect()).map((e) => e.kind));
    expect(kinds).toHaveLength(exercises.length);
  });
});

test('measurement percentages cannot exceed 100 or round to zero', async () => {
  const t = convexTest(schema, modules);
  const userId = await t.run(async (ctx) => await ctx.db.insert('users', {}));
  const me = t.withIdentity({ subject: `${userId}|session` });
  for (const value of [150, 0.01])
    await expect(me.mutation(api.progress.logBodyMetric, { kind: 'bodyFat', value })).rejects.toThrow(/body fat/i);
  await me.mutation(api.progress.logBodyMetric, { kind: 'bodyFat', value: 19.62 });
  expect((await me.query(api.progress.bodyMetrics, { kind: 'bodyFat' })).map((r) => r.value)).toEqual([19.6]);
});
