/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import { weekArgs, weekAt } from '../src/components/plan/weekAt';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { pushRest, switchRest, nowAndNext, areaMinutes } from './planner/engine';
import type { Block } from './planner/model';
import { localToEpoch, epochToLocal, paceFromHistory, trainingMinutes } from './calendar/render';

const modules = import.meta.glob('./**/*.ts');
const A = 'area' as Id<'areas'>;
const blk = (key: string, start: number, end: number, extra: Partial<Block> = {}): Block => ({
  key,
  areaId: A,
  title: key,
  start,
  end,
  kind: 'block',
  fixed: false,
  status: 'planned',
  ...extra,
});
const H = (h: number, m = 0) => h * 60 + m;

describe('engine', () => {
  test('pushRest moves flexible blocks, hops over fixed ones, keeps order', () => {
    const day = [
      blk('dsa', H(7, 30), H(10)),
      blk('replies', H(10), H(10, 30)),
      blk('tessell', H(10, 30), H(15, 30), { fixed: true }),
      blk('gym', H(15, 30), H(17, 30)),
    ];
    const { blocks, overflow } = pushRest(day, H(7, 30), 45);
    const at = Object.fromEntries(blocks.map((b) => [b.key, [b.start, b.end]]));
    expect(at.dsa).toEqual([H(8, 15), H(10, 30)]); // shortened to end when work starts
    // replies would hit Tessell, so it jumps after it; gym follows.
    expect(at.replies).toEqual([H(15, 30), H(16)]);
    expect(at.tessell).toEqual([H(10, 30), H(15, 30)]);
    expect(at.gym).toEqual([H(16, 15), H(18, 15)]);
    expect(overflow).toEqual([]);
  });

  test('pushRest skips what no longer fits before the sleep guard', () => {
    const { blocks, overflow } = pushRest([blk('a', H(21), H(22)), blk('b', H(22), H(23))], H(21), 60);
    expect(blocks.map((b) => b.key)).toEqual(['a']);
    expect(overflow.map((b) => b.key)).toEqual(['b']);
  });

  test('switchRest keeps what happened and replaces what is ahead', () => {
    const day = [
      blk('dsa', H(7, 30), H(10)),
      blk('tessell', H(10, 30), H(15, 30), { fixed: true }),
      blk('uplauz', H(17, 30), H(21)),
    ];
    const min = [blk('dsa20', H(7, 30), H(7, 50)), blk('walk', H(16), H(16, 30))];
    const out = switchRest(day, min, H(12));
    expect(out.map((b) => b.key)).toEqual(['dsa', 'tessell', 'walk']);
  });

  test('nowAndNext and areaMinutes', () => {
    const day = [blk('a', H(9), H(10)), blk('b', H(10), H(11)), blk('c', H(12), H(13), { status: 'skipped' })];
    expect(nowAndNext(day, H(9, 30)).now?.key).toBe('a');
    expect(nowAndNext(day, H(9, 30)).next?.key).toBe('b');
    expect(nowAndNext(day, H(11, 30)).now).toBeNull();
    const m = areaMinutes([{ date: '2026-11-29', blocks: day }], '2026-11-29', H(10, 30));
    expect(m.get(A)).toEqual({ planned: 120, done: 60 });
  });

  test('local time math across time zones', () => {
    const at = localToEpoch('2026-11-29', '07:30', 'Asia/Kolkata');
    expect(new Date(at).toISOString()).toBe('2026-11-29T02:00:00.000Z');
    expect(epochToLocal(at, 'Asia/Kolkata')).toEqual({ date: '2026-11-29', time: '07:30' });
    // DST: 09:00 in New York is 14:00Z in winter and 13:00Z in summer.
    expect(new Date(localToEpoch('2026-01-15', '09:00', 'America/New_York')).toISOString()).toBe(
      '2026-01-15T14:00:00.000Z',
    );
    expect(new Date(localToEpoch('2026-07-15', '09:00', 'America/New_York')).toISOString()).toBe(
      '2026-07-15T13:00:00.000Z',
    );
  });

  test('session length comes from your own pace', () => {
    const pace = paceFromHistory([
      { durationSec: 3600, sets: 18 },
      { durationSec: 3780, sets: 18 },
      { durationSec: 3240, sets: 18 },
    ]);
    expect(pace).toBe(200);
    expect(trainingMinutes(18, 40, pace)).toBe(60);
    expect(trainingMinutes(18, 40, null)).toBeGreaterThanOrEqual(60);
  });
});

