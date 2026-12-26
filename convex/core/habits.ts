import { v } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { addDays, localToEpoch } from '../calendar/render';
import {
  EVERY_DAY,
  WEEK_LETTERS,
  activeOn,
  checkKey,
  dayOf,
  doneBy,
  dueOn,
  earliestStart,
  mondayOf,
  walkBack,
  type Done,
  type HabitRule,
} from '../habits/engine';
import { HABIT_COLORS, HABIT_ICONS, habitLink } from '../habits/model';
import { access } from '../lib/access';
import { defineMutation, defineQuery } from '../lib/commands';
import { dayLabel, quoted } from '../lib/sentence';
import { isDate, localDate } from '../lib/time';
import { fail, own, type Ctx } from '../lib/util';
import { getProfile } from './profile';

export const MAX_HABITS = 6;
const NAME_MAX = 40;
const HABITS_READ = 200;
const CHECKINS_READ = 4000;
const WORKOUTS_READ = 1000;
const STREAK_DAYS = 730;
const SPAN = 7;

const IST = 'Asia/Kolkata';
const ZONE_SKEW_DAYS = 1;

function startFrom(zoneToday: string, asked: string | undefined) {
  return asked !== undefined && isDate(asked) && asked <= addDays(zoneToday, ZONE_SKEW_DAYS) ? asked : zoneToday;
}

async function zoneOf(ctx: Ctx, userId: Id<'users'>) {
  return (await getProfile(ctx, userId))?.timezone ?? IST;
}

async function todayOf(ctx: Ctx, userId: Id<'users'>, asked?: string) {
  const tz = await zoneOf(ctx, userId);
  return { tz, today: asked !== undefined && isDate(asked) ? asked : localDate(Date.now(), tz) };
}

const allHabits = (ctx: Ctx, userId: Id<'users'>) =>
  ctx.db
    .query('habits')
    .withIndex('by_userId_and_order', (q) => q.eq('userId', userId))
    .take(HABITS_READ);

const ruleOf = (h: Doc<'habits'>): HabitRule => ({
  id: h._id,
  schedule: h.schedule,
  startDate: h.startDate,
  ...(h.endDate !== undefined ? { endDate: h.endDate } : {}),
  ...(h.link ? { link: h.link } : {}),
});

async function doneBetween(ctx: Ctx, userId: Id<'users'>, tz: string, from: string, to: string): Promise<Done> {
  const checks = await ctx.db
    .query('habitCheckins')
    .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).gte('date', from).lte('date', to))
    .take(CHECKINS_READ);
  const lo = localToEpoch(from, '00:00', tz);
  const hi = localToEpoch(addDays(to, 1), '00:00', tz);
  const workouts = await ctx.db
    .query('workouts')
    .withIndex('by_userId_and_startedAt', (q) => q.eq('userId', userId).gte('startedAt', lo).lt('startedAt', hi))
    .take(WORKOUTS_READ);
  return {
    checked: new Set(checks.map((c) => checkKey(c.habitId, c.date))),
    workoutDays: new Set(workouts.filter((w) => w.status === 'completed').map((w) => localDate(w.startedAt, tz))),
  };
}

type Known = { from: string; to: string; done: Done };

async function streakAt(ctx: Ctx, userId: Id<'users'>, tz: string, rules: HabitRule[], today: string, read?: Known) {
  const first = earliestStart(rules);
  if (first === null) return 0;
  const limit = addDays(today, -STREAK_DAYS);
  const floor = first > limit ? first : limit;
  const known =
    read && read.from <= today && today <= read.to
      ? read
      : { from: today, to: today, done: await doneBetween(ctx, userId, tz, today, today) };
  let count = dayOf(rules, today, today, known.done).status === 'done' ? 1 : 0;
  let cursor = addDays(today, -1);
  let span = SPAN;
  while (cursor >= floor) {
    const seen = cursor >= known.from;
    const back = seen ? known.from : addDays(cursor, -(span - 1));
    const from = back > floor ? back : floor;
    const r = walkBack(rules, cursor, from, seen ? known.done : await doneBetween(ctx, userId, tz, from, cursor));
    count += r.count;
    if (r.broke) break;
    cursor = addDays(from, -1);
    if (!seen) span += SPAN;
  }
  return count;
}

const habitView = v.object({
  _id: v.id('habits'),
  name: v.string(),
  icon: v.string(),
  colorId: v.string(),
  order: v.number(),
  days: v.array(v.number()),
  link: v.union(habitLink, v.null()),
  startDate: v.string(),
  endDate: v.union(v.string(), v.null()),
});

