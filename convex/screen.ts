/**
 * The display screen: a read-only, live view of the plan for a monitor or TV,
 * opened by a secret link (/screen/<token>) with no sign-in. The token is a
 * capability, like a calendar's secret iCal address: regenerate it to revoke.
 */
import { getAuthUserId } from '@convex-dev/auth/server';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { action, internalMutation, mutation, query, type QueryCtx } from './_generated/server';
import { latestRecovery } from './core/calendar';
import { getDay, getWeek } from './core/planner';
import { getProfile } from './core/profile';

async function ownerOf(ctx: QueryCtx, token: string) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  const link = await ctx.db.query('screenLinks').withIndex('by_token', (q) => q.eq('token', token)).unique();
  return link?.userId ?? null;
}

/** The signed-in user's current screen link, if any. */
export const myLink = query({
  args: {},
  returns: v.union(v.object({ token: v.string(), createdAt: v.number() }), v.null()),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const link = await ctx.db.query('screenLinks').withIndex('by_userId', (q) => q.eq('userId', userId)).first();
    return link ? { token: link.token, createdAt: link.createdAt } : null;
  },
});

/** Make a fresh link (the old one stops working). Runs as an action for real randomness. */
export const createLink = action({
  args: {},
  returns: v.string(),
  handler: async (ctx): Promise<string> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError('Not signed in');
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    await ctx.runMutation(internal.screen.store, { userId, token });
    return token;
  },
});

export const store = internalMutation({
  args: { userId: v.id('users'), token: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, token }) => {
    for (const old of await ctx.db.query('screenLinks').withIndex('by_userId', (q) => q.eq('userId', userId)).take(10)) await ctx.db.delete(old._id);
    await ctx.db.insert('screenLinks', { userId, token, createdAt: Date.now() });
    return null;
  },
});

export const revokeLink = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError('Not signed in');
    for (const old of await ctx.db.query('screenLinks').withIndex('by_userId', (q) => q.eq('userId', userId)).take(10)) await ctx.db.delete(old._id);
    return null;
  },
});

/** Who the screen belongs to and their clock settings (so the screen shows their local time, whatever the device). */
export const meta = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const userId = await ownerOf(ctx, token);
    if (!userId) return null;
    const profile = await getProfile(ctx, userId);
    const user = await ctx.db.get(userId);
    return {
      name: profile?.displayName ?? user?.name?.split(' ')[0] ?? null,
      timezone: profile?.timezone ?? 'UTC',
      weekStartsOn: profile?.weekStartsOn ?? 1,
    };
  },
});

/** Today's plan, the week around it, and WHOOP recovery. `at` is the screen's clock rounded to 15 minutes. */
export const view = query({
  args: { token: v.string(), date: v.string(), weekStart: v.string(), nowMin: v.number(), at: v.number() },
  handler: async (ctx, { token, date, weekStart, nowMin, at }) => {
    const userId = await ownerOf(ctx, token);
    if (!userId) return null;
    const caller = { userId, actor: 'user' as const };
    const day = await getDay.run(ctx, caller, { date, nowMin });
    const week = await getWeek.run(ctx, caller, { start: weekStart, today: date, nowMin });
    const recovery = await latestRecovery(ctx, userId, at);
    const { snapshot: _s, ...dayView } = day;
    return { day: dayView, week, recovery };
  },
});
