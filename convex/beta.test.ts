/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, expect, test } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api } from './_generated/api';
import { cleanEmail } from './beta';

const modules = import.meta.glob('./**/*.ts');

async function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const adminId = await t.run((ctx) => ctx.db.insert('users', { name: 'Ankit', email: 'Admin@Example.com' }));
  const otherId = await t.run((ctx) => ctx.db.insert('users', { name: 'Ann', email: 'ann@example.com' }));
  return {
    t,
    admin: t.withIdentity({ subject: `${adminId}|session` }),
    other: t.withIdentity({ subject: `${otherId}|session` }),
  };
}

const ann = { name: '  Ann   Lee ', email: ' Ann@Example.COM ', platform: 'ios' as const, usesAi: true, whoop: false };

afterEach(() => {
  delete process.env.LIFT_ADMINS;
  delete process.env.BETA_TESTFLIGHT_URL;
});

test('an address is cleaned, or refused when it is not one', () => {
  expect(cleanEmail(' A@B.co ')).toBe('a@b.co');
  for (const bad of ['', 'a', 'a@b', 'a b@c.de', '@c.de', 'a@.de'] as const) expect(cleanEmail(bad)).toBeNull();
});

test('anyone joins signed out; joining again updates the same row and answers the same', async () => {
  const { t } = await setup();
  expect(await t.mutation(api.beta.join, ann)).toEqual({ ok: true });
  expect(
    await t.mutation(api.beta.join, { ...ann, email: 'ann@example.com', platform: 'android', whoop: true }),
  ).toEqual({ ok: true });
  const rows = await t.run((ctx) => ctx.db.query('betaSignups').collect());
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    name: 'Ann Lee',
    email: 'ann@example.com',
    platform: 'android',
    usesAi: true,
    whoop: true,
    status: 'waiting',
  });
});

test('a sign-up without a name or with a bad address is refused with words a person can act on', async () => {
  const { t } = await setup();
  await expect(t.mutation(api.beta.join, { ...ann, name: '   ' })).rejects.toThrow(/Add your name/);
  await expect(t.mutation(api.beta.join, { ...ann, email: 'nope' })).rejects.toThrow(/doesn’t look right/);
});

test('one address cannot be rewritten in a loop', async () => {
  const { t } = await setup();
  for (let i = 0; i < 3; i++) await t.mutation(api.beta.join, ann);
  await expect(t.mutation(api.beta.join, ann)).rejects.toThrow(/Try again in a minute/);
});

test('only an account in LIFT_ADMINS sees the list or changes it', async () => {
  const { t, admin, other } = await setup();
  await t.mutation(api.beta.join, ann);
  process.env.LIFT_ADMINS = 'someone@else.com, admin@example.com';

  await expect(t.query(api.beta.admin, {})).rejects.toThrow(/Not signed in/);
  expect(await other.query(api.beta.admin, {})).toEqual({ admin: false });
  const [row] = await t.run((ctx) => ctx.db.query('betaSignups').collect());
  await expect(other.mutation(api.beta.setStatus, { ids: [row._id], status: 'invited' })).rejects.toThrow(/admins/);
  await expect(other.mutation(api.beta.remove, { id: row._id })).rejects.toThrow(/admins/);

  const seen = await admin.query(api.beta.admin, {});
  expect(seen).toMatchObject({ admin: true, links: { ios: null, android: null }, truncated: false });
  expect(seen.admin && seen.signups.map((s) => s.email)).toEqual(['ann@example.com']);
});

test('an admin marks people invited, which sends nothing and keeps when they were first invited', async () => {
  const { t, admin } = await setup();
  process.env.LIFT_ADMINS = 'admin@example.com';
  process.env.BETA_TESTFLIGHT_URL = 'https://testflight.apple.com/join/TEST';
  await t.mutation(api.beta.join, ann);
  await t.mutation(api.beta.join, { ...ann, name: 'Bo', email: 'bo@example.com', platform: 'android' });
  const ids = (await t.run((ctx) => ctx.db.query('betaSignups').collect())).map((r) => r._id);

  expect(await admin.mutation(api.beta.setStatus, { ids, status: 'invited' })).toBe(2);
  expect(await admin.mutation(api.beta.setStatus, { ids, status: 'invited' })).toBe(0);
  const first = await t.run((ctx) => ctx.db.get(ids[0]));
  expect(first?.invitedAt).toBeTypeOf('number');

  await admin.mutation(api.beta.setStatus, { ids: [ids[0]], status: 'joined' });
  expect((await t.run((ctx) => ctx.db.get(ids[0])))?.invitedAt).toBe(first?.invitedAt);
  await admin.mutation(api.beta.setStatus, { ids: [ids[1]], status: 'waiting' });
  expect((await t.run((ctx) => ctx.db.get(ids[1])))?.invitedAt).toBeUndefined();

  const seen = await admin.query(api.beta.admin, {});
  expect(seen.admin && seen.links.ios).toBe('https://testflight.apple.com/join/TEST');

  await admin.mutation(api.beta.remove, { id: ids[0] });
  expect(await t.run((ctx) => ctx.db.query('betaSignups').collect())).toHaveLength(1);
});
