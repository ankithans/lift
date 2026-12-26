/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api, internal } from './_generated/api';
import { dateKey, matchingWorkout } from './whoop/model';
import { parseRecord } from './whoop/api';
import { verifySignature } from './whoop/signature';
import { openTokens, SEALED } from './lib/vault';
import { syncFrom } from './whoopStore';
import type { Id } from './_generated/dataModel';
const modules = import.meta.glob('./**/*.ts');
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const sensor = {
  kind: 'workout' as const,
  externalId: 'sport-1',
  startAt: 1000,
  endAt: 61000,
  updatedAt: 61000,
  scoreState: 'SCORED' as const,
  sport: 'strength trainer',
  metrics: { strain: 9.8, avgHr: 123, kilojoule: 450 },
};

describe('WHOOP ownership, calendar dates and deduplication', () => {
  test('only overlapping strength sessions deduplicate', () => {
    const w = { _id: 'lift', startedAt: 1000, finishedAt: 61000, status: 'completed' };
    expect(matchingWorkout(sensor, [w])).toBe('lift');
    expect(matchingWorkout({ ...sensor, sport: 'running' }, [w])).toBeUndefined();
    expect(matchingWorkout({ ...sensor, startAt: 50000, endAt: 100000 }, [w])).toBeUndefined();
    expect(matchingWorkout({ ...sensor, startAt: 20000, endAt: 30000 }, [w])).toBeUndefined();
  });
  test('cycle start follows IANA timezone including DST, sleep sums actual stages', () => {
    expect(dateKey(Date.parse('2026-10-22T00:30:00Z'), 'America/Los_Angeles')).toBe('2026-10-21');
    expect(dateKey(Date.parse('2026-03-08T10:30:00Z'), 'America/Los_Angeles')).toBe('2026-03-08');
    const r = parseRecord('sleep', {
      id: 's',
      cycle_id: 1,
      start: '2026-10-21T20:00Z',
      end: '2026-10-22T04:00Z',
      updated_at: '2026-10-22T05:00Z',
      score_state: 'SCORED',
      score: {
        stage_summary: {
          total_light_sleep_time_milli: 100,
          total_slow_wave_sleep_time_milli: 200,
          total_rem_sleep_time_milli: 300,
          total_awake_time_milli: 400,
        },
      },
    });
    expect(r.metrics.sleepMs).toBe(600);
    expect(
      parseRecord('sleep', {
        ...{ id: 'p', start: '2026-10-21T20:00Z', updated_at: '2026-10-22T05:00Z' },
        score_state: 'PENDING_SCORE',
        score: { sleep_performance_percentage: 0 },
      }).metrics,
    ).toEqual({});
  });
  test('one week query scopes all readings and matching history to the signed-in owner', async () => {
    const t = convexTest(schema, modules);
    const [u, other, w] = await t.run(async (ctx) => {
      const u = await ctx.db.insert('users', { email: 'one@test.local' }),
        other = await ctx.db.insert('users', { email: 'two@test.local' });
      await ctx.db.insert('whoopConnections', {
        userId: u,
        whoopUserId: 123,
        accessToken: 'server-only-access',
        refreshToken: 'server-only-refresh',
        expiresAt: 9e15,
        scope: 'offline',
        status: 'connected',
        connectedAt: 1,
      });
      const w = await ctx.db.insert('workouts', {
        userId: u,
        title: 'Push',
        status: 'completed',
        startedAt: Date.parse('2026-10-22T07:00Z'),
        finishedAt: Date.parse('2026-10-22T08:00Z'),
        source: 'user',
      });
      const at = Date.parse('2026-10-22T05:00Z');
      await ctx.db.insert('whoopRecords', {
        userId: u,
        kind: 'cycle',
        externalId: '1',
        startAt: at,
        updatedAt: at,
        scoreState: 'SCORED',
        metrics: { strain: 10 },
      });
      await ctx.db.insert('whoopRecords', {
        userId: u,
        kind: 'recovery',
        cycleId: '1',
        externalId: '1',
        startAt: at,
        updatedAt: at,
        scoreState: 'SCORED',
        metrics: { recovery: 48, hrv: 62, rhr: 55 },
      });
      await ctx.db.insert('whoopRecords', {
        userId: u,
        kind: 'sleep',
        cycleId: '1',
        externalId: 's',
        startAt: at,
        updatedAt: at,
        scoreState: 'SCORED',
        metrics: { sleepMs: 27e6 },
      });
      await ctx.db.insert('whoopRecords', {
        userId: u,
        ...sensor,
        startAt: Date.parse('2026-10-22T07:00Z'),
        endAt: Date.parse('2026-10-22T08:00Z'),
      });
      return [u, other, w] as const;
    });
    const args = { start: Date.parse('2026-10-19T00:00Z'), end: Date.parse('2026-10-26T00:00Z'), timezone: 'UTC' };
    const owner = t.withIdentity({ subject: `${u}|session` }),
      stranger = t.withIdentity({ subject: `${other}|session` });
    const data = await owner.query(api.whoop.week, args);
    expect(data.days[0].metrics.recovery).toBe(48);
    expect(data.days[0].activities).toHaveLength(0);
    expect(data.days[0].linked[0].liftWorkoutId).toBe(w);
    expect(JSON.stringify(data)).not.toMatch(/server-only|accessToken|refreshToken/);
    expect((await stranger.query(api.whoop.week, args)).status).toBe('disconnected');
    expect(await stranger.query(api.whoop.forWorkout, { workoutId: w })).toEqual([]);
    expect(await owner.query(api.whoop.forWorkout, { workoutId: w })).toHaveLength(1);
    // Today's independent lookup overlaps this week's end when browsing last week.
    const overlap = await owner.query(api.whoop.week, {
      ...args,
      end: Date.parse('2026-10-23T00:00Z'),
      todayAt: Date.parse('2026-10-23T00:00Z'),
    });
    expect(overlap.days.find((d) => d.date === '2026-10-22')?.linked).toHaveLength(1);
    await expect(t.query(api.whoop.week, args)).rejects.toThrow('Not signed in');
  });
  test('OAuth states are single use and expire', async () => {
    const t = convexTest(schema, modules);
    const u = await t.run((ctx) => ctx.db.insert('users', {}));
    await t.mutation(internal.whoopStore.saveState, { userId: u, stateHash: 'hash', returnTo: 'http://localhost/' });
    expect(await t.mutation(internal.whoopStore.consumeState, { stateHash: 'hash' })).not.toBeNull();
    expect(await t.mutation(internal.whoopStore.consumeState, { stateHash: 'hash' })).toBeNull();
    await t.run((ctx) =>
      ctx.db.insert('whoopStates', { userId: u, stateHash: 'expired', expiresAt: 0, returnTo: 'http://localhost/' }),
    );
    expect(await t.mutation(internal.whoopStore.consumeState, { stateHash: 'expired' })).toBeNull();
  });
  test('concurrent workers cannot refresh twice; an uncertain expired refresh requires reconnect', async () => {
    const t = convexTest(schema, modules);
    const id = await t.run(async (ctx) => {
      const u = await ctx.db.insert('users', {});
      return await ctx.db.insert('whoopConnections', {
        userId: u,
        whoopUserId: 9,
        accessToken: 'old',
        refreshToken: 'old-refresh',
        expiresAt: 0,
        scope: 'offline',
        status: 'syncing',
        connectedAt: 1,
        job: { start: 1, end: 2, resource: 0 },
      });
    });
    expect(await t.mutation(internal.whoopStore.claim, { connectionId: id, lease: 'one' })).not.toBeNull();
    expect(await t.mutation(internal.whoopStore.claim, { connectionId: id, lease: 'two' })).toBeNull();
    expect(await t.mutation(internal.whoopStore.beginRefresh, { connectionId: id, lease: 'one' })).toBe(true);
    expect(await t.mutation(internal.whoopStore.beginRefresh, { connectionId: id, lease: 'one' })).toBe(false);
    expect(
      await t.mutation(internal.whoopStore.tokens, {
        connectionId: id,
        lease: 'other',
        accessToken: 'stale',
        refreshToken: 'burned',
        expiresAt: 1,
      }),
    ).toBe(false);
    expect(
      await t.mutation(internal.whoopStore.tokens, {
        connectionId: id,
        lease: 'one',
        accessToken: 'rotated',
        refreshToken: 'rotated-refresh',
        expiresAt: 999999,
      }),
    ).toBe(true);
    expect(await sealedRefresh(t, id)).toBe('rotated-refresh');
    await t.run((ctx) => ctx.db.patch(id, { refreshInFlight: true, leaseUntil: 0 }));
    expect(await t.mutation(internal.whoopStore.claim, { connectionId: id, lease: 'three' })).toBeNull();
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('reconnect');
  });
});

