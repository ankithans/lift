import { v } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { TEMPLATES } from '../data/templates';
import { access } from '../lib/access';
import {
  dayLabel,
  exerciseToDay,
  programDayChange,
  quoted,
  slotChange,
  slotSentence,
  slotSwap,
  weekArrangement,
} from '../lib/sentence';
import { defineMutation, defineQuery } from '../lib/commands';
import {
  exerciseLoader,
  exerciseSummary,
  fail,
  orphanedGroups,
  own,
  readableExercise,
  type Ctx,
  exerciseSummaryV,
} from '../lib/util';
import { isDate, localDate, weekBoundaries } from '../lib/time';
import { getProfile } from './profile';
import { statsFor } from '../lib/exerciseStats';
import schema from '../schema';

const WORK_SEC_PER_SET = 45;

export async function loadDayDetail(ctx: Ctx, day: Doc<'programDays'>) {
  const load = exerciseLoader(ctx);
  const slots = await ctx.db
    .query('programExercises')
    .withIndex('by_programDayId_and_order', (q) => q.eq('programDayId', day._id))
    .take(60);
  const exercises = [];
  for (const slot of slots) {
    const e = await load(slot.exerciseId);
    if (!e) continue;
    const stats = await statsFor(ctx, day.userId, e._id);
    exercises.push({
      ...slot,
      exercise: exerciseSummary(e),
      last: stats?.lastSets.length ? { sets: stats.lastSets, at: stats.lastDoneAt ?? null } : null,
    });
  }
  // Target-muscle split by working sets (primary groups only).
  const groupSets = new Map<string, number>();
  for (const slot of exercises) {
    for (const g of slot.exercise.primaryGroups) {
      groupSets.set(g, (groupSets.get(g) ?? 0) + slot.sets / slot.exercise.primaryGroups.length);
    }
  }
  const total = [...groupSets.values()].reduce((a, b) => a + b, 0) || 1;
  const targets = [...groupSets.entries()]
    .map(([group, sets]) => ({ group, share: sets / total }))
    .sort((a, b) => b.share - a.share);
  return { ...day, exercises, targets, ...slotTotals(exercises) };
}
export type DayDetail = Awaited<ReturnType<typeof loadDayDetail>>;

type SlotShape = Pick<Doc<'programExercises'>, 'sets' | 'restSec' | 'group'>;

function slotTotals(slots: SlotShape[]) {
  let seconds = 0;
  for (const [i, slot] of slots.entries()) {
    const next = slots[i + 1];
    const restsAfter = !slot.group || !next || next.group !== slot.group;
    seconds += slot.sets * (WORK_SEC_PER_SET + (restsAfter ? slot.restSec : 15));
  }
  return {
    estimatedMinutes: Math.round(seconds / 60 / 5) * 5 || 0,
    totalSets: slots.reduce((n, s) => n + s.sets, 0),
  };
}

/**
 * Day header for schedule views: counts and duration from the slots alone. Unlike
 * loadDayDetail it reads no exercise or stats docs, so it stays small and isn't
 * invalidated every time a set is logged.
 */
async function loadDaySummary(ctx: Ctx, day: Doc<'programDays'>) {
  const slots = await ctx.db
    .query('programExercises')
    .withIndex('by_programDayId_and_order', (q) => q.eq('programDayId', day._id))
    .take(60);
  return { ...day, exerciseCount: slots.length, ...slotTotals(slots) };
}

/** The weekly template: every day of the program except one-off (dated) days. */
export async function programDays(ctx: Ctx, programId: Id<'programs'>) {
  return await ctx.db
    .query('programDays')
    .withIndex('by_programId_and_date_and_order', (q) => q.eq('programId', programId).eq('date', undefined))
    .take(14);
}

/** One-off days between two local dates (inclusive). */
export async function oneOffDays(ctx: Ctx, programId: Id<'programs'>, from: string, to: string) {
  return await ctx.db
    .query('programDays')
    .withIndex('by_programId_and_date_and_order', (q) => q.eq('programId', programId).gte('date', from).lte('date', to))
    .take(14);
}

