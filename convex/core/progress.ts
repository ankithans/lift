import { v } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { access } from '../lib/access';
import { defineMutation, defineQuery } from '../lib/commands';

const METRIC_WORDS: Record<string, string> = {
  weight: 'body weight',
  bodyFat: 'body fat',
  waist: 'waist',
  chest: 'chest',
};
import { exerciseLoader, fail, own, round1 } from '../lib/util';
import { isDate } from '../lib/time';
import { dayLabel } from '../lib/sentence';
import { MUSCLE_GROUPS } from './library';
import schema, { bodyMetricKind, trackingMode } from '../schema';

const metricUnit = (kind: string) => (kind === 'weight' ? 'kg' : kind === 'bodyFat' ? '%' : 'cm');

export const muscleVolume = defineQuery(access('training', 'read'), {
  name: 'get_muscle_volume',
  description:
    'Working sets per muscle group between two epoch-ms timestamps (primary muscle = 1 set, secondary = 0.5). Use for weekly coverage / volume analysis.',
  args: { from: v.number(), to: v.number() },
  returns: v.object({
    sets: v.number(),
    workouts: v.number(),
    groups: v.array(v.object({ group: v.string(), sets: v.number() })),
  }),
  run: async (ctx, { userId }, { from, to }) => {
    const load = exerciseLoader(ctx);
    const totals = new Map<string, number>(MUSCLE_GROUPS.map((g) => [g, 0]));
    const workouts = new Set<Id<'workouts'>>();
    let sets = 0;
    for await (const s of ctx.db
      .query('sets')
      .withIndex('by_userId_and_doneAt', (q) => q.eq('userId', userId).gte('doneAt', from).lt('doneAt', to))) {
      if (!s.done || s.kind === 'warmup') continue;
      const e = await load(s.exerciseId);
      if (!e) continue;
      sets++;
      workouts.add(s.workoutId);
      for (const g of e.primaryGroups) totals.set(g, (totals.get(g) ?? 0) + 1);
      for (const g of e.secondaryGroups) totals.set(g, (totals.get(g) ?? 0) + 0.5);
      if (sets > 2000) break;
    }
    return {
      sets,
      workouts: workouts.size,
      groups: [...totals.entries()].map(([group, value]) => ({ group, sets: round1(value) })),
    };
  },
});

const weekTotals = v.object({
  start: v.number(),
  workouts: v.number(),
  sets: v.number(),
  volumeKg: v.number(),
  minutes: v.number(),
});

async function weeksEnding(ctx: QueryCtx, userId: Id<'users'>, weekEnd: number, weeks: number) {
  const n = Math.max(1, Math.min(weeks, 52));
  if (!Number.isInteger(n)) fail('weeks must be a whole number.');
  const weekMs = 7 * 24 * 3600 * 1000;
  const from = weekEnd - n * weekMs;
  const buckets = Array.from({ length: n }, (_, i) => ({
    start: from + i * weekMs,
    workouts: 0,
    sets: 0,
    volumeKg: 0,
    minutes: 0,
  }));
  for await (const w of ctx.db
    .query('workouts')
    .withIndex('by_userId_and_startedAt', (q) =>
      q.eq('userId', userId).gte('startedAt', from).lt('startedAt', weekEnd),
    )) {
    if (w.status !== 'completed') continue;
    const b = buckets[Math.floor((w.startedAt - from) / weekMs)];
    if (!b) continue;
    b.workouts++;
    b.sets += w.stats?.sets ?? 0;
    b.volumeKg += w.stats?.volumeKg ?? 0;
    b.minutes += Math.round((w.stats?.durationSec ?? 0) / 60);
  }
  return buckets;
}

export const trainingWeeks = defineQuery(access('training', 'none'), {
  name: 'get_training_weeks',
  description:
    'The weeks of the training summary alone, for the app: reads only the workouts of those weeks, never the whole history.',
  args: { weekEnd: v.number(), weeks: v.number() },
  returns: v.array(weekTotals),
  run: async (ctx, { userId }, { weekEnd, weeks }) => await weeksEnding(ctx, userId, weekEnd, weeks),
});

export const trainingSummary = defineQuery(access('training', 'read'), {
  name: 'get_training_summary',
  description:
    'Weekly training summary for the last N weeks ending at `weekEnd` (epoch ms, exclusive): workouts, sets, volume (kg) and minutes per week. `weekMs` defaults to 7 days.',
  args: { weekEnd: v.number(), weeks: v.optional(v.number()) },
  returns: v.object({
    weeks: v.array(weekTotals),
    streakWeeks: v.number(),
    totalWorkouts: v.number(),
    firstWorkoutAt: v.union(v.null(), v.number()),
  }),
  run: async (ctx, { userId }, { weekEnd, weeks }) => {
    const buckets = await weeksEnding(ctx, userId, weekEnd, weeks ?? 12);
    // Streak = consecutive weeks (ending with the latest) with at least one workout.
    let streak = 0;
    for (let i = buckets.length - 1; i >= 0; i--) {
      if (buckets[i].workouts > 0) streak++;
      else if (i === buckets.length - 1)
        continue; // current week may still be empty
      else break;
    }
    const total = await ctx.db
      .query('workouts')
      .withIndex('by_userId_and_status', (q) => q.eq('userId', userId).eq('status', 'completed'))
      .take(5000);
    return {
      weeks: buckets,
      streakWeeks: streak,
      totalWorkouts: total.length,
      firstWorkoutAt: total.length ? total.reduce((min, w) => Math.min(min, w.startedAt), total[0].startedAt) : null,
    };
  },
});

