/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api, internal } from './_generated/api';

const modules = import.meta.glob('./**/*.ts');
const MON = '2026-11-30';
const H = (h: number, m = 0) => h * 60 + m;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${MON}T02:00:00Z`));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function google() {
  const events = new Map<string, { summary: string; description: string }>();
  const busy: unknown[] = [];
  const state = { events, busy, writes: 0, failing: false };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (state.failing) return Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 });
    if (!init.method) return Response.json({ items: busy });
    state.writes++;
    const id = decodeURIComponent(url.split('/events/')[1] ?? '');
    if (init.method === 'DELETE') {
      events.delete(id);
      return new Response(null, { status: 204 });
    }
    const body = JSON.parse(String(init.body));
    events.set(id || body.id, { summary: body.summary, description: body.description });
    return Response.json({});
  });
  return state;
}

async function fixture() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const calendar = google();
  const { userId, areaId } = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {});
    await ctx.db.insert('profiles', {
      userId,
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 90,
      timezone: 'Asia/Kolkata',
    });
    const areaId = await ctx.db.insert('areas', { userId, name: 'Work', colorId: '9', order: 0 });
    const block = {
      userId,
      variant: 'standard' as const,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      areaId,
      kind: 'block' as const,
    };
    await ctx.db.insert('rhythmBlocks', { ...block, start: H(8), end: H(9), title: 'Read', fixed: false });
    await ctx.db.insert('rhythmBlocks', { ...block, start: H(11), end: H(15), title: 'Work', fixed: true });
    await ctx.db.insert('calendarConnections', {
      userId,
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresAt: 9e15,
      scope: 'calendar',
      status: 'connected',
      connectedAt: 1,
    });
    return { userId, areaId };
  });
  const user = t.withIdentity({ subject: `${userId}|session` });
  const connection = async () =>
    (await t.run((ctx) =>
      ctx.db
        .query('calendarConnections')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .unique(),
    ))!;
  const sync = async () => {
    const before = calendar.writes;
    await t.action(internal.calendarSync.run, { userId });
    return calendar.writes - before;
  };
  const wanted = async () =>
    (await t.query(internal.calendarSync.plan, { userId, now: Date.now(), purge: false })).items
      .map((i) => i.summary)
      .sort();
  const shown = () => [...calendar.events.values()].map((e) => e.summary).sort();
  const add = (date: string, title: string, start = H(17)) =>
    user.mutation(api.planner.addBlock, { date, areaId, title, start, end: start + 60 });
  const recovery = (score: number) =>
    t.run((ctx) =>
      ctx.db.insert('whoopRecords', {
        userId,
        kind: 'recovery',
        externalId: `r-${score}`,
        startAt: Date.now() - 3600_000,
        updatedAt: Date.now(),
        scoreState: 'SCORED',
        metrics: { recovery: score },
      }),
    );
  return { t, user, userId, areaId, calendar, connection, sync, wanted, shown, add, recovery };
}

describe('a calendar sync plans only what changed', () => {
  test('nothing changed: the next sync plans no day and leaves every event as it was', async () => {
    const { sync, shown, wanted, connection } = await fixture();
    expect(await sync()).toBe(18);
    expect(shown()).toEqual(await wanted());
    const { planned } = await connection();
    expect(planned).toBeTruthy();
    expect(await sync()).toBe(0);
    expect((await connection()).planned).toBe(planned);
  });

  test("an edit to one day plans that day alone, and the calendar ends up as a whole plan's would", async () => {
    const { user, sync, shown, wanted, connection, add } = await fixture();
    await sync();
    const key = await add('2026-12-02', 'Dentist');
    await add('2026-12-04', 'Dinner');
    expect((await connection()).edited).toEqual(['2026-12-02', '2026-12-04']);
    expect(await sync()).toBe(2);
    expect(shown()).toEqual(await wanted());
    await user.mutation(api.planner.removeBlock, { date: '2026-12-02', key });
    expect(await sync()).toBe(1);
    expect(shown()).toEqual(await wanted());
    expect(shown()).not.toContain('Dentist');
  });

  test('an edit to the usual week, and any edit that names no date, plans every day', async () => {
    const { user, userId, t, sync, shown, wanted, connection, areaId } = await fixture();
    await sync();
    const [read] = await t.run((ctx) =>
      ctx.db
        .query('rhythmBlocks')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    );
    const day = await user.query(api.planner.day, { date: '2026-12-02' });
    const key = day.blocks.find((b) => b.title === read.title)!.key;
    await user.mutation(api.planner.updateBlock, { date: '2026-12-02', key, title: 'Study', alsoRhythm: true });
    expect((await connection()).planned).toBeUndefined();
    expect(await sync()).toBeGreaterThan(1);
    expect(shown()).toEqual(await wanted());
    await user.mutation(api.planner.setArea, { id: areaId, name: 'Work', colorId: '3' });
    expect((await connection()).planned).toBeUndefined();
    expect(await sync()).toBe(18);
  });

  test('a new day, a finished workout and a changed unit are each seen without an edit asking for a sync', async () => {
    const { t, userId, sync, shown, wanted } = await fixture();
    await sync();
    vi.setSystemTime(new Date('2026-12-01T02:00:00Z'));
    expect(await sync()).toBe(2);
    expect(shown().length).toBe(20);
    await t.run((ctx) =>
      ctx.db.insert('workouts', {
        userId,
        title: 'Push',
        source: 'user',
        status: 'completed',
        startedAt: Date.now() - 7200_000,
        finishedAt: Date.now() - 3600_000,
        stats: { sets: 3, reps: 24, volumeKg: 900, durationSec: 3600, prs: 0 },
      }),
    );
    expect(await sync()).toBe(1);
    expect(shown().filter((s) => !(s === 'Read' || s === 'Work'))).toEqual(
      (await wanted()).filter((s) => !(s === 'Read' || s === 'Work')),
    );
  });

  test("correcting an old session's set, or closing out a forgotten one, plans every day again", async () => {
    const { t, user, userId, sync, connection } = await fixture();
    const exerciseId = await t.run((ctx) =>
      ctx.db.insert('exercises', {
        slug: 'press',
        name: 'Press',
        aliases: [],
        muscles: [],
        primaryGroups: ['Chest'],
        secondaryGroups: [],
        categories: [],
        equipment: [],
        kind: 'compound',
        tracking: 'weight_reps',
        unilateral: false,
        steps: [],
        cues: [],
        defaults: { sets: 3, repLow: 8, repHigh: 12, restSec: 90 },
        listed: true,
        searchText: 'press',
        source: 'test',
      }),
    );
    const session = (status: 'active' | 'completed', startedAt: number) =>
      t.run(async (ctx) => {
        const workoutId = await ctx.db.insert('workouts', { userId, title: 'Push', source: 'user', status, startedAt });
        const row = { userId, workoutId, exerciseId, order: 0 };
        const workoutExerciseId = await ctx.db.insert('workoutExercises', { ...row, restSec: 90 });
        const set = { ...row, workoutExerciseId, kind: 'working' as const, done: true, doneAt: startedAt + 60_000 };
        return await ctx.db.insert('sets', { ...set, weightKg: 60, reps: 8 });
      });
    const setId = await session('completed', Date.now() - 3 * 86_400_000);
    await sync();
    expect((await connection()).planned).toBeTruthy();
    await user.mutation(api.workouts.updateSet, { setId, weightKg: 65 });
    expect((await connection()).planned).toBeUndefined();

    await sync();
    const [first] = await t.run((ctx) => ctx.db.query('workoutExercises').collect());
    await user.mutation(api.workouts.updateExercise, { workoutExerciseId: first._id, position: 0 });
    expect((await connection()).planned).toBeUndefined();

    await session('active', Date.now() - 2.5 * 86_400_000);
    await sync();
    expect((await connection()).planned).toBeTruthy();
    await user.mutation(api.workouts.start, { title: 'Pull' });
    expect((await connection()).planned).toBeUndefined();
  });

  test('a sync that fails, or dies half way, is followed by a whole one', async () => {
    const { t, userId, sync, shown, wanted, connection, add, calendar } = await fixture();
    await sync();
    await add('2026-12-02', 'Dentist');
    calendar.failing = true;
    await sync();
    expect((await connection()).planned).toBeUndefined();
    calendar.failing = false;
    expect(await sync()).toBe(1);
    expect(shown()).toEqual(await wanted());

    await add('2026-12-03', 'Bank');
    await t.mutation(internal.calendarSync.claim, { userId, lease: 'dies' });
    vi.setSystemTime(new Date(Date.now() + 5 * 60_000));
    expect((await connection()).planned).toBeUndefined();
    expect(await sync()).toBe(1);
    expect(shown()).toEqual(await wanted());
  });

  test('an edit made while a sync runs is not lost', async () => {
    const { t, userId, sync, shown, wanted, connection, add } = await fixture();
    await sync();
    const claimed = await t.mutation(internal.calendarSync.claim, { userId, lease: 'running' });
    await add('2026-12-05', 'Match');
    await t.mutation(internal.calendarSync.release, {
      userId,
      lease: 'running',
      reconnect: false,
      retry: false,
      more: false,
      basis: claimed!.basis,
    });
    expect((await connection()).planned).toBeUndefined();
    expect(await sync()).toBe(1);
    expect(shown()).toEqual(await wanted());
  });

  test('a new recovery plans yesterday and today only', async () => {
    const { t, userId, sync, connection, recovery } = await fixture();
    await sync();
    const before = (await connection()).planned!.split('.');
    await recovery(71);
    const { basis } = (await t.mutation(internal.calendarSync.claim, { userId, lease: 'look' }))!;
    expect(basis.split('.')[0]).toBe(before[0]);
    expect(basis.split('.')[1]).not.toBe(before[1]);
  });

  test('busy times are saved when they change, not every hour', async () => {
    const { t, userId, sync, calendar } = await fixture();
    const saved = () =>
      t.run((ctx) =>
        ctx.db
          .query('calendarBusy')
          .withIndex('by_userId_and_date', (q) => q.eq('userId', userId))
          .collect(),
      );
    calendar.busy.push({
      id: 'a',
      summary: 'Standup',
      start: { dateTime: `${MON}T05:00:00Z` },
      end: { dateTime: `${MON}T05:30:00Z` },
    });
    await sync();
    const [first] = await saved();
    expect(first.title).toBe('Standup');
    await sync();
    expect((await saved())[0]._id).toBe(first._id);

    await t.mutation(internal.calendarSync.claim, { userId, lease: 'dies' });
    const moved = { date: MON, title: 'Moved', startAt: 1, endAt: 2 };
    const busy = { from: MON, to: MON, rows: [moved], as: 'moved' };
    await t.mutation(internal.calendarSync.record, { userId, lease: 'dies', writes: [], busy });
    vi.setSystemTime(new Date(Date.now() + 5 * 60_000));
    await sync();
    expect((await saved()).map((r) => r.title)).toEqual(['Standup']);

    calendar.busy.length = 0;
    await sync();
    expect(await saved()).toEqual([]);
  });

  test('BACKGROUND_SYNC=off stops the hourly sync, not one a person asks for', async () => {
    const { t, connection, add } = await fixture();
    vi.stubEnv('BACKGROUND_SYNC', 'off');
    await t.mutation(internal.calendarSync.sweep, {});
    expect((await connection()).queuedAt).toBeUndefined();
    await add('2026-12-02', 'Dentist');
    expect((await connection()).queuedAt).toBeTruthy();
  });
});
