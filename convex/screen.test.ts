/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { TableNames } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import * as screenView from './screenView';
import { planAt } from '../src/components/screen/planAt';

const modules = import.meta.glob('./**/*.ts');
afterEach(() => vi.useRealTimers());

test('the remote drives the screen; the screen checks in; bad tokens see nothing', async () => {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { name: 'Ankit Hans' });
    await ctx.db.insert('profiles', {
      userId: id,
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 120,
      onboardedAt: 1,
      timezone: 'Asia/Kolkata',
    });
    return id;
  });
  const token = 'screenTokenForTests_0123456789';
  await t.mutation(internal.screen.store, { userId, token });
  const user = t.withIdentity({ subject: `${userId}|session` });

  const until = Date.now() + 3600_000;
  await user.mutation(api.screen.control, {
    mode: 'week',
    cycleSec: 60,
    note: '  Deep   work ',
    noteTone: 'focus',
    noteUntil: until,
    brightness: 140,
    theme: 'light',
    cycleModes: ['recovery', 'clock', 'recovery'],
  });
  const meta = await t.query(api.screenView.meta, { token });
  expect(meta?.control).toMatchObject({
    mode: 'week',
    cycleSec: 60,
    note: 'Deep work',
    noteTone: 'focus',
    noteUntil: until,
    brightness: 100,
    theme: 'light',
    cycleModes: ['recovery', 'clock'],
    hostSeenAt: null,
  });
  expect(meta?.control.noteSince).toBeGreaterThan(0);
  expect(meta?.timezone).toBe('Asia/Kolkata');

  await user.mutation(api.screen.control, { fullscreen: true, reload: true });
  const c2 = (await t.query(api.screenView.meta, { token }))?.control;
  expect(c2?.fullscreen).toBe(true);
  expect(c2?.reloadAt).toBeGreaterThan(0);

  await t.mutation(api.screenView.heartbeat, { token, mode: 'week', fullscreen: true });
  const link = await user.query(api.screen.myLink, {});
  expect(link?.seenMode).toBe('week');
  expect(link?.seenAt).toBeGreaterThan(0);
  expect(link?.seenFullscreen).toBe(true);

  await user.mutation(api.screen.control, { note: null, cycleSec: null });
  expect((await t.query(api.screenView.meta, { token }))?.control).toMatchObject({
    note: null,
    noteTone: null,
    noteUntil: null,
    cycleSec: null,
  });

  expect(await t.query(api.screenView.meta, { token: 'wrongTokenButLongEnough_000' })).toBeNull();
  await user.mutation(api.screen.revokeLink, {});
  expect(await t.query(api.screenView.meta, { token })).toBeNull();
});

test("a screen host reports the monitor's brightness; the remote sees it, a bad token changes nothing", async () => {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const userId = await t.run((ctx) => ctx.db.insert('users', { name: 'Ankit' }));
  const token = 'screenTokenForTests_hostReport0';
  await t.mutation(internal.screen.store, { userId, token });
  const user = t.withIdentity({ subject: `${userId}|session` });

  await t.mutation(api.screenView.hostReport, { token, brightness: 49.6 });
  const link = await user.query(api.screen.myLink, {});
  expect(link?.hostBrightness).toBe(50);
  expect(link?.hostSeenAt).toBeGreaterThan(0);
  expect((await t.query(api.screenView.meta, { token }))?.control.hostSeenAt).toBe(link?.hostSeenAt);

  await t.mutation(api.screenView.hostReport, { token: 'wrongTokenButLongEnough_000', brightness: 5 });
  expect((await user.query(api.screen.myLink, {}))?.hostBrightness).toBe(50);
});

test('the health and training screens read only with a live link', async () => {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { name: 'Ankit' });
    await ctx.db.insert('profiles', {
      userId: id,
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 120,
      timezone: 'Asia/Kolkata',
    });
    return id;
  });
  const token = 'screenTokenForTests_healthTrain';
  await t.mutation(internal.screen.store, { userId, token });

  const health = await t.query(api.screenView.health, { token, date: '2026-11-30' });
  expect(health?.status).toBe('disconnected');
  const training = await t.query(api.screenView.training, { token, at: Date.parse('2026-11-30T09:00:00Z') });
  expect(training?.program.days).toHaveLength(7);
  expect(training?.weeks.weeks).toHaveLength(8);
  expect(training?.muscles.sets).toBe(0);

  await expect(t.query(api.screenView.health, { token, date: '30-11-2026' })).rejects.toThrow('YYYY-MM-DD');
  expect(await t.query(api.screenView.health, { token: 'wrongTokenButLongEnough_000', date: '2026-11-30' })).toBeNull();
  expect(await t.query(api.screenView.training, { token: 'wrongTokenButLongEnough_000', at: 0 })).toBeNull();
});

