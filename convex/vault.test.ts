/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { internal } from './_generated/api';
import type { Id, TableNames } from './_generated/dataModel';
import { open, openTokens, SEALED } from './lib/vault';

const modules = import.meta.glob('./**/*.ts');
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const SECRETS = [
  'whoop-access-PLAIN',
  'whoop-refresh-PLAIN',
  'gcal-access-PLAIN',
  'gcal-refresh-PLAIN',
  'spotify-access-PLAIN',
  'spotify-refresh-PLAIN',
];

function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}

async function everyDocumentAsTheDashboardShowsIt(t: ReturnType<typeof setup>) {
  return await t.run(async (ctx) => {
    const rows: unknown[] = [];
    for (const table of Object.keys(schema.tables) as TableNames[])
      for await (const row of ctx.db.query(table)) rows.push(row);
    return JSON.stringify(rows);
  });
}

async function connectAll(t: ReturnType<typeof setup>, userId: Id<'users'>) {
  await t.mutation(internal.whoopStore.install, {
    userId,
    whoopUserId: 7,
    accessToken: 'whoop-access-PLAIN',
    refreshToken: 'whoop-refresh-PLAIN',
    expiresAt: 9e15,
    scope: 'offline',
  });
  const now = Date.now();
  const gstate = await t.run((ctx) =>
    ctx.db.insert('calendarStates', { userId, stateHash: 'g', returnTo: '/', expiresAt: now + 60_000, used: true }),
  );
  await t.mutation(internal.calendar.install, {
    stateId: gstate,
    userId,
    email: 'a@example.com',
    accessToken: 'gcal-access-PLAIN',
    refreshToken: 'gcal-refresh-PLAIN',
    expiresAt: 9e15,
    scope: 's',
  });
  const mstate = await t.run((ctx) =>
    ctx.db.insert('musicStates', {
      userId,
      provider: 'spotify',
      stateHash: 'm',
      returnTo: '/',
      expiresAt: now + 60_000,
      used: true,
    }),
  );
  await t.mutation(internal.musicStore.install, {
    stateId: mstate,
    userId,
    provider: 'spotify',
    accessToken: 'spotify-access-PLAIN',
    refreshToken: 'spotify-refresh-PLAIN',
    expiresAt: 9e15,
    scope: 'streaming',
  });
}

