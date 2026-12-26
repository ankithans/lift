import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';

type Rest = { restEndsAt?: number; restTotalSec?: number };

async function rowOf(ctx: QueryCtx, workoutId: Id<'workouts'>) {
  return await ctx.db
    .query('restTimers')
    .withIndex('by_workoutId', (q) => q.eq('workoutId', workoutId))
    .unique();
}

export async function restOf(ctx: QueryCtx, workout: Doc<'workouts'>): Promise<Rest> {
  if (workout.status !== 'active') return {};
  const row = await rowOf(ctx, workout._id);
  return { restEndsAt: row?.restEndsAt, restTotalSec: row?.restTotalSec };
}

export async function setRestOf(ctx: MutationCtx, workout: Doc<'workouts'>, rest: Rest) {
  const row = await rowOf(ctx, workout._id);
  if (row) await ctx.db.patch(row._id, rest);
  else if (rest.restEndsAt !== undefined)
    await ctx.db.insert('restTimers', { userId: workout.userId, workoutId: workout._id, ...rest });
}

export async function dropRest(ctx: MutationCtx, workoutId: Id<'workouts'>) {
  const row = await rowOf(ctx, workoutId);
  if (row) await ctx.db.delete(row._id);
}