/** Weekday (0 = Sunday) of a YYYY-MM-DD date. */
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export async function activeProgram(ctx: Ctx, userId: Id<'users'>) {
  const profile = await getProfile(ctx, userId);
  if (!profile?.activeProgramId) return null;
  const program = await ctx.db.get(profile.activeProgramId);
  return program && program.userId === userId ? program : null;
}

export const getActiveProgram = defineQuery(access('training', 'read'), {
  name: 'get_program',
  description:
    "Get the user's active training program: every day (weekday 0=Sun..6=Sat, workout or rest) with its exercises, sets, rep range, rest and superset group.",
  args: {},
  returns: v.union(
    v.null(),
    schema.doc('programs').extend({
      days: v.array(
        schema.doc('programDays').extend({
          estimatedMinutes: v.number(),
          totalSets: v.number(),
          exercises: v.array(
            schema.doc('programExercises').extend({
              exercise: exerciseSummaryV,
              last: v.union(
                v.null(),
                v.object({
                  sets: v.array(
                    v.object({
                      reps: v.optional(v.number()),
                      durationSec: v.optional(v.number()),
                      weightKg: v.optional(v.number()),
                      rir: v.optional(v.number()),
                    }),
                  ),
                  at: v.union(v.null(), v.number()),
                }),
              ),
            }),
          ),
          targets: v.array(v.object({ group: v.string(), share: v.number() })),
        }),
      ),
    }),
  ),
  run: async (ctx, { userId }) => {
    const program = await activeProgram(ctx, userId);
    if (!program) return null;
    const days = await programDays(ctx, program._id);
    return { ...program, days: await Promise.all(days.map((d) => loadDayDetail(ctx, d))) };
  },
});

export const getProgramDay = defineQuery(access('training', 'read'), {
  name: 'get_program_day',
  description: 'Get one program day (planned workout) with exercises, targets and estimated duration.',
  args: { dayId: v.id('programDays') },
  returns: schema.doc('programDays').extend({
    estimatedMinutes: v.number(),
    totalSets: v.number(),
    exercises: v.array(
      schema.doc('programExercises').extend({
        exercise: exerciseSummaryV,
        last: v.union(
          v.null(),
          v.object({
            sets: v.array(
              v.object({
                reps: v.optional(v.number()),
                durationSec: v.optional(v.number()),
                weightKg: v.optional(v.number()),
                rir: v.optional(v.number()),
              }),
            ),
            at: v.union(v.null(), v.number()),
          }),
        ),
      }),
    ),
    targets: v.array(v.object({ group: v.string(), share: v.number() })),
  }),
  run: async (ctx, { userId }, { dayId }) => loadDayDetail(ctx, await own(ctx, userId, 'programDays', dayId)),
});

