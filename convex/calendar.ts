import { sealTokens } from './lib/vault';
import { RateLimiter, MINUTE } from '@convex-dev/rate-limiter';
import { v } from 'convex/values';
import { components } from './_generated/api';
import { internalMutation, internalQuery } from './_generated/server';
import schema from './schema';
import { requestCalendarSync } from './calendar/trigger';
import * as c from './core/calendar';
import { userAction, userMutation, userQuery } from './lib/commands';
import { fail } from './lib/util';

const limits = new RateLimiter(components.rateLimiter, {
  calendarConnect: { kind: 'token bucket', rate: 5, period: MINUTE, capacity: 3 },
});

export const status = userQuery(c.getCalendarSync);
export const syncNow = userMutation(c.syncCalendar);
export const disconnect = userMutation(c.disconnectCalendar);
export const connect = userAction(c.connectCalendar);

export const saveState = internalMutation({
  args: { userId: v.id('users'), stateHash: v.string(), returnTo: v.string(), timezone: v.optional(v.string()) },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const budget = await limits.limit(ctx, 'calendarConnect', { key: args.userId });
    if (!budget.ok) fail('Too many tries to connect Google Calendar. Wait a minute and try again.');
    for (const row of await ctx.db
      .query('calendarStates')
      .withIndex('by_userId', (q) => q.eq('userId', args.userId))
      .take(10))
      await ctx.db.delete(row._id);
    await ctx.db.insert('calendarStates', { ...args, expiresAt: Date.now() + 10 * MINUTE });
    return (await ctx.db.get(args.userId))?.email ?? null;
  },
});

/** Whether an OAuth `state` belongs to a calendar connection (the callback URL is shared with YouTube). */
export const isState = internalQuery({
  args: { stateHash: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { stateHash }) =>
    (await ctx.db
      .query('calendarStates')
      .withIndex('by_stateHash', (q) => q.eq('stateHash', stateHash))
      .unique()) !== null,
});

export const consumeState = internalMutation({
  args: { stateHash: v.string() },
  returns: v.union(schema.doc('calendarStates'), v.null()),
  handler: async (ctx, { stateHash }) => {
    const s = await ctx.db
      .query('calendarStates')
      .withIndex('by_stateHash', (q) => q.eq('stateHash', stateHash))
      .unique();
    if (!s || s.used) return null;
    await ctx.db.patch(s._id, { used: true });
    return s.expiresAt > Date.now() ? s : null;
  },
});

export const install = internalMutation({
  args: {
    stateId: v.id('calendarStates'),
    userId: v.id('users'),
    email: v.optional(v.string()),
    accessToken: v.string(),
    refreshToken: v.string(),
    expiresAt: v.number(),
    scope: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { stateId, ...args }) => {
    const state = await ctx.db.get(stateId);
    if (!state || !state.used || state.userId !== args.userId)
      fail('This Google Calendar link is no longer valid. Connect again.');
    await ctx.db.delete(stateId);
    const old = await c.getConnection(ctx, args.userId);
    if (old) await ctx.db.delete(old._id);
    // A different Google account means none of the stored events exist there.
    if (old?.email !== args.email) {
      for (const row of await ctx.db
        .query('calendarEvents')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', args.userId))
        .take(200))
        await ctx.db.delete(row._id);
    }
    await ctx.db.insert('calendarConnections', {
      ...(await sealTokens(ctx, args.userId, 'calendarConnections', args)),
      status: 'connected',
      connectedAt: Date.now(),
    });
    await requestCalendarSync(ctx, args.userId, 0);
    return null;
  },
});
