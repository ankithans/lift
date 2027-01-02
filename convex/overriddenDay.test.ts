import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { agent, apiToken, lift, person, signedIn, type Lift } from './lift.fixture';

const SUN_27_DEC = Date.parse('2026-12-27T00:00:00Z');
const WEEK = Array.from({ length: 8 }, (_, i) => SUN_27_DEC + i * 86400_000);
const MON = '2026-12-28';
const FRI = '2027-01-01';
const SAT_NOON = Date.parse('2027-01-02T12:00:00Z');
const noonOf = (date: string) => Date.parse(`${date}T12:00:00Z`);

async function personWithProgram(t: Lift) {
  const ids = await t.run(async (ctx) => {
    const userId = await person(ctx, { weekStartsOn: 0 });
    const programId = await ctx.db.insert('programs', { userId, name: 'Upper Lower Push Pull' });
    const profile = await ctx.db
      .query('profiles')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .unique();
    await ctx.db.patch(profile!._id, { activeProgramId: programId });
    const weekly = (title: string, weekday: number) =>
      ctx.db.insert('programDays', { userId, programId, order: weekday, weekday, title, kind: 'workout' });
    return {
      userId,
      programId,
      upper: await weekly('Upper', 1),
      push: await weekly('Push', 4),
      pull: await weekly('Pull', 5),
    };
  });
  return { t, ...ids, user: signedIn(t, ids.userId) };
}

const fixture = () => personWithProgram(lift());

type Fixture = Awaited<ReturnType<typeof fixture>>;

const completed = (f: Fixture, date: string, title: string, programDayId?: Id<'programDays'>) =>
  f.t.run((ctx) =>
    ctx.db.insert('workouts', {
      userId: f.userId,
      programDayId,
      title,
      status: 'completed',
      startedAt: noonOf(date),
      finishedAt: noonOf(date) + 3600_000,
      source: 'user',
    }),
  );

const overrideStoredBeforeSourceDayId = (
  ctx: MutationCtx,
  f: Fixture,
  date: string,
  title: string,
  baseDayId: Id<'programDays'>,
) =>
  ctx.db.insert('programDays', {
    userId: f.userId,
    programId: f.programId,
    order: 0,
    title,
    kind: 'workout',
    date,
    baseDayId,
  });

async function weekOf(f: Fixture) {
  const week = await f.user.query(api.programs.week, { boundaries: WEEK, now: SAT_NOON });
  const on = (date: string) => week.days.find((d) => d.date === date)!;
  return { week, mon: on(MON), fri: on(FRI) };
}

