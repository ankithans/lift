/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api } from './_generated/api';
import { sha256Hex } from './lib/crypto';
import { checkKey, dayOf, mondayOf, streakOf, walkBack, type Done, type HabitRule } from './habits/engine';

const modules = import.meta.glob('./**/*.ts');
const TOKENS = { all: 'lift_habits-all-token', read: 'lift_habits-read-token' };
const MON = '2026-11-30';
const TUE = '2026-12-01';
const WED = '2026-12-02';
const noonIST = (date: string) => new Date(`${date}T06:30:00Z`);

afterEach(() => {
  vi.useRealTimers();
});

const at = (date: Date) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(date);
};

describe('the engine: weeks, days and streaks in local dates', () => {
  const rule = (id: string, days = [0, 1, 2, 3, 4, 5, 6], startDate = '2026-11-01'): HabitRule => ({
    id,
    schedule: { days },
    startDate,
  });
  const done = (pairs: [string, string][], workoutDays: string[] = []): Done => ({
    checked: new Set(pairs.map(([h, d]) => checkKey(h, d))),
    workoutDays: new Set(workoutDays),
  });

  test('a week runs Monday to Sunday', () => {
    expect(mondayOf('2026-12-03')).toBe(MON);
    expect(mondayOf('2026-12-06')).toBe(MON);
    expect(mondayOf(MON)).toBe(MON);
    expect(mondayOf('2026-12-07')).toBe('2026-12-07');
  });

  test('a day is done, partial, empty, a rest day or still to come', () => {
    const habits = [rule('a'), rule('b', [1, 2, 3, 4, 5])];
    const d = done([
      ['a', MON],
      ['b', MON],
      ['a', TUE],
    ]);
    expect(dayOf(habits, MON, WED, d)).toMatchObject({ status: 'done', due: 2, done: 2 });
    expect(dayOf(habits, TUE, WED, d)).toMatchObject({ status: 'partial', due: 2, done: 1 });
    expect(dayOf(habits, WED, WED, d)).toMatchObject({ status: 'empty', due: 2, done: 0 });
    expect(dayOf(habits, '2026-12-03', WED, d).status).toBe('future');
    expect(dayOf([rule('b', [1, 2, 3, 4, 5])], '2026-12-06', '2026-12-06', d).status).toBe('rest');
  });

  test('a habit linked to workouts is done on a day a workout was logged', () => {
    const gym: HabitRule = { ...rule('gym'), link: 'workout' };
    expect(dayOf([gym], TUE, TUE, done([], [TUE])).status).toBe('done');
    expect(dayOf([gym], MON, TUE, done([], [TUE])).status).toBe('empty');
  });

  test('the streak counts complete days, and today only once it is all done', () => {
    const habits = [rule('a')];
    const three = done([
      ['a', '2026-11-28'],
      ['a', '2026-11-29'],
      ['a', MON],
    ]);
    expect(streakOf(habits, TUE, three, '2026-11-01')).toBe(3);
    expect(
      streakOf(
        habits,
        TUE,
        done([...three.checked].map((k) => k.split('|') as [string, string]).concat([['a', TUE]])),
        '2026-11-01',
      ),
    ).toBe(4);
    expect(streakOf(habits, WED, three, '2026-11-01')).toBe(0);
  });

  test('rest days neither count nor break a streak', () => {
    const weekdays = [rule('a', [1, 2, 3, 4, 5])];
    const d = done([
      ['a', '2026-11-27'],
      ['a', MON],
    ]);
    expect(streakOf(weekdays, TUE, d, '2026-11-01')).toBe(2);
    expect(walkBack(weekdays, '2026-11-29', '2026-11-28', d)).toEqual({ count: 0, broke: false });
  });

  test('days before a habit started are not missed days', () => {
    const fresh = [rule('a', [0, 1, 2, 3, 4, 5, 6], MON)];
    expect(streakOf(fresh, TUE, done([['a', MON]]), '2026-10-01')).toBe(1);
  });
});