export const recentPrs = defineQuery(access('training', 'read'), {
  name: 'list_personal_records',
  description: 'Personal records: the best estimated 1RM per exercise, newest first.',
  args: { limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      exerciseId: v.id('exercises'),
      name: v.string(),
      slug: v.string(),
      tracking: trackingMode,
      thumbnailUrl: v.union(v.string(), v.null()),
      bestE1rmKg: v.union(v.number(), v.null()),
      weightKg: v.union(v.number(), v.null()),
      reps: v.union(v.number(), v.null()),
      at: v.number(),
      totalSets: v.number(),
    }),
  ),
  run: async (ctx, { userId }, { limit }) => {
    const load = exerciseLoader(ctx);
    const rows = await ctx.db
      .query('exerciseStats')
      .withIndex('by_userId_and_exerciseId', (q) => q.eq('userId', userId))
      .take(1000);
    const withBest = rows
      .filter((r) => (r.bestE1rmKg || r.bestReps) && r.bestSetAt)
      .sort((a, b) => (b.bestSetAt ?? 0) - (a.bestSetAt ?? 0));
    const out = [];
    for (const r of withBest.slice(0, Math.max(1, Math.min(limit ?? 30, 200)))) {
      const e = await load(r.exerciseId);
      if (!e) continue;
      out.push({
        exerciseId: r.exerciseId,
        name: e.name,
        slug: e.slug,
        tracking: e.tracking,
        thumbnailUrl: e.thumbnailUrl ?? null,
        bestE1rmKg: r.bestE1rmKg ?? null,
        weightKg: r.bestWeightKg ?? null,
        reps: r.bestReps ?? null,
        at: r.bestSetAt!,
        totalSets: r.totalSets,
      });
    }
    return out;
  },
});

// ---------------------------------------------------------------------------
// Body metrics

export const listBodyMetrics = defineQuery(access('training', 'read'), {
  name: 'list_body_metrics',
  description: "Body measurements of one kind (default 'weight'), newest first.",
  args: { kind: v.optional(bodyMetricKind), limit: v.optional(v.number()) },
  returns: v.array(schema.doc('bodyMetrics')),
  run: async (ctx, { userId }, { kind, limit }) =>
    await ctx.db
      .query('bodyMetrics')
      .withIndex('by_userId_and_kind_and_measuredAt', (q) => q.eq('userId', userId).eq('kind', kind ?? 'weight'))
      .order('desc')
      .take(Math.max(1, Math.min(limit ?? 120, 1000))),
});

export const logBodyMetric = defineMutation(access('training', 'write'), {
  name: 'log_body_metric',
  description:
    'Record a body measurement. kind: weight (kg) | bodyFat (%) | waist (cm) | chest (cm) | arm (cm) | thigh (cm).',
  args: { kind: bodyMetricKind, value: v.number(), measuredAt: v.optional(v.number()), notes: v.optional(v.string()) },
  audit: true,
  returns: v.id('bodyMetrics'),
  run: async (ctx, { userId, actor }, { kind, value, measuredAt, notes }) => {
    if (kind === 'bodyFat' && !(round1(value) > 0 && value <= 100))
      fail('Enter body fat as a percentage from 0.1 to 100.');
    if (!(round1(value) > 0 && round1(value) < 1000)) fail('Value out of range');
    const unit = kind === 'weight' ? 'kg' : kind === 'bodyFat' ? '%' : 'cm';
    return await ctx.db.insert('bodyMetrics', {
      userId,
      kind,
      value: round1(value),
      unit,
      measuredAt: measuredAt ?? Date.now(),
      notes,
      source: actor,
    });
  },
  summarize: (a) => `logged your ${METRIC_WORDS[a.kind] ?? a.kind} as ${a.value}`,
});

export const deleteBodyMetric = defineMutation(access('training', 'write'), {
  name: 'delete_body_metric',
  description: 'Delete a body measurement.',
  args: { metricId: v.id('bodyMetrics') },
  returns: v.null(),
  run: async (ctx, { userId }, { metricId }) => {
    const m = await own(ctx, userId, 'bodyMetrics', metricId);
    await ctx.db.delete(m._id);
    return null;
  },
  summarize: async (a, _r, look) => {
    const m = await look.get(a.metricId);
    return m
      ? `deleted a ${METRIC_WORDS[m.kind] ?? m.kind} entry of ${m.value} ${m.unit}`
      : 'deleted a body measurement';
  },
});

