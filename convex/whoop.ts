import { getAuthUserId } from '@convex-dev/auth/server';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { action, mutation, query } from './_generated/server';
import { activity, weekResult } from './whoop/model';
import { disconnectWhoop, loadWhoopDays, WHOOP_SCOPES, whoopConnectUrl, whoopForWorkout } from './core/whoop';

// The app's WHOOP endpoints. The logic lives in core/whoop, shared with the MCP tools.
export const SCOPES = WHOOP_SCOPES;

export const connect = action({
  args: { returnTo: v.string() },
  returns: v.string(),
  handler: async (ctx, { returnTo }): Promise<string> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error('Sign in to connect WHOOP.');
    return await whoopConnectUrl(ctx, userId, returnTo);
  },
});

export const syncNow = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error('Sign in first.');
    await ctx.runMutation(internal.whoopStore.enqueue, { userId });
    return null;
  },
});

export const disconnect = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error('Sign in first.');
    await disconnectWhoop(ctx, userId);
    return null;
  },
});

export const week = query({
  args: { start: v.number(), end: v.number(), timezone: v.string(), todayAt: v.optional(v.number()) },
  returns: weekResult,
  handler: async (ctx, { start, end, timezone, todayAt }) => {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 8 * 86400000)
      throw new Error('Choose one week.');
    const userId = await getAuthUserId(ctx);
    if (!userId) return { status: 'disconnected' as const, days: [], trend: [] };
    return await loadWhoopDays(ctx, userId, { start, end, timezone, todayAt });
  },
});

export const forWorkout = query({
  args: { workoutId: v.id('workouts') },
  returns: v.array(activity),
  handler: async (ctx, { workoutId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    return await whoopForWorkout(ctx, userId, workoutId);
  },
});