async function fixture() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {});
    const other = await ctx.db.insert('users', {});
    await ctx.db.insert('profiles', {
      userId,
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 120,
      onboardedAt: 1,
      timezone: 'Asia/Kolkata',
    });
    await ctx.db.insert('profiles', {
      userId: other,
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 120,
      onboardedAt: 1,
    });
    const token = async (name: string, secret: string, scopes: string[]) =>
      ctx.db.insert('apiTokens', {
        userId,
        name,
        tokenHash: await sha256Hex(secret),
        prefix: secret.slice(0, 10),
        scopes,
      });
    await token('Claude Desktop', TOKENS.all, ['all']);
    await token('Reader', TOKENS.read, ['habits:read']);
    return { userId, other };
  });
  const user = t.withIdentity({ subject: `${ids.userId}|session` });
  const stranger = t.withIdentity({ subject: `${ids.other}|session` });
  const mcp = async (name: string, args: Record<string, unknown> = {}, token = TOKENS.all) => {
    const res = await t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const body: { result?: { isError: boolean; content: { text: string }[] }; error?: { message: string } } =
      await res.json();
    if (body.error) throw new Error(`${name}: ${body.error.message}`);
    const text = body.result!.content[0].text;
    if (body.result!.isError) throw new Error(`${name}: ${text}`);
    return JSON.parse(text);
  };
  const week = (date?: string) => user.query(api.habits.week, date ? { date } : {});
  const make = (name: string, extra: { days?: number[]; link?: 'workout'; icon?: string } = {}) =>
    user.mutation(api.habits.create, { name, ...extra }).then((r) => r.habitId);
  const logWorkout = (startedAt: number) =>
    user.mutation(api.workouts.log, { workout: { title: 'Push A', startedAt, exercises: [] } });
  return { t, user, stranger, mcp, week, make, logWorkout, ...ids };
}

