import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { requestCalendarSync } from '../calendar/trigger';
import type { Stored } from './undo';
import { e1rm, round1, setScore, type Ctx } from './util';

export const MAX_WORKOUT_SETS = 400;
const MAX_WALKED_SETS = 3000;

type Best = { score: number; e1rm: number; weightKg: number; reps: number; at: number };
const NO_BEST: Best = { score: 0, e1rm: 0, weightKg: 0, reps: 0, at: 0 };

const counts = (s: Doc<'sets'>) => s.done && s.kind !== 'warmup';

function firstOfHighest(best: Best, s: Doc<'sets'>): Best {
  const score = setScore(s);
  if (!(score > best.score)) return best;
  return { score, e1rm: e1rm(s.weightKg, s.reps), weightKg: s.weightKg ?? 0, reps: s.reps ?? 0, at: s.doneAt ?? 0 };
}

const bestFields = (best: Best) => ({
  bestE1rmKg: best.e1rm >= 1 ? round1(best.e1rm) : undefined,
  bestScore: best.score || undefined,
  bestWeightKg: best.weightKg || undefined,
  bestReps: best.reps || undefined,
  bestSetAt: best.at || undefined,
});

const lastFields = (last: Doc<'workouts'>, exerciseId: Id<'exercises'>, sets: Doc<'sets'>[]) => ({
  lastWorkoutId: last._id,
  lastDoneAt: last.finishedAt ?? last.startedAt,
  lastSets: sets
    .filter((s) => s.exerciseId === exerciseId && counts(s))
    .sort((a, b) => a.order - b.order)
    .map((s) => ({ weightKg: s.weightKg, reps: s.reps, durationSec: s.durationSec, rir: s.rir })),
});

export async function workoutSets(ctx: Ctx, workoutId: Id<'workouts'>) {
  return await ctx.db
    .query('sets')
    .withIndex('by_workoutId', (q) => q.eq('workoutId', workoutId))
    .take(MAX_WORKOUT_SETS);
}

export async function statsFor(ctx: Ctx, userId: Id<'users'>, exerciseId: Id<'exercises'>) {
  return await ctx.db
    .query('exerciseStats')
    .withIndex('by_userId_and_exerciseId', (q) => q.eq('userId', userId).eq('exerciseId', exerciseId))
    .unique();
}

const newestSetsFirst = (ctx: Ctx, userId: Id<'users'>, exerciseId: Id<'exercises'>) =>
  ctx.db
    .query('sets')
    .withIndex('by_userId_and_exerciseId_and_doneAt', (q) =>
      q.eq('userId', userId).eq('exerciseId', exerciseId).gt('doneAt', 0),
    )
    .order('desc');

/** Rebuild the cached per-exercise stats (previous sets + bests) from history. */
export async function recomputeExerciseStats(ctx: MutationCtx, userId: Id<'users'>, exerciseId: Id<'exercises'>) {
  const statusCache = new Map<Id<'workouts'>, Doc<'workouts'> | null>();
  const workoutOf = async (id: Id<'workouts'>) => {
    if (!statusCache.has(id)) statusCache.set(id, await ctx.db.get(id));
    return statusCache.get(id)!;
  };
  let best = NO_BEST;
  let totalSets = 0;
  let last: Doc<'workouts'> | null = null;
  for await (const s of newestSetsFirst(ctx, userId, exerciseId)) {
    if (!counts(s)) continue;
    const w = await workoutOf(s.workoutId);
    if (!w || w.status !== 'completed') continue;
    last ??= w;
    totalSets++;
    best = firstOfHighest(best, s);
    if (totalSets > MAX_WALKED_SETS) break;
  }
  const existing = await statsFor(ctx, userId, exerciseId);
  const doc = {
    userId,
    exerciseId,
    lastSets: [],
    ...(last ? lastFields(last, exerciseId, await workoutSets(ctx, last._id)) : {}),
    ...bestFields(best),
    totalSets,
  };
  if (existing) await ctx.db.replace(existing._id, doc);
  else await ctx.db.insert('exerciseStats', doc);
  await requestCalendarSync(ctx, userId);
}

