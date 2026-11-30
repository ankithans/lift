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
    dim: true,
  });
  const meta = await t.query(api.screenView.meta, { token });
  expect(meta?.control).toMatchObject({
    mode: 'week',
    cycleSec: 60,
    note: 'Deep work',
    noteTone: 'focus',
    noteUntil: until,
    dim: true,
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