export const getWeek = defineQuery(access('training', 'read'), {
  name: 'get_week',
  description:
    "The weekly schedule with status per day (done, missed, today, upcoming, rest, active), each planned day with its title, exercise count and estimated minutes (use get_program_day for its exercises). A day whose plan was changed for that date only (override_day) has `usual` set to the normal weekly day and `planned.date` set. Omit arguments for the current week in the user's time zone. Optional `boundaries`: 8 epoch-ms local midnights (each day of the week plus the next); `now`: epoch ms.",
  args: { boundaries: v.optional(v.array(v.number())), now: v.optional(v.number()) },
  returns: v.object({
    program: v.union(
      v.null(),
      v.object({
        _id: v.id('programs'),
        name: v.string(),
        goal: v.optional(v.string()),
        level: v.optional(v.string()),
      }),
    ),
    days: v.array(
      v.object({
        start: v.number(),
        date: v.string(),
        weekday: v.number(),
        isToday: v.boolean(),
        status: v.union(
          v.literal('done'),
          v.literal('rest'),
          v.literal('active'),
          v.literal('missed'),
          v.literal('today'),
          v.literal('upcoming'),
        ),
        planned: v.union(
          v.null(),
          schema
            .doc('programDays')
            .extend({ estimatedMinutes: v.number(), totalSets: v.number(), exerciseCount: v.number() }),
        ),
        usual: v.union(
          v.null(),
          v.object({
            _id: v.id('programDays'),
            title: v.string(),
            kind: v.union(v.literal('workout'), v.literal('rest')),
          }),
          v.object({ _id: v.null(), title: v.string(), kind: v.literal('rest') }),
        ),
        workout: v.union(v.null(), schema.doc('workouts')),
        extras: v.array(schema.doc('workouts')),
      }),
    ),
  }),
  run: async (ctx, { userId }, args) => {
    const now = args.now ?? Date.now();
    const profile = await getProfile(ctx, userId);
    const weekStartsOn = profile?.weekStartsOn ?? 0;
    const boundaries = args.boundaries ?? weekBoundaries(now, profile?.timezone, weekStartsOn);
    if (boundaries.length !== 8) fail('boundaries must have 8 timestamps');
    const program = await activeProgram(ctx, userId);
    const days = program ? await programDays(ctx, program._id) : [];
    // Local date of each day; noon keeps it clear of DST shifts at midnight.
    const dates = boundaries.slice(0, 7).map((b) => localDate(b + 12 * 3600_000, profile?.timezone));
    const oneOffs = program ? await oneOffDays(ctx, program._id, dates[0], dates[6]) : [];
    const workouts = await ctx.db
      .query('workouts')
      .withIndex('by_userId_and_startedAt', (q) =>
        q.eq('userId', userId).gte('startedAt', boundaries[0]).lt('startedAt', boundaries[7]),
      )
      .take(50);
    const live = workouts.filter((w) => w.status !== 'discarded');
    const usedWorkouts = new Set<string>();
    const result = [];
    for (let i = 0; i < 7; i++) {
      const start = boundaries[i];
      const end = boundaries[i + 1];
      const weekday = (weekStartsOn + i) % 7;
      const usualDay = days.find((d) => d.weekday === weekday) ?? null;
      const oneOff = oneOffs.find((d) => d.date === dates[i]) ?? null;
      const plannedDay = oneOff ?? usualDay;
      const planned = plannedDay ? await loadDaySummary(ctx, plannedDay) : null;
      // When this date has a one-off plan, what the week normally has here.
      const usual = oneOff
        ? usualDay
          ? { _id: usualDay._id, title: usualDay.title, kind: usualDay.kind }
          : { _id: null, title: 'Rest', kind: 'rest' as const }
        : null;
      const onThisDay = live.filter((w) => w.startedAt >= start && w.startedAt < end);
      let match: Doc<'workouts'> | undefined;
      if (planned) {
        match =
          onThisDay.find((w) => w.programDayId === planned._id) ??
          live.find((w) => w.programDayId === planned._id && !usedWorkouts.has(w._id));
      }
      if (match) usedWorkouts.add(match._id);
      const isToday = now >= start && now < end;
      let status: 'done' | 'active' | 'missed' | 'today' | 'upcoming' | 'rest';
      if (match?.status === 'active') status = 'active';
      else if (match?.status === 'completed') status = 'done';
      else if (!planned || planned.kind === 'rest') status = 'rest';
      else if (isToday) status = 'today';
      else if (end <= now) status = 'missed';
      else status = 'upcoming';
      result.push({
        start,
        date: dates[i],
        weekday,
        isToday,
        status,
        planned,
        usual,
        workout: match ?? null,
        extras: [] as Doc<'workouts'>[],
      });
    }
    for (const w of live) {
      if (usedWorkouts.has(w._id)) continue;
      const slot = result.find((_, i) => w.startedAt >= boundaries[i] && w.startedAt < boundaries[i + 1]);
      slot?.extras.push(w);
    }
    return {
      program: program ? { _id: program._id, name: program.name, goal: program.goal, level: program.level } : null,
      days: result,
    };
  },
});

