/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import { internal } from '../../convex/_generated/api';
import schema from '../../convex/schema';
import { Meter } from './meter';

const modules = import.meta.glob('../../convex/**/*.ts');
const KB = 1000;

async function lift() {
  const meter = new Meter();
  const t = convexTest(schema, meter.modules(modules) as typeof modules);
  const deploy = async () => {
    meter.tally.clear();
    const library = await t.mutation(internal.seed.syncLibrary, {});
    await t.mutation(internal.activity.backfillMarks, {});
    const bytes = [...meter.tally.values()].reduce((sum, x) => sum + x.read + x.written, 0);
    return { library, bytes };
  };
  return { t, deploy };
}

test('a deploy that changes nothing in the library reads and writes next to nothing', async () => {
  const { t, deploy } = await lift();
  const userId = await t.run((ctx) => ctx.db.insert('users', {}));
  await t.run(async (ctx) => {
    for (let i = 0; i < 100; i++)
      await ctx.db.insert('activity', {
        userId,
        actor: 'agent',
        actorName: 'Claude',
        command: 'update_block',
        summary: 'moved a block',
        at: Date.now(),
        touched: [`block-${i}`],
      });
  });
  const first = await deploy();
  expect(first.library.inserted).toBeGreaterThan(300);
  expect(first.bytes).toBeGreaterThan(400 * KB);
  const second = await deploy();
  expect(second.library).toEqual({ inserted: 0, updated: 0 });
  expect(second.bytes).toBeLessThan(1 * KB);
});

test('a library that changed writes only the exercises that differ', async () => {
  const { t, deploy } = await lift();
  await deploy();
  const slug = await t.run(async (ctx) => {
    const version = await ctx.db
      .query('appliedVersions')
      .withIndex('by_name', (q) => q.eq('name', 'library'))
      .unique();
    const row = (await ctx.db.query('exercises').take(5))[4];
    await ctx.db.patch(row._id, { name: 'An older name' });
    const card = await ctx.db
      .query('exerciseCards')
      .withIndex('by_exerciseId', (q) => q.eq('exerciseId', row._id))
      .unique();
    await ctx.db.patch(card!._id, { name: 'An older name' });
    await ctx.db.patch(version!._id, { version: 'an older library' });
    return row.slug;
  });
  expect((await deploy()).library).toEqual({ inserted: 0, updated: 1 });
  const [now, cards] = await t.run(async (ctx) => [
    await ctx.db
      .query('exercises')
      .withIndex('by_slug', (q) => q.eq('slug', slug))
      .unique(),
    (await ctx.db.query('exerciseCards').collect()).filter((card) => card.slug === slug),
  ]);
  expect(now?.name).not.toBe('An older name');
  expect(cards.map((card) => card.name)).toEqual([now?.name]);
});