const viewOf = (h: Doc<'habits'>) => ({
  _id: h._id,
  name: h.name,
  icon: h.icon,
  colorId: h.colorId,
  order: h.order,
  days: h.schedule.days,
  link: h.link ?? null,
  startDate: h.startDate,
  endDate: h.endDate ?? null,
});

const byOrder = (a: Doc<'habits'>, b: Doc<'habits'>) => a.order - b.order || a._creationTime - b._creationTime;

export const listHabits = defineQuery(access('habits', 'read'), {
  name: 'list_habits',
  description:
    "The person's daily habits (non-negotiables), in Today's order: name, icon, colour, the weekdays each is due (`days`, 0 = Sunday … 6 = Saturday; the other days are its rest days), and `link` 'workout' when it checks itself off on any day a workout is logged. `includeDeleted` adds deleted ones, with the date they stopped counting (`endDate`).",
  args: { includeDeleted: v.optional(v.boolean()) },
  returns: v.array(habitView),
  run: async (ctx, { userId }, { includeDeleted }) => {
    const { today } = await todayOf(ctx, userId);
    const rows = (await allHabits(ctx, userId)).filter(
      (h) => includeDeleted || h.endDate === undefined || h.endDate > today,
    );
    return rows.sort(byOrder).map(viewOf);
  },
  summarize: (_a, r) => `looked at your habits (${r.length})`,
});

const dayStatus = v.union(
  v.literal('done'),
  v.literal('partial'),
  v.literal('empty'),
  v.literal('rest'),
  v.literal('future'),
);
const doneByV = v.union(v.literal('check'), v.literal('workout'), v.null());

export const getHabitWeek = defineQuery(access('habits', 'read'), {
  name: 'get_habit_week',
  description:
    "The habit card on Today: the Monday-to-Sunday week holding `date` (YYYY-MM-DD, default today in the person's zone, IST by default), each day `done` (everything due done), `partial`, `empty`, `rest` (nothing due: rest days never break a streak) or `future`; that day's habits with whether each is due and done (`by` 'check', or 'workout' when a logged workout did it); `allDone`; and the streak of complete days up to today (today counts once it is all done).",
  args: { date: v.optional(v.string()), today: v.optional(v.string()) },
  returns: v.object({
    date: v.string(),
    today: v.string(),
    weekStart: v.string(),
    days: v.array(
      v.object({
        date: v.string(),
        letter: v.string(),
        due: v.number(),
        done: v.number(),
        status: dayStatus,
      }),
    ),
    habits: v.array(
      v.object({
        _id: v.id('habits'),
        name: v.string(),
        icon: v.string(),
        colorId: v.string(),
        link: v.union(habitLink, v.null()),
        days: v.array(v.number()),
        due: v.boolean(),
        done: v.boolean(),
        by: doneByV,
      }),
    ),
    due: v.number(),
    done: v.number(),
    allDone: v.boolean(),
    streak: v.number(),
    count: v.number(),
    max: v.number(),
  }),
  run: async (ctx, { userId }, a) => {
    const { tz, today } = await todayOf(ctx, userId, a.today);
    const date = a.date ?? today;
    if (!isDate(date)) fail('date must be YYYY-MM-DD');
    const habits = (await allHabits(ctx, userId)).sort(byOrder);
    const rules = habits.map(ruleOf);
    const weekStart = mondayOf(date);
    const weekEnd = addDays(weekStart, 6);
    const done = await doneBetween(ctx, userId, tz, weekStart, weekEnd);
    const days = WEEK_LETTERS.map((letter, i) => ({ letter, ...dayOf(rules, addDays(weekStart, i), today, done) }));
    const shown = habits
      .filter((h) => activeOn(ruleOf(h), date))
      .map((h) => {
        const by = doneBy(ruleOf(h), date, done);
        return {
          _id: h._id,
          name: h.name,
          icon: h.icon,
          colorId: h.colorId,
          link: h.link ?? null,
          days: h.schedule.days,
          due: dueOn(ruleOf(h), date),
          done: by !== null,
          by,
        };
      });
    const day = dayOf(rules, date, today, done);
    return {
      date,
      today,
      weekStart,
      days,
      habits: shown,
      due: day.due,
      done: day.done,
      allDone: day.due > 0 && day.done === day.due,
      streak: await streakAt(ctx, userId, tz, rules, today, { from: weekStart, to: weekEnd, done }),
      count: habits.filter((h) => h.endDate === undefined || h.endDate > today).length,
      max: MAX_HABITS,
    };
  },
  summarize: (a, r) =>
    `looked at your habits for ${a.date && a.date !== r.today ? `the week of ${dayLabel(r.weekStart)}` : 'today'} (${r.done} of ${r.due} done)`,
});

