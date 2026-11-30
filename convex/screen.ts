/**
 * The display screen: a read-only, live view of the plan for a monitor or TV,
 * opened by a secret link (/screen/<token>) with no sign-in. The token is a
 * capability, like a calendar's secret iCal address: regenerate it to revoke.
 */
import { getAuthUserId } from '@convex-dev/auth/server';
import { ConvexError, v, type ObjectType } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { action, internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { latestRecovery } from './core/calendar';
import { getDay, getWeek } from './core/planner';
import { getProfile } from './core/profile';

async function ownerOf(ctx: QueryCtx, token: string) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  const link = await ctx.db
    .query('screenLinks')
    .withIndex('by_token', (q) => q.eq('token', token))
    .unique();
  return link?.userId ?? null;
}

const modeV = v.union(v.literal('clock'), v.literal('day'), v.literal('week'));
const toneV = v.union(v.literal('focus'), v.literal('call'), v.literal('gym'), v.literal('dnd'), v.literal('custom'));

/** A user's current screen link and its remote-control state, if any. */
export async function screenLinkOf(ctx: QueryCtx, userId: Id<'users'>) {
  const link = await ctx.db
    .query('screenLinks')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .first();
  if (!link) return null;
  return {
    token: link.token,
    createdAt: link.createdAt,
    mode: link.mode ?? null,
    cycleSec: link.cycleSec ?? null,
    dim: link.dim ?? false,
    note: link.note ?? null,
    noteTone: link.noteTone ?? null,
    noteSince: link.noteSince ?? null,
    noteUntil: link.noteUntil ?? null,
    fullscreen: link.fullscreen ?? false,
    seenAt: link.seenAt ?? null,
    seenMode: link.seenMode ?? null,
    seenFullscreen: link.seenFullscreen ?? false,
  };
}

/** The signed-in user's current screen link and its remote-control state, if any. */
export const myLink = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    return await screenLinkOf(ctx, userId);
  },
});

export const controlArgs = {
  mode: v.optional(modeV),
  cycleSec: v.optional(v.union(v.number(), v.null())),
  dim: v.optional(v.boolean()),
  note: v.optional(v.union(v.string(), v.null())),
  noteTone: v.optional(toneV),
  /** Epoch ms the note ends; null = until cleared. */
  noteUntil: v.optional(v.union(v.number(), v.null())),
  fullscreen: v.optional(v.boolean()),
  /** Reload every open screen now. */
  reload: v.optional(v.boolean()),
};

/** Remote control for `userId`: change what every open screen shows. */
export async function controlScreen(ctx: MutationCtx, userId: Id<'users'>, a: ObjectType<typeof controlArgs>) {
  const link = await ctx.db
    .query('screenLinks')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .first();
  if (!link) throw new ConvexError('Create a screen link first');
  await ctx.db.patch(link._id, {
    ...(a.mode !== undefined ? { mode: a.mode } : {}),
    ...(a.cycleSec !== undefined
      ? { cycleSec: a.cycleSec === null ? undefined : Math.max(10, Math.min(3600, Math.round(a.cycleSec))) }
      : {}),
    ...(a.dim !== undefined ? { dim: a.dim } : {}),
    ...(a.note !== undefined
      ? (() => {
          const text = a.note?.replace(/\s+/g, ' ').trim().slice(0, 140) || undefined;
          // Clearing the note clears its type and timing too.
          if (!text) return { note: undefined, noteTone: undefined, noteSince: undefined, noteUntil: undefined };
          return {
            note: text,
            noteTone: a.noteTone ?? 'custom',
            noteSince: link.note === text ? (link.noteSince ?? Date.now()) : Date.now(),
          };
        })()
      : {}),
    ...(a.noteUntil !== undefined ? { noteUntil: a.noteUntil === null ? undefined : a.noteUntil } : {}),
    ...(a.fullscreen !== undefined ? { fullscreen: a.fullscreen } : {}),
    ...(a.reload ? { reloadAt: Date.now() } : {}),
    controlAt: Date.now(),
  });
}

/** Remote control: change what every open screen shows. */
export const control = mutation({
  args: controlArgs,
  returns: v.null(),
  handler: async (ctx, a) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError('Not signed in');
    await controlScreen(ctx, userId, a);
    return null;
  },
});

/** An open screen checking in (at most about once a minute), so the remote can show it's live. */
export const heartbeat = mutation({
  args: { token: v.string(), mode: modeV, fullscreen: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { token, mode, fullscreen }) => {
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
    const link = await ctx.db
      .query('screenLinks')
      .withIndex('by_token', (q) => q.eq('token', token))
      .unique();
    if (!link) return null;
    if (
      link.seenMode === mode &&
      Boolean(link.seenFullscreen) === Boolean(fullscreen) &&
      (link.seenAt ?? 0) > Date.now() - 50_000
    )
      return null;
    await ctx.db.patch(link._id, { seenAt: Date.now(), seenMode: mode, seenFullscreen: Boolean(fullscreen) });
    return null;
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
    const token = btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    await ctx.runMutation(internal.screen.store, { userId, token });
    return token;
  },
});

export const store = internalMutation({
  args: { userId: v.id('users'), token: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, token }) => {
    for (const old of await ctx.db
      .query('screenLinks')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .take(10))
      await ctx.db.delete(old._id);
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
    for (const old of await ctx.db
      .query('screenLinks')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .take(10))
      await ctx.db.delete(old._id);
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
    const link = await ctx.db
      .query('screenLinks')
      .withIndex('by_token', (q) => q.eq('token', token))
      .unique();
    return {
      name: profile?.displayName ?? user?.name?.split(' ')[0] ?? null,
      timezone: profile?.timezone ?? 'UTC',
      weekStartsOn: profile?.weekStartsOn ?? 1,
      face: profile?.screenFace ?? 'classic',
      control: {
        mode: link?.mode ?? null,
        cycleSec: link?.cycleSec ?? null,
        dim: link?.dim ?? false,
        note: link?.note ?? null,
        noteTone: link?.noteTone ?? null,
        noteSince: link?.noteSince ?? null,
        noteUntil: link?.noteUntil ?? null,
        fullscreen: link?.fullscreen ?? false,
        reloadAt: link?.reloadAt ?? 0,
        at: link?.controlAt ?? 0,
      },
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
