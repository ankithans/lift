import { v } from 'convex/values';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import { env, type ActionCtx, type MutationCtx, type QueryCtx } from '../_generated/server';
import { addDays } from '../calendar/render';
import { access } from '../lib/access';
import { defineAction, defineMutation, defineQuery } from '../lib/commands';
import { isDate, localDate, tzOffsetMs } from '../lib/time';
import { fail } from '../lib/util';
import { oauthState } from '../lib/crypto';
import {
  activity,
  dateKey,
  matchingWorkout,
  weekResult,
  type WhoopDay,
  type WhoopWeek,
  scoreState,
} from '../whoop/model';
import { getProfile } from './profile';

function localHourOf(at: number, timezone: string): number {
  const raw = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', hourCycle: 'h23' }).format(at),
  );
  return Number.isFinite(raw) ? raw % 24 : 0;
}

export function whoopCycleDateKey(
  r: Pick<Doc<'whoopRecords'>, 'kind' | 'externalId' | 'cycleId' | 'sleepId' | 'startAt' | 'endAt' | 'nap' | 'metrics'>,
  cycles: ReadonlyMap<string, Pick<Doc<'whoopRecords'>, 'startAt'>>,
  primarySleeps: ReadonlyMap<string, Pick<Doc<'whoopRecords'>, 'startAt' | 'endAt' | 'metrics'>>,
  sleepById: ReadonlyMap<string, Pick<Doc<'whoopRecords'>, 'startAt' | 'endAt' | 'metrics'>>,
  timezone: string,
): string {
  if (r.kind === 'workout') return dateKey(r.startAt, timezone);
  const cid = r.cycleId ?? (r.kind === 'cycle' ? r.externalId : undefined);
  const sleep =
    (r.kind === 'sleep' && !r.nap ? r : undefined) ??
    (cid ? primarySleeps.get(cid) : undefined) ??
    (r.sleepId ? sleepById.get(r.sleepId) : undefined);
  if (sleep?.endAt !== undefined) return dateKey(sleep.endAt, timezone);
  if (sleep && sleep.metrics.sleepMs !== undefined) return dateKey(sleep.startAt + sleep.metrics.sleepMs, timezone);
  const baseAt = (cid ? cycles.get(cid)?.startAt : undefined) ?? r.startAt;
  const baseDate = dateKey(baseAt, timezone);
  return localHourOf(baseAt, timezone) >= 18 ? addDays(baseDate, 1) : baseDate;
}

export const WHOOP_SCOPES =
  'offline read:recovery read:cycles read:sleep read:workout read:profile read:body_measurement';
const DAY_MS = 86400000;

async function liveConnection(ctx: QueryCtx | MutationCtx, userId: Id<'users'>) {
  const c = await ctx.db
    .query('whoopConnections')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .unique();
  return c && c.status !== 'disconnecting' ? c : null;
}

/**
 * WHOOP days between `start` and `end` (epoch ms), grouped by local date in
 * `timezone`: each day's recovery, sleep and strain plus its activities
 * (`linked` = matched to a Lift workout). Also returns an 8-day lead-in `trend`.
 */
