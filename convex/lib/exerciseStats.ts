import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { requestCalendarSync } from '../calendar/trigger';
import { stable, type Stored } from './undo';
import { e1rm, round1, setScore, type Ctx } from './util';

const MAX_WORKOUT_SETS = 400;
const MAX_WALKED_SETS = 3000;
const MAX_FLAGGED_SETS = 4001;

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
  bestScore: best.score,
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

export async function computeStats(ctx: Ctx, workout: Doc<'workouts'>) {
  const sets = await workoutSets(ctx, workout._id);
  const done = sets.filter(counts);
  const end = workout.finishedAt ?? Date.now();
  return {
    durationSec: Math.max(0, Math.round((end - workout.startedAt) / 1000)),
    sets: done.length,
    reps: done.reduce((n, s) => n + (s.reps ?? 0), 0),
    volumeKg: Math.round(done.reduce((n, s) => n + (s.weightKg ?? 0) * (s.reps ?? 0), 0)),
    prs: sets.filter((s) => s.isPr).length,
  };
}

const doneBefore = (a: Doc<'sets'>, b: Doc<'sets'>) =>
  ((a.doneAt ?? 0) - (b.doneAt ?? 0) || a._creationTime - b._creationTime) < 0;

export function bestSetAcrossSlotsDoneFirstOnTies(sets: Doc<'sets'>[]) {
  let top: Doc<'sets'> | null = null;
  for (const s of sets) {
    if (!counts(s)) continue;
    const gain = top ? setScore(s) - setScore(top) : 1;
    if (gain > 0 || (gain === 0 && top && doneBefore(s, top))) top = s;
  }
  return top;
}

function workoutReader(ctx: Ctx) {
  const seen = new Map<Id<'workouts'>, Doc<'workouts'> | null>();
  return async (id: Id<'workouts'>) => {
    if (!seen.has(id)) seen.set(id, await ctx.db.get(id));
    return seen.get(id) ?? null;
  };
}
type WorkoutReader = ReturnType<typeof workoutReader>;

/**
 * Re-flag PRs for one exercise across the user's whole history, in time order:
 * a workout's best set is a PR when it beats every earlier workout.
 */
async function flagRecords(ctx: MutationCtx, oldestFirst: Doc<'sets'>[], workoutOf: WorkoutReader) {
  const byWorkout = new Map<Id<'workouts'>, Doc<'sets'>[]>();
  for (const s of oldestFirst) byWorkout.set(s.workoutId, [...(byWorkout.get(s.workoutId) ?? []), s]);
  const workouts = [];
  for (const id of byWorkout.keys()) {
    const w = await workoutOf(id);
    if (w?.status === 'completed') workouts.push(w);
  }
  workouts.sort((a, b) => a.startedAt - b.startedAt);
  let best: number | null = null;
  const touched = new Set<Id<'workouts'>>();
  for (const w of workouts) {
    const sets = byWorkout.get(w._id) ?? [];
    const top = bestSetAcrossSlotsDoneFirstOnTies(sets);
    const topScore = top ? setScore(top) : 0;
    for (const s of sets) {
      const isPr = best !== null && top?._id === s._id && topScore > best + 0.01;
      if (Boolean(s.isPr) === isPr) continue;
      await ctx.db.patch(s._id, { isPr });
      touched.add(w._id);
    }
    if (top) best = Math.max(best ?? 0, topScore);
  }
  for (const id of touched) {
    const w = (await ctx.db.get(id))!;
    await ctx.db.patch(id, { stats: await computeStats(ctx, w) });
  }
}