export async function createProgramFromTemplate(ctx: MutationCtx, userId: Id<'users'>, key: string) {
  const template = TEMPLATES.find((t) => t.key === key);
  if (!template) fail(`Unknown template ${key}`);
  const programId = await ctx.db.insert('programs', {
    userId,
    name: template.name,
    goal: template.goal,
    level: template.level,
    description: template.description,
    source: `template:${key}`,
  });
  for (const [order, day] of template.days.entries()) {
    const dayId = await ctx.db.insert('programDays', {
      userId,
      programId,
      order,
      weekday: day.weekday ?? undefined,
      title: day.title,
      kind: day.kind,
    });
    for (const [i, [slug, sets, repLow, repHigh, restSec, group]] of day.exercises.entries()) {
      const exercise = await ctx.db
        .query('exercises')
        .withIndex('by_slug', (q) => q.eq('slug', slug))
        .first();
      if (!exercise) continue;
      await ctx.db.insert('programExercises', {
        userId,
        programDayId: dayId,
        exerciseId: exercise._id,
        order: i,
        group,
        sets,
        repLow,
        repHigh,
        restSec,
      });
    }
  }
  return programId;
}

async function setActiveProgram(ctx: MutationCtx, userId: Id<'users'>, programId: Id<'programs'>) {
  const profile = await getProfile(ctx, userId);
  if (!profile) fail('Profile missing');
  await ctx.db.patch(profile._id, { activeProgramId: programId, onboardedAt: profile.onboardedAt ?? Date.now() });
}

export const listTemplates = defineQuery(access('training', 'read'), {
  name: 'list_program_templates',
  description: 'List built-in program templates a user can start.',
  args: {},
  returns: v.array(
    v.object({
      key: v.string(),
      name: v.string(),
      goal: v.string(),
      level: v.string(),
      description: v.string(),
      daysPerWeek: v.number(),
      days: v.array(
        v.object({
          title: v.string(),
          weekday: v.union(v.null(), v.number()),
          kind: v.union(v.literal('workout'), v.literal('rest')),
          exercises: v.number(),
        }),
      ),
    }),
  ),
  run: async () =>
    TEMPLATES.map((t) => ({
      key: t.key,
      name: t.name,
      goal: t.goal,
      level: t.level,
      description: t.description,
      daysPerWeek: t.daysPerWeek,
      days: t.days.map((d) => ({ title: d.title, weekday: d.weekday, kind: d.kind, exercises: d.exercises.length })),
    })),
});

export const startProgram = defineMutation(access('training', 'write'), {
  name: 'start_program_from_template',
  syncsCalendar: true,
  description: 'Create a program from a template and make it the active program.',
  args: { template: v.string() },
  audit: true,
  returns: v.id('programs'),
  run: async (ctx, { userId }, { template }) => {
    const programId = await createProgramFromTemplate(ctx, userId, template);
    await setActiveProgram(ctx, userId, programId);
    return programId;
  },
  summarize: (a) => `started the ${TEMPLATES.find((t) => t.key === a.template)?.name ?? a.template} program`,
});

export const createEmptyProgram = defineMutation(access('training', 'write'), {
  name: 'create_program',
  syncsCalendar: true,
  description:
    'Create an empty 7-day program (all rest days) and make it active. Use add_program_exercise / update_program_day to fill it.',
  args: { name: v.string() },
  audit: true,
  returns: v.id('programs'),
  run: async (ctx, { userId }, { name }) => {
    const programId = await ctx.db.insert('programs', { userId, name, source: 'custom' });
    for (let weekday = 0; weekday < 7; weekday++) {
      await ctx.db.insert('programDays', { userId, programId, order: weekday, weekday, title: 'Rest', kind: 'rest' });
    }
    await setActiveProgram(ctx, userId, programId);
    return programId;
  },
  summarize: (a) => `created the program ${quoted(a.name)}`,
});