export async function loadWhoopDays(
  ctx: QueryCtx,
  userId: Id<'users'>,
  { start, end, timezone, todayAt }: { start: number; end: number; timezone: string; todayAt?: number },
): Promise<WhoopWeek> {
  dateKey(start, timezone); // Validate IANA timezone.
  const c = await liveConnection(ctx, userId);
  if (!c) return { status: 'disconnected' as const, days: [], trend: [] };
  const from = start - 8 * DAY_MS;
  const records = await ctx.db
    .query('whoopRecords')
    .withIndex('by_userId_and_startAt', (q) =>
      q
        .eq('userId', userId)
        .gte('startAt', from - DAY_MS)
        .lt('startAt', end),
    )
    .take(2000);
  if (todayAt !== undefined && !Number.isFinite(todayAt)) fail('todayAt must be a time in milliseconds.');
  if (todayAt !== undefined && (todayAt < from || todayAt >= end)) {
    records.push(
      ...(await ctx.db
        .query('whoopRecords')
        .withIndex('by_userId_and_startAt', (q) =>
          q
            .eq('userId', userId)
            .gte('startAt', todayAt - 2 * DAY_MS)
            .lt('startAt', todayAt + 2 * DAY_MS),
        )
        .take(300)),
    );
  }
  const workouts = await ctx.db
    .query('workouts')
    .withIndex('by_userId_and_startedAt', (q) =>
      q
        .eq('userId', userId)
        .gte('startedAt', from - DAY_MS)
        .lt('startedAt', end),
    )
    .take(500);
  // Today's extra range can overlap the browsed week. Process each record once,
  // in cycle order, so activity counts and same-date cycle overwrites stay stable.
  // A cycle and its recovery/sleep share a start time; the cycle must come first,
  // or its reset (below) wipes the recovery and sleep merged before it.
  const ordered = [...new Map(records.map((r) => [r._id, r])).values()].sort(
    (a, b) =>
      a.startAt - b.startAt ||
      Number(b.kind === 'cycle') - Number(a.kind === 'cycle') ||
      a._creationTime - b._creationTime,
  );
  const cycles = new Map(ordered.filter((r) => r.kind === 'cycle').map((r) => [r.externalId, r]));
  const primarySleeps = new Map<string, Doc<'whoopRecords'>>();
  const sleepById = new Map<string, Doc<'whoopRecords'>>();
  for (const r of ordered) {
    if (r.kind !== 'sleep' || r.nap) continue;
    sleepById.set(r.externalId, r);
    if (r.sleepId) sleepById.set(r.sleepId, r);
    if (!r.cycleId) continue;
    const prev = primarySleeps.get(r.cycleId);
    if (!prev || (r.endAt ?? 0) >= (prev.endAt ?? 0)) primarySleeps.set(r.cycleId, r);
  }
  const groups = new Map<string, WhoopDay>();
  for (const r of ordered) {
    const key = whoopCycleDateKey(r, cycles, primarySleeps, sleepById, timezone);
    const d = groups.get(key) ?? { date: key, metrics: {}, activities: [], linked: [] };
    if (r.kind === 'cycle') {
      d.metrics = { ...r.metrics };
      delete d.recoveryState;
      delete d.sleepState;
      delete d.sleep;
    }
    if (r.kind === 'recovery') {
      Object.assign(d.metrics, r.metrics);
      d.recoveryState = r.scoreState;
    }
    if (r.kind === 'sleep' && !r.nap) {
      Object.assign(d.metrics, r.metrics);
      d.sleepState = r.scoreState;
      d.sleep = { startAt: r.startAt, ...(r.endAt !== undefined ? { endAt: r.endAt } : {}) };
    }
    if (r.kind === 'workout') {
      const { _id, _creationTime, userId: _userId, ...record } = r;
      const liftWorkoutId = matchingWorkout(r, workouts) as Id<'workouts'> | undefined;
      (liftWorkoutId ? d.linked : d.activities).push({ ...record, ...(liftWorkoutId ? { liftWorkoutId } : {}) });
    }
    groups.set(key, d);
  }
  const trend = [...groups.values()]
    .filter((d) => d.date >= dateKey(from, timezone) && d.date <= dateKey(end - 1, timezone))
    .sort((a, b) => a.date.localeCompare(b.date));
  const first = dateKey(start, timezone);
  const last = dateKey(end - 1, timezone);
  return {
    status: c.status,
    lastSyncedAt: c.lastSyncedAt,
    backfilledAt: c.backfilledAt,
    error: c.error,
    days: trend.filter((d) => d.date >= first && d.date <= last),
    trend,
    today: todayAt !== undefined ? groups.get(dateKey(todayAt, timezone)) : undefined,
  };
}

/** WHOOP activities that match one Lift workout. */
export async function whoopForWorkout(ctx: QueryCtx, userId: Id<'users'>, workoutId: Id<'workouts'>) {
  const w = await ctx.db.get(workoutId);
  if (!w || w.userId !== userId) return [];
  if (!(await liveConnection(ctx, userId))) return [];
  const records = await ctx.db
    .query('whoopRecords')
    .withIndex('by_userId_and_startAt', (q) =>
      q
        .eq('userId', userId)
        .gte('startAt', w.startedAt - DAY_MS)
        .lt('startAt', w.finishedAt ?? w.startedAt + DAY_MS),
    )
    .take(300);
  return records
    .filter((r) => matchingWorkout(r, [w]) === workoutId)
    .map(({ _id, _creationTime, userId: _userId, ...r }) => ({ ...r, liftWorkoutId: workoutId }));
}