describe('the habit card', () => {
  test('checking every habit makes the day all done and adds to the streak; unchecking takes it all back', async () => {
    at(noonIST(MON));
    const { user, week, make } = await fixture();
    const read = await make('Read 10 pages', { icon: 'book-open' });
    const walk = await make('Walk 8k steps', { icon: 'footprints' });
    await user.mutation(api.habits.check, { habitId: read });
    await user.mutation(api.habits.check, { habitId: walk });
    at(noonIST(TUE));
    expect(await week()).toMatchObject({ date: TUE, due: 2, done: 0, allDone: false, streak: 1 });

    const first = await user.mutation(api.habits.check, { habitId: read });
    expect(first).toMatchObject({ done: true, by: 'check', allDone: false, streak: 1 });
    expect((await week()).habits.map((h) => [h.name, h.done])).toEqual([
      ['Read 10 pages', true],
      ['Walk 8k steps', false],
    ]);
    const last = await user.mutation(api.habits.check, { habitId: walk });
    expect(last).toMatchObject({ allDone: true, streak: 2, isToday: true });
    const w = await week();
    expect(w).toMatchObject({ allDone: true, streak: 2, done: 2, due: 2 });
    expect(w.days.map((d) => `${d.letter}:${d.status}`)).toEqual([
      'M:done',
      'T:done',
      'W:future',
      'T:future',
      'F:future',
      'S:future',
      'S:future',
    ]);

    const undone = await user.mutation(api.habits.uncheck, { habitId: walk });
    expect(undone).toMatchObject({ done: false, allDone: false, streak: 1 });
    expect(await week()).toMatchObject({ allDone: false, streak: 1, done: 1 });
    expect((await week()).days[1].status).toBe('partial');
  });

  test('checking twice keeps one check-off', async () => {
    at(noonIST(TUE));
    const { t, user, make, userId } = await fixture();
    const read = await make('Read');
    await user.mutation(api.habits.check, { habitId: read });
    await user.mutation(api.habits.check, { habitId: read });
    const rows = await t.run((ctx) =>
      ctx.db
        .query('habitCheckins')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId))
        .collect(),
    );
    expect(rows).toHaveLength(1);
  });

  test('days are dates in India: 00:30 IST on Wednesday is Wednesday, though it is still Tuesday in UTC', async () => {
    at(noonIST(TUE));
    const { user, week, make } = await fixture();
    const read = await make('Read');
    at(new Date(`${TUE}T19:00:00Z`));
    expect((await week()).date).toBe(WED);
    const r = await user.mutation(api.habits.check, { habitId: read });
    expect(r.date).toBe(WED);
  });

  test('rest days are shown as rest and never break the streak', async () => {
    at(noonIST('2026-11-27'));
    const { user, week, make } = await fixture();
    const read = await make('Read', { days: [1, 2, 3, 4, 5] });
    await user.mutation(api.habits.check, { habitId: read });
    at(noonIST(MON));
    await user.mutation(api.habits.check, { habitId: read });
    const w = await week();
    expect(w.streak).toBe(2);
    expect(w.days.map((d) => d.status).slice(5)).toEqual(['future', 'future']);
    const last = await week('2026-11-29');
    expect(last.days.map((d) => d.status)).toEqual(['rest', 'rest', 'rest', 'rest', 'done', 'rest', 'rest']);
    expect(last.due).toBe(0);
  });

  test('a missed day breaks the streak; a partial day shows as partial', async () => {
    at(noonIST('2026-11-28'));
    const { user, week, make } = await fixture();
    const a = await make('A');
    const b = await make('B');
    await user.mutation(api.habits.check, { habitId: a });
    await user.mutation(api.habits.check, { habitId: b });
    at(noonIST('2026-11-29'));
    await user.mutation(api.habits.check, { habitId: a });
    at(noonIST(MON));
    await user.mutation(api.habits.check, { habitId: a });
    await user.mutation(api.habits.check, { habitId: b });
    expect((await week()).streak).toBe(1);
    expect((await week('2026-11-29')).days.slice(5).map((d) => d.status)).toEqual(['done', 'partial']);
  });

  test('a past day can be checked off later, which mends the streak; a day to come cannot', async () => {
    at(noonIST(MON));
    const { user, week, make } = await fixture();
    const read = await make('Read');
    at(noonIST(WED));
    await user.mutation(api.habits.check, { habitId: read });
    expect((await week()).streak).toBe(1);
    await user.mutation(api.habits.check, { habitId: read, date: TUE });
    expect((await week()).streak).toBe(2);
    await expect(user.mutation(api.habits.check, { habitId: read, date: '2026-12-04' })).rejects.toThrow(
      /hasn't come yet/,
    );
    await expect(user.mutation(api.habits.check, { habitId: read, date: '2026-11-29' })).rejects.toThrow(
      /counts from Mon 30 Nov/,
    );
  });

  test("a device a zone ahead may start and check a habit on its own today, one day past the server's", async () => {
    at(new Date(`${TUE}T17:00:00Z`));
    const { user } = await fixture();
    const read = await user.mutation(api.habits.create, { name: 'Read', today: WED }).then((r) => r.habitId);
    expect((await user.query(api.habits.list, {}))[0].startDate).toBe(WED);
    expect(await user.mutation(api.habits.check, { habitId: read, date: WED })).toMatchObject({
      allDone: true,
      streak: 1,
      isToday: true,
    });
    const far = await user.mutation(api.habits.create, { name: 'Walk', today: '2026-12-09' });
    expect((await user.query(api.habits.list, {})).find((h) => h._id === far.habitId)?.startDate).toBe(TUE);
  });

  test('Today holds six habits at most', async () => {
    at(noonIST(TUE));
    const { make, week } = await fixture();
    for (const n of ['A', 'B', 'C', 'D', 'E', 'F']) await make(n);
    await expect(make('G')).rejects.toThrow(/6 habits at most/);
    expect(await week()).toMatchObject({ count: 6, max: 6, due: 6 });
    await expect(make('a')).rejects.toThrow(/6 habits at most/);
  });

  test('names, icons, colours and days are checked', async () => {
    at(noonIST(TUE));
    const { make, user } = await fixture();
    const a = await make('Read');
    await expect(make('  read ')).rejects.toThrow(/already have/);
    await expect(make('  ')).rejects.toThrow(/name/);
    await expect(make('X', { icon: 'rocket' })).rejects.toThrow(/icon must be one of/);
    await expect(make('X', { days: [] })).rejects.toThrow(/at least one day/);
    await expect(make('X', { days: [7] })).rejects.toThrow(/weekdays/);
    await user.mutation(api.habits.update, { habitId: a, name: 'Read 20 pages', days: [6, 1, 1] });
    expect(await user.query(api.habits.list, {})).toMatchObject([{ name: 'Read 20 pages', days: [1, 6] }]);
  });

  test('a deleted habit leaves past days as they were; one made today goes away entirely', async () => {
    at(noonIST(MON));
    const { user, week, make } = await fixture();
    const read = await make('Read');
    const walk = await make('Walk');
    await user.mutation(api.habits.check, { habitId: read });
    await user.mutation(api.habits.check, { habitId: walk });
    at(noonIST(TUE));
    const fresh = await make('Stretch');
    await user.mutation(api.habits.check, { habitId: fresh });
    await user.mutation(api.habits.remove, { habitId: walk });
    await user.mutation(api.habits.remove, { habitId: fresh });
    const w = await week();
    expect(w.habits.map((h) => h.name)).toEqual(['Read']);
    expect(w.days[0]).toMatchObject({ status: 'done', due: 2, done: 2 });
    expect(w.streak).toBe(1);
    expect((await user.query(api.habits.list, { includeDeleted: true })).map((h) => [h.name, h.endDate])).toEqual([
      ['Read', null],
      ['Walk', TUE],
    ]);
    await expect(user.mutation(api.habits.check, { habitId: walk })).rejects.toThrow(/deleted/);
  });

  test('habits can be put in another order', async () => {
    at(noonIST(TUE));
    const { user, make } = await fixture();
    const a = await make('A');
    const b = await make('B');
    const c = await make('C');
    await user.mutation(api.habits.reorder, { habitIds: [c, a] });
    expect((await user.query(api.habits.list, {})).map((h) => h.name)).toEqual(['C', 'A', 'B']);
    expect(b).toBeDefined();
  });

  test("no one reads or checks another person's habits", async () => {
    at(noonIST(TUE));
    const { stranger, make } = await fixture();
    const read = await make('Read');
    await expect(stranger.mutation(api.habits.check, { habitId: read })).rejects.toThrow(/not found/);
    await expect(stranger.mutation(api.habits.remove, { habitId: read })).rejects.toThrow(/not found/);
    expect(await stranger.query(api.habits.list, {})).toEqual([]);
  });
});