export const listBodyMetricTargets = defineQuery(access('training', 'read'), {
  name: 'list_body_metric_targets',
  description:
    'Body-measurement targets (weight in kg, waist in cm, bodyFat in %, etc.), each paired with the latest logged measurement and remaining delta.',
  args: {},
  returns: v.array(
    v.object({
      _id: v.id('bodyMetricTargets'),
      kind: bodyMetricKind,
      targetValue: v.number(),
      unit: v.string(),
      targetDate: v.union(v.string(), v.null()),
      notes: v.union(v.string(), v.null()),
      updatedAt: v.number(),
      latestValue: v.union(v.number(), v.null()),
      latestAt: v.union(v.number(), v.null()),
      delta: v.union(v.number(), v.null()),
    }),
  ),
  run: async (ctx, { userId }) => {
    const targets = await ctx.db
      .query('bodyMetricTargets')
      .withIndex('by_userId_and_kind', (q) => q.eq('userId', userId))
      .take(20);
    const out = [];
    for (const t of targets) {
      const latest = await ctx.db
        .query('bodyMetrics')
        .withIndex('by_userId_and_kind_and_measuredAt', (q) => q.eq('userId', userId).eq('kind', t.kind))
        .order('desc')
        .first();
      out.push({
        _id: t._id,
        kind: t.kind,
        targetValue: t.targetValue,
        unit: t.unit,
        targetDate: t.targetDate ?? null,
        notes: t.notes ?? null,
        updatedAt: t.updatedAt,
        latestValue: latest ? latest.value : null,
        latestAt: latest ? latest.measuredAt : null,
        delta: latest ? round1(latest.value - t.targetValue) : null,
      });
    }
    return out;
  },
});

export const setBodyMetricTarget = defineMutation(access('training', 'write'), {
  name: 'set_body_metric_target',
  description:
    'Set or update a target for a body measurement: weight (kg), waist (cm), bodyFat (%), chest (cm), arm (cm) or thigh (cm). Optional targetDate (YYYY-MM-DD, null clears) and notes (null clears).',
  args: {
    kind: bodyMetricKind,
    targetValue: v.number(),
    targetDate: v.optional(v.union(v.string(), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
  },
  audit: true,
  returns: v.id('bodyMetricTargets'),
  run: async (ctx, { userId }, a) => {
    const max = a.kind === 'bodyFat' ? 80 : 1000;
    if (!Number.isFinite(a.targetValue) || a.targetValue <= 0 || a.targetValue >= max)
      fail('Target value out of range.');
    let targetDate: string | undefined;
    if (a.targetDate !== undefined && a.targetDate !== null && a.targetDate.trim() !== '') {
      const d = a.targetDate.trim();
      if (!isDate(d)) fail('targetDate must be YYYY-MM-DD.');
      targetDate = d;
    }
    const notes =
      a.notes !== undefined && a.notes !== null && a.notes.trim() !== '' ? a.notes.trim().slice(0, 500) : undefined;
    const unit = metricUnit(a.kind);
    const value = round1(a.targetValue);
    const existing = await ctx.db
      .query('bodyMetricTargets')
      .withIndex('by_userId_and_kind', (q) => q.eq('userId', userId).eq('kind', a.kind))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, {
        targetValue: value,
        unit,
        ...(a.targetDate !== undefined ? { targetDate } : {}),
        ...(a.notes !== undefined ? { notes } : {}),
        updatedAt: Date.now(),
      });
      return existing._id;
    }
    return await ctx.db.insert('bodyMetricTargets', {
      userId,
      kind: a.kind,
      targetValue: value,
      unit,
      ...(targetDate ? { targetDate } : {}),
      ...(notes ? { notes } : {}),
      updatedAt: Date.now(),
    });
  },
  summarize: (a) => {
    const u = metricUnit(a.kind);
    const by = a.targetDate ? ` by ${dayLabel(a.targetDate)}` : '';
    return `set your ${METRIC_WORDS[a.kind] ?? a.kind} target to ${round1(a.targetValue)} ${u}${by}`;
  },
});

export const deleteBodyMetricTarget = defineMutation(access('training', 'write'), {
  name: 'delete_body_metric_target',
  description: 'Clear a body-measurement target (weight, waist, bodyFat, etc.).',
  args: { kind: bodyMetricKind },
  returns: v.null(),
  run: async (ctx, { userId }, { kind }) => {
    const existing = await ctx.db
      .query('bodyMetricTargets')
      .withIndex('by_userId_and_kind', (q) => q.eq('userId', userId).eq('kind', kind))
      .unique();
    if (existing) await ctx.db.delete(existing._id);
    return null;
  },
  summarize: (a) => `cleared your ${METRIC_WORDS[a.kind] ?? a.kind} target`,
});

export const recentActivity = defineQuery(access('training', 'read'), {
  name: 'list_activity',
  description:
    'Audit log of recent changes (who: user/agent/import, what, when). Useful to explain or review what an agent changed.',
  args: { limit: v.optional(v.number()) },
  returns: v.array(schema.doc('activity')),
  run: async (ctx, { userId }, { limit }) =>
    await ctx.db
      .query('activity')
      .withIndex('by_userId_and_at', (q) => q.eq('userId', userId))
      .order('desc')
      .take(Math.max(1, Math.min(limit ?? 50, 500))),
});
