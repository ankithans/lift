/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api } from './_generated/api';
import { sha256Hex } from './tokens';

const modules = import.meta.glob('./**/*.ts');

const post = (t: ReturnType<typeof convexTest>, path: string, body: unknown) =>
  t.fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('a device pairs: start, approve on the web, claim the token once', async () => {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const userId = await t.run((ctx) => ctx.db.insert('users', { name: 'Ankit' }));
  const user = t.withIdentity({ subject: `${userId}|session` });

  const started = (await (await post(t, '/app/pair/start', { device: '  iPhone   18 Pro ' })).json()) as {
    code: string; secret: string; url: string; expiresAt: number;
  };
  expect(started.code).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  expect(started.url).toBe(`https://lift.ankithans.com/pair/${started.code}`);

  // Not approved yet.
  expect(await (await post(t, '/app/pair/poll', { secret: started.secret })).json()).toEqual({ status: 'pending', code: started.code });
  // Signed out, the page learns nothing; signed in, it sees the device (and lowercase codes work).
  expect(await t.query(api.pairing.lookup, { code: started.code })).toBeNull();
  expect(await user.query(api.pairing.lookup, { code: started.code.toLowerCase().replace('-', ' ') })).toMatchObject({
    deviceName: 'iPhone 18 Pro', approved: false,
  });

  expect(await user.action(api.pairing.approve, { code: started.code })).toEqual({ deviceName: 'iPhone 18 Pro' });
  // Approving twice is harmless.
  expect(await user.action(api.pairing.approve, { code: started.code })).toEqual({ deviceName: 'iPhone 18 Pro' });

  const claimed = (await (await post(t, '/app/pair/poll', { secret: started.secret })).json()) as { status: string; token: string };
  expect(claimed.status).toBe('approved');
  expect(claimed.token).toMatch(/^lift_/);
  // The token is an ordinary API token of this user, listed in Settings.
  const tokens = await t.run((ctx) => ctx.db.query('apiTokens').collect());
  expect(tokens).toHaveLength(1);
  expect(tokens[0]).toMatchObject({ userId, name: 'Lift app · iPhone 18 Pro', tokenHash: await sha256Hex(claimed.token) });
  // Claimed once: the row and its plaintext are gone.
  expect(await (await post(t, '/app/pair/poll', { secret: started.secret })).json()).toEqual({ status: 'expired' });
  expect(await t.run((ctx) => ctx.db.query('devicePairings').collect())).toHaveLength(0);
});

test('a wrong secret claims nothing, a bad code is refused, and pairings expire', async () => {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const userId = await t.run((ctx) => ctx.db.insert('users', { name: 'Ankit' }));
  const user = t.withIdentity({ subject: `${userId}|session` });
  const { code, secret } = (await (await post(t, '/app/pair/start', {})).json()) as { code: string; secret: string };
  await user.action(api.pairing.approve, { code });

  expect(await (await post(t, '/app/pair/poll', { secret: `${secret.slice(0, -2)}xx` })).json()).toEqual({ status: 'expired' });
  expect((await post(t, '/app/pair/poll', { secret: 'short' })).status).toBe(400);
  await expect(user.action(api.pairing.approve, { code: 'nope' })).rejects.toThrow(/8-character code/);
  await expect(t.action(api.pairing.approve, { code })).rejects.toThrow(/Sign in/);

  // Ten minutes on, the code is dead even though it was approved.
  await t.run(async (ctx) => {
    const row = (await ctx.db.query('devicePairings').collect())[0];
    await ctx.db.patch(row._id, { createdAt: Date.now() - 11 * 60 * 1000 });
  });
  expect(await (await post(t, '/app/pair/poll', { secret })).json()).toEqual({ status: 'expired' });
});