describe('the gym habit follows logged workouts', () => {
  test('a logged workout checks it off that day, it cannot be unchecked, and deleting the workout unchecks it', async () => {
    at(noonIST(TUE));
    const { user, week, make } = await fixture();
    const gym = await make('Gym', { link: 'workout' });
    const read = await make('Read');
    expect((await week()).habits[0]).toMatchObject({ name: 'Gym', icon: 'dumbbell', link: 'workout', done: false });
    const workoutId = await user.mutation(api.workouts.log, {
      workout: { title: 'Push A', startedAt: Date.parse(`${MON}T23:30:00Z`), exercises: [] },
    });
    const w = await week();
    expect(w.habits[0]).toMatchObject({ done: true, by: 'workout' });
    expect(w).toMatchObject({ done: 1, due: 2, allDone: false });
    await expect(user.mutation(api.habits.uncheck, { habitId: gym })).rejects.toThrow(
      /A workout is logged today, so “Gym” counts as done/,
    );
    const r = await user.mutation(api.habits.check, { habitId: read });
    expect(r).toMatchObject({ allDone: true, streak: 1 });
    await user.mutation(api.workouts.remove, { workoutId });
    expect(await week()).toMatchObject({ allDone: false, streak: 0, done: 1 });
    expect((await week()).habits[0]).toMatchObject({ done: false, by: null });
  });

  test('without days, a gym habit is due on the program’s training days', async () => {
    at(noonIST(TUE));
    const { t, userId, make, user } = await fixture();
    await t.run(async (ctx) => {
      const programId = await ctx.db.insert('programs', { userId, name: 'PPL' });
      await ctx.db.patch(
        (await ctx.db
          .query('profiles')
          .withIndex('by_userId', (q) => q.eq('userId', userId))
          .unique())!._id,
        { activeProgramId: programId },
      );
      for (const [order, weekday, kind] of [
        [0, 1, 'workout'],
        [1, 3, 'workout'],
        [2, 0, 'rest'],
        [3, 5, 'workout'],
      ] as const)
        await ctx.db.insert('programDays', { userId, programId, order, weekday, title: `Day ${order}`, kind });
    });
    await make('Gym', { link: 'workout' });
    expect((await user.query(api.habits.list, {}))[0].days).toEqual([1, 3, 5]);
  });
});