async function reindexDay(ctx: MutationCtx, dayId: Id<'programDays'>) {
  const slots = await ctx.db
    .query('programExercises')
    .withIndex('by_programDayId_and_order', (q) => q.eq('programDayId', dayId))
    .take(60);
  for (const [i, s] of slots.entries()) if (s.order !== i) await ctx.db.patch(s._id, { order: i });
  return slots;
}

async function normalizeDayGroups(ctx: MutationCtx, dayId: Id<'programDays'>) {
  const slots = await ctx.db
    .query('programExercises')
    .withIndex('by_programDayId_and_order', (q) => q.eq('programDayId', dayId))
    .take(60);
  for (const r of orphanedGroups(slots)) await ctx.db.patch(r._id, { group: undefined });
}

export const renameProgram = defineMutation(access('training', 'write'), {
  name: 'rename_program',
  syncsCalendar: true,
  description: 'Rename the active program (or a specific program by id).',
  args: { name: v.string(), programId: v.optional(v.id('programs')) },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { name, programId }) => {
    const id = programId ?? (await activeProgram(ctx, userId))?._id;
    if (!id) fail('No program');
    const program = await own(ctx, userId, 'programs', id);
    const clean = name.trim().slice(0, 60);
    if (!clean) fail('Name required');
    await ctx.db.patch(program._id, { name: clean });
    return null;
  },
  summarize: (a) => `renamed the program to ${quoted(a.name)}`,
});

export const updateDay = defineMutation(access('training', 'write'), {
  name: 'update_program_day',
  syncsCalendar: true,
  description:
    'Rename a program day, move it to another weekday (0=Sun..6=Sat), or switch it between workout and rest.',
  args: {
    dayId: v.id('programDays'),
    title: v.optional(v.string()),
    weekday: v.optional(v.union(v.number(), v.null())),
    kind: v.optional(v.union(v.literal('workout'), v.literal('rest'))),
    notes: v.optional(v.string()),
  },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { dayId, title, weekday, kind, notes }) => {
    const day = await own(ctx, userId, 'programDays', dayId);
    if (day.date !== undefined && weekday !== undefined)
      fail(
        'This day is only for ' + day.date + '. Use override_day / clear_day_override to change which date it is on.',
      );
    if (weekday !== undefined && weekday !== null) {
      // Swap with whatever day currently sits on that weekday.
      const siblings = await programDays(ctx, day.programId);
      const occupant = siblings.find((d) => d.weekday === weekday && d._id !== day._id);
      if (occupant) await ctx.db.patch(occupant._id, { weekday: day.weekday });
    }
    await ctx.db.patch(day._id, {
      ...(title !== undefined ? { title } : {}),
      ...(weekday !== undefined ? { weekday: weekday ?? undefined } : {}),
      ...(kind !== undefined ? { kind } : {}),
      ...(notes !== undefined ? { notes } : {}),
    });
    return null;
  },
  summarize: (a, _r, look) => programDayChange(look, a),
});

export const arrangeWeek = defineMutation(access('training', 'write'), {
  name: 'arrange_week',
  syncsCalendar: true,
  description:
    'Rearrange the weekly schedule in one go. `slots` maps each weekday (0=Sun..6=Sat) to a program day id, or null to leave that weekday free (rest). Every day of the active program listed here moves to its new weekday; days not listed keep theirs unless their weekday is taken.',
  args: { slots: v.array(v.object({ weekday: v.number(), dayId: v.union(v.id('programDays'), v.null()) })) },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { slots }) => {
    if (slots.length === 0 || slots.length > 7) fail('slots must cover 1–7 weekdays');
    const weekdays = new Set<number>();
    const moved = new Map<string, number>();
    let programId: Id<'programs'> | null = null;
    for (const { weekday, dayId } of slots) {
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 || weekdays.has(weekday)) fail('invalid weekday');
      weekdays.add(weekday);
      if (!dayId) continue;
      let day = await own(ctx, userId, 'programDays', dayId);
      // A one-off day stands in for its usual day: arranging the week moves the usual one.
      if (day.date !== undefined) {
        if (!day.baseDayId) continue;
        day = await own(ctx, userId, 'programDays', day.baseDayId);
      }
      if (programId && day.programId !== programId) fail('days must belong to one program');
      programId = day.programId;
      if (moved.has(day._id)) fail('a day can only appear once');
      moved.set(day._id, weekday);
    }
    if (!programId) return null;
    for (const d of await programDays(ctx, programId)) {
      const target = moved.get(d._id);
      if (target !== undefined) {
        if (d.weekday !== target) await ctx.db.patch(d._id, { weekday: target });
      } else if (d.weekday !== undefined && weekdays.has(d.weekday)) {
        // Displaced from a weekday the caller reassigned: becomes unscheduled.
        await ctx.db.patch(d._id, { weekday: undefined });
      }
    }
    return null;
  },
  summarize: (a, _r, look) => weekArrangement(look, a.slots),
});

