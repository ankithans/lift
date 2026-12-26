/**
 * Google Calendar mirror of the planner: one event per block (coloured by its
 * area), with workout blocks carrying the session's exercises, live state and
 * results. The sync (convex/calendarSync.ts) diffs `buildPlan` against what it
 * last wrote, so any change anywhere just requests a sync.
 */
import { v } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import { internal } from '../_generated/api';
import type { ActionCtx } from '../_generated/server';
import { googleConfig, SCOPES } from '../calendar/google';
import { requestCalendarSync } from '../calendar/trigger';
import { access } from '../lib/access';
import { defineAction, defineMutation, defineQuery } from '../lib/commands';
import { oauthState } from '../lib/crypto';
import { localDate } from '../lib/time';
import { exerciseLoader, fail, type Ctx } from '../lib/util';
import {
  addDays,
  doneDescription,
  fmtMinutes,
  hashText,
  liveDescription,
  localToEpoch,
  paceFromHistory,
  plannedDescription,
  topSet,
  trainingMinutes,
  type DoneExercise,
} from '../calendar/render';
import { DAY_END, hhmm } from '../planner/engine';
import type { Block } from '../planner/model';
import { loadAreas, resolveRange, trainingByDate, withTraining } from './planner';
import { loadDayDetail } from './programs';
import { getProfile } from './profile';
import { calendarStatus } from '../calendar/model';

const HOUR = 3600_000;
const appUrl = () => (process.env.SITE_URL ?? 'https://lift.ankithans.com').replace(/\/$/, '');

export async function getConnection(ctx: Ctx, userId: Id<'users'>) {
  return await ctx.db
    .query('calendarConnections')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .unique();
}

/** Recent completed sessions, newest first (for pace). */
async function recentSessions(ctx: Ctx, userId: Id<'users'>) {
  const rows = await ctx.db
    .query('workouts')
    .withIndex('by_userId_and_startedAt', (q) => q.eq('userId', userId))
    .order('desc')
    .take(30);
  return rows.filter((w) => w.status === 'completed' && w.stats);
}

export const RECOVERY_FRESH_MS = 30 * HOUR;

export async function scoredRecoveries(ctx: Ctx, userId: Id<'users'>, from: number) {
  const rows = await ctx.db
    .query('whoopRecords')
    .withIndex('by_userId_and_kind_and_startAt', (q) =>
      q.eq('userId', userId).eq('kind', 'recovery').gte('startAt', from),
    )
    .order('desc')
    .take(10);
  return rows.flatMap((r) =>
    r.scoreState === 'SCORED' && r.metrics.recovery !== undefined
      ? [{ startAt: r.startAt, recovery: r.metrics.recovery }]
      : [],
  );
}

/** Latest scored WHOOP recovery from the last day, if any. */
export async function latestRecovery(ctx: Ctx, userId: Id<'users'>, now: number): Promise<number | null> {
  return (await scoredRecoveries(ctx, userId, now - RECOVERY_FRESH_MS))[0]?.recovery ?? null;
}

export type PlanItem = {
  key: string;
  date: string;
  kind: 'planned' | 'live' | 'done';
  summary: string;
  description: string;
  startAt: number;
  endAt: number;
  reminderMin: number | null;
  colorId?: string;
  link: string;
};

async function doneExercises(ctx: Ctx, workout: Doc<'workouts'>) {
  const load = exerciseLoader(ctx);
  const rows = await ctx.db
    .query('workoutExercises')
    .withIndex('by_workoutId_and_order', (q) => q.eq('workoutId', workout._id))
    .take(80);
  const out: DoneExercise[] = [];
  for (const we of rows) {
    const e = await load(we.exerciseId);
    const sets = await ctx.db
      .query('sets')
      .withIndex('by_workoutExerciseId_and_order', (q) => q.eq('workoutExerciseId', we._id))
      .take(40);
    out.push({
      name: e?.name ?? 'Exercise',
      tracking: e?.tracking ?? 'weight_reps',
      sets: sets.filter((s) => s.done && s.kind !== 'warmup'),
    });
  }
  return out;
}

export async function planWindow(ctx: Ctx, userId: Id<'users'>, now: number) {
  const profile = await getProfile(ctx, userId);
  const timezone = profile?.timezone ?? 'UTC';
  const today = localDate(now, timezone);
  return { timezone, unit: profile?.unit ?? 'kg', today, from: addDays(today, -1), to: addDays(today, 7) };
}

