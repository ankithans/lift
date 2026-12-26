/**
 * The Google Calendar sync loop.
 *
 * `run` holds a short lease per user, asks `buildPlan` for the desired events
 * (one per planner block, yesterday to a week ahead) and writes only what
 * changed. Event ids are derived from user + block key, so a retried or racing
 * insert can never duplicate an event: Google answers 409 and Lift updates the
 * existing one instead. Other events on the calendar are saved for the planner
 * to draw as grey "busy" blocks.
 */
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalAction, internalMutation, internalQuery, type ActionCtx } from './_generated/server';
import { eventKind } from './calendar/model';
import { API, describeError, GoogleError, googleFetch, refreshAccess } from './calendar/google';
import { epochToLocal, hashText, localToEpoch, addDays } from './calendar/render';
import { requestCalendarSync } from './calendar/trigger';
import { buildPlan, datesToPlan, getConnection, planBasis } from './core/calendar';
import { backgroundSyncOff } from './lib/background';
import { sha256Hex } from './lib/crypto';
import { openTokens, sealTokens } from './lib/vault';

const MIN = 60_000;
/** Google writes per run; the rest follows in the next run (first sync can be ~80 events). */
const MAX_WRITES = 45;
const userArg = { userId: v.id('users') };

const write = v.object({
  key: v.string(),
  date: v.string(),
  removed: v.boolean(),
  eventId: v.optional(v.string()),
  hash: v.optional(v.string()),
  kind: v.optional(eventKind),
  summary: v.optional(v.string()),
  startAt: v.optional(v.number()),
  endAt: v.optional(v.number()),
});
type Write = typeof write.type;
const busyRow = v.object({ date: v.string(), title: v.string(), startAt: v.number(), endAt: v.number() });
type Busy = typeof busyRow.type;

type Claim = {
  connection: Doc<'calendarConnections'>;
  basis: string;
  current: string[];
  from: string;
  today: string;
  to: string;
  timezone: string;
};

export const run = internalAction({
  args: userArg,
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    const lease = crypto.randomUUID();
    const claimed: Claim | null = await ctx.runMutation(internal.calendarSync.claim, { userId, lease });
    if (!claimed) return null;
    const { connection: c, basis, today, to, timezone } = claimed;
    let pace = c.pace;
    const purge = c.status === 'disconnecting';
    let error: string | undefined;
    let reconnect = false;
    let retry = false;
    let more = false;
    const writes: Write[] = [];
    let busy: { from: string; to: string; rows: Busy[] } | null = null;
    try {
      const token = await accessToken(ctx, c, lease);
      if (!purge) busy = { from: today, to, rows: await busyBetween(token, timezone, today, to) };
      const dates = purge ? undefined : datesToPlan(c, claimed);
      if (!dates || dates.length) {
        const part = dates && { dates, pace };
        const plan = await ctx.runQuery(internal.calendarSync.plan, { userId, now: Date.now(), purge, part });
        if (!dates) pace = plan.pace;
        more = await apply(token, userId, plan, writes);
      }
    } catch (e) {
      error = describeError(e);
      reconnect = e instanceof GoogleError && (e.status === 401 || e.reason === 'invalid_grant');
      retry = !reconnect && (!(e instanceof GoogleError) || e.status === 429 || e.status >= 500);
    }
    const busyAs = busy ? hashText(JSON.stringify(busy)) : c.busyAs;
    if (writes.length || busyAs !== c.busyAs)
      await ctx.runMutation(internal.calendarSync.record, {
        userId,
        lease,
        writes,
        busy: busy && busyAs && busyAs !== c.busyAs ? { ...busy, as: busyAs } : undefined,
      });
    await ctx.runMutation(internal.calendarSync.release, {
      userId,
      lease,
      error,
      reconnect,
      retry,
      more,
      basis,
      pace,
    });
    return null;
  },
});