test("the health screen sees last night's bedtime and wake time in the owner's zone", async () => {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const token = 'screenTokenForTests_sleepTimes0';
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { name: 'Ankit' });
    await ctx.db.insert('profiles', {
      userId: id,
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 120,
      timezone: 'Asia/Kolkata',
    });
    await ctx.db.insert('whoopConnections', {
      userId: id,
      whoopUserId: 1,
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: 9e15,
      scope: 'offline',
      status: 'connected',
      connectedAt: 1,
    });
    const bed = Date.parse('2026-11-29T18:10:00Z');
    const wake = Date.parse('2026-11-30T01:22:00Z');
    await ctx.db.insert('whoopRecords', {
      userId: id,
      kind: 'cycle',
      externalId: 'c1',
      startAt: bed,
      updatedAt: wake,
      scoreState: 'SCORED',
      metrics: { strain: 5 },
    });
    await ctx.db.insert('whoopRecords', {
      userId: id,
      kind: 'sleep',
      externalId: 's1',
      cycleId: 'c1',
      startAt: bed,
      endAt: wake,
      updatedAt: wake,
      scoreState: 'SCORED',
      metrics: { sleepMs: 7 * 3600e3, sleepPerformance: 81 },
    });
    return id;
  });
  await t.mutation(internal.screen.store, { userId, token });
  const health = await t.query(api.screenView.health, { token, date: '2026-11-30' });
  const night = health?.days.find((d) => d.sleepPerformance === 81);
  expect(night).toMatchObject({ bedtime: '23:40', wakeTime: '06:52', sleepHours: 7 });
});

async function tablesRead(ctx: QueryCtx, fn: unknown, args: Record<string, unknown>) {
  const tables = Object.keys(schema.tables) as TableNames[];
  const read = new Set<string>();
  const db = new Proxy(ctx.db, {
    get(target, key, receiver) {
      if (key === 'query')
        return (table: TableNames) => {
          read.add(table);
          return target.query(table);
        };
      if (key === 'get')
        return (...a: [string] | [TableNames, string]) => {
          const id = a.length === 2 ? a[1] : a[0];
          read.add(a.length === 2 ? a[0] : (tables.find((t) => target.normalizeId(t, id)) ?? '?'));
          return (target.get as (...x: unknown[]) => unknown)(...a);
        };
      const value: unknown = Reflect.get(target, key, receiver);
      return typeof value === 'function' ? (value as (...x: unknown[]) => unknown).bind(target) : value;
    },
  });
  await (fn as { _handler: (ctx: QueryCtx, args: unknown) => Promise<unknown> })._handler({ ...ctx, db }, args);
  return [...read].sort();
}

test("a screen's check-ins write only screenPresence, which the wall's views never read", async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const noon = Date.parse('2026-11-30T06:30:00Z');
  vi.setSystemTime(noon);
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { name: 'Ankit' });
    await ctx.db.insert('profiles', {
      userId: id,
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 120,
      timezone: 'Asia/Kolkata',
    });
    return id;
  });
  const token = 'screenTokenForTests_presence00';
  await t.mutation(internal.screen.store, { userId, token });
  const user = t.withIdentity({ subject: `${userId}|session` });

  const at = noon;
  const views = await t.run(async (ctx) => ({
    view: await tablesRead(ctx, screenView.view, {
      token,
      date: '2026-11-30',
      weekStart: '2026-11-30',
      nowMin: 540,
      at,
    }),
    health: await tablesRead(ctx, screenView.health, { token, date: '2026-11-30' }),
    training: await tablesRead(ctx, screenView.training, { token, at }),
  }));
  for (const read of Object.values(views)) {
    expect(read).toContain('screenLinks');
    expect(read).not.toContain('screenPresence');
  }

  const dump = () =>
    t.run(async (ctx) => {
      const out: Record<string, unknown[]> = {};
      for (const table of Object.keys(schema.tables) as TableNames[]) out[table] = await ctx.db.query(table).collect();
      return out;
    });
  const changed = (a: Record<string, unknown[]>, b: Record<string, unknown[]>) =>
    Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));

  const before = await dump();
  await t.mutation(api.screenView.heartbeat, { token, mode: 'day', fullscreen: false });
  await t.mutation(api.screenView.hostReport, { token, brightness: 30 });
  const after = await dump();
  expect(changed(before, after)).toEqual(['screenPresence']);

  vi.setSystemTime(noon + 45_000);
  await t.mutation(api.screenView.heartbeat, { token, mode: 'day', fullscreen: false });
  await t.mutation(api.screenView.hostReport, { token, brightness: 30 });
  expect(changed(after, await dump())).toEqual([]);
  vi.setSystemTime(noon + 121_000);
  await t.mutation(api.screenView.heartbeat, { token, mode: 'day', fullscreen: false });
  const seen = await user.query(api.screen.myLink, {});
  expect(Math.floor(((seen?.seenAt ?? 0) - noon) / 1000)).toBe(121);
  expect(Math.floor(((seen?.hostSeenAt ?? 0) - noon) / 1000)).toBe(0);
  await t.mutation(api.screenView.heartbeat, { token, mode: 'week', fullscreen: false });
  expect((await user.query(api.screen.myLink, {}))?.seenMode).toBe('week');

  expect(await user.query(api.screen.myLink, {})).toMatchObject({ hostBrightness: 30, seenFullscreen: false });
  await t.mutation(internal.screen.store, { userId, token: 'screenTokenForTests_presence01' });
  expect(await user.query(api.screen.myLink, {})).toMatchObject({ seenAt: null, hostSeenAt: null });
  expect((await dump()).screenPresence).toEqual([]);
});