export const addSlot = defineMutation(access('training', 'write'), {
  name: 'add_program_exercise',
  syncsCalendar: true,
  description: 'Add an exercise to a program day. Defaults come from the exercise when sets/reps/rest are omitted.',
  args: {
    dayId: v.id('programDays'),
    exerciseId: v.id('exercises'),
    sets: v.optional(v.number()),
    repLow: v.optional(v.number()),
    repHigh: v.optional(v.number()),
    restSec: v.optional(v.number()),
    group: v.optional(v.string()),
    position: v.optional(v.number()),
  },
  audit: true,
  returns: v.id('programExercises'),
  run: async (ctx, { userId }, args) => {
    const day = await own(ctx, userId, 'programDays', args.dayId);
    const exercise = await readableExercise(ctx, userId, args.exerciseId);
    const slots = await reindexDay(ctx, day._id);
    const position = Math.max(0, Math.min(args.position ?? slots.length, slots.length));
    for (const s of slots) if (s.order >= position) await ctx.db.patch(s._id, { order: s.order + 1 });
    if (day.kind === 'rest')
      await ctx.db.patch(day._id, { kind: 'workout', title: day.title === 'Rest' ? 'Workout' : day.title });
    return await ctx.db.insert('programExercises', {
      userId,
      programDayId: day._id,
      exerciseId: exercise._id,
      order: position,
      group: args.group,
      sets: Math.max(1, Math.min(12, Math.round(args.sets ?? exercise.defaults.sets ?? 3))),
      repLow: args.repLow ?? (exercise.defaults.repLow || 8),
      repHigh: args.repHigh ?? (exercise.defaults.repHigh || 12),
      restSec: args.restSec ?? (exercise.defaults.restSec || 90),
    });
  },
  summarize: (a, _r, look) => exerciseToDay(look, a.exerciseId, a.dayId),
});