describe('the vault: OAuth tokens are sealed at rest', () => {
  test('connecting WHOOP, Google Calendar and Spotify stores no token in plain text', async () => {
    vi.useFakeTimers();
    const t = setup();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'a@example.com' }));
    await connectAll(t, userId);
    const everything = await everyDocumentAsTheDashboardShowsIt(t);
    for (const secret of SECRETS) expect(everything).not.toContain(secret);
    expect(await t.query(internal.vault.audit, {})).toEqual([
      { table: 'whoopConnections', rows: 1, plaintextFields: 0 },
      { table: 'musicConnections', rows: 1, plaintextFields: 0 },
      { table: 'calendarConnections', rows: 1, plaintextFields: 0 },
      { table: 'items', rows: 0, plaintextFields: 0 },
      { table: 'healthRecords', rows: 0, plaintextFields: 0 },
      { table: 'notes', rows: 0, plaintextFields: 0 },
    ]);
    const opened = await t.run(async (ctx) => {
      const w = (await ctx.db.query('whoopConnections').first())!;
      const m = (await ctx.db.query('musicConnections').first())!;
      const c = (await ctx.db.query('calendarConnections').first())!;
      return [
        await openTokens(ctx, 'whoopConnections', w),
        await openTokens(ctx, 'musicConnections', m),
        await openTokens(ctx, 'calendarConnections', c),
      ].flatMap((x) => [x.accessToken, x.refreshToken]);
    });
    expect(opened.sort()).toEqual([...SECRETS].sort());
    const keys = await t.run((ctx) => ctx.db.query('userKeys').collect());
    expect(keys).toHaveLength(1);
    expect(keys[0].wrapped.startsWith('mk1:')).toBe(true);
  });

  test('a sealed token opens only for its owner, its field, and the master key that wrapped it', async () => {
    vi.useFakeTimers();
    const t = setup();
    const a = await t.run((ctx) => ctx.db.insert('users', { email: 'a@example.com' }));
    const b = await t.run((ctx) => ctx.db.insert('users', { email: 'b@example.com' }));
    await connectAll(t, a);
    await t.mutation(internal.whoopStore.install, {
      userId: b,
      whoopUserId: 8,
      accessToken: 'b-access',
      refreshToken: 'b-refresh',
      expiresAt: 9e15,
      scope: 'offline',
    });
    const stolen = await t.run(async (ctx) => {
      const w = (await ctx.db
        .query('whoopConnections')
        .withIndex('by_userId', (q) => q.eq('userId', a))
        .unique())!;
      return w.accessToken;
    });
    expect(stolen.startsWith(SEALED)).toBe(true);
    await expect(t.run((ctx) => open(ctx, b, 'whoopConnections', 'accessToken', stolen))).rejects.toThrow(
      /could not be opened/,
    );
    await expect(t.run((ctx) => open(ctx, a, 'whoopConnections', 'refreshToken', stolen))).rejects.toThrow(
      /could not be opened/,
    );
    await expect(t.run((ctx) => open(ctx, a, 'calendarConnections', 'accessToken', stolen))).rejects.toThrow(
      /could not be opened/,
    );
    expect(await t.run((ctx) => open(ctx, a, 'whoopConnections', 'accessToken', stolen))).toBe('whoop-access-PLAIN');
    vi.stubEnv('LIFT_VAULT_KEY', btoa('a-different-master-key-32-bytes!!'));
    await expect(t.run((ctx) => open(ctx, a, 'whoopConnections', 'accessToken', stolen))).rejects.toThrow(
      /LIFT_VAULT_KEY/,
    );
  });

  test('without a master key nothing is stored: connecting fails instead of falling back to plain text', async () => {
    const t = setup();
    vi.stubEnv('LIFT_VAULT_KEY', '');
    const userId = await t.run((ctx) => ctx.db.insert('users', {}));
    await expect(
      t.mutation(internal.whoopStore.install, {
        userId,
        whoopUserId: 9,
        accessToken: 'x',
        refreshToken: 'y',
        expiresAt: 1,
        scope: 'offline',
      }),
    ).rejects.toThrow(/LIFT_VAULT_KEY/);
    expect(await t.run((ctx) => ctx.db.query('whoopConnections').collect())).toEqual([]);
  });

  test('the migration seals every legacy plain-text token in place, and the audit proves none is left', async () => {
    vi.useFakeTimers();
    const t = setup();
    const users = await t.run(async (ctx) => {
      const ids = [];
      for (let i = 0; i < 3; i++) {
        const userId = await ctx.db.insert('users', {});
        ids.push(userId);
        await ctx.db.insert('whoopConnections', {
          userId,
          whoopUserId: i,
          accessToken: `legacy-whoop-access-${i}`,
          refreshToken: `legacy-whoop-refresh-${i}`,
          expiresAt: 1,
          scope: 'offline',
          status: 'connected',
          connectedAt: 1,
        });
        await ctx.db.insert('musicConnections', {
          userId,
          provider: 'youtube',
          accessToken: `legacy-yt-access-${i}`,
          refreshToken: '',
          expiresAt: 1,
          scope: '',
          status: 'reconnect',
          connectedAt: 1,
        });
        await ctx.db.insert('calendarConnections', {
          userId,
          accessToken: `legacy-gcal-access-${i}`,
          refreshToken: `legacy-gcal-refresh-${i}`,
          expiresAt: 1,
          scope: 's',
          status: 'connected',
          connectedAt: 1,
        });
      }
      return ids;
    });
    expect((await t.query(internal.vault.audit, {})).map((r) => r.plaintextFields)).toEqual([6, 3, 6, 0, 0, 0]);
    await t.mutation(internal.vault.migrate, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await t.query(internal.vault.audit, {})).map((r) => r.plaintextFields)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(await everyDocumentAsTheDashboardShowsIt(t)).not.toMatch(/legacy-/);
    const back = await t.run(async (ctx) => {
      const c = (await ctx.db
        .query('calendarConnections')
        .withIndex('by_userId', (q) => q.eq('userId', users[2]))
        .unique())!;
      return await openTokens(ctx, 'calendarConnections', c);
    });
    expect([back.accessToken, back.refreshToken]).toEqual(['legacy-gcal-access-2', 'legacy-gcal-refresh-2']);
    await t.mutation(internal.vault.migrate, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(
      await t.run(async (ctx) => {
        const c = (await ctx.db.query('calendarConnections').first())!;
        return await openTokens(ctx, 'calendarConnections', c);
      }),
    ).toMatchObject({ accessToken: 'legacy-gcal-access-0' });
  });

  test("deleting a person's key makes what was sealed for them unreadable", async () => {
    vi.useFakeTimers();
    const t = setup();
    const userId = await t.run((ctx) => ctx.db.insert('users', {}));
    await connectAll(t, userId);
    await t.run(async (ctx) => {
      for (const k of await ctx.db.query('userKeys').collect()) await ctx.db.delete(k._id);
    });
    await expect(
      t.run(async (ctx) => openTokens(ctx, 'whoopConnections', (await ctx.db.query('whoopConnections').first())!)),
    ).rejects.toThrow(/no vault key/);
  });
});