async function fixture() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {});
    await ctx.db.insert('profiles', {
      userId,
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 120,
      onboardedAt: 1,
      timezone: 'Asia/Kolkata',
    });
    const prep = await ctx.db.insert('areas', { userId, name: 'Interview prep', colorId: '3', order: 0 });
    const work = await ctx.db.insert('areas', { userId, name: 'Tessell', colorId: '9', order: 1 });
    const dsa = await ctx.db.insert('rhythmBlocks', {
      userId,
      variant: 'standard',
      weekdays: [1, 2, 4, 5],
      start: H(7, 30),
      end: H(10),
      areaId: prep,
      title: 'DSA',
      kind: 'block',
      fixed: false,
      intent: 'NeetCode next 3',
    });
    const tessell = await ctx.db.insert('rhythmBlocks', {
      userId,
      variant: 'standard',
      weekdays: [1, 2, 3, 4, 5],
      start: H(10, 30),
      end: H(15, 30),
      areaId: work,
      title: 'Tessell',
      kind: 'block',
      fixed: true,
    });
    await ctx.db.insert('rhythmBlocks', {
      userId,
      variant: 'minimum',
      weekdays: [1, 2, 3, 4, 5],
      start: H(8),
      end: H(8, 20),
      areaId: prep,
      title: 'DSA (20 min)',
      kind: 'block',
      fixed: false,
    });
    return { userId, prep, work, dsa, tessell };
  });
  return { t, ...ids, user: t.withIdentity({ subject: `${ids.userId}|session` }) };
}

const MON = '2026-11-30';
const TUE = '2026-12-01';
const NEW_YORK = 'America/New_York';
const CLOCKS_FORWARD = '2026-03-08';

function onSundayBeforeThatMonday() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-29T06:00:00Z'));
}

afterEach(() => {
  vi.useRealTimers();
});