test('clearRetiredCheckIns empties the check-in fields screenLinks used to hold, past its first page', async () => {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { name: 'Ankit' });
    await ctx.db.insert('screenLinks', { userId, token: 'screenTokenForTests_cleanNone0', createdAt: 1 });
    const ids = [];
    for (let i = 0; i < 450; i++)
      ids.push(
        await ctx.db.insert('screenLinks', {
          userId,
          token: `screenTokenForTests_cleanOld${String(i).padStart(3, '0')}`,
          createdAt: 1,
          mode: 'day',
          seenAt: 5,
          seenMode: 'day',
          seenFullscreen: true,
          hostSeenAt: 6,
          hostBrightness: 40,
        }),
      );
    return ids;
  });
  expect(await t.mutation(internal.screen.clearRetiredCheckIns, {})).toBe(199);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const links = await t.run(async (ctx) => Promise.all(ids.map((id) => ctx.db.get(id))));
  expect(links.every((l) => l?.mode === 'day')).toBe(true);
  expect(
    links.filter((l) => l?.seenAt ?? l?.seenMode ?? l?.seenFullscreen ?? l?.hostSeenAt ?? l?.hostBrightness),
  ).toEqual([]);
  expect(await t.mutation(internal.screen.clearRetiredCheckIns, {})).toBe(0);
});

test('the plan the screen works out for itself is the one `view` gives, at every quarter hour of the day', async () => {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const token = 'screenTokenForTests_planAtAllDay';
  const midnight = Date.parse('2026-11-29T18:30:00Z');
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { name: 'Ankit' });
    await ctx.db.insert('profiles', {
      userId: id,
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 120,
      timezone: 'Asia/Kolkata',
    });
    const areaId = await ctx.db.insert('areas', {
      userId: id,
      name: 'Prep',
      colorId: '3',
      order: 0,
    });
    const work = await ctx.db.insert('areas', { userId: id, name: 'Work', colorId: '9', order: 1 });
    const block = { userId: id, variant: 'standard' as const, weekdays: [0, 1, 2, 3, 4, 5, 6], kind: 'block' as const };
    await ctx.db.insert('rhythmBlocks', { ...block, areaId, start: 450, end: 600, title: 'DSA', fixed: false });
    await ctx.db.insert('rhythmBlocks', { ...block, areaId: work, start: 630, end: 930, title: 'Work', fixed: true });
    for (const [hours, recovery] of [
      [-27, 40],
      [6, 72],
    ])
      await ctx.db.insert('whoopRecords', {
        userId: id,
        kind: 'recovery',
        externalId: `r${hours}`,
        startAt: midnight + hours * 3600_000,
        updatedAt: midnight,
        scoreState: 'SCORED',
        metrics: { recovery },
      });
    return id;
  });
  await t.mutation(internal.screen.store, { userId, token });
  for (const [date, weekStart] of [
    ['2026-11-30', '2026-11-30'],
    ['2026-12-06', '2026-11-30'],
    ['2026-11-30', '2026-12-07'],
  ]) {
    const plan = (await t.query(api.screenView.plan, { token, date, weekStart }))!;
    const seen = new Set<number | null>();
    for (let nowMin = 0; nowMin < 1440; nowMin += 15) {
      const at = Date.parse(`${date}T00:00:00+05:30`) + nowMin * 60_000;
      const view = (await t.query(api.screenView.view, { token, date, weekStart, nowMin, at }))!;
      const mine = planAt(plan, nowMin, at);
      if (at >= midnight + 6 * 3600_000) expect(mine).toEqual(view);
      else expect({ ...mine, recovery: null }).toEqual({ ...view, recovery: null });
      seen.add(mine.week.scoreboard[0]?.doneMin ?? null);
    }
    if (date === weekStart) expect(seen.size).toBeGreaterThan(1);
  }
  expect(
    await t.query(api.screenView.plan, {
      token: 'wrongTokenButLongEnough_000',
      date: '2026-11-30',
      weekStart: '2026-11-30',
    }),
  ).toBeNull();
});