async function accessToken(ctx: ActionCtx, c: Doc<'calendarConnections'>, lease: string) {
  if (c.expiresAt > Date.now() + MIN) return c.accessToken;
  const t = await refreshAccess(c.refreshToken);
  await ctx.runMutation(internal.calendarSync.storeAccess, {
    userId: c.userId,
    lease,
    accessToken: t.accessToken,
    expiresAt: t.expiresAt,
  });
  return t.accessToken;
}

type Plan = Awaited<ReturnType<typeof buildPlan>>;

/** Other timed events on the primary calendar that make you busy. */
async function busyBetween(token: string, tz: string, from: string, to: string): Promise<Busy[]> {
  const q = new URLSearchParams({
    timeMin: new Date(localToEpoch(from, '00:00', tz)).toISOString(),
    timeMax: new Date(localToEpoch(addDays(to, 1), '00:00', tz)).toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '250',
    fields:
      'items(id,summary,start,end,transparency,status,eventType,attendees(self,responseStatus),extendedProperties/private/lift)',
  });
  const r = (await googleFetch(`${API}/calendars/primary/events?${q}`, {
    headers: { Authorization: `Bearer ${token}` },
  })) as {
    items?: {
      id?: string;
      summary?: string;
      status?: string;
      transparency?: string;
      eventType?: string;
      start?: { dateTime?: string };
      end?: { dateTime?: string };
      attendees?: { self?: boolean; responseStatus?: string }[];
      extendedProperties?: { private?: { lift?: string } };
    }[];
  };
  const out: Busy[] = [];
  for (const e of r.items ?? []) {
    if (!e.start?.dateTime || !e.end?.dateTime) continue; // all-day events don't block time
    if (e.status === 'cancelled' || e.transparency === 'transparent' || e.eventType === 'workingLocation') continue;
    if (e.id?.startsWith('lift') || e.extendedProperties?.private?.lift) continue;
    if (e.attendees?.some((a) => a.self && a.responseStatus === 'declined')) continue;
    const startAt = Date.parse(e.start.dateTime);
    out.push({
      date: epochToLocal(startAt, tz).date,
      title: (e.summary?.trim() || 'Busy').slice(0, 120),
      startAt,
      endAt: Date.parse(e.end.dateTime),
    });
  }
  return out.slice(0, 200);
}

/** Write the differences to Google. Returns true when the write budget ran out (more to do). */
async function apply(token: string, userId: Id<'users'>, plan: Plan, writes: Write[]) {
  const tz = plan.timezone;
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const existing = new Map(plan.existing.map((e) => [e.key, e]));
  const desired = new Set(plan.items.map((i) => i.key));
  let budget = MAX_WRITES;

  // Gone from the plan (skipped, day off, moved off the window…): remove from Google.
  for (const e of plan.existing) {
    if (desired.has(e.key) || e.date < plan.deleteFrom) continue;
    if (budget-- <= 0) return true;
    try {
      await googleFetch(`${API}/calendars/primary/events/${e.eventId}`, { method: 'DELETE', headers: auth });
    } catch (err) {
      if (!(err instanceof GoogleError) || (err.status !== 404 && err.status !== 410)) throw err;
    }
    writes.push({ key: e.key, date: e.date, removed: true });
  }

  for (const item of plan.items) {
    const body = {
      summary: item.summary,
      description: item.description,
      ...(item.colorId ? { colorId: item.colorId } : {}),
      start: { dateTime: new Date(item.startAt).toISOString(), timeZone: tz },
      end: { dateTime: new Date(item.endAt).toISOString(), timeZone: tz },
      status: 'confirmed',
      transparency: 'opaque',
      reminders: {
        useDefault: false,
        overrides: item.reminderMin === null ? [] : [{ method: 'popup', minutes: item.reminderMin }],
      },
      source: { title: 'Lift', url: item.link },
      extendedProperties: { private: { lift: '1', liftKey: item.key } },
    };
    const hash = hashText(JSON.stringify(body));
    const prev = existing.get(item.key);
    if (prev && prev.hash === hash) continue;
    if (budget-- <= 0) return true;
    const eventId = prev?.eventId ?? `lift${(await sha256Hex(`${userId}:${item.key}`)).slice(0, 28)}`;
    const put = () =>
      googleFetch(`${API}/calendars/primary/events/${eventId}`, {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify(body),
      });
    const insert = () =>
      googleFetch(`${API}/calendars/primary/events`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ id: eventId, ...body }),
      });
    try {
      await (prev ? put() : insert());
    } catch (e) {
      if (!(e instanceof GoogleError)) throw e;
      if (prev && (e.status === 404 || e.status === 410)) await insert();
      else if (!prev && e.status === 409)
        await put(); // already there (or deleted in Google): take it over
      else throw e;
    }
    writes.push({
      key: item.key,
      date: item.date,
      removed: false,
      eventId,
      hash,
      kind: item.kind,
      summary: item.summary,
      startAt: item.startAt,
      endAt: item.endAt,
    });
  }
  return false;
}