export async function planBasis(ctx: Ctx, userId: Id<'users'>, at: number) {
  const { today, from, to, timezone, unit } = await planWindow(ctx, userId, at);
  const workouts = await ctx.db
    .query('workouts')
    .withIndex('by_userId_and_startedAt', (q) =>
      q.eq('userId', userId).gte('startedAt', localToEpoch(from, '00:00', timezone)),
    )
    .take(60);
  const done = workouts.filter((w) => w.status !== 'active');
  const live = workouts.filter((w) => w.status === 'active');
  const days = [today, timezone, unit, done.map((w) => [w._id, w.status, w.title, w.notes, w.finishedAt, w.stats])];
  const now = [await latestRecovery(ctx, userId, at), live.map((w) => [w._id, at])];
  return {
    today,
    from,
    to,
    timezone,
    current: [...new Set([today, ...live.map((w) => localDate(w.startedAt, timezone))])],
    basis: `${hashText(JSON.stringify(days))}.${hashText(JSON.stringify(now))}`,
  };
}

export function datesToPlan(
  c: Pick<Doc<'calendarConnections'>, 'planned' | 'edited'>,
  next: { basis: string; current: string[] },
) {
  const [days, now] = next.basis.split('.');
  const [wasDays, wasNow] = c.planned?.split('.') ?? [];
  if (days !== wasDays) return undefined;
  return [...new Set([...(c.edited ?? []), ...(now === wasNow ? [] : next.current)])];
}

/**
 * Desired events from yesterday to a week ahead. With `purge` (disconnecting)
 * nothing is desired, so the sync removes Lift's events from today on. With
 * `part`, only the days from the first to the last of them.
 */
