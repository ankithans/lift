/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import schema from './schema';
import { internal } from './_generated/api';
import type { MutationCtx } from './_generated/server';
import * as whoopStore from './whoopStore';

const modules = import.meta.glob('./**/*.ts');
const handlerOf = (fn: unknown) => (fn as { _handler: (ctx: MutationCtx, args: unknown) => Promise<unknown> })._handler;

test('a calendar sync that finds the same busy times keeps the rows it has', async () => {
  const t = convexTest(schema, modules);
  const userId = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {});
    await ctx.db.insert('calendarConnections', {
      userId,
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: 9e15,
      scope: 's',
      status: 'connected',
      connectedAt: 1,
      lease: 'sync-1',
    });
    return userId;
  });
  const row = (date: string, title: string, startAt: number) => ({ date, title, startAt, endAt: startAt + 1800_000 });
  const rows = [row('2026-12-09', 'Standup', 1), row('2026-12-09', 'Standup', 1), row('2026-12-10', '1:1', 2)];
  const sync = (busyRows: typeof rows, lease = 'sync-1') =>
    t.mutation(internal.calendarSync.record, {
      userId,
      lease,
      writes: [],
      busy: { as: 'seen', from: '2026-12-08', to: '2026-12-16', rows: busyRows },
    });
  const stored = () =>
    t.run((ctx) =>
      ctx.db
        .query('calendarBusy')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId))
        .collect(),
    );

  await sync(rows);
  const first = await stored();
  expect(first).toHaveLength(3);
  await sync(rows);
  expect(await stored()).toEqual(first);

  await sync([row('2026-12-09', 'Standup', 1), row('2026-12-09', 'Standup', 1), row('2026-12-10', '1:1', 3)], 'old');
  expect(await stored()).toEqual(first);

  await sync([
    row('2026-12-09', 'Standup', 1),
    row('2026-12-09', 'Standup', 1),
    row('2026-12-10', 'Early', 0),
    row('2026-12-10', '1:1', 2),
  ]);
  const after = await stored();
  expect(after.map((r) => [r.date, r.title])).toEqual([
    ['2026-12-09', 'Standup'],
    ['2026-12-09', 'Standup'],
    ['2026-12-10', 'Early'],
    ['2026-12-10', '1:1'],
  ]);
  expect(after.slice(0, 2)).toEqual(first.slice(0, 2));

  await sync([row('2026-12-10', 'Early', 0)]);
  expect((await stored()).map((r) => r.title)).toEqual(['Early']);
});

test('the WHOOP sweep does not rewrite a record that has not changed', async () => {
  const t = convexTest(schema, modules);
  const connectionId = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {});
    return await ctx.db.insert('whoopConnections', {
      userId,
      whoopUserId: 7,
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: 9e15,
      scope: 'offline',
      status: 'syncing',
      connectedAt: 1,
      lease: 'sweep',
    });
  });
  const recovery = {
    kind: 'recovery' as const,
    externalId: 'c1',
    cycleId: 'c1',
    startAt: 10,
    updatedAt: 20,
    scoreState: 'SCORED' as const,
    metrics: { recovery: 61, hrv: 48 },
  };
  const writesOf = (records: (typeof recovery)[], lease = 'sweep') =>
    t.run(async (ctx) => {
      await ctx.db.patch(connectionId, { status: 'syncing', lease: 'sweep' });
      let writes = 0;
      const db = new Proxy(ctx.db, {
        get(target, key, receiver) {
          const value: unknown = Reflect.get(target, key, receiver);
          if (typeof value !== 'function') return value;
          return (...args: unknown[]) => {
            if (['insert', 'replace', 'patch', 'delete'].includes(String(key))) {
              const [first] = args as [string];
              if (first === 'whoopRecords' || ctx.db.normalizeId('whoopRecords', first)) writes++;
            }
            return (value as (...x: unknown[]) => unknown).apply(target, args);
          };
        },
      });
      await handlerOf(whoopStore.finishPage)({ ...ctx, db }, { connectionId, lease, records });
      return writes;
    });

  expect(await writesOf([recovery], 'superseded')).toBe(0);
  expect(await t.run((ctx) => ctx.db.query('whoopRecords').collect())).toEqual([]);
  expect((await t.run((ctx) => ctx.db.get(connectionId)))?.status).toBe('syncing');
  expect(await writesOf([recovery])).toBe(1);
  expect(await writesOf([recovery])).toBe(0);
  expect(await writesOf([{ ...recovery, metrics: { recovery: 61, hrv: 50 } }])).toBe(1);
  expect(await writesOf([{ ...recovery, metrics: { hrv: 50, recovery: 61 } }])).toBe(0);
});