test('webhook signatures reject alteration, wrong keys and expired timestamps', async () => {
  const timestamp = '1792665000000',
    body = '{"user_id":123,"id":"sleep-uuid","type":"recovery.updated"}',
    secret = 'test-signing-secret';
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signed = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(timestamp + body)));
  const signature = btoa(String.fromCharCode(...signed));
  expect(await verifySignature(body, timestamp, signature, secret, Number(timestamp))).toBe(true);
  expect(await verifySignature(body + ' ', timestamp, signature, secret, Number(timestamp))).toBe(false);
  expect(await verifySignature(body, timestamp, signature, 'wrong', Number(timestamp))).toBe(false);
  expect(await verifySignature(body, timestamp, signature, secret, Number(timestamp) + 300001)).toBe(false);
});

test('v2 recovery webhook uses the sleep UUID, deduplicates delivery and deletes only that owner’s record', async () => {
  const t = convexTest(schema, modules);
  const c = await t.run(async (ctx) => {
    const owner = await ctx.db.insert('users', {}),
      other = await ctx.db.insert('users', {});
    const c = await ctx.db.insert('whoopConnections', {
      userId: owner,
      whoopUserId: 7,
      accessToken: 'test-access',
      refreshToken: 'test-refresh',
      expiresAt: 9e15,
      scope: 'offline',
      status: 'connected',
      connectedAt: 1,
    });
    for (const userId of [owner, other])
      await ctx.db.insert('whoopRecords', {
        userId,
        kind: 'recovery',
        externalId: 'cycle-1',
        sleepId: 'sleep-uuid',
        startAt: 1,
        updatedAt: 1,
        scoreState: 'SCORED',
        metrics: { recovery: 44 },
      });
    return c;
  });
  const event = {
    whoopUserId: 7,
    traceId: 'delivery-1',
    kind: 'recovery' as const,
    externalId: 'sleep-uuid',
    deleted: true,
  };
  await t.mutation(internal.whoopStore.webhook, event);
  await t.mutation(internal.whoopStore.webhook, event);
  const connection = await t.run((ctx) => ctx.db.get(c));
  expect(connection?.job?.target?.externalId).toBe('sleep-uuid');
  const claimed = await t.mutation(internal.whoopStore.claim, { connectionId: c, lease: 'event-worker' });
  expect(claimed).not.toBeNull();
  await t.mutation(internal.whoopStore.finishPage, {
    connectionId: c,
    lease: 'event-worker',
    records: [],
    eventDoneId: connection!.job!.target!.eventId,
    remove: { kind: 'recovery', externalId: 'sleep-uuid' },
  });
  const rows = await t.run((ctx) => ctx.db.query('whoopRecords').withIndex('by_userId_and_startAt').take(10));
  expect(rows).toHaveLength(1);
  expect(rows[0].userId).not.toBe(connection?.userId);
  const events = await t.run((ctx) =>
    ctx.db
      .query('whoopEvents')
      .withIndex('by_traceId', (q) => q.eq('traceId', 'delivery-1'))
      .take(10),
  );
  expect(events).toHaveLength(1);
  expect(events[0].done).toBe(true);
});

