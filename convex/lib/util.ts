import { ConvexError, v, type Infer } from 'convex/values';
import type { Doc, Id, TableNames } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { trackingMode } from '../schema';

export type Ctx = QueryCtx | MutationCtx;

export function fail(message: string): never {
  throw new ConvexError(message);
}

type OwnedTable = {
  [T in TableNames]: Doc<T> extends { userId: Id<'users'> } ? T : never;
}[TableNames];

/** Load a document by (possibly untrusted) id and assert the caller owns it. */
export async function own<T extends OwnedTable>(ctx: Ctx, userId: Id<'users'>, table: T, id: string): Promise<Doc<T>> {
  const normalized = ctx.db.normalizeId(table, id);
  const doc = normalized ? await ctx.db.get(normalized) : null;
  if (!doc || (doc as { userId?: Id<'users'> }).userId !== userId) {
    fail(`${table} not found`);
  }
  return doc as Doc<T>;
}

/** Exercises are shared (no userId) or owned by the caller. */
export async function readableExercise(ctx: Ctx, userId: Id<'users'>, id: string): Promise<Doc<'exercises'>> {
  const normalized = ctx.db.normalizeId('exercises', id);
  const doc = normalized ? await ctx.db.get(normalized) : null;
  if (!doc || (doc.userId !== undefined && doc.userId !== userId)) {
    fail('exercise not found');
  }
  return doc;
}

/** Epley estimated one-rep max. */
export function e1rm(weightKg: number | undefined, reps: number | undefined) {
  if (!weightKg || !reps || weightKg <= 0 || reps <= 0) return 0;
  if (reps === 1) return weightKg;
  return weightKg * (1 + Math.min(reps, 30) / 30);
}

export const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * One comparable "how good was this set" number per exercise.
 * Loaded sets rank by estimated 1RM (offset so any added load beats pure reps),
 * bodyweight sets by reps, timed sets by duration.
 */
export function setScore(s: { weightKg?: number | null; reps?: number | null; durationSec?: number | null }) {
  const e = e1rm(s.weightKg ?? undefined, s.reps ?? undefined);
  if (e > 0) return 1000 + e;
  if (s.reps) return s.reps;
  if (s.durationSec) return s.durationSec / 100;
  return 0;
}

/** Superset groups only make sense between neighbours: clear any group left without one. */
export function orphanedGroups<T extends { _id: string; group?: string }>(rows: T[]) {
  return rows.filter((r, i) => r.group && rows[i - 1]?.group !== r.group && rows[i + 1]?.group !== r.group);
}

export const lastSet = v.object({
  reps: v.optional(v.number()),
  durationSec: v.optional(v.number()),
  weightKg: v.optional(v.number()),
  rir: v.optional(v.number()),
});

export const exerciseSummaryV = v.object({
  _id: v.id('exercises'),
  slug: v.string(),
  name: v.string(),
  thumbnailUrl: v.union(v.string(), v.null()),
  primaryGroups: v.array(v.string()),
  secondaryGroups: v.array(v.string()),
  equipment: v.array(v.string()),
  tracking: trackingMode,
  unilateral: v.boolean(),
  hasVideo: v.boolean(),
});
export type ExerciseSummary = Infer<typeof exerciseSummaryV>;

export type ListedExercise = ExerciseSummary & Pick<Doc<'exercises'>, 'categories' | 'listed'>;

type LibraryRow = Omit<Doc<'exercises'>, '_creationTime'>;

export function exerciseSummary(e: LibraryRow | ListedExercise): ExerciseSummary {
  return {
    _id: e._id,
    slug: e.slug,
    name: e.name,
    thumbnailUrl: e.thumbnailUrl ?? null,
    primaryGroups: e.primaryGroups,
    secondaryGroups: e.secondaryGroups,
    equipment: e.equipment,
    tracking: e.tracking,
    unilateral: e.unilateral,
    hasVideo: 'hasVideo' in e ? e.hasVideo : Boolean(e.videoUrl),
  };
}

export const listedExercise = (e: LibraryRow): ListedExercise => ({
  ...exerciseSummary(e),
  categories: e.categories,
  listed: e.listed,
});

export function cardOf(e: LibraryRow) {
  const { _id: exerciseId, ...card } = listedExercise(e);
  return { exerciseId, ...card };
}

export const fromCard = ({ exerciseId, categories, listed, ...card }: Doc<'exerciseCards'>): ListedExercise => ({
  ...exerciseSummary({ ...card, _id: exerciseId, categories, listed }),
  categories,
  listed,
});

async function loadExercise(ctx: Ctx, id: Id<'exercises'>) {
  const card = await ctx.db
    .query('exerciseCards')
    .withIndex('by_exerciseId', (q) => q.eq('exerciseId', id))
    .unique();
  if (card) return fromCard(card);
  const exercise = await ctx.db.get(id);
  return exercise && listedExercise(exercise);
}

export function exerciseLoader(ctx: Ctx) {
  const cache = new Map<string, Promise<ListedExercise | null>>();
  return (id: Id<'exercises'>) => {
    let hit = cache.get(id);
    if (!hit) {
      hit = loadExercise(ctx, id);
      cache.set(id, hit);
    }
    return hit;
  };
}