describe('agents', () => {
  test('an agent checking a habit is a sentence in What your AI did, and Undo takes it back', async () => {
    at(noonIST(TUE));
    const { user, mcp, make, week } = await fixture();
    const read = await make('Read 10 pages');
    const r = await mcp('check_habit', { habitId: read });
    expect(r).toMatchObject({ done: true, allDone: true, streak: 1 });
    const [row] = (await user.query(api.activity.feed, {})).items;
    expect(row).toMatchObject({
      sentence: 'Claude checked off “Read 10 pages” for today: all done, a 1-day streak',
      undo: 'ready',
      module: 'habits',
    });
    await user.mutation(api.activity.undo, { id: row._id });
    expect(await week()).toMatchObject({ allDone: false, streak: 0, done: 0 });
  });

  test('an agent can create, rename and delete a habit, each undoable', async () => {
    at(noonIST(TUE));
    const { user, mcp } = await fixture();
    const { habitId } = await mcp('create_habit', { name: 'Meditate', icon: 'sparkles', days: [1, 2, 3, 4, 5] });
    await mcp('update_habit', { habitId, name: 'Meditate 10 min' });
    const feed = (await user.query(api.activity.feed, {})).items.map((i) => i.sentence);
    expect(feed.slice(0, 2)).toEqual([
      'Claude renamed the habit “Meditate” to “Meditate 10 min”',
      'Claude added the habit “Meditate”',
    ]);
    const [rename] = (await user.query(api.activity.feed, {})).items;
    await user.mutation(api.activity.undo, { id: rename._id });
    expect((await user.query(api.habits.list, {}))[0].name).toBe('Meditate');
    await mcp('delete_habit', { habitId });
    expect(await user.query(api.habits.list, {})).toEqual([]);
    const [del] = (await user.query(api.activity.feed, {})).items;
    expect(del.sentence).toBe('Claude deleted the habit “Meditate”');
    await user.mutation(api.activity.undo, { id: del._id });
    expect((await user.query(api.habits.list, {})).map((h) => h.name)).toEqual(['Meditate']);
  });

  test('a habits:read token reads the week but cannot check anything off', async () => {
    at(noonIST(TUE));
    const { mcp, make } = await fixture();
    const read = await make('Read');
    expect(await mcp('get_habit_week', {}, TOKENS.read)).toMatchObject({ due: 1, done: 0, streak: 0 });
    await expect(mcp('check_habit', { habitId: read }, TOKENS.read)).rejects.toThrow(/habits:write/);
  });
});
