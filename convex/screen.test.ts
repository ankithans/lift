/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api, internal } from './_generated/api';

const modules = import.meta.glob('./**/*.ts');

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