// ---------------------------------------------------------------------------
// Bookkeeping (mutations / queries the action calls)

export const plan = internalQuery({
  args: {
    ...userArg,
    now: v.number(),
    purge: v.boolean(),
    part: v.optional(v.object({ dates: v.array(v.string()), pace: v.optional(v.union(v.number(), v.null())) })),
  },
  handler: async (ctx, { userId, now, purge, part }) => await buildPlan(ctx, userId, now, purge, part),
});

export const claim = internalMutation({
  args: { ...userArg, lease: v.string() },
  handler: async (ctx, { userId, lease }): Promise<Claim | null> => {
    const c = await getConnection(ctx, userId);
    if (!c) return null;
    if (c.status === 'reconnect') {
      await ctx.db.patch(c._id, { queuedAt: undefined });
      return null;
    }
    const now = Date.now();
    if (c.lease && (c.leaseUntil ?? 0) > now) {
      await ctx.db.patch(c._id, { dirty: true });
      return null;
    }
    await ctx.db.patch(c._id, {
      lease,
      leaseUntil: now + 4 * MIN,
      queuedAt: undefined,
      dirty: false,
      planned: undefined,
      edited: undefined,
    });
    return {
      connection: await openTokens(ctx, 'calendarConnections', c),
      ...(await planBasis(ctx, userId, now)),
    };
  },
});

export const storeAccess = internalMutation({
  args: { ...userArg, lease: v.string(), accessToken: v.string(), expiresAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { userId, lease, accessToken, expiresAt }) => {
    const c = await getConnection(ctx, userId);
    if (c && c.lease === lease)
      await ctx.db.patch(c._id, {
        ...(await sealTokens(ctx, userId, 'calendarConnections', { accessToken })),
        expiresAt,
      });
    return null;
  },
});

