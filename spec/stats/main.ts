import type { Doc, Id } from '../../convex/_generated/dataModel';
import type { MutationCtx } from '../../convex/_generated/server';
import { e1rm, round1, setScore } from '../../convex/lib/util';

async function statsFor(ctx: MutationCtx, userId: Id<'users'>, exerciseId: Id<'exercises'>) {
  return await ctx.db
    .query('exerciseStats')
    .withIndex('by_userId_and_exerciseId', (q) => q.eq('userId', userId).eq('exerciseId', exerciseId))
    .unique();
}

const doneBefore = (a: Doc<'sets'>, b: Doc<'sets'>) =>
  ((a.doneAt ?? 0) - (b.doneAt ?? 0) || a._creationTime - b._creationTime) < 0;

function bestSetAcrossSlotsDoneFirstOnTies(sets: Doc<'sets'>[]) {
  let top: Doc<'sets'> | null = null;
  for (const s of sets) {
    if (!s.done || s.kind === 'warmup') continue;
    const gain = top ? setScore(s) - setScore(top) : 1;
    if (gain > 0 || (gain === 0 && top && doneBefore(s, top))) top = s;
  }
  return top;
}

async function computeStats(ctx: MutationCtx, workout: Doc<'workouts'>) {
  const sets = await ctx.db
    .query('sets')
    .withIndex('by_workoutId', (q) => q.eq('workoutId', workout._id))
    .take(400);
  const done = sets.filter((s) => s.done && s.kind !== 'warmup');
  const end = workout.finishedAt ?? Date.now();
  return {
    durationSec: Math.max(0, Math.round((end - workout.startedAt) / 1000)),
    sets: done.length,
    reps: done.reduce((n, s) => n + (s.reps ?? 0), 0),
    volumeKg: Math.round(done.reduce((n, s) => n + (s.weightKg ?? 0) * (s.reps ?? 0), 0)),
    prs: sets.filter((s) => s.isPr).length,
  };
}

export async function rebuildPrs(ctx: MutationCtx, userId: Id<'users'>, exerciseId: Id<'exercises'>) {
  const byWorkout = new Map<Id<'workouts'>, Doc<'sets'>[]>();
  let n = 0;
  for await (const s of ctx.db
    .query('sets')
    .withIndex('by_userId_and_exerciseId_and_doneAt', (q) =>
      q.eq('userId', userId).eq('exerciseId', exerciseId).gt('doneAt', 0),
    )) {
    byWorkout.set(s.workoutId, [...(byWorkout.get(s.workoutId) ?? []), s]);
    if (++n > 4000) break;
  }
  const workouts = [];
  for (const id of byWorkout.keys()) {
    const w = await ctx.db.get(id);
    if (w && w.status === 'completed') workouts.push(w);
  }
  workouts.sort((a, b) => a.startedAt - b.startedAt);
  let best: number | null = null;
  const touched = new Set<Id<'workouts'>>();
  for (const w of workouts) {
    const sets = byWorkout.get(w._id)!;
    const top = bestSetAcrossSlotsDoneFirstOnTies(sets);
    const topScore = top ? setScore(top) : 0;
    for (const s of sets) {
      const isPr = best !== null && top?._id === s._id && topScore > best + 0.01;
      if (Boolean(s.isPr) !== isPr) {
        await ctx.db.patch(s._id, { isPr });
        touched.add(w._id);
      }
    }
    if (top) best = Math.max(best ?? 0, topScore);
  }
  for (const id of touched) {
    const w = (await ctx.db.get(id))!;
    await ctx.db.patch(id, { stats: await computeStats(ctx, w) });
  }
}

export async function recomputeExerciseStats(ctx: MutationCtx, userId: Id<'users'>, exerciseId: Id<'exercises'>) {
  const statusCache = new Map<Id<'workouts'>, Doc<'workouts'> | null>();
  const workoutOf = async (id: Id<'workouts'>) => {
    if (!statusCache.has(id)) statusCache.set(id, await ctx.db.get(id));
    return statusCache.get(id)!;
  };
  let best = { score: 0, e1rm: 0, weightKg: 0, reps: 0, at: 0 };
  let totalSets = 0;
  let last: Doc<'workouts'> | null = null;
  for await (const s of ctx.db
    .query('sets')
    .withIndex('by_userId_and_exerciseId_and_doneAt', (q) =>
      q.eq('userId', userId).eq('exerciseId', exerciseId).gt('doneAt', 0),
    )
    .order('desc')) {
    if (!s.done || s.kind === 'warmup') continue;
    const w = await workoutOf(s.workoutId);
    if (!w || w.status !== 'completed') continue;
    if (!last) last = w;
    totalSets++;
    const score = setScore(s);
    if (score > best.score)
      best = { score, e1rm: e1rm(s.weightKg, s.reps), weightKg: s.weightKg ?? 0, reps: s.reps ?? 0, at: s.doneAt ?? 0 };
    if (totalSets > 3000) break;
  }
  let lastSets: Doc<'exerciseStats'>['lastSets'] = [];
  if (last) {
    const rows = await ctx.db
      .query('sets')
      .withIndex('by_workoutId', (q) => q.eq('workoutId', last!._id))
      .take(400);
    lastSets = rows
      .filter((s) => s.exerciseId === exerciseId && s.done && s.kind !== 'warmup')
      .sort((a, b) => a.order - b.order)
      .map((s) => ({ weightKg: s.weightKg, reps: s.reps, durationSec: s.durationSec, rir: s.rir }));
  }
  const existing = await statsFor(ctx, userId, exerciseId);
  const doc = {
    userId,
    exerciseId,
    lastWorkoutId: last?._id,
    lastDoneAt: last ? (last.finishedAt ?? last.startedAt) : undefined,
    lastSets,
    bestE1rmKg: best.e1rm >= 1 ? round1(best.e1rm) : undefined,
    bestScore: best.score || undefined,
    bestWeightKg: best.weightKg || undefined,
    bestReps: best.reps || undefined,
    bestSetAt: best.at || undefined,
    totalSets,
  };
  if (existing) await ctx.db.replace(existing._id, doc);
  else await ctx.db.insert('exerciseStats', doc);
}
