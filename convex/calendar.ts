/** Google Calendar: connecting (OAuth) and the app-facing endpoints. */
import { getAuthUserId } from '@convex-dev/auth/server';
import { RateLimiter, MINUTE } from '@convex-dev/rate-limiter';
import { ConvexError, v } from 'convex/values';
import { components, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { action, internalMutation, internalQuery, type ActionCtx } from './_generated/server';
import schema from './schema';
import { googleConfig, SCOPES } from './calendar/google';
import { requestCalendarSync } from './calendar/trigger';
import * as c from './core/calendar';
import { userMutation, userQuery } from './lib/commands';
import { sha256Hex } from './tokens';

const limits = new RateLimiter(components.rateLimiter, {
  calendarConnect: { kind: 'token bucket', rate: 5, period: MINUTE, capacity: 3 },
});

export const status = userQuery(c.getCalendarSync);
export const syncNow = userMutation(c.syncCalendar);
export const disconnect = userMutation(c.disconnectCalendar);

export const connect = action({
  args: { returnTo: v.string(), timezone: v.optional(v.string()) },
  returns: v.string(),
  handler: async (ctx, args): Promise<string> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError('SIGN_IN');
    return await calendarConnectUrl(ctx, userId, args);
  },
});

/** Start the Google OAuth flow for `userId`; returns the URL to open. Defaults to the signed-in Google account. */
export async function calendarConnectUrl(
  ctx: ActionCtx,
  userId: Id<'users'>,
  args: { returnTo: string; timezone?: string },
): Promise<string> {
  const cfg = googleConfig();
  const app = new URL(cfg.appUrl);
  const target = new URL(args.returnTo);
  if (app.origin !== target.origin) throw new ConvexError('INVALID_RETURN');
  const state = [...crypto.getRandomValues(new Uint8Array(32))].map((n) => n.toString(16).padStart(2, '0')).join('');
  const email: string | null = await ctx.runMutation(internal.calendar.saveState, {
    userId,
    stateHash: await sha256Hex(state),
    returnTo: `${app.origin}${target.pathname}`,
    timezone: args.timezone,
  });
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirect,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
    ...(email ? { login_hint: email } : {}),
  }).toString();
  return url.toString();
}

export const saveState = internalMutation({
  args: { userId: v.id('users'), stateHash: v.string(), returnTo: v.string(), timezone: v.optional(v.string()) },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const budget = await limits.limit(ctx, 'calendarConnect', { key: args.userId });
    if (!budget.ok) throw new ConvexError('RATE_LIMITED');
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
    if (!state || !state.used || state.userId !== args.userId) throw new ConvexError('INVALID_STATE');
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
    await ctx.db.insert('calendarConnections', { ...args, status: 'connected', connectedAt: Date.now() });
    await requestCalendarSync(ctx, args.userId, 0);
    return null;
  },
});