async function sealedRefresh(t: ReturnType<typeof convexTest>, id: Id<'whoopConnections'>) {
  return await t.run(async (ctx) => {
    const c = (await ctx.db.get(id))!;
    expect(c.refreshToken.startsWith(SEALED)).toBe(true);
    return (await openTokens(ctx, 'whoopConnections', c)).refreshToken;
  });
}

describe('an hourly WHOOP sync', () => {
  const DAY = 86_400_000;
  const NOW = Date.parse('2026-12-10T06:00:00Z');
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'], now: NOW });
  });

  async function connected(
    records: Record<string, Record<string, unknown>[]>,
    more: Partial<Record<string, string>> = {},
  ) {
    const t = convexTest(schema, modules);
    rateLimiter.register(t);
    const asked: { path: string; start: number; cursor: string | null }[] = [];
    const down = new Map<string, number>();
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input);
      const path = url.pathname.replace('/developer/v2/', '');
      const cursor = url.searchParams.get('nextToken');
      asked.push({ path, start: Date.parse(url.searchParams.get('start')!), cursor });
      const wait = down.get(path);
      if (wait) return new Response(null, { status: 429, headers: { 'Retry-After': String(wait) } });
      return Response.json({ records: records[path] ?? [], next_token: cursor ? undefined : more[path] });
    });
    const { userId, connectionId } = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', {});
      const connectionId = await ctx.db.insert('whoopConnections', {
        userId,
        whoopUserId: 7,
        accessToken: 'access',
        refreshToken: 'refresh',
        expiresAt: 9e15,
        scope: 'offline',
        status: 'connected',
        connectedAt: 1,
        backfilledAt: 1,
        lastSyncedAt: Date.now() - 3600_000,
        syncedTo: Date.now() - 3600_000,
      });
      return { userId, connectionId };
    });
    const later = () => vi.setSystemTime(Date.now() + 60_000);
    const sync = async () => {
      later();
      await t.run((ctx) => ctx.db.patch(connectionId, { lastAttemptAt: undefined }));
      await t.mutation(internal.whoopStore.enqueue, { userId });
      asked.length = 0;
      await t.action(internal.whoopSync.page, { connectionId });
    };
    const saved = async () =>
      (await t.run((ctx) => ctx.db.query('whoopRecords').collect())).map((r) => [r.kind, r.externalId, r.metrics]);
    const connection = async () => (await t.run((ctx) => ctx.db.get(connectionId)))!;
    return { t, asked, down, later, sync, saved, connection };
  }
  const at = (ago: number) => new Date(Date.now() - ago).toISOString();
  const cycle = (strain: number) => ({
    id: 1,
    start: at(DAY),
    updated_at: at(0),
    score_state: 'SCORED',
    score: { strain },
  });

  test('asks for all four kinds in one run and keeps what WHOOP says, a changed score included', async () => {
    const records = { cycle: [cycle(5)], recovery: [], 'activity/sleep': [], 'activity/workout': [] };
    const { asked, sync, saved, connection } = await connected(records);
    await sync();
    expect(asked.map((a) => a.path)).toEqual(['cycle', 'recovery', 'activity/sleep', 'activity/workout']);
    expect(await saved()).toEqual([['cycle', '1', { strain: 5 }]]);
    expect((await connection()).status).toBe('connected');
    expect((await connection()).seen).toHaveLength(1);
    records.cycle = [cycle(9)];
    await sync();
    expect(await saved()).toEqual([['cycle', '1', { strain: 9 }]]);
  });

  test('a second page is asked for from where the first ended', async () => {
    const { t, asked, sync, connection } = await connected({ cycle: [cycle(5)] }, { recovery: 'page-2' });
    await sync();
    expect(asked.map((a) => a.path)).toEqual(['cycle', 'recovery']);
    expect((await connection()).job).toMatchObject({ resource: 1, nextToken: 'page-2' });
    asked.length = 0;
    await t.action(internal.whoopSync.page, { connectionId: (await connection())._id });
    expect(asked.map((a) => [a.path, a.cursor])).toEqual([
      ['recovery', 'page-2'],
      ['activity/sleep', null],
      ['activity/workout', null],
    ]);
    expect((await connection()).status).toBe('connected');
  });

  test('readings that arrived before a request failed are kept, and the retry goes on from there', async () => {
    const { t, asked, down, later, sync, saved, connection } = await connected({ cycle: [cycle(5)] });
    const { _id } = await connection();
    down.set('activity/sleep', 90);
    await sync();
    const next = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').order('desc').first());
    expect(next!.scheduledTime - Date.now()).toBeGreaterThanOrEqual(90_000);
    expect(await saved()).toEqual([['cycle', '1', { strain: 5 }]]);
    expect(await connection()).toMatchObject({ status: 'syncing', job: { resource: 2 } });
    expect((await connection()).syncedTo).toBe(NOW - 3600_000);
    for (let i = 0; i < 5; i++) {
      later();
      later();
      await t.action(internal.whoopSync.page, { connectionId: _id });
    }
    expect((await connection()).status).toBe('error');
    down.clear();
    await sync();
    expect(asked.map((a) => a.path)).toEqual(['activity/sleep', 'activity/workout']);
    expect(await connection()).toMatchObject({ status: 'connected', syncedTo: NOW + 60_000 });
  });

  test('a cycle that moves its recovery asks for a calendar sync', async () => {
    const recovery = { cycle_id: 1, sleep_id: 's', created_at: at(DAY), updated_at: at(DAY), score_state: 'SCORED' };
    const records = { cycle: [cycle(5)], recovery: [{ ...recovery, score: { recovery_score: 60 } }] };
    const { t, sync, connection } = await connected(records);
    await sync();
    const { userId } = await connection();
    const calendar = await t.run((ctx) =>
      ctx.db.insert('calendarConnections', {
        userId,
        accessToken: 'access',
        refreshToken: 'refresh',
        expiresAt: 9e15,
        scope: 'calendar',
        status: 'connected',
        connectedAt: 1,
      }),
    );
    await sync();
    expect((await t.run((ctx) => ctx.db.get(calendar)))!.queuedAt).toBeUndefined();
    records.cycle = [{ ...cycle(5), start: at(DAY / 2) }];
    await sync();
    expect((await t.run((ctx) => ctx.db.get(calendar)))!.queuedAt).toBeTruthy();
  });

  test('a webhook that lands first after an outage does not hide the days before it', async () => {
    const { t, asked, sync, connection } = await connected({});
    const { _id } = await connection();
    const last = Date.now() - 9 * DAY;
    await t.run((ctx) => ctx.db.patch(_id, { lastSyncedAt: last, syncedTo: last }));
    await t.mutation(internal.whoopStore.webhook, {
      whoopUserId: 7,
      traceId: 'first-back',
      kind: 'workout',
      externalId: 'gone',
      deleted: true,
    });
    await t.action(internal.whoopSync.page, { connectionId: _id });
    expect((await connection()).status).toBe('connected');
    await sync();
    expect(asked[0].start).toBe(last - DAY);
    await sync();
    expect(asked[0].start).toBeGreaterThan(Date.now() - 4 * DAY);
  });

  test('a sync left half done by an outage is finished, and the next one covers the days since', async () => {
    const { t, asked, sync, connection } = await connected({});
    const { _id } = await connection();
    const end = Date.now() - 9 * DAY;
    await t.run((ctx) => ctx.db.patch(_id, { job: { start: end - 3 * DAY, end, resource: 2 }, syncedTo: end - DAY }));
    await sync();
    expect(asked.map((x) => x.start)).toEqual([end - 3 * DAY, end - 3 * DAY]);
    await sync();
    expect(asked[0].start).toBe(end - DAY);
  });

  test('a short sync finished weeks after it began does not count as the sixty days', async () => {
    const { t, asked, sync, connection } = await connected({});
    const { _id } = await connection();
    const start = Date.now() - 59.5 * DAY;
    const job = { start, end: start + 3 * DAY, resource: 0 };
    await t.run((ctx) => ctx.db.patch(_id, { syncedTo: undefined, job }));
    await sync();
    expect((await connection()).syncedTo).toBeUndefined();
    await sync();
    expect(asked[0].start).toBe(Date.now() - 60 * DAY);
  });

  test('what an older version called synced is not trusted: the first sync reads sixty days, once', async () => {
    const { t, asked, sync, connection } = await connected({});
    const { _id } = await connection();
    const end = Date.now() - 60_000;
    const job = { start: end - 3 * DAY, end, resource: 0 };
    await t.run((ctx) => ctx.db.patch(_id, { syncedTo: undefined, lastSyncedAt: end, job }));
    await sync();
    expect(asked[0].start).toBe(end - 3 * DAY);
    expect((await connection()).syncedTo).toBeUndefined();
    await sync();
    expect(asked[0].start).toBe(Date.now() - 60 * DAY);
    await sync();
    expect(asked[0].start).toBe(Date.now() - 3 * DAY);
  });

  test('an outage longer than sixty days ends with one sync, not the same one every hour', async () => {
    const { t, asked, sync, connection } = await connected({});
    const { _id } = await connection();
    await t.run((ctx) => ctx.db.patch(_id, { syncedTo: Date.now() - 90 * DAY }));
    await sync();
    expect(asked[0].start).toBe(Date.now() - 60 * DAY);
    await sync();
    expect(asked[0].start).toBe(Date.now() - 3 * DAY);
  });

  test('after an outage it goes back to a day before the last good sync, and never past sixty days', () => {
    const now = Date.parse('2027-01-01T06:00:00Z');
    expect(syncFrom({ syncedTo: now - 3600_000 }, now)).toBe(now - 3 * DAY);
    expect(syncFrom({ syncedTo: now - 9 * DAY }, now)).toBe(now - 10 * DAY);
    expect(syncFrom({ syncedTo: now - 200 * DAY }, now)).toBe(now - 60 * DAY);
    expect(syncFrom({}, now)).toBe(now - 60 * DAY);
  });
});
