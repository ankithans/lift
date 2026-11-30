/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';

const modules = import.meta.glob('./**/*.ts');

// Thursday 26 Nov 2026 in UTC (profile has no time zone, so local = UTC).
const THU = '2026-11-26';
const NOON_THU = Date.parse(`${THU}T12:00:00Z`);
const WEEK = Array.from({ length: 8 }, (_, i) => Date.parse('2026-11-22T00:00:00Z') + i * 86400_000);

async function fixture() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {});
    const programId = await ctx.db.insert('programs', { userId, name: 'ULPPL' });
    await ctx.db.insert('profiles', {
      userId,
      unit: 'kg',
      weekStartsOn: 0,
      defaultRestSec: 120,
      activeProgramId: programId,
      onboardedAt: 1,
    });
    const ex = async (slug: string) =>
      ctx.db.insert('exercises', {
        slug,
        name: slug,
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
        searchText: slug,
        source: 'test',
      });
    const press = await ex('press'),
      squat = await ex('squat'),
      fly = await ex('fly');
    const push = await ctx.db.insert('programDays', {
      userId,
      programId,
      order: 4,
      weekday: 4,
      title: 'Push',
      kind: 'workout',
    });
    const legs = await ctx.db.insert('programDays', {
      userId,
      programId,
      order: 3,
      weekday: 3,
      title: 'Legs',
      kind: 'workout',
    });
    await ctx.db.insert('programExercises', {
      userId,
      programDayId: push,
      exerciseId: press,
      order: 0,
      sets: 3,
      repLow: 8,
      repHigh: 12,
      restSec: 120,
    });
    await ctx.db.insert('programExercises', {
      userId,
      programDayId: push,
      exerciseId: fly,
      order: 1,
      sets: 3,
      repLow: 10,
      repHigh: 15,
      restSec: 90,
    });
    await ctx.db.insert('programExercises', {
      userId,
      programDayId: legs,
      exerciseId: squat,
      order: 0,
      sets: 3,
      repLow: 8,
      repHigh: 12,
      restSec: 120,
    });
    return { userId, programId, push, legs, press, squat, fly };
  });
  return { t, ...ids, user: t.withIdentity({ subject: `${ids.userId}|session` }) };
}

const thursday = <D extends { weekday: number }>(week: { days: D[] }): D => {
  const day = week.days.find((d) => d.weekday === 4);
  if (!day) throw new Error('the week has no Thursday');
  return day;
};

describe('one-off day overrides', () => {
  test('override replaces one date only; the weekly program is untouched', async () => {
    const { user, push, squat } = await fixture();
    const dayId = await user.mutation(api.programs.overrideDay, { date: THU, title: 'Full Body' });
    // Exercises were copied from the usual Thursday (Push), then edited on the copy.
    const copy = await user.query(api.programs.day, { dayId });
    expect(copy.exercises.map((e) => e.exercise.slug)).toEqual(['press', 'fly']);
    await user.mutation(api.programs.addExercise, { dayId, exerciseId: squat, position: 0 });

    const week = await user.query(api.programs.week, { boundaries: WEEK, now: NOON_THU });
    const thu = thursday(week);
    expect(thu.planned?._id).toBe(dayId);
    expect(thu.planned?.title).toBe('Full Body');
    expect(thu.planned?.exerciseCount).toBe(3);
    expect(thu.usual).toMatchObject({ _id: push, title: 'Push' });
    expect(thu.status).toBe('today');

    // The template still has Push with its 2 exercises, and no dated day.
    const program = await user.query(api.programs.active, {});
    expect(program!.days.map((d) => d.title).sort()).toEqual(['Legs', 'Push']);
    expect(program!.days.find((d) => d._id === push)!.exercises).toHaveLength(2);

    // Next week's Thursday is the usual Push again.
    const next = await user.query(api.programs.week, { boundaries: WEEK.map((b) => b + 7 * 86400_000), now: NOON_THU });
    expect(thursday(next).planned?._id).toBe(push);
    expect(thursday(next).usual).toBeNull();
  });

  test('starting the one-off day prefills its exercises and marks the date active', async () => {
    const { user } = await fixture();
    const dayId = await user.mutation(api.programs.overrideDay, { date: THU });
    await user.mutation(api.workouts.start, { programDayId: dayId });
    const active = await user.query(api.workouts.active, {});
    expect(active!.exercises.map((e) => e.exercise.slug)).toEqual(['press', 'fly']);
    const week = await user.query(api.programs.week, {
      boundaries: WEEK,
      now: Date.now() < WEEK[7] && Date.now() >= WEEK[0] ? Date.now() : NOON_THU,
    });
    expect(thursday(week).planned?._id).toBe(dayId);
  });

  test('fromDayId copies another day; repeat calls return the same day; rest works', async () => {
    const { user, legs } = await fixture();
    const a = await user.mutation(api.programs.overrideDay, { date: THU, fromDayId: legs });
    expect((await user.query(api.programs.day, { dayId: a })).title).toBe('Legs');
    expect(await user.mutation(api.programs.overrideDay, { date: THU })).toBe(a);
    const rest = await user.mutation(api.programs.overrideDay, { date: '2026-11-27', rest: true });
    const week = await user.query(api.programs.week, { boundaries: WEEK, now: NOON_THU });
    expect(week.days.find((d) => d.planned?._id === rest)!.status).toBe('rest');
  });

  test('clear goes back to the usual plan, but not once a workout used the day', async () => {
    const { user, push } = await fixture();
    const dayId = await user.mutation(api.programs.overrideDay, { date: THU });
    await user.mutation(api.programs.clearOverride, { date: THU });
    let week = await user.query(api.programs.week, { boundaries: WEEK, now: NOON_THU });
    expect(thursday(week).planned?._id).toBe(push);
    await expect(user.query(api.programs.day, { dayId })).rejects.toThrow();

    const again = await user.mutation(api.programs.overrideDay, { date: THU });
    await user.mutation(api.workouts.start, { programDayId: again });
    await expect(user.mutation(api.programs.clearOverride, { date: THU })).rejects.toThrow(/already started/);
  });

  test('one-off days cannot be moved to a weekday, and arranging the week moves the usual day', async () => {
    const { user, push, legs } = await fixture();
    const dayId = await user.mutation(api.programs.overrideDay, { date: THU });
    await expect(user.mutation(api.programs.updateDay, { dayId, weekday: 1 })).rejects.toThrow(/only for/);
    // The week view sends the one-off day for Thursday; Push must stay on Thursday.
    await user.mutation(api.programs.arrangeWeek, {
      slots: [
        { weekday: 3, dayId: legs },
        { weekday: 4, dayId: dayId as Id<'programDays'> },
      ],
    });
    const program = await user.query(api.programs.active, {});
    expect(program!.days.find((d) => d._id === push)!.weekday).toBe(4);
    expect(program!.days.find((d) => d._id === legs)!.weekday).toBe(3);
  });

  test('rejects bad dates', async () => {
    const { user } = await fixture();
    await expect(user.mutation(api.programs.overrideDay, { date: '26/11/2026' })).rejects.toThrow(/YYYY-MM-DD/);
  });
});