describe('planner commands', () => {
  test('an untouched day is the rhythm; bending it copies the day and leaves the rhythm alone', async () => {
    const { user, dsa } = await fixture();
    const day = await user.query(api.planner.day, { date: MON });
    expect(day!.custom).toBe(false);
    expect(day!.blocks.map((b) => b.title)).toEqual(['DSA', 'Tessell']);
    expect(day!.blocks[0].intent).toBe('NeetCode next 3');

    await user.mutation(api.planner.shiftDay, { date: MON, minutes: 30, fromMin: H(7, 30) });
    const bent = await user.query(api.planner.day, { date: MON });
    expect(bent!.custom).toBe(true);
    expect(bent!.blocks.find((b) => b.key === dsa)!.start).toBe(H(8));
    // Fixed Tessell stayed.
    expect(bent!.blocks.find((b) => b.title === 'Tessell')!.start).toBe(H(10, 30));
    // Next Monday is untouched.
    const next = await user.query(api.planner.day, { date: '2026-12-07' });
    expect(next!.blocks[0].start).toBe(H(7, 30));
  });

  test('shift_day moves every block by the minutes asked, not around a gym slot hidden on a program rest day', async () => {
    const { t, user, userId, prep } = await fixture();
    const SAT = '2026-12-05';
    await t.run(async (ctx) => {
      const programId = await ctx.db.insert('programs', { userId, name: 'P' });
      await ctx.db.insert('programDays', { userId, programId, order: 0, weekday: 6, title: 'Rest', kind: 'rest' });
      const profile = (await ctx.db
        .query('profiles')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .unique())!;
      await ctx.db.patch(profile._id, { activeProgramId: programId });
      await ctx.db.insert('planDays', {
        userId,
        date: SAT,
        mode: 'normal',
        blocks: [
          blk('dsa', 930, 1020, { areaId: prep }),
          blk('system design', 1035, 1155, { areaId: prep }),
          blk('gym', 1080, 1200, { areaId: prep, kind: 'workout', fixed: true }),
          blk('walk', 1155, 1185, { areaId: prep }),
          blk('uplauz', 1200, 1320, { areaId: prep }),
        ],
      });
    });
    const before = await user.query(api.planner.day, { date: SAT });
    expect(before!.blocks.map((b) => b.key)).toEqual(['dsa', 'system design', 'walk', 'uplauz']);

    const { skipped } = await user.mutation(api.planner.shiftDay, { date: SAT, minutes: 60, fromMin: 930 });
    const after = await user.query(api.planner.day, { date: SAT });
    const at = Object.fromEntries(after!.blocks.map((b) => [b.key, [b.start, b.end, b.status]]));
    expect(skipped).toEqual([]);
    expect(at).toEqual({
      dsa: [990, 1080, 'planned'],
      'system design': [1095, 1215, 'planned'],
      walk: [1215, 1245, 'planned'],
      uplauz: [1260, 1380, 'planned'],
    });
    const gym = after!.snapshot.blocks.find((b) => b.key === 'gym')!;
    expect([gym.start, gym.end, gym.status]).toEqual([1080, 1200, 'planned']);
  });

  test('extend_block pushes later blocks by the minutes asked, not around a gym slot hidden on a program rest day', async () => {
    const { t, user, userId, prep } = await fixture();
    const SAT = '2026-12-05';
    await t.run(async (ctx) => {
      const programId = await ctx.db.insert('programs', { userId, name: 'P' });
      await ctx.db.insert('programDays', { userId, programId, order: 0, weekday: 6, title: 'Rest', kind: 'rest' });
      const profile = (await ctx.db
        .query('profiles')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .unique())!;
      await ctx.db.patch(profile._id, { activeProgramId: programId });
      await ctx.db.insert('planDays', {
        userId,
        date: SAT,
        mode: 'normal',
        blocks: [
          blk('dsa', 930, 1020, { areaId: prep }),
          blk('system design', 1035, 1155, { areaId: prep }),
          blk('gym', 1080, 1200, { areaId: prep, kind: 'workout', fixed: true }),
        ],
      });
    });
    const { skipped } = await user.mutation(api.planner.extendBlock, { date: SAT, key: 'dsa', minutes: 60 });
    const after = await user.query(api.planner.day, { date: SAT });
    const at = Object.fromEntries(after!.blocks.map((b) => [b.key, [b.start, b.end]]));
    expect(skipped).toEqual([]);
    expect(at).toEqual({ dsa: [930, 1080], 'system design': [1095, 1215] });
  });

  test('extend_block refuses minutes that would shorten the block, and leaves the day as it was', async () => {
    const { user, dsa } = await fixture();
    const before = await user.query(api.planner.day, { date: MON });
    for (const minutes of [-600, -30, 0])
      await expect(user.mutation(api.planner.extendBlock, { date: MON, key: dsa, minutes })).rejects.toThrow(
        /minutes must be 5 or more/,
      );
    const after = await user.query(api.planner.day, { date: MON });
    expect(after!.blocks.map((b) => [b.start, b.end])).toEqual(before!.blocks.map((b) => [b.start, b.end]));
  });

  test('shift_day never moves a block before midnight, whatever fromMin (spec/README.md)', async () => {
    const { user } = await fixture();
    const refused = await user.mutation(api.planner.shiftDay, { date: MON, minutes: -600, fromMin: -600 }).then(
      () => false,
      () => true,
    );
    const day = await user.query(api.planner.day, { date: MON });
    expect(refused || day!.blocks.every((b) => b.start >= 0)).toBe(true);
  });

  test('minimum day swaps what is ahead but keeps fixed work', async () => {
    onSundayBeforeThatMonday();
    const { user } = await fixture();
    await user.mutation(api.planner.setDayMode, { date: TUE, mode: 'minimum' });
    const day = await user.query(api.planner.day, { date: TUE });
    expect(day!.mode).toBe('minimum');
    expect(day!.blocks.map((b) => b.title)).toEqual(['DSA (20 min)', 'Tessell']);
  });

  test('a minimum day and back to normal keep a fixed appointment added to that date; a day off clears it', async () => {
    onSundayBeforeThatMonday();
    const { user, prep } = await fixture();
    const titles = async () => (await user.query(api.planner.day, { date: TUE }))!.blocks.map((b) => b.title);
    await user.mutation(api.planner.addBlock, {
      date: TUE,
      areaId: prep,
      title: 'Dentist',
      start: H(16),
      end: H(17),
      fixed: true,
    });
    await user.mutation(api.planner.addBlock, { date: TUE, areaId: prep, title: 'Errands', start: H(18), end: H(19) });
    await user.mutation(api.planner.setDayMode, { date: TUE, mode: 'minimum' });
    expect(await titles()).toEqual(['DSA (20 min)', 'Tessell', 'Dentist']);
    await user.mutation(api.planner.setDayMode, { date: TUE, mode: 'normal' });
    expect(await titles()).toEqual(['DSA', 'Tessell', 'Dentist']);
    await user.mutation(api.planner.setDayMode, { date: TUE, mode: 'off' });
    expect(await titles()).toEqual([]);
  });

  test('a fixed appointment added to a minimum day wins the time over a minimum block it overlaps', async () => {
    onSundayBeforeThatMonday();
    const { user, prep } = await fixture();
    await user.mutation(api.planner.addBlock, {
      date: TUE,
      areaId: prep,
      title: 'Flight',
      start: H(7, 30),
      end: H(9),
      fixed: true,
    });
    await user.mutation(api.planner.setDayMode, { date: TUE, mode: 'minimum' });
    const day = await user.query(api.planner.day, { date: TUE });
    expect(day!.blocks.map((b) => b.title)).toEqual(['Flight', 'Tessell']);
  });

  test('alsoRhythm edits the usual week too; undo restores a snapshot', async () => {
    const { user, dsa } = await fixture();
    const before = await user.query(api.planner.day, { date: MON });
    await user.mutation(api.planner.updateBlock, { date: MON, key: dsa, start: H(7), end: H(9, 30), alsoRhythm: true });
    const rhythm = await user.query(api.planner.rhythm, {});
    expect(rhythm!.blocks.find((b) => b._id === dsa)!.start).toBe(H(7));
    await user.mutation(api.planner.restoreDay, { date: MON, snapshot: before!.snapshot });
    const after = await user.query(api.planner.day, { date: MON });
    expect(after!.blocks.find((b) => b.key === dsa)!.start).toBe(H(7, 30));
  });

  test('a failed journal save rolls back closeout, then retry saves the whole draft exactly once', async () => {
    const { user, dsa, tessell } = await fixture();
    const { id } = await user.mutation(api.notes.writeJournal, {
      date: MON,
      energy: 3,
      win: 'Walk',
      change: 'Rest',
      note: 'A long walk.',
    });
    const draft = {
      date: MON,
      skipped: [dsa],
      tomorrowIntent: 'Sketch solution',
      journal: { note: 'long walk', energy: 4 },
    };
    const today = () => user.query(api.planner.day, { date: MON });
    const tomorrow = () => user.query(api.planner.day, { date: TUE });
    const journal = async () => (await user.query(api.notes.forDay, { date: MON })).journal;
    await expect(
      user.mutation(api.planner.closeout, { ...draft, journal: { ...draft.journal, note: 'x'.repeat(50_000) } }),
    ).rejects.toThrow(/shorten/i);
    expect(await today()).toMatchObject({ closedAt: null, custom: false });
    expect((await tomorrow()).blocks[0].intent).toBe('NeetCode next 3');
    expect(await journal()).toMatchObject({ _id: id, energy: 3, body: 'A long walk.' });

    await user.mutation(api.planner.closeout, draft);
    await user.mutation(api.planner.closeout, draft);
    expect(await today()).toMatchObject({
      closedAt: expect.any(Number),
      blocks: [
        { key: dsa, status: 'skipped' },
        { key: tessell, status: 'done' },
      ],
    });
    expect((await tomorrow()).blocks[0].intent).toBe('Sketch solution');
    expect(await journal()).toMatchObject({
      _id: id,
      energy: 4,
      win: 'Walk',
      change: 'Rest',
      body: 'A long walk.\n\nlong walk',
    });
    expect(await user.query(api.notes.list, { kind: 'journal' })).toHaveLength(1);
  });

  test('closeout patches only edited journal answers, even when the draft is empty', async () => {
    const { user } = await fixture();
    const close = { date: MON, skipped: [] };
    const journal = async () => (await user.query(api.notes.forDay, { date: MON })).journal;
    const answers = { energy: 3, win: 'Walk', change: 'Rest' };
    await user.mutation(api.planner.closeout, { ...close, journal: answers });
    await user.mutation(api.planner.closeout, { ...close, journal: {} });
    expect(await journal()).toMatchObject(answers);
    await user.mutation(api.planner.closeout, { ...close, journal: { win: 'Swim' } });
    expect(await journal()).toMatchObject({ ...answers, win: 'Swim' });
    await user.mutation(api.planner.closeout, { ...close, journal: { energy: null, change: '' } });
    expect(await journal()).toMatchObject({ energy: null, win: 'Swim', change: null });
  });

  test('an edited first move can be cleared or corrected if its block disappeared', async () => {
    const { user } = await fixture();
    await user.mutation(api.planner.closeout, { date: MON, skipped: [], tomorrowIntent: '' });
    expect((await user.query(api.planner.day, { date: TUE })).blocks[0].intent).toBeUndefined();

    // Wednesday has only a fixed block, so there is nowhere to put a first move.
    const draft = { date: TUE, skipped: [], journal: { win: 'Walk' } };
    await expect(user.mutation(api.planner.closeout, { ...draft, tomorrowIntent: 'Read' })).rejects.toThrow(
      /first move/i,
    );
    expect((await user.query(api.planner.day, { date: TUE })).closedAt).toBeNull();
    expect((await user.query(api.notes.forDay, { date: TUE })).journal).toBeNull();
    await user.mutation(api.planner.closeout, draft);
    expect((await user.query(api.notes.forDay, { date: TUE })).journal?.win).toBe('Walk');
  });

  test('closeout marks the rest done and sets tomorrow’s first move', async () => {
    const { user, dsa } = await fixture();
    await user.mutation(api.planner.closeout, {
      date: '2026-11-29',
      skipped: [],
      tomorrowIntent: 'Two pointers: #11, #15',
    });
    const mon = await user.query(api.planner.day, { date: MON });
    expect(mon!.blocks.find((b) => b.key === dsa)!.intent).toBe('Two pointers: #11, #15');
  });

  test('closeout sets tomorrow’s first move on the first block shown, not a gym slot hidden on a rest day', async () => {
    const { t, user, userId, prep, dsa } = await fixture();
    await t.run(async (ctx) => {
      const programId = await ctx.db.insert('programs', { userId, name: 'P' });
      await ctx.db.insert('programDays', { userId, programId, order: 0, weekday: 1, title: 'Rest', kind: 'rest' });
      const profile = (await ctx.db
        .query('profiles')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .unique())!;
      await ctx.db.patch(profile._id, { activeProgramId: programId });
      await ctx.db.insert('rhythmBlocks', {
        userId,
        variant: 'standard',
        weekdays: [1],
        start: H(6),
        end: H(7),
        areaId: prep,
        title: 'Gym',
        kind: 'workout',
        fixed: false,
      });
    });
    await user.mutation(api.planner.closeout, { date: '2026-11-29', skipped: [], tomorrowIntent: 'Sliding window' });
    const mon = await user.query(api.planner.day, { date: MON });
    expect(mon!.blocks.map((b) => b.title)).toEqual(['DSA', 'Tessell']);
    expect(mon!.blocks.find((b) => b.key === dsa)!.intent).toBe('Sliding window');
  });

  test("other users' areas are refused", async () => {
    const { t, user } = await fixture();
    const otherArea = await t.run(async (ctx) => {
      const other = await ctx.db.insert('users', {});
      return await ctx.db.insert('areas', { userId: other, name: 'x', colorId: '1', order: 0 });
    });
    await expect(
      user.mutation(api.planner.addBlock, { date: MON, areaId: otherArea, title: 'Sneaky', start: H(12), end: H(13) }),
    ).rejects.toThrow();
  });

  test('calendar plan: one event per block, coloured by area, skipped blocks left out', async () => {
    const { t, user, userId, dsa } = await fixture();
    await user.mutation(api.planner.updateBlock, { date: MON, key: dsa, status: 'skipped' });
    const plan = await t.query(internal.calendarSync.plan, {
      userId,
      now: Date.parse('2026-11-30T01:00:00Z'),
      purge: false,
    });
    const mon = plan.items.filter((i) => i.date === MON);
    expect(mon.map((i) => i.summary)).toEqual(['Tessell']);
    expect(mon[0].colorId).toBe('9');
    expect(new Date(mon[0].startAt).toISOString()).toBe('2026-11-30T05:00:00.000Z');
    const purge = await t.query(internal.calendarSync.plan, { userId, now: Date.now(), purge: true });
    expect(purge.items).toEqual([]);
  });

  test('a gym slot on a program rest day stays off the plan and the calendar', async () => {
    const { t, user, userId, prep } = await fixture();
    await t.run(async (ctx) => {
      const programId = await ctx.db.insert('programs', { userId, name: 'P' });
      await ctx.db.insert('programDays', { userId, programId, order: 0, weekday: 1, title: 'Upper', kind: 'workout' });
      await ctx.db.insert('programDays', { userId, programId, order: 1, weekday: 2, title: 'Rest', kind: 'rest' });
      const profile = (await ctx.db
        .query('profiles')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .unique())!;
      await ctx.db.patch(profile._id, { activeProgramId: programId });
      await ctx.db.insert('rhythmBlocks', {
        userId,
        variant: 'standard',
        weekdays: [1, 2],
        start: H(15, 30),
        end: H(17, 30),
        areaId: prep,
        title: 'Gym',
        kind: 'workout',
        fixed: false,
      });
    });
    const mon = await user.query(api.planner.day, { date: MON });
    expect(mon!.blocks.find((b) => b.kind === 'workout')?.title).toBe('Gym · Upper');
    const tue = await user.query(api.planner.day, { date: '2026-12-01' });
    expect(tue!.blocks.some((b) => b.kind === 'workout')).toBe(false);
    const plan = await t.query(internal.calendarSync.plan, {
      userId,
      now: Date.parse('2026-11-30T01:00:00Z'),
      purge: false,
    });
    expect(plan.items.filter((i) => i.date === '2026-12-01').map((i) => i.summary)).not.toContain('Gym · rest day');
    expect(plan.items.filter((i) => i.date === '2026-12-01').some((i) => i.summary.startsWith('Gym'))).toBe(false);
  });

  async function inNewYork(userId: Id<'users'>, t: Awaited<ReturnType<typeof fixture>>['t']) {
    await t.run(async (ctx) => {
      const profile = (await ctx.db
        .query('profiles')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .unique())!;
      await ctx.db.patch(profile._id, { timezone: NEW_YORK });
    });
  }
  const newYorkClock = (at: number) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: NEW_YORK, hour: '2-digit', minute: '2-digit' }).format(at);

  test('calendar plan: on the day the clocks change, a block keeps its wall-clock time and may end at midnight', async () => {
    const { t, user, userId, prep } = await fixture();
    await inNewYork(userId, t);
    await user.mutation(api.planner.addBlock, {
      date: CLOCKS_FORWARD,
      areaId: prep,
      title: 'Brunch',
      start: H(9),
      end: H(10),
    });
    await user.mutation(api.planner.addBlock, {
      date: CLOCKS_FORWARD,
      areaId: prep,
      title: 'Wind down',
      start: H(23),
      end: H(24),
    });
    const plan = await t.query(internal.calendarSync.plan, {
      userId,
      now: Date.parse(`${CLOCKS_FORWARD}T12:00:00Z`),
      purge: false,
    });
    const event = (summary: string) => plan.items.find((i) => i.date === CLOCKS_FORWARD && i.summary === summary)!;
    expect([newYorkClock(event('Brunch').startAt), newYorkClock(event('Brunch').endAt)]).toEqual(['09:00', '10:00']);
    expect(new Date(event('Wind down').startAt).toISOString()).toBe('2026-03-09T03:00:00.000Z');
    expect(new Date(event('Wind down').endAt).toISOString()).toBe('2026-03-09T04:00:00.000Z');
  });

  test('on the day the clocks change, a logged workout and other calendar events sit at their wall-clock times', async () => {
    const { t, user, userId, prep } = await fixture();
    await inNewYork(userId, t);
    await t.run(async (ctx) => {
      await ctx.db.insert('rhythmBlocks', {
        userId,
        variant: 'standard',
        weekdays: [0],
        start: H(17),
        end: H(18, 30),
        areaId: prep,
        title: 'Gym',
        kind: 'workout',
        fixed: false,
      });
      await ctx.db.insert('workouts', {
        userId,
        title: 'Upper',
        status: 'completed',
        source: 'user',
        startedAt: localToEpoch(CLOCKS_FORWARD, '18:00', NEW_YORK),
        finishedAt: localToEpoch(CLOCKS_FORWARD, '19:15', NEW_YORK),
      });
      await ctx.db.insert('calendarBusy', {
        userId,
        date: CLOCKS_FORWARD,
        title: 'Lunch with Sam',
        startAt: localToEpoch(CLOCKS_FORWARD, '12:30', NEW_YORK),
        endAt: localToEpoch(CLOCKS_FORWARD, '13:30', NEW_YORK),
      });
    });
    const day = await user.query(api.planner.day, { date: CLOCKS_FORWARD });
    expect(day!.blocks.find((b) => b.kind === 'workout')).toMatchObject({ start: H(18), end: H(19, 15) });
    expect(day!.busy).toEqual([{ title: 'Lunch with Sam', start: H(12, 30), end: H(13, 30) }]);
    const week = await user.query(api.planner.week, { start: CLOCKS_FORWARD, today: CLOCKS_FORWARD, nowMin: 0 });
    expect(week!.days[0].busy).toEqual([{ title: 'Lunch with Sam', start: H(12, 30), end: H(13, 30) }]);
  });
});