/** Start a WHOOP OAuth flow; returns the URL to open. Only the configured app can receive the result. */
export async function whoopConnectUrl(ctx: ActionCtx, userId: Id<'users'>, returnTo: string) {
  if (!env.WHOOP_CLIENT_ID || !env.WHOOP_CLIENT_SECRET) fail('WHOOP connection is not configured yet.');
  const target = new URL(returnTo);
  const app = new URL(env.WHOOP_APP_URL ?? 'http://localhost:3027');
  if (target.origin !== app.origin) fail('This app address is not registered for WHOOP.');
  const { state, stateHash } = await oauthState();
  await ctx.runMutation(internal.whoopStore.saveState, { userId, stateHash, returnTo: `${app.origin}/` });
  const url = new URL('https://api.prod.whoop.com/oauth/oauth2/auth');
  url.search = new URLSearchParams({
    client_id: env.WHOOP_CLIENT_ID,
    response_type: 'code',
    scope: WHOOP_SCOPES,
    state,
    redirect_uri: env.WHOOP_REDIRECT_URI ?? `${env.CONVEX_SITE_URL}/whoop/callback`,
  }).toString();
  return url.toString();
}

/** Disconnect WHOOP: workers stop now; token revocation and data erasure run in the background. */
export async function disconnectWhoop(ctx: MutationCtx, userId: Id<'users'>) {
  const c = await ctx.db
    .query('whoopConnections')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .unique();
  if (c) {
    await ctx.db.patch(c._id, { status: 'disconnecting', lease: undefined, job: undefined });
    await ctx.scheduler.runAfter(0, internal.whoopSync.revoke, { connectionId: c._id });
  }
  for (const state of await ctx.db
    .query('whoopStates')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .take(100)) {
    await ctx.db.delete(state._id);
  }
}

// ---------------------------------------------------------------------------
// Agent-facing view: one compact row per day, in plain units.

const round = (n: number | undefined, digits = 0) => (n === undefined ? null : Number(n.toFixed(digits)));
const hours = (ms: number | undefined) => (ms === undefined ? null : Number((ms / 3600000).toFixed(1)));

function activityView(a: WhoopDay['activities'][number], timezone: string) {
  return {
    sport: a.sport ?? 'activity',
    start: new Date(a.startAt + tzOffsetMs(a.startAt, timezone)).toISOString().slice(0, 16).replace('T', ' '),
    minutes: a.endAt ? Math.round((a.endAt - a.startAt) / 60000) : null,
    strain: round(a.metrics.strain, 1),
    avgHr: round(a.metrics.avgHr),
    maxHr: round(a.metrics.maxHr),
    kilojoule: round(a.metrics.kilojoule),
    /** Heart-rate zone durations in minutes, zone 0 → 5. */
    zonesMin: a.metrics.zones?.map((ms) => Math.round(ms / 60000)) ?? null,
    scoreState: a.scoreState,
    liftWorkoutId: a.liftWorkoutId ?? null,
  };
}

const clockAt = (at: number, timezone: string) => new Date(at + tzOffsetMs(at, timezone)).toISOString().slice(11, 16);

function dayView(d: WhoopDay, timezone: string) {
  const m = d.metrics;
  return {
    date: d.date,
    recovery: round(m.recovery),
    hrvMs: round(m.hrv, 1),
    restingHr: round(m.rhr),
    spo2: round(m.spo2, 1),
    skinTempC: round(m.skinTemp, 1),
    calibrating: m.calibrating ?? false,
    recoveryState: d.recoveryState ?? null,
    strain: round(m.strain, 1),
    kilojoule: round(m.kilojoule),
    sleepPerformance: round(m.sleepPerformance),
    sleepHours: hours(m.sleepMs),
    sleepStagesHours:
      m.sleepMs === undefined
        ? null
        : { light: hours(m.lightMs), deep: hours(m.deepMs), rem: hours(m.remMs), awake: hours(m.awakeMs) },
    respiratoryRate: round(m.respiratoryRate, 1),
    sleepState: d.sleepState ?? null,
    bedtime: d.sleep ? clockAt(d.sleep.startAt, timezone) : null,
    wakeTime: d.sleep?.endAt ? clockAt(d.sleep.endAt, timezone) : null,
    activities: [...d.linked, ...d.activities]
      .sort((a, b) => a.startAt - b.startAt)
      .map((a) => activityView(a, timezone)),
  };
}