export async function buildPlan(
  ctx: Ctx,
  userId: Id<'users'>,
  now: number,
  purge = false,
  part?: { dates: string[]; pace?: number | null },
) {
  const window = await planWindow(ctx, userId, now);
  const { timezone: tz, unit, today } = window;
  const asked = part?.dates.filter((d) => d >= window.from && d <= window.to).sort();
  const from = asked?.at(0) ?? window.from;
  const to = asked?.at(-1) ?? window.to;
  const existing = await ctx.db
    .query('calendarEvents')
    .withIndex('by_userId_and_date', (q) => {
      const upcoming = q.eq('userId', userId).gte('date', from);
      return asked ? upcoming.lte('date', to) : upcoming;
    })
    .take(400);
  const items: PlanItem[] = [];
  const nothing = { timezone: tz, today, from, to, items, pace: part?.pace };
  if (purge) return { ...nothing, existing, deleteFrom: today };
  if (asked && !asked.length) return { ...nothing, existing: [], deleteFrom: from };

  const days = await resolveRange(ctx, userId, from, to);
  const areas = new Map((await loadAreas(ctx, userId)).map((a) => [a._id as string, a]));
  const training = await trainingByDate(ctx, userId, from, to, tz);
  const details = new Map<string, Awaited<ReturnType<typeof loadDayDetail>>>();
  let known = part?.pace;
  const pace = async () =>
    known === undefined
      ? (known = paceFromHistory(
          (await recentSessions(ctx, userId)).map((w) => ({ durationSec: w.stats!.durationSec, sets: w.stats!.sets })),
        ))
      : known;
  const recovery = await latestRecovery(ctx, userId, now);

  const workoutItem = async (
    date: string,
    key: string,
    w: Doc<'workouts'>,
    block: Block | null,
    colorId?: string,
  ): Promise<PlanItem> => {
    if (w.status === 'completed') {
      const stats = w.stats ?? {
        durationSec: Math.round(((w.finishedAt ?? w.startedAt) - w.startedAt) / 1000),
        sets: 0,
        reps: 0,
        volumeKg: 0,
        prs: 0,
      };
      const link = `${appUrl()}/history/${w._id}`;
      return {
        key,
        date,
        kind: 'done',
        summary: `✅ ${w.title}${stats.prs ? ` · ${stats.prs} PR${stats.prs > 1 ? 's' : ''}` : ''}`,
        description: doneDescription({ ...stats, unit, exercises: await doneExercises(ctx, w), notes: w.notes, link }),
        startAt: w.startedAt,
        endAt: Math.max(w.finishedAt ?? w.startedAt + stats.durationSec * 1000, w.startedAt + 15 * 60_000),
        reminderMin: null,
        colorId: '10',
        link,
      };
    }
    const link = `${appUrl()}/workout`;
    const names = (await doneExercises(ctx, w)).map((e) => e.name);
    const minutes = block ? block.end - block.start : 60;
    return {
      key,
      date,
      kind: 'live',
      summary: `🏋️ ${w.title} · in progress`,
      description: liveDescription({
        title: w.title,
        startedLocal: new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(
          w.startedAt,
        ),
        exercises: names,
        link,
      }),
      startAt: w.startedAt,
      endAt: w.startedAt + minutes * 60_000,
      reminderMin: null,
      colorId,
      link,
    };
  };

  for (const day of days) {
    const t = training.get(day.date);
    const used = new Set<string>();
    const epochAt = (minute: number) =>
      minute >= DAY_END ? localToEpoch(addDays(day.date, 1), '00:00', tz) : localToEpoch(day.date, hhmm(minute), tz);
    for (const raw of day.blocks) {
      if (raw.status === 'skipped') continue;
      const area = areas.get(raw.areaId);
      const key = `${day.date}:${raw.key}`;
      const { block, workout } = withTraining(raw, t, tz, day.date);
      const startAt = epochAt(block.start);
      const endAt = epochAt(block.end);
      const link = `${appUrl()}/plan?date=${day.date}`;
      const reminderMin = block.status === 'planned' && block.remindMin !== undefined ? block.remindMin : null;

      if (block.kind === 'workout') {
        const w = workout?.workoutId ? t?.workouts.find((x) => x._id === workout.workoutId) : undefined;
        if (w) {
          used.add(w._id);
          items.push(await workoutItem(day.date, key, w, raw, area?.colorId));
          continue;
        }
        // Rest day in the program: no gym event, the time stays free.
        if (workout?.rest) continue;
        const programDay = t?.day && t.day.kind === 'workout' ? t.day : null;
        if (programDay) {
          const detail = details.get(programDay._id) ?? (await loadDayDetail(ctx, programDay));
          details.set(programDay._id, detail);
          const slots = detail.exercises.map((s) => ({
            name: s.exercise.name,
            sets: s.sets,
            repLow: s.repLow,
            repHigh: s.repHigh,
            restSec: s.restSec,
            targetRir: s.targetRir,
            notes: s.notes,
            group: s.group,
            tracking: s.exercise.tracking,
            last: s.last ? topSet(s.last.sets) : null,
          }));
          const sets = slots.reduce((n, s) => n + s.sets, 0);
          const need = trainingMinutes(sets || 15, detail.estimatedMinutes, await pace());
          const blockMin = block.end - block.start;
          const dayLink = `${appUrl()}/day/${programDay._id}`;
          items.push({
            key,
            date: day.date,
            kind: 'planned',
            summary: `🏋️ ${programDay.title}`,
            description: plannedDescription({
              title: programDay.title,
              slots,
              trainingMin: Math.min(need, blockMin),
              bufferMin: Math.max(0, blockMin - need),
              paceSec: await pace(),
              unit,
              notes: [programDay.notes, raw.intent].filter(Boolean).join('\n') || undefined,
              recovery: day.date === today ? recovery : null,
              link: dayLink,
              extra:
                need > blockMin
                  ? [`Your usual pace needs about ${fmtMinutes(need)}; this block is ${fmtMinutes(blockMin)}.`]
                  : [],
            }),
            startAt,
            endAt,
            reminderMin,
            colorId: area?.colorId,
            link: dayLink,
          });
          continue;
        }
      }

      const lines: string[] = [];
      if (block.intent) lines.push(`→ ${block.intent}`);
      for (const todo of block.todos ?? []) lines.push(`${todo.done ? '☑' : '☐'} ${todo.text}`);
      if (lines.length) lines.push('');
      lines.push(
        `${area?.name ?? 'Plan'} · ${hhmm(block.start)}–${hhmm(block.end)}${day.mode === 'minimum' ? ' · minimum day' : ''}`,
      );
      lines.push(`Open in Lift: ${link}`, 'Managed by Lift: change it in the app and this event follows.');
      items.push({
        key,
        date: day.date,
        kind: block.status === 'done' ? 'done' : 'planned',
        summary: block.status === 'done' ? `✓ ${block.title}` : block.title,
        description: lines.join('\n'),
        startAt,
        endAt,
        reminderMin,
        colorId: area?.colorId,
        link,
      });
    }
    // Workouts nobody planned a block for ("Train anyway"): still on the calendar.
    for (const w of t?.workouts ?? [])
      if (!used.has(w._id)) items.push(await workoutItem(day.date, `${day.date}:w:${w._id}`, w, null, '10'));
  }
  return { timezone: tz, today, from, to, items, existing, deleteFrom: from, pace: known };
}