test('the app works out how much of the week is done as Convex does, from one answer for the whole day', async () => {
  const { user, prep } = await fixture();
  const { blocks } = await user.query(api.planner.day, { date: TUE });
  await user.mutation(api.planner.updateBlock, { date: TUE, key: blocks[0].key, status: 'skipped' });
  await user.mutation(api.planner.updateBlock, { date: TUE, key: blocks[1].key, status: 'done' });
  await user.mutation(api.planner.addBlock, { date: TUE, title: 'Read', areaId: prep, start: H(20), end: H(21) });
  for (const today of [MON, TUE]) {
    const kept = await user.query(api.planner.week, weekArgs(MON, today));
    for (let nowMin = 0; nowMin < 1440; nowMin += 30)
      expect(weekAt(kept, today, nowMin)).toEqual(await user.query(api.planner.week, { start: MON, today, nowMin }));
  }
});

test('first quick blocks create Personal once and a rejected block leaves no setup behind', async () => {
  const { t } = await fixture();
  const userId = await t.run((ctx) => ctx.db.insert('users', {}));
  const user = t.withIdentity({ subject: `${userId}|session` });
  const block = { date: MON, title: 'Walk', areaId: null, start: H(19), end: H(19, 30) };
  await expect(user.mutation(api.planner.addBlock, { ...block, end: H(16) })).rejects.toThrow();
  expect((await user.query(api.planner.rhythm, {})).areas).toHaveLength(0);
  await user.mutation(api.planner.addBlock, block);
  await user.mutation(api.planner.addBlock, { ...block, date: TUE });
  expect((await user.query(api.planner.rhythm, {})).areas).toMatchObject([{ name: 'Personal' }]);
});