/** Local midnight (epoch ms) of a YYYY-MM-DD date in `timezone`. */
function midnight(date: string, timezone: string | undefined) {
  const utc = Date.parse(`${date}T00:00:00Z`);
  return utc - tzOffsetMs(utc, timezone);
}

export const getWhoop = defineQuery(access('health', 'read'), {
  name: 'get_whoop',
  description:
    "WHOOP data synced into Lift, one row per local wake-up date (a cycle and recovery are attributed to the wake-up date in the person's time zone, so sleeping before midnight still lands on the morning you wake up): recovery %, HRV (ms), resting HR, SpO2, skin temp, day strain, sleep (performance %, hours, stages, bedtime and wakeTime as local HH:MM), and the day's activities (sport, start, minutes, strain, HR, zones; liftWorkoutId when it matches a logged Lift workout). `from`/`to` are local dates YYYY-MM-DD (inclusive, at most 31 days); default is the last 7 days. Use it to judge readiness before planning or adjusting a workout. `status` is 'disconnected' when WHOOP isn't linked.",
  args: { from: v.optional(v.string()), to: v.optional(v.string()) },
  returns: v.object({
    status: v.union(
      v.literal('connected'),
      v.literal('syncing'),
      v.literal('reconnect'),
      v.literal('error'),
      v.literal('disconnecting'),
      v.literal('disconnected'),
    ),
    timezone: v.string(),
    lastSyncedAt: v.union(v.null(), v.number()),
    error: v.union(v.null(), v.string()),
    days: v.array(
      v.object({
        date: v.string(),
        recovery: v.union(v.null(), v.number()),
        hrvMs: v.union(v.null(), v.number()),
        restingHr: v.union(v.null(), v.number()),
        spo2: v.union(v.null(), v.number()),
        skinTempC: v.union(v.null(), v.number()),
        calibrating: v.boolean(),
        recoveryState: v.union(scoreState, v.null()),
        strain: v.union(v.null(), v.number()),
        kilojoule: v.union(v.null(), v.number()),
        sleepPerformance: v.union(v.null(), v.number()),
        sleepHours: v.union(v.null(), v.number()),
        sleepStagesHours: v.union(
          v.null(),
          v.object({
            light: v.union(v.null(), v.number()),
            deep: v.union(v.null(), v.number()),
            rem: v.union(v.null(), v.number()),
            awake: v.union(v.null(), v.number()),
          }),
        ),
        respiratoryRate: v.union(v.null(), v.number()),
        sleepState: v.union(scoreState, v.null()),
        bedtime: v.union(v.null(), v.string()),
        wakeTime: v.union(v.null(), v.string()),
        activities: v.array(
          v.object({
            sport: v.string(),
            start: v.string(),
            minutes: v.union(v.null(), v.number()),
            strain: v.union(v.null(), v.number()),
            avgHr: v.union(v.null(), v.number()),
            maxHr: v.union(v.null(), v.number()),
            kilojoule: v.union(v.null(), v.number()),
            zonesMin: v.union(v.null(), v.array(v.number())),
            scoreState,
            liftWorkoutId: v.union(v.null(), v.id('workouts')),
          }),
        ),
      }),
    ),
  }),
  run: async (ctx, { userId }, args) => {
    const profile = await getProfile(ctx, userId);
    const timezone = profile?.timezone ?? 'Asia/Kolkata';
    const to = args.to ?? localDate(Date.now(), timezone);
    const from = args.from ?? new Date(Date.parse(`${to}T00:00:00Z`) - 6 * DAY_MS).toISOString().slice(0, 10);
    if (!isDate(from) || !isDate(to)) fail('from and to must be YYYY-MM-DD');
    if (from > to) fail('from must be on or before to');
    const start = midnight(from, timezone);
    const end = midnight(new Date(Date.parse(`${to}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10), timezone);
    if (end - start > 31 * DAY_MS) fail('Ask for at most 31 days at a time');
    const result = await loadWhoopDays(ctx, userId, { start, end, timezone });
    return {
      status: result.status,
      timezone,
      lastSyncedAt: result.lastSyncedAt ?? null,
      error: result.error ?? null,
      days: result.days.map((d) => dayView(d, timezone)),
    };
  },
});

export const getWhoopWeek = defineQuery(access('health', 'none'), {
  name: 'get_whoop_week',
  description:
    "WHOOP readings for one week as the app charts them: each local day's raw metrics and activities, an 8-day trend, and today's. `start`/`end` are epoch ms, at most 8 days apart.",
  args: { start: v.number(), end: v.number(), timezone: v.string(), todayAt: v.optional(v.number()) },
  returns: weekResult,
  run: async (ctx, { userId }, { start, end, timezone, todayAt }) => {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 8 * DAY_MS)
      fail('Choose one week.');
    return await loadWhoopDays(ctx, userId, { start, end, timezone, todayAt });
  },
});

export const getWhoopWorkoutRecords = defineQuery(access('health', 'none'), {
  name: 'get_whoop_workout_records',
  description: 'The raw WHOOP activities matched to one Lift workout, as the app shows them.',
  args: { workoutId: v.id('workouts') },
  returns: v.array(activity),
  run: async (ctx, { userId }, { workoutId }) => await whoopForWorkout(ctx, userId, workoutId),
});

export const getWhoopForWorkout = defineQuery(access('health', 'read'), {
  name: 'get_whoop_for_workout',
  description:
    'The WHOOP activity recorded during a Lift workout (strain, heart rate, zones, calories), if WHOOP tracked it.',
  args: { workoutId: v.id('workouts') },
  returns: v.array(
    v.object({
      sport: v.string(),
      start: v.string(),
      minutes: v.union(v.null(), v.number()),
      strain: v.union(v.null(), v.number()),
      avgHr: v.union(v.null(), v.number()),
      maxHr: v.union(v.null(), v.number()),
      kilojoule: v.union(v.null(), v.number()),
      zonesMin: v.union(v.null(), v.array(v.number())),
      scoreState,
      liftWorkoutId: v.union(v.null(), v.id('workouts')),
    }),
  ),
  run: async (ctx, { userId }, { workoutId }) => {
    const profile = await getProfile(ctx, userId);
    return (await whoopForWorkout(ctx, userId, workoutId)).map((a) => activityView(a, profile?.timezone ?? 'UTC'));
  },
});

export const syncWhoop = defineMutation(access('health', 'write'), {
  name: 'sync_whoop',
  description:
    'Ask WHOOP for the latest data now (normally it syncs on its own). Data arrives within a minute; call get_whoop again after.',
  args: {},
  returns: v.null(),
  run: async (ctx, { userId }) => {
    const c = await liveConnection(ctx, userId);
    if (!c) fail('WHOOP is not connected. Use connect_whoop to link it.');
    await ctx.runMutation(internal.whoopStore.enqueue, { userId });
    return null;
  },
  irreversible: 'A sync only fetches from WHOOP, so there is nothing to undo.',
  summarize: () => 'asked WHOOP for new data',
});

export const connectWhoop = defineAction(access('health', 'write'), {
  name: 'connect_whoop',
  description:
    "Link (or re-link) the user's WHOOP account. Returns a URL the USER must open in their browser to approve access; it expires in 10 minutes. Nothing is linked until they approve.",
  args: {},
  returns: v.object({ url: v.string(), note: v.string() }),
  run: async (ctx, { userId }) => {
    const app = env.WHOOP_APP_URL;
    if (!app) fail('WHOOP connection is not configured yet.');
    return { url: await whoopConnectUrl(ctx, userId, app), note: 'Open this link to approve WHOOP access.' };
  },
  summarize: () => 'made a link to connect WHOOP',
});

export const disconnectWhoopTool = defineMutation(access('health', 'write'), {
  name: 'disconnect_whoop',
  description:
    'Unlink WHOOP and erase the WHOOP data synced into Lift. Reconnecting later with connect_whoop re-downloads recent history.',
  args: {},
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }) => {
    await disconnectWhoop(ctx, userId);
    return null;
  },
  irreversible: 'Connect WHOOP again from Settings.',
  summarize: () => 'disconnected WHOOP',
});