const checkResult = v.object({
  habitId: v.id('habits'),
  name: v.string(),
  date: v.string(),
  isToday: v.boolean(),
  done: v.boolean(),
  by: doneByV,
  allDone: v.boolean(),
  streak: v.number(),
});

async function dayAfter(ctx: MutationCtx, userId: Id<'users'>, h: Doc<'habits'>, date: string, today: string) {
  const tz = await zoneOf(ctx, userId);
  const rules = (await allHabits(ctx, userId)).map(ruleOf);
  const done = await doneBetween(ctx, userId, tz, date, date);
  const day = dayOf(rules, date, today, done);
  const by = doneBy(ruleOf(h), date, done);
  return {
    habitId: h._id,
    name: h.name,
    date,
    isToday: date === today,
    done: by !== null,
    by,
    allDone: day.due > 0 && day.done === day.due,
    streak: await streakAt(ctx, userId, tz, rules, today, { from: date, to: date, done }),
  };
}

async function checkable(ctx: MutationCtx, userId: Id<'users'>, habitId: string, asked: string | undefined) {
  const h = await own(ctx, userId, 'habits', habitId);
  const { tz, today: zoneToday } = await todayOf(ctx, userId);
  const date = asked ?? zoneToday;
  if (!isDate(date)) fail('date must be YYYY-MM-DD');
  if (date > addDays(zoneToday, ZONE_SKEW_DAYS))
    fail("That day hasn't come yet: check a habit off on the day, or after it.");
  const today = date > zoneToday ? date : zoneToday;
  if (h.endDate !== undefined && date >= h.endDate) fail(`${quoted(h.name)} was deleted, so it no longer counts.`);
  if (date < h.startDate) fail(`${quoted(h.name)} counts from ${dayLabel(h.startDate)}.`);
  return { h, tz, today, date };
}

const checkinsOf = (ctx: Ctx, habitId: Id<'habits'>, date: string) =>
  ctx.db
    .query('habitCheckins')
    .withIndex('by_habitId_and_date', (q) => q.eq('habitId', habitId).eq('date', date))
    .take(10);

const onDay = (r: { isToday: boolean; date: string }) => (r.isToday ? 'for today' : `for ${dayLabel(r.date)}`);

export const checkHabit = defineMutation(access('habits', 'write'), {
  name: 'check_habit',
  description:
    "Check off a habit for `date` (YYYY-MM-DD, default today in the person's zone). Checking it again changes nothing. A habit linked to workouts is already done on any day a workout was logged. Returns whether the day is now all done and the streak.",
  args: { habitId: v.id('habits'), date: v.optional(v.string()) },
  returns: checkResult,
  run: async (ctx, { userId }, a) => {
    const { h, tz, today, date } = await checkable(ctx, userId, a.habitId, a.date);
    const already = await checkinsOf(ctx, h._id, date);
    const byWorkout = h.link === 'workout' && (await doneBetween(ctx, userId, tz, date, date)).workoutDays.has(date);
    if (already.length === 0 && !byWorkout)
      await ctx.db.insert('habitCheckins', { userId, habitId: h._id, date, at: Date.now() });
    return await dayAfter(ctx, userId, h, date, today);
  },
  summarize: (_a, r) =>
    r.by === 'workout'
      ? `found ${quoted(r.name)} already done ${onDay(r)} by your workout`
      : `checked off ${quoted(r.name)} ${onDay(r)}${r.allDone && r.isToday ? `: all done, a ${r.streak}-day streak` : ''}`,
  touches: (a) => [a.habitId],
});

