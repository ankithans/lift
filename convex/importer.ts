import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { rebuildPrs, recomputeExerciseStats } from './core/workouts';
import { fail } from './lib/util';

/** Exactly one account must own the email; refuse ambiguous matches. */
async function userByEmail(ctx: MutationCtx, email: string) {
  const users = await ctx.db
    .query('users')
    .withIndex('email', (q) => q.eq('email', email))
    .take(2);
  if (users.length > 1) fail(`Multiple accounts use ${email}; resolve by user id.`);
  return users[0] ?? null;
}

/** Recompute PR flags (chronologically) and per-exercise stats for a user. */
export const rebuildStats = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const user = await userByEmail(ctx, email);
    if (!user) fail('No such user');
    return await rebuild(ctx, user._id);
  },
});

async function rebuild(ctx: MutationCtx, userId: Id<'users'>) {
  const exerciseIds = new Set<Id<'exercises'>>();
  for (const r of await ctx.db
    .query('exerciseStats')
    .withIndex('by_userId_and_exerciseId', (q) => q.eq('userId', userId))
    .take(2000))
    exerciseIds.add(r.exerciseId);
  for await (const s of ctx.db
    .query('sets')
    .withIndex('by_userId_and_doneAt', (q) => q.eq('userId', userId).gt('doneAt', 0)))
    exerciseIds.add(s.exerciseId);
  for (const id of exerciseIds) {
    await rebuildPrs(ctx, userId, id);
    await recomputeExerciseStats(ctx, userId, id);
  }
  return { exercises: exerciseIds.size };
}

export const deleteUserData = internalMutation({
  args: { email: v.string() },
  returns: v.object({ scheduled: v.boolean() }),
  handler: async (ctx, { email }) => {
    const user = await userByEmail(ctx, email);
    if (!user) return { scheduled: false };
    await ctx.scheduler.runAfter(0, internal.account.purge, { userId: user._id });
    return { scheduled: true };
  },
});