async function setsIfNewestOfAll(
  ctx: Ctx,
  workout: Doc<'workouts'>,
  exerciseId: Id<'exercises'>,
  expected: number,
): Promise<Doc<'sets'>[] | null> {
  const mine: Doc<'sets'>[] = [];
  if (expected === 0) return mine;
  for await (const s of newestSetsFirst(ctx, workout.userId, exerciseId)) {
    if (s.workoutId !== workout._id) return null;
    if (counts(s) && mine.push(s) === expected) return mine;
  }
  return null;
}

export async function addWorkoutToStats(
  ctx: MutationCtx,
  workout: Doc<'workouts'>,
  exerciseId: Id<'exercises'>,
  sets: Doc<'sets'>[],
) {
  const { userId } = workout;
  const row = await statsFor(ctx, userId, exerciseId);
  const expected = sets.filter((s) => s.exerciseId === exerciseId && counts(s)).length;
  const foldable =
    row?.bestScore !== undefined &&
    row.lastWorkoutId !== workout._id &&
    sets.length < MAX_WORKOUT_SETS &&
    row.totalSets + expected <= MAX_WALKED_SETS;
  const mine = foldable ? await setsIfNewestOfAll(ctx, workout, exerciseId, expected) : null;
  if (row?.bestScore === undefined || !mine) return await recomputeExerciseStats(ctx, userId, exerciseId);
  if (mine.length > 0) {
    const best = mine.reduce(firstOfHighest, NO_BEST);
    await ctx.db.patch(row._id, {
      ...lastFields(workout, exerciseId, sets),
      ...(best.score >= row.bestScore ? bestFields(best) : {}),
      totalSets: row.totalSets + mine.length,
    });
  }
  await requestCalendarSync(ctx, userId);
}

async function newestCompletedWorkout(ctx: Ctx, userId: Id<'users'>, exerciseId: Id<'exercises'>) {
  for await (const s of newestSetsFirst(ctx, userId, exerciseId)) {
    if (!counts(s)) continue;
    const w = await ctx.db.get(s.workoutId);
    if (w?.status === 'completed') return w;
  }
  return null;
}

export async function takeDeletedWorkoutFromStats(
  ctx: MutationCtx,
  userId: Id<'users'>,
  exerciseId: Id<'exercises'>,
  deleted: Doc<'sets'>[],
) {
  const row = await statsFor(ctx, userId, exerciseId);
  const gone = deleted.filter((s) => s.exerciseId === exerciseId && counts(s));
  const bestStays =
    row?.bestScore !== undefined &&
    row.totalSets <= MAX_WALKED_SETS &&
    deleted.length < MAX_WORKOUT_SETS &&
    gone.every((s) => (s.doneAt ?? 0) > 0) &&
    gone.reduce(firstOfHighest, NO_BEST).score < row.bestScore;
  const last = bestStays ? await newestCompletedWorkout(ctx, userId, exerciseId) : null;
  if (!row || !last) return await recomputeExerciseStats(ctx, userId, exerciseId);
  await ctx.db.patch(row._id, {
    ...lastFields(last, exerciseId, await workoutSets(ctx, last._id)),
    totalSets: row.totalSets - gone.length,
  });
  await requestCalendarSync(ctx, userId);
}

export async function exercisesInHistory(ctx: Ctx, changes: Stored[]) {
  const out = new Set<Id<'exercises'>>();
  for (const change of changes) {
    if (change.table !== 'sets') continue;
    for (const doc of [change.before, change.after]) {
      const exerciseId = ctx.db.normalizeId('exercises', String(Reflect.get(Object(doc), 'exerciseId')));
      const workoutId = ctx.db.normalizeId('workouts', String(Reflect.get(Object(doc), 'workoutId')));
      if (!exerciseId || !workoutId || out.has(exerciseId)) continue;
      if ((await ctx.db.get(workoutId))?.status !== 'active') out.add(exerciseId);
    }
  }
  return out;
}

export async function refreshKeptStats(ctx: MutationCtx, userId: Id<'users'>, exerciseIds: Set<Id<'exercises'>>) {
  for (const id of exerciseIds) if (await statsFor(ctx, userId, id)) await recomputeExerciseStats(ctx, userId, id);
}