export const uncheckHabit = defineMutation(access('habits', 'write'), {
  name: 'uncheck_habit',
  description:
    "Take back a habit's check-off for `date` (YYYY-MM-DD, default today). A habit linked to workouts stays done while a workout is logged that day: delete the workout to undo it.",
  args: { habitId: v.id('habits'), date: v.optional(v.string()) },
  returns: checkResult,
  run: async (ctx, { userId }, a) => {
    const { h, tz, today, date } = await checkable(ctx, userId, a.habitId, a.date);
    if (h.link === 'workout' && (await doneBetween(ctx, userId, tz, date, date)).workoutDays.has(date))
      fail(
        `A workout is logged ${date === today ? 'today' : `on ${dayLabel(date)}`}, so ${quoted(h.name)} counts as done. Delete that workout to undo it.`,
      );
    for (const c of await checkinsOf(ctx, h._id, date)) await ctx.db.delete(c._id);
    return await dayAfter(ctx, userId, h, date, today);
  },
  summarize: (_a, r) => `unchecked ${quoted(r.name)} ${onDay(r)}`,
  touches: (a) => [a.habitId],
});

function cleanName(name: string) {
  const n = name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  if (!n) fail('Give the habit a name.');
  return n;
}

function cleanDays(days: readonly number[]) {
  const out = [...new Set(days.map((d) => Math.round(d)))].sort((a, b) => a - b);
  if (out.length === 0) fail('Pick at least one day for the habit; the others are its rest days.');
  if (out.some((d) => d < 0 || d > 6)) fail('days are weekdays 0 (Sunday) to 6 (Saturday).');
  return out;
}

function checkIcon(icon: string) {
  if (!(HABIT_ICONS as readonly string[]).includes(icon)) fail(`icon must be one of ${HABIT_ICONS.join(', ')}`);
  return icon;
}

function checkColor(colorId: string) {
  if (!(HABIT_COLORS as readonly string[]).includes(colorId)) fail('colorId must be "1".."11"');
  return colorId;
}

async function trainingDays(ctx: Ctx, userId: Id<'users'>) {
  const programId = (await getProfile(ctx, userId))?.activeProgramId;
  if (!programId) return [...EVERY_DAY];
  const days = await ctx.db
    .query('programDays')
    .withIndex('by_programId_and_order', (q) => q.eq('programId', programId))
    .take(50);
  const weekdays = days
    .filter((d) => d.userId === userId && d.kind === 'workout' && d.date === undefined && d.weekday !== undefined)
    .map((d) => d.weekday ?? 0);
  return weekdays.length ? [...new Set(weekdays)].sort((a, b) => a - b) : [...EVERY_DAY];
}

const PALETTE_ORDER = ['2', '7', '6', '3', '5', '4', '9', '10', '1', '11', '8'];

export const createHabit = defineMutation(access('habits', 'write'), {
  name: 'create_habit',
  description: `Add a daily habit (a non-negotiable) to Today's habit card, at the end; at most ${MAX_HABITS}. \`days\`: weekdays it is due, 0 = Sunday … 6 = Saturday (default every day; the others are rest days, which never break a streak). \`link\` 'workout' makes it check itself off on any day a workout is logged (its days default to the program's training days). \`icon\`: ${HABIT_ICONS.join(', ')}. \`colorId\` "1".."11", a planner area colour. \`today\`: the person's local date as their device sees it (it counts from then; default today in their zone).`,
  args: {
    name: v.string(),
    icon: v.optional(v.string()),
    colorId: v.optional(v.string()),
    days: v.optional(v.array(v.number())),
    link: v.optional(habitLink),
    today: v.optional(v.string()),
  },
  returns: v.object({ habitId: v.id('habits'), name: v.string() }),
  run: async (ctx, { userId }, a) => {
    const name = cleanName(a.name);
    const { today } = await todayOf(ctx, userId);
    const habits = await allHabits(ctx, userId);
    const live = habits.filter((h) => h.endDate === undefined || h.endDate > today);
    if (live.length >= MAX_HABITS)
      fail(`Today holds ${MAX_HABITS} habits at most. Delete one before adding ${quoted(name)}.`);
    if (live.some((h) => h.name.toLowerCase() === name.toLowerCase())) fail(`You already have ${quoted(name)}.`);
    const used = new Set(live.map((h) => h.colorId));
    const habitId = await ctx.db.insert('habits', {
      userId,
      name,
      icon: checkIcon(a.icon ?? (a.link === 'workout' ? 'dumbbell' : 'check')),
      colorId: checkColor(a.colorId ?? PALETTE_ORDER.find((c) => !used.has(c)) ?? '2'),
      order: habits.reduce((m, h) => Math.max(m, h.order + 1), 0),
      schedule: { days: cleanDays(a.days ?? (a.link === 'workout' ? await trainingDays(ctx, userId) : EVERY_DAY)) },
      ...(a.link ? { link: a.link } : {}),
      startDate: startFrom(today, a.today),
    });
    return { habitId, name };
  },
  summarize: (_a, r) => `added the habit ${quoted(r.name)}`,
  touches: (_a, r) => [r.habitId],
});

