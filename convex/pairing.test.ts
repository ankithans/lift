/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { exportJWK, exportPKCS8, generateKeyPair } from 'jose';
import { beforeAll, expect, test } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api, internal } from './_generated/api';

const modules = import.meta.glob('./**/*.ts');

// Convex Auth signs sessions with the deployment's key; a test deployment gets its own.
beforeAll(async () => {
  const keys = await generateKeyPair('RS256', { extractable: true });
  process.env.JWT_PRIVATE_KEY = (await exportPKCS8(keys.privateKey)).trimEnd().replace(/\n/g, ' ');
  process.env.JWKS = JSON.stringify({ keys: [{ use: 'sig', ...(await exportJWK(keys.publicKey)) }] });
  process.env.CONVEX_SITE_URL = 'https://test.convex.site';
});

async function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const userId = await t.run((ctx) => ctx.db.insert('users', { name: 'Ankit' }));
  return { t, userId, user: t.withIdentity({ subject: `${userId}|session` }) };
}

type Tokens = { token: string; refreshToken: string };
const signIn = (t: ReturnType<typeof convexTest>, secret: string) =>
  t.action(api.auth.signIn, { provider: 'device', params: { secret } }) as Promise<{ tokens?: Tokens | null }>;

test('a device pairs: start, approve on the web, sign in once as that person', async () => {
  const { t, userId, user } = await setup();
  const started = await t.action(api.pairing.start, { device: '  iPhone   18 Pro ' });
  expect(started.code).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  expect(started.url).toBe(`https://lift.ankithans.com/pair/${started.code}`);

  // Not approved yet: the device waits, and signing in is refused.
  expect(await t.query(api.pairing.status, { secret: started.secret })).toBe('pending');
  expect((await signIn(t, started.secret)).tokens).toBeNull();
  // Signed out, the page learns nothing; signed in, it sees the device (and lowercase codes work).
  await expect(t.query(api.pairing.lookup, { code: started.code })).rejects.toThrow('Not signed in');
  expect(await user.query(api.pairing.lookup, { code: started.code.toLowerCase().replace('-', ' ') })).toMatchObject({
    deviceName: 'iPhone 18 Pro',
    approved: false,
  });

  expect(await user.mutation(api.pairing.approve, { code: started.code })).toEqual({ deviceName: 'iPhone 18 Pro' });
  // Approving twice is harmless.
  expect(await user.mutation(api.pairing.approve, { code: started.code })).toEqual({ deviceName: 'iPhone 18 Pro' });
  expect(await t.query(api.pairing.status, { secret: started.secret })).toBe('approved');

  // The device signs in: an ordinary Convex Auth session of this person, not an API token.
  const { tokens } = await signIn(t, started.secret);
  expect(tokens?.token.split('.')).toHaveLength(3);
  expect(tokens?.refreshToken).toBeTruthy();
  const sessions = await t.run((ctx) => ctx.db.query('authSessions').collect());
  expect(sessions.map((s) => s.userId)).toEqual([userId]);
  expect(await t.run((ctx) => ctx.db.query('apiTokens').collect())).toHaveLength(0);

  // Redeemed once: the row is gone, and the secret signs in no one else.
  expect(await t.query(api.pairing.status, { secret: started.secret })).toBe('expired');
  expect(await t.run((ctx) => ctx.db.query('devicePairings').collect())).toHaveLength(0);
  expect((await signIn(t, started.secret)).tokens).toBeNull();
});

test('a flood of made-up secrets cannot stop an approved device from signing in', async () => {
  const { t, user, userId } = await setup();
  const { code, secret } = await t.action(api.pairing.start, { device: 'Pixel' });
  await user.mutation(api.pairing.approve, { code });
  for (let i = 0; i < 40; i++) {
    expect(await t.mutation(internal.pairing.redeem, { secret: `made-up-secret-${i}`.padEnd(43, 'x') })).toBeNull();
  }
  expect(await t.mutation(internal.pairing.redeem, { secret })).toEqual({ userId, deviceName: 'Pixel' });
});

test('a wrong secret redeems nothing, a bad code is refused, another person cannot take it, and pairings expire', async () => {
  const { t, user } = await setup();
  const { code, secret } = await t.action(api.pairing.start, { device: '' });
  expect(await t.run((ctx) => ctx.db.query('devicePairings').first())).toMatchObject({ deviceName: 'a device' });
  await user.mutation(api.pairing.approve, { code });

  expect(await t.mutation(internal.pairing.redeem, { secret: `${secret.slice(0, -2)}xx` })).toBeNull();
  expect(await t.query(api.pairing.status, { secret: 'short' })).toBe('expired');
  await expect(user.mutation(api.pairing.approve, { code: 'nope' })).rejects.toThrow(/8-character code/);
  await expect(t.mutation(api.pairing.approve, { code })).rejects.toThrow('Not signed in');

  const otherId = await t.run((ctx) => ctx.db.insert('users', { name: 'Someone else' }));
  const other = t.withIdentity({ subject: `${otherId}|other` });
  expect(await other.query(api.pairing.lookup, { code })).toBeNull();
  await expect(other.mutation(api.pairing.approve, { code })).rejects.toThrow(/expired/);

  // Ten minutes on, the code is dead even though it was approved.
  await t.run(async (ctx) => {
    const row = (await ctx.db.query('devicePairings').collect())[0];
    await ctx.db.patch(row._id, { createdAt: Date.now() - 11 * 60 * 1000 });
  });
  expect(await t.query(api.pairing.status, { secret })).toBe('expired');
  expect(await t.mutation(internal.pairing.redeem, { secret })).toBeNull();
});