export const updateSlot = defineMutation(access('training', 'write'), {
  name: 'update_program_exercise',
  syncsCalendar: true,
  description:
    'Change sets, rep range, rest, target RIR, notes or superset group of a planned exercise. Pass group null to unlink a superset.',
  args: {
    slotId: v.id('programExercises'),
    sets: v.optional(v.number()),
    repLow: v.optional(v.number()),
    repHigh: v.optional(v.number()),
    restSec: v.optional(v.number()),
    targetRir: v.optional(v.union(v.number(), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
    group: v.optional(v.union(v.string(), v.null())),
    /** Join this exercise and the next one into a superset (one atomic step). */
    linkNext: v.optional(v.boolean()),
  },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { slotId, linkNext, ...patch }) => {
    const slot = await own(ctx, userId, 'programExercises', slotId);
    if (linkNext) {
      const slots = await ctx.db
        .query('programExercises')
        .withIndex('by_programDayId_and_order', (q) => q.eq('programDayId', slot.programDayId))
        .take(60);
      const next = slots[slots.findIndex((s) => s._id === slot._id) + 1];
      if (!next) fail('No next exercise to superset with');
      const g = next.group ?? slot.group ?? `ss-${slot._id.slice(-6)}${next._id.slice(-4)}`;
      await ctx.db.patch(slot._id, { group: g });
      await ctx.db.patch(next._id, { group: g });
      return null;
    }
    const clean: Partial<Doc<'programExercises'>> = {};
    if (patch.sets !== undefined) clean.sets = Math.max(1, Math.min(12, Math.round(patch.sets)));
    if (patch.repLow !== undefined) clean.repLow = Math.max(0, patch.repLow);
    if (patch.repHigh !== undefined) clean.repHigh = Math.max(0, patch.repHigh);
    if (patch.restSec !== undefined) clean.restSec = Math.max(0, Math.min(900, patch.restSec));
    if (patch.targetRir !== undefined) clean.targetRir = patch.targetRir ?? undefined;
    if (patch.notes !== undefined) clean.notes = patch.notes ?? undefined;
    if (patch.group !== undefined) clean.group = patch.group ?? undefined;
    await ctx.db.patch(slot._id, clean);
    return null;
  },
  summarize: (a, _r, look) => slotChange(look, a),
});

export const removeSlot = defineMutation(access('training', 'write'), {
  name: 'remove_program_exercise',
  syncsCalendar: true,
  description: 'Remove an exercise from a program day.',
  args: { slotId: v.id('programExercises') },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { slotId }) => {
    const slot = await own(ctx, userId, 'programExercises', slotId);
    await ctx.db.delete(slot._id);
    await reindexDay(ctx, slot.programDayId);
    await normalizeDayGroups(ctx, slot.programDayId);
    return null;
  },
  summarize: (a, _r, look) => slotSentence(look, a.slotId, (e, d) => `removed ${e} from ${d}`),
});

export const swapSlot = defineMutation(access('training', 'write'), {
  name: 'swap_program_exercise',
  syncsCalendar: true,
  description: 'Replace the exercise in a planned slot, keeping sets/reps/rest.',
  args: { slotId: v.id('programExercises'), exerciseId: v.id('exercises') },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { slotId, exerciseId }) => {
    const slot = await own(ctx, userId, 'programExercises', slotId);
    const exercise = await readableExercise(ctx, userId, exerciseId);
    await ctx.db.patch(slot._id, { exerciseId: exercise._id });
    return null;
  },
  summarize: (a, _r, look) => slotSwap(look, a.slotId, a.exerciseId),
});

export const moveSlot = defineMutation(access('training', 'write'), {
  name: 'move_program_exercise',
  syncsCalendar: true,
  description: 'Move a planned exercise to a new 0-based position within its day.',
  args: { slotId: v.id('programExercises'), position: v.number() },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { slotId, position }) => {
    const slot = await own(ctx, userId, 'programExercises', slotId);
    const slots = (await reindexDay(ctx, slot.programDayId)).filter((s) => s._id !== slot._id);
    const target = Math.max(0, Math.min(position, slots.length));
    slots.splice(target, 0, slot);
    for (const [i, s] of slots.entries())
      if (s.order !== i || s._id === slot._id) await ctx.db.patch(s._id, { order: i });
    await normalizeDayGroups(ctx, slot.programDayId);
    return null;
  },
  summarize: (a, _r, look) => slotSentence(look, a.slotId, (e, d) => `moved ${e} to number ${a.position + 1} on ${d}`),
});

async function oneOffOn(ctx: Ctx, programId: Id<'programs'>, date: string) {
  return await ctx.db
    .query('programDays')
    .withIndex('by_programId_and_date_and_order', (q) => q.eq('programId', programId).eq('date', date))
    .first();
}