export const updateHabit = defineMutation(access('habits', 'write'), {
  name: 'update_habit',
  description:
    "Change a habit: `name`, `icon`, `colorId`, the weekdays it is due (`days`, 0 = Sunday … 6 = Saturday), or `link` ('workout', or null to make it a plain check-off). A schedule change also re-reads past days, as the card shows them.",
  args: {
    habitId: v.id('habits'),
    name: v.optional(v.string()),
    icon: v.optional(v.string()),
    colorId: v.optional(v.string()),
    days: v.optional(v.array(v.number())),
    link: v.optional(v.union(habitLink, v.null())),
  },
  returns: v.object({ habitId: v.id('habits'), name: v.string() }),
  run: async (ctx, { userId }, a) => {
    const h = await own(ctx, userId, 'habits', a.habitId);
    const name = a.name !== undefined ? cleanName(a.name) : h.name;
    if (a.name !== undefined && name.toLowerCase() !== h.name.toLowerCase()) {
      const { today } = await todayOf(ctx, userId);
      const clash = (await allHabits(ctx, userId)).some(
        (x) =>
          x._id !== h._id &&
          (x.endDate === undefined || x.endDate > today) &&
          x.name.toLowerCase() === name.toLowerCase(),
      );
      if (clash) fail(`You already have ${quoted(name)}.`);
    }
    await ctx.db.patch(h._id, {
      name,
      ...(a.icon !== undefined ? { icon: checkIcon(a.icon) } : {}),
      ...(a.colorId !== undefined ? { colorId: checkColor(a.colorId) } : {}),
      ...(a.days !== undefined ? { schedule: { days: cleanDays(a.days) } } : {}),
      ...(a.link !== undefined ? { link: a.link ?? undefined } : {}),
    });
    return { habitId: h._id, name };
  },
  summarize: async (a, r, look) => {
    const before = await look.get(a.habitId);
    if (before && before.name !== r.name) return `renamed the habit ${quoted(before.name)} to ${quoted(r.name)}`;
    if (a.days !== undefined && a.name === undefined && a.icon === undefined && a.colorId === undefined)
      return `changed which days ${quoted(r.name)} is due`;
    return `changed the habit ${quoted(r.name)}`;
  },
  touches: (a) => [a.habitId],
});

export const deleteHabit = defineMutation(access('habits', 'write'), {
  name: 'delete_habit',
  description:
    'Delete a habit from today on. Past days keep it, so streaks and the week row stay as they were; a habit made today goes away entirely, with its check-offs.',
  args: { habitId: v.id('habits') },
  returns: v.object({ name: v.string() }),
  run: async (ctx, { userId }, a) => {
    const h = await own(ctx, userId, 'habits', a.habitId);
    const { today } = await todayOf(ctx, userId);
    if (h.startDate >= today) {
      const checks = await ctx.db
        .query('habitCheckins')
        .withIndex('by_habitId_and_date', (q) => q.eq('habitId', h._id))
        .take(CHECKINS_READ);
      for (const c of checks) await ctx.db.delete(c._id);
      await ctx.db.delete(h._id);
    } else if (h.endDate === undefined || h.endDate > today) {
      await ctx.db.patch(h._id, { endDate: today });
    }
    return { name: h.name };
  },
  summarize: (_a, r) => `deleted the habit ${quoted(r.name)}`,
});

export const reorderHabits = defineMutation(access('habits', 'write'), {
  name: 'reorder_habits',
  description:
    "Put the habits in this order on Today's card: `habitIds` first to last (others keep their places after).",
  args: { habitIds: v.array(v.id('habits')) },
  returns: v.null(),
  run: async (ctx, { userId }, { habitIds }) => {
    const habits = (await allHabits(ctx, userId)).sort(byOrder);
    const asked: Doc<'habits'>[] = [];
    for (const id of habitIds) {
      const h = habits.find((x) => x._id === id) ?? fail('habits not found');
      if (!asked.includes(h)) asked.push(h);
    }
    const ordered = [...asked, ...habits.filter((h) => !asked.includes(h))];
    let i = 0;
    for (const h of ordered) {
      if (h.order !== i) await ctx.db.patch(h._id, { order: i });
      i++;
    }
    return null;
  },
  summarize: () => 'reordered your habits',
});