export const getCalendarSync = defineQuery(access('calendar', 'read'), {
  name: 'get_calendar_sync',
  description:
    'Google Calendar sync status: connected or not, the Google account, last sync and any error. The planner and workouts are mirrored to the primary calendar, one event per block, coloured by area.',
  args: {},
  returns: v.object({
    connected: v.boolean(),
    status: v.union(calendarStatus, v.null()),
    email: v.union(v.null(), v.string()),
    lastSyncedAt: v.union(v.null(), v.number()),
    syncing: v.boolean(),
    error: v.union(v.null(), v.string()),
  }),
  run: async (ctx, { userId }) => {
    const c = await getConnection(ctx, userId);
    return {
      connected: Boolean(c && c.status !== 'disconnecting'),
      status: c?.status ?? null,
      email: c?.email ?? null,
      lastSyncedAt: c?.lastSyncedAt ?? null,
      syncing: Boolean(c && (c.queuedAt || c.lease)),
      error: c?.error ?? null,
    };
  },
});

export const syncCalendar = defineMutation(access('calendar', 'write'), {
  name: 'sync_calendar',
  description: 'Bring Google Calendar up to date now (Lift also syncs on every change and every hour).',
  args: {},
  returns: v.null(),
  run: async (ctx, { userId }) => {
    const c = await getConnection(ctx, userId);
    if (!c) fail('Google Calendar is not connected. The user can connect it in Lift → Settings.');
    if (c.status === 'reconnect') fail('Google Calendar access expired. Reconnect it in Settings.');
    // A queued sync that never started (e.g. crashed) shouldn't block a manual one.
    if (c.queuedAt && !(c.lease && (c.leaseUntil ?? 0) > Date.now()))
      await ctx.db.patch(c._id, { queuedAt: undefined });
    await requestCalendarSync(ctx, userId, 0);
    return null;
  },
  irreversible: 'A sync only brings Google Calendar up to date, so there is nothing to undo.',
  summarize: () => 'synced Google Calendar',
});

export const disconnectCalendar = defineMutation(access('calendar', 'write'), {
  name: 'disconnect_google_calendar',
  description:
    'Stop syncing to Google Calendar: removes upcoming Lift events from the calendar, then forgets the Google connection. Past events stay. Confirm with the user first.',
  args: {},
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }) => {
    const c = await getConnection(ctx, userId);
    if (!c) return null;
    await ctx.db.patch(c._id, { status: 'disconnecting', queuedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.calendarSync.run, { userId });
    return null;
  },
  irreversible: 'Connect Google Calendar again from Settings.',
  summarize: () => 'disconnected Google Calendar',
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
  if (app.origin !== target.origin) fail('That return address is not part of Lift.');
  const { state, stateHash } = await oauthState();
  const email: string | null = await ctx.runMutation(internal.calendar.saveState, {
    userId,
    stateHash,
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

export const connectCalendar = defineAction(access('calendar', 'write'), {
  name: 'connect_google_calendar',
  description:
    "Link (or re-link) the user's Google Calendar so the planner's blocks are mirrored there. Returns a URL the USER must open in their browser to approve access. `timezone` is an IANA zone (the device's); `returnTo` is the Lift page to come back to (default Settings).",
  args: { timezone: v.optional(v.string()), returnTo: v.optional(v.string()) },
  returns: v.object({ url: v.string(), note: v.string() }),
  run: async (ctx, { userId }, args) => ({
    url: await calendarConnectUrl(ctx, userId, {
      returnTo: args.returnTo ?? `${appUrl()}/settings`,
      timezone: args.timezone,
    }),
    note: 'Open this link to approve Google Calendar access.',
  }),
  summarize: () => 'made a link to connect Google Calendar',
});