describe('a workout done on a day changed with override_day', () => {
  test('28 Dec 2026: Pull done on Monday, then Monday overridden to Pull and Friday to a catch-up', async () => {
    const f = await fixture();
    const workoutId = await completed(f, MON, 'Pull', f.pull);
    const overrides = await f.t.run(async (ctx) => ({
      mon: await overrideStoredBeforeSourceDayId(ctx, f, MON, 'Pull', f.upper),
      thu: await overrideStoredBeforeSourceDayId(ctx, f, '2026-12-31', 'Catch-up · Push + Lower 1', f.push),
      fri: await overrideStoredBeforeSourceDayId(ctx, f, FRI, 'Catch-up · Upper + Lower 1', f.pull),
    }));

    const { week, mon, fri } = await weekOf(f);
    expect(mon.planned).toMatchObject({ _id: overrides.mon, title: 'Pull', baseDayId: f.upper });
    expect(mon.usual).toMatchObject({ _id: f.upper, title: 'Upper' });
    expect(mon.status).toBe('done');
    expect(mon.workout?._id).toBe(workoutId);
    expect(mon.extras).toEqual([]);
    expect(fri.planned?._id).toBe(overrides.fri);
    expect(fri.status).toBe('missed');
    expect(fri.workout).toBeNull();
    expect(week.days.filter((d) => d.status === 'done').map((d) => d.date)).toEqual([MON]);
  });

  test('override_day remembers the day it copied, so a workout started from that day counts', async () => {
    const f = await fixture();
    const workoutId = await completed(f, MON, 'Pull', f.pull);
    const overrideId = await f.user.mutation(api.programs.overrideDay, { date: MON, fromDayId: f.pull, title: 'Back' });
    expect((await f.user.query(api.programs.day, { dayId: overrideId })).sourceDayId).toBe(f.pull);

    const { mon, fri } = await weekOf(f);
    expect(mon.status).toBe('done');
    expect(mon.workout?._id).toBe(workoutId);
    expect(fri.planned?._id).toBe(f.pull);
    expect(fri.status).toBe('missed');
    expect(fri.workout).toBeNull();
  });

  test('an override that keeps the usual workout is done by a workout started from the usual day', async () => {
    const f = await fixture();
    const workoutId = await completed(f, MON, 'Upper', f.upper);
    await f.user.mutation(api.programs.overrideDay, { date: MON });

    const { mon } = await weekOf(f);
    expect(mon.status).toBe('done');
    expect(mon.workout?._id).toBe(workoutId);
  });

  test('an Upper workout does not complete a Monday overridden to Pull', async () => {
    const f = await fixture();
    const upperId = await completed(f, MON, 'Upper', f.upper);
    await f.user.mutation(api.programs.overrideDay, { date: MON, fromDayId: f.pull });

    const { mon } = await weekOf(f);
    expect(mon.status).toBe('missed');
    expect(mon.workout).toBeNull();
    expect(mon.extras.map((w) => w._id)).toEqual([upperId]);
  });

  test('an Upper workout does not complete an older override to Pull either', async () => {
    const f = await fixture();
    const upperId = await completed(f, MON, 'Upper', f.upper);
    await f.t.run((ctx) => overrideStoredBeforeSourceDayId(ctx, f, MON, 'Pull', f.upper));

    const { mon } = await weekOf(f);
    expect(mon.status).toBe('missed');
    expect(mon.extras.map((w) => w._id)).toEqual([upperId]);
  });

  test('a workout with no program day does not complete an overridden day', async () => {
    const f = await fixture();
    await completed(f, MON, 'Pull');
    await f.user.mutation(api.programs.overrideDay, { date: MON, fromDayId: f.pull });

    expect((await weekOf(f)).mon.status).toBe('missed');
  });

  test('a day overridden to rest is not done by the usual workout', async () => {
    const f = await fixture();
    const upperId = await completed(f, MON, 'Upper', f.upper);
    await f.user.mutation(api.programs.overrideDay, { date: MON, rest: true });

    const { mon } = await weekOf(f);
    expect(mon.status).toBe('rest');
    expect(mon.extras.map((w) => w._id)).toEqual([upperId]);
  });

  test('one workout completes one day: the date it was done on, not an earlier day with the same plan', async () => {
    const f = await fixture();
    const workoutId = await completed(f, FRI, 'Upper', f.upper);
    await f.user.mutation(api.programs.overrideDay, { date: FRI, fromDayId: f.upper });

    const { week, mon, fri } = await weekOf(f);
    expect(fri.status).toBe('done');
    expect(fri.workout?._id).toBe(workoutId);
    expect(mon.status).toBe('missed');
    expect(week.days.flatMap((d) => [...(d.workout ? [d.workout] : []), ...d.extras])).toHaveLength(1);
  });

  test('two Pull workouts on an overridden Monday complete Monday and Friday once each', async () => {
    const f = await fixture();
    const first = await completed(f, MON, 'Pull', f.pull);
    const second = await completed(f, MON, 'Pull', f.pull);
    await f.user.mutation(api.programs.overrideDay, { date: MON, fromDayId: f.pull });

    const { week, mon, fri } = await weekOf(f);
    expect([mon.workout?._id, fri.workout?._id].sort()).toEqual([first, second].sort());
    expect(week.days.flatMap((d) => d.extras)).toEqual([]);
    expect(week.days.filter((d) => d.status === 'done').map((d) => d.date)).toEqual([MON, FRI]);
  });
  test('a Pull workout done late goes to the Friday it was started from, not to an earlier day overridden to Pull', async () => {
    const f = await fixture();
    const workoutId = await completed(f, '2027-01-02', 'Pull', f.pull);
    await f.user.mutation(api.programs.overrideDay, { date: MON, fromDayId: f.pull });

    const { mon, fri } = await weekOf(f);
    expect(fri.status).toBe('done');
    expect(fri.workout?._id).toBe(workoutId);
    expect(mon.status).toBe('missed');
    expect(mon.workout).toBeNull();
  });
});