export const overrideDay = defineMutation(access('training', 'write'), {
  name: 'override_day',
  syncsCalendar: true,
  description:
    "Change the plan for ONE date only (e.g. 'just this week'), without touching the weekly program. Creates a one-off day on `date` (the user's local date, YYYY-MM-DD) that replaces that weekday's usual plan for that date; next week is unaffected. Its exercises are copied from `fromDayId` (any day of the program), or from the day normally planned on that weekday. `rest: true` makes the date a rest day instead. Returns the one-off day's id: edit it with add_program_exercise / remove_program_exercise / update_program_exercise / move_program_exercise / swap_program_exercise / update_program_day (title), and start it with start_workout. If the date already has a one-off day, it is returned unchanged (clear_day_override first to start over).",
  args: {
    date: v.string(),
    fromDayId: v.optional(v.id('programDays')),
    title: v.optional(v.string()),
    rest: v.optional(v.boolean()),
  },
  audit: true,
  returns: v.id('programDays'),
  run: async (ctx, { userId }, { date, fromDayId, title, rest }) => {
    if (!isDate(date)) fail('date must be YYYY-MM-DD');
    const program = await activeProgram(ctx, userId);
    if (!program) fail('No active program');
    const existing = await oneOffOn(ctx, program._id, date);
    if (existing) {
      const clean = title?.trim().slice(0, 60);
      if (clean) await ctx.db.patch(existing._id, { title: clean });
      return existing._id;
    }
    const usual = (await programDays(ctx, program._id)).find((d) => d.weekday === weekdayOf(date)) ?? null;
    const source = fromDayId ? await own(ctx, userId, 'programDays', fromDayId) : usual;
    if (source && source.programId !== program._id) fail('fromDayId must be a day of the active program');
    const kind = rest ? 'rest' : 'workout';
    const dayId = await ctx.db.insert('programDays', {
      userId,
      programId: program._id,
      order: 0,
      title:
        title?.trim().slice(0, 60) ||
        (kind === 'rest' ? 'Rest' : source?.kind === 'workout' ? source.title : 'Workout'),
      kind,
      date,
      baseDayId: usual?._id,
    });
    if (kind === 'workout' && source) {
      const slots = await ctx.db
        .query('programExercises')
        .withIndex('by_programDayId_and_order', (q) => q.eq('programDayId', source._id))
        .take(60);
      for (const s of slots) {
        await ctx.db.insert('programExercises', {
          userId,
          programDayId: dayId,
          exerciseId: s.exerciseId,
          order: s.order,
          group: s.group,
          sets: s.sets,
          repLow: s.repLow,
          repHigh: s.repHigh,
          restSec: s.restSec,
          targetRir: s.targetRir,
          notes: s.notes,
        });
      }
    }
    return dayId;
  },
  summarize: (a) =>
    a.rest ? `made ${dayLabel(a.date)} a rest day, just that once` : `changed the workout for ${dayLabel(a.date)} only`,
});

export const clearOverride = defineMutation(access('training', 'write'), {
  name: 'clear_day_override',
  syncsCalendar: true,
  description:
    'Undo override_day: remove the one-off plan on `date` (YYYY-MM-DD) so the usual weekly day applies again. Refused if a workout was already started or logged from it.',
  args: { date: v.string() },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { date }) => {
    if (!isDate(date)) fail('date must be YYYY-MM-DD');
    const program = await activeProgram(ctx, userId);
    if (!program) fail('No active program');
    const day = await oneOffOn(ctx, program._id, date);
    if (!day) return null;
    const used = await ctx.db
      .query('workouts')
      .withIndex('by_userId_and_status', (q) => q.eq('userId', userId).eq('status', 'active'))
      .take(5);
    const logged = await ctx.db
      .query('workouts')
      .withIndex('by_userId_and_startedAt', (q) =>
        q.eq('userId', userId).gte('startedAt', Date.parse(`${date}T00:00:00Z`) - 2 * 86400_000),
      )
      .take(50);
    if ([...used, ...logged].some((w) => w.programDayId === day._id && w.status !== 'discarded')) {
      fail("A workout was already started from this day, so it can't be removed.");
    }
    const slots = await ctx.db
      .query('programExercises')
      .withIndex('by_programDayId_and_order', (q) => q.eq('programDayId', day._id))
      .take(60);
    for (const s of slots) await ctx.db.delete(s._id);
    await ctx.db.delete(day._id);
    return null;
  },
  summarize: (a) => `went back to the usual workout on ${dayLabel(a.date)}`,
});
