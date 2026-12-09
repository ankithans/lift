/**
 * The display screen: a read-only, live view of the plan for a monitor or TV,
 * opened by a secret link (/screen/<token>) with no sign-in. The token is a
 * capability, like a calendar's secret iCal address: regenerate it to revoke.
 */
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { latestRecovery } from './core/calendar';
import { presenceOf } from './core/screen';
import { getDay, getWeek } from './core/planner';
import { getProfile } from './core/profile';
import { getProgramDay, getWeek as getProgramWeek } from './core/programs';
import { muscleVolume, recentPrs, trainingSummary } from './core/progress';
import { getWhoop } from './core/whoop';
import { isDate, weekBoundaries } from './lib/time';
import { fail } from './lib/util';
import { noteTone, screenMode, screenTheme } from './planner/model';

const DAY_MS = 86_400_000;

const validToken = (token: string) => /^[A-Za-z0-9_-]{20,80}$/.test(token);

async function linkOf(ctx: QueryCtx, token: string) {
  if (!validToken(token)) return null;
  return await ctx.db
    .query('screenLinks')
    .withIndex('by_token', (q) => q.eq('token', token))
    .unique();
}

async function ownerOf(ctx: QueryCtx, token: string) {
  return (await linkOf(ctx, token))?.userId ?? null;
}

async function checkIn(
  ctx: MutationCtx,
  link: Doc<'screenLinks'>,
  kind: 'screen' | 'host',
  fields: Pick<Doc<'screenPresence'>, 'mode' | 'fullscreen' | 'brightness'>,
  freshMs: number,
) {
  const row = await presenceOf(ctx, link._id, kind);
  const now = Date.now();
  if (
    row &&
    row.at > now - freshMs &&
    row.mode === fields.mode &&
    row.fullscreen === fields.fullscreen &&
    row.brightness === fields.brightness
  )
    return;
  const doc = {
    userId: link.userId,
    linkId: link._id,
    kind,
    at: now,
    ...(fields.mode !== undefined ? { mode: fields.mode } : {}),
    ...(fields.fullscreen !== undefined ? { fullscreen: fields.fullscreen } : {}),
    ...(fields.brightness !== undefined ? { brightness: fields.brightness } : {}),
  };
  if (row) await ctx.db.replace(row._id, doc);
  else await ctx.db.insert('screenPresence', doc);
}

/** An open screen checking in (at most about once a minute), so the remote can show it's live. */
export const heartbeat = mutation({
  args: { token: v.string(), mode: screenMode, fullscreen: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { token, mode, fullscreen }) => {
    const link = await linkOf(ctx, token);
    if (link) await checkIn(ctx, link, 'screen', { mode, fullscreen: Boolean(fullscreen) }, 50_000);
    return null;
  },
});

export const hostReport = mutation({
  args: { token: v.string(), brightness: v.union(v.number(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { token, brightness }) => {
    const link = await linkOf(ctx, token);
    const level = brightness === null ? undefined : Math.max(0, Math.min(100, Math.round(brightness)));
    if (link) await checkIn(ctx, link, 'host', { brightness: level }, 4 * 60_000);
    return null;
  },
});

/** Who the screen belongs to and their clock settings (so the screen shows their local time, whatever the device). */
export const meta = query({
  args: { token: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      name: v.union(v.null(), v.string()),
      timezone: v.string(),
      weekStartsOn: v.number(),
      face: v.string(),
      control: v.object({
        mode: v.union(v.null(), screenMode),
        cycleSec: v.union(v.null(), v.number()),
        cycleModes: v.array(screenMode),
        brightness: v.union(v.null(), v.number()),
        theme: screenTheme,
        hostSeenAt: v.union(v.null(), v.number()),
        note: v.union(v.null(), v.string()),
        noteTone: v.union(v.null(), noteTone),
        noteSince: v.union(v.null(), v.number()),
        noteUntil: v.union(v.null(), v.number()),
        fullscreen: v.boolean(),
        reloadAt: v.number(),
        at: v.number(),
      }),
    }),
  ),
  handler: async (ctx, { token }) => {
    const link = await linkOf(ctx, token);
    if (!link) return null;
    const { userId } = link;
    const profile = await getProfile(ctx, userId);
    const user = await ctx.db.get(userId);
    const host = await presenceOf(ctx, link._id, 'host');
    return {
      name: profile?.displayName ?? user?.name?.split(' ')[0] ?? null,
      timezone: profile?.timezone ?? 'UTC',
      weekStartsOn: profile?.weekStartsOn ?? 1,
      face: profile?.screenFace ?? 'classic',
      control: {
        mode: link.mode ?? null,
        cycleSec: link.cycleSec ?? null,
        cycleModes: link.cycleModes ?? ['clock', 'day', 'week'],
        brightness: link.brightness ?? null,
        theme: link.theme ?? 'dark',
        hostSeenAt: host?.at ?? null,
        note: link.note ?? null,
        noteTone: link.noteTone ?? null,
        noteSince: link.noteSince ?? null,
        noteUntil: link.noteUntil ?? null,
        fullscreen: link.fullscreen ?? false,
        reloadAt: link.reloadAt ?? 0,
        at: link.controlAt ?? 0,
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

export const health = query({
  args: { token: v.string(), date: v.string() },
  returns: v.union(v.null(), getWhoop.returns),
  handler: async (ctx, { token, date }) => {
    const userId = await ownerOf(ctx, token);
    if (!userId) return null;
    if (!isDate(date)) fail('date must be YYYY-MM-DD');
    const from = new Date(Date.parse(`${date}T00:00:00Z`) - 29 * DAY_MS).toISOString().slice(0, 10);
    return await getWhoop.run(ctx, { userId, actor: 'user' }, { from, to: date });
  },
});

export const training = query({
  args: { token: v.string(), at: v.number() },
  returns: v.union(
    v.null(),
    v.object({
      program: getProgramWeek.returns,
      next: v.union(v.null(), getProgramDay.returns),
      muscles: muscleVolume.returns,
      weeks: trainingSummary.returns,
      records: recentPrs.returns,
    }),
  ),
  handler: async (ctx, { token, at }) => {
    const userId = await ownerOf(ctx, token);
    if (!userId) return null;
    const caller = { userId, actor: 'user' as const };
    const profile = await getProfile(ctx, userId);
    const bounds = weekBoundaries(at, profile?.timezone, profile?.weekStartsOn ?? 1);
    const program = await getProgramWeek.run(ctx, caller, { boundaries: bounds, now: at });
    const upcoming = program.days.find(
      (d) => d.planned && (d.status === 'today' || d.status === 'active' || d.status === 'upcoming'),
    );
    return {
      program,
      next: upcoming?.planned ? await getProgramDay.run(ctx, caller, { dayId: upcoming.planned._id }) : null,
      muscles: await muscleVolume.run(ctx, caller, { from: bounds[0], to: bounds[7] }),
      weeks: await trainingSummary.run(ctx, caller, { weekEnd: bounds[7], weeks: 8 }),
      records: await recentPrs.run(ctx, caller, { limit: 6 }),
    };
  },
});
