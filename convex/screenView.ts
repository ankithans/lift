/**
 * The display screen: a read-only, live view of the plan for a monitor or TV,
 * opened by a secret link (/screen/<token>) with no sign-in. The token is a
 * capability, like a calendar's secret iCal address: regenerate it to revoke.
 */
import { v } from 'convex/values';
import { mutation, query, type QueryCtx } from './_generated/server';
import { latestRecovery } from './core/calendar';
import { getDay, getWeek } from './core/planner';
import { getProfile } from './core/profile';
import { modeV } from './core/screen';

async function ownerOf(ctx: QueryCtx, token: string) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  const link = await ctx.db
    .query('screenLinks')
    .withIndex('by_token', (q) => q.eq('token', token))
    .unique();
  return link?.userId ?? null;
}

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