export const record = internalMutation({
  args: {
    ...userArg,
    lease: v.string(),
    writes: v.array(write),
    busy: v.optional(v.object({ from: v.string(), to: v.string(), rows: v.array(busyRow), as: v.string() })),
  },
  returns: v.null(),
  handler: async (ctx, { userId, lease, writes, busy }) => {
    const c = await getConnection(ctx, userId);
    if (!c || c.lease !== lease) return null;
    for (const w of writes) {
      const row = await ctx.db
        .query('calendarEvents')
        .withIndex('by_userId_and_key', (q) => q.eq('userId', userId).eq('key', w.key))
        .unique();
      if (w.removed) {
        if (row) await ctx.db.delete(row._id);
        continue;
      }
      const doc = {
        userId,
        key: w.key,
        date: w.date,
        eventId: w.eventId!,
        hash: w.hash!,
        kind: w.kind!,
        summary: w.summary!,
        startAt: w.startAt!,
        endAt: w.endAt!,
        syncedAt: Date.now(),
      };
      if (row) await ctx.db.replace(row._id, doc);
      else await ctx.db.insert('calendarEvents', doc);
    }
    if (busy) {
      await ctx.db.patch(c._id, { busyAs: busy.as });
      const old = await ctx.db
        .query('calendarBusy')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).gte('date', busy.from).lte('date', busy.to))
        .take(400);
      const keyOf = (r: Busy) => JSON.stringify([r.startAt, r.endAt, r.title]);
      const byDate = <T extends Busy>(rows: T[]) => {
        const out = new Map<string, T[]>();
        for (const r of rows) out.set(r.date, [...(out.get(r.date) ?? []), r]);
        return out;
      };
      const was = byDate(old);
      const now = byDate(busy.rows);
      for (const date of new Set([...was.keys(), ...now.keys()])) {
        const before = was.get(date) ?? [];
        const after = now.get(date) ?? [];
        if (before.map(keyOf).join('\n') === after.map(keyOf).join('\n')) continue;
        for (const r of before) await ctx.db.delete(r._id);
        for (const r of after) await ctx.db.insert('calendarBusy', { userId, ...r });
      }
      // Yesterday and before are history; keep the table small.
      for (const r of await ctx.db
        .query('calendarBusy')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).lt('date', busy.from))
        .take(100))
        await ctx.db.delete(r._id);
    }
    return null;
  },
});

export const release = internalMutation({
  args: {
    ...userArg,
    lease: v.string(),
    error: v.optional(v.string()),
    reconnect: v.boolean(),
    retry: v.boolean(),
    more: v.boolean(),
    basis: v.optional(v.string()),
    pace: v.optional(v.union(v.number(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, { userId, lease, error, reconnect, retry, more, basis, pace }) => {
    const c = await getConnection(ctx, userId);
    if (!c || c.lease !== lease) return null;
    if (c.status === 'disconnecting') {
      if (more && !error) {
        // Still removing events: keep going before forgetting the connection.
        await ctx.db.patch(c._id, { lease: undefined, leaseUntil: undefined, queuedAt: Date.now() });
        await ctx.scheduler.runAfter(1000, internal.calendarSync.run, { userId });
        return null;
      }
      await ctx.db.delete(c._id);
      for (const row of await ctx.db
        .query('calendarEvents')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId))
        .take(400))
        await ctx.db.delete(row._id);
      for (const row of await ctx.db
        .query('calendarBusy')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId))
        .take(400))
        await ctx.db.delete(row._id);
      return null;
    }
    const now = Date.now();
    await ctx.db.patch(c._id, {
      lease: undefined,
      leaseUntil: undefined,
      dirty: undefined,
      error,
      ...(error ? {} : { lastSyncedAt: now }),
      planned: error || more || c.dirty ? undefined : basis,
      edited: undefined,
      pace,
      ...(reconnect ? { status: 'reconnect' as const } : {}),
    });
    if (reconnect) return null;
    if (c.dirty || more) await requestCalendarSync(ctx, userId, more ? 1000 : 500);
    else if (error && retry) {
      await ctx.db.patch(c._id, { queuedAt: now });
      await ctx.scheduler.runAfter(5 * MIN, internal.calendarSync.run, { userId });
    }
    return null;
  },
});

/** Hourly: roll the window forward and pick up new meetings and WHOOP recovery. */
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (backgroundSyncOff()) return null;
    const connected = await ctx.db
      .query('calendarConnections')
      .withIndex('by_status', (q) => q.eq('status', 'connected'))
      .take(500);
    for (const [i, c] of connected.entries())
      await requestCalendarSync(ctx, c.userId, 1000 + i * 2000, { routine: true });
    const expired = await ctx.db
      .query('calendarStates')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', Date.now()))
      .take(100);
    for (const s of expired) await ctx.db.delete(s._id);
    return null;
  },
});