describe('update_workout links a workout to a program day', () => {
  test('linking an unlinked workout to the one-off day marks that date done', async () => {
    const f = await fixture();
    const workoutId = await completed(f, MON, 'Back and biceps');
    const overrideId = await f.user.mutation(api.programs.overrideDay, { date: MON, fromDayId: f.pull });
    expect((await weekOf(f)).mon.status).toBe('missed');

    await f.user.mutation(api.workouts.update, { workoutId, programDayId: overrideId });

    const { mon } = await weekOf(f);
    expect(mon.status).toBe('done');
    expect(mon.workout).toMatchObject({ _id: workoutId, programDayId: overrideId });
  });

  test('leaving programDayId out keeps the link', async () => {
    const f = await fixture();
    const workoutId = await completed(f, MON, 'Pull', f.pull);

    await f.user.mutation(api.workouts.update, { workoutId, title: 'Pull, heavy' });

    const workout = await f.t.run((ctx) => ctx.db.get(workoutId));
    expect(workout).toMatchObject({ title: 'Pull, heavy', programDayId: f.pull });
  });

  test("another person's program day is refused and the link stays", async () => {
    const f = await fixture();
    const other = await personWithProgram(f.t);
    const workoutId = await completed(f, MON, 'Pull', f.pull);

    await expect(f.user.mutation(api.workouts.update, { workoutId, programDayId: other.pull })).rejects.toThrow(
      /programDays not found/,
    );
    const theirOverride = await other.user.mutation(api.programs.overrideDay, { date: MON });
    await expect(f.user.mutation(api.workouts.update, { workoutId, programDayId: theirOverride })).rejects.toThrow(
      /programDays not found/,
    );
    expect((await f.t.run((ctx) => ctx.db.get(workoutId)))?.programDayId).toBe(f.pull);
  });

  test('a program day that no longer exists is refused', async () => {
    const f = await fixture();
    const workoutId = await completed(f, MON, 'Pull', f.pull);
    const deleted = await f.t.run(async (ctx) => {
      const id = await ctx.db.insert('programDays', {
        userId: f.userId,
        programId: f.programId,
        order: 9,
        title: 'Gone',
        kind: 'workout',
      });
      await ctx.db.delete(id);
      return id;
    });

    await expect(f.user.mutation(api.workouts.update, { workoutId, programDayId: deleted })).rejects.toThrow(
      /programDays not found/,
    );
    expect((await f.t.run((ctx) => ctx.db.get(workoutId)))?.programDayId).toBe(f.pull);
  });

  test("over MCP: an agent relinks its person's workout, and cannot link it to another person's day", async () => {
    const f = await fixture();
    const other = await personWithProgram(f.t);
    await f.t.run((ctx) => apiToken(ctx, f.userId, 'lift_relink_secret'));
    const { mcp, reply } = agent(f.t, 'lift_relink_secret');
    const workoutId = await completed(f, MON, 'Back and biceps');
    const overrideId = await mcp('override_day', { date: MON, fromDayId: f.pull });

    const refused = await reply('update_workout', { workoutId, programDayId: other.pull });
    expect(refused.isError).toBe(true);
    for (const programDayId of ['not-an-id', workoutId, f.programId]) {
      expect((await reply('update_workout', { workoutId, programDayId })).isError).toBe(true);
    }
    expect((await f.t.run((ctx) => ctx.db.get(workoutId)))?.programDayId).toBeUndefined();

    await mcp('update_workout', { workoutId, programDayId: overrideId });
    const week = await mcp('get_week', { boundaries: WEEK, now: SAT_NOON });
    expect(week.days).toContainEqual(
      expect.objectContaining({
        date: MON,
        status: 'done',
        workout: expect.objectContaining({ _id: workoutId, programDayId: overrideId }),
      }),
    );
  });
});