export async function recountExercise(ctx: MutationCtx, userId: Id<'users'>, exerciseId: Id<'exercises'>) {
  const workoutOf = workoutReader(ctx);
  const newestFirst: Doc<'sets'>[] = [];
  let best = NO_BEST;
  let totalSets = 0;
  let last: Doc<'workouts'> | null = null;
  for await (const s of newestSetsFirst(ctx, userId, exerciseId)) {
    newestFirst.push(s);
    const w = await workoutOf(s.workoutId);
    if (!counts(s) || w?.status !== 'completed') continue;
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
  const readItAll = totalSets <= MAX_WALKED_SETS;
  if (readItAll) await flagRecords(ctx, newestFirst.reverse(), workoutOf);
  return readItAll;
}

export async function recountExerciseHoweverLong(ctx: MutationCtx, userId: Id<'users'>, exerciseId: Id<'exercises'>) {
  if (await recountExercise(ctx, userId, exerciseId)) return;
  const oldestFirst = await ctx.db
    .query('sets')
    .withIndex('by_userId_and_exerciseId_and_doneAt', (q) =>
      q.eq('userId', userId).eq('exerciseId', exerciseId).gt('doneAt', 0),
    )
    .take(MAX_FLAGGED_SETS);
  await flagRecords(ctx, oldestFirst, workoutReader(ctx));
}

export async function leaveForNextRecount(ctx: MutationCtx, userId: Id<'users'>, exerciseIds: Set<Id<'exercises'>>) {
  for (const id of exerciseIds) {
    const row = await statsFor(ctx, userId, id);
    if (row?.bestScore !== undefined) await ctx.db.patch(row._id, { bestScore: undefined });
  }
}

export async function everyDoneSet(ctx: Ctx, workoutId: Id<'workouts'>, first: Doc<'sets'>[]) {
  if (first.length < MAX_WORKOUT_SETS) return first.filter((s) => s.done);
  const done: Doc<'sets'>[] = [];
  for await (const s of ctx.db.query('sets').withIndex('by_workoutId', (q) => q.eq('workoutId', workoutId)))
    if (s.done) done.push(s);
  return done;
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
  if (row?.bestScore === undefined || !mine) return void (await recountExercise(ctx, userId, exerciseId));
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
  if (!row || !last) return void (await recountExercise(ctx, userId, exerciseId));
  await ctx.db.patch(row._id, {
    ...lastFields(last, exerciseId, await workoutSets(ctx, last._id)),
    totalSets: row.totalSets - gone.length,
  });
  await requestCalendarSync(ctx, userId);
}

const timing = (workout: unknown) =>
  stable(['status', 'startedAt', 'finishedAt'].map((field) => Reflect.get(Object(workout), field)));

export async function exercisesInHistory(ctx: Ctx, changes: Stored[]) {
  const out = new Set<Id<'exercises'>>();
  const isActive = async (id: string) => {
    const workoutId = ctx.db.normalizeId('workouts', id);
    return workoutId !== null && (await ctx.db.get(workoutId))?.status === 'active';
  };
  for (const { table, docId, before, after } of changes) {
    if (table === 'workouts' && timing(before) !== timing(after) && !(await isActive(docId))) {
      const workoutId = ctx.db.normalizeId('workouts', docId);
      const sets = workoutId ? await everyDoneSet(ctx, workoutId, await workoutSets(ctx, workoutId)) : [];
      for (const s of sets) out.add(s.exerciseId);
    }
    if (table !== 'sets' && table !== 'exerciseStats') continue;
    for (const doc of [before, after]) {
      const exerciseId = ctx.db.normalizeId('exercises', String(Reflect.get(Object(doc), 'exerciseId')));
      if (!exerciseId || out.has(exerciseId)) continue;
      if (table === 'sets' && (await isActive(String(Reflect.get(Object(doc), 'workoutId'))))) continue;
      out.add(exerciseId);
    }
  }
  return out;
}

export async function recountKeptStats(ctx: MutationCtx, userId: Id<'users'>, exerciseIds: Set<Id<'exercises'>>) {
  for (const id of exerciseIds) if (await statsFor(ctx, userId, id)) await recountExercise(ctx, userId, id);
}
