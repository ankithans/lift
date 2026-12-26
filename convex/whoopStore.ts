import { v } from 'convex/values';
import { RateLimiter, MINUTE, DAY } from '@convex-dev/rate-limiter';
import schema from './schema';
import { components, internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { requestCalendarSync } from './calendar/trigger';
import { record, job, kind } from './whoop/model';
import { backgroundSyncOff } from './lib/background';
import { fail } from './lib/util';
import { openTokens, sealTokens } from './lib/vault';

const limits = new RateLimiter(components.rateLimiter, {
  whoopMinute: { kind: 'token bucket', rate: 75, period: MINUTE, capacity: 10 },
  whoopDay: { kind: 'token bucket', rate: 8500, period: DAY, capacity: 100 },
});
const connId = { connectionId: v.id('whoopConnections') };

function sameRecord(stored: Record<string, unknown>, next: Record<string, unknown>) {
  const canon = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(canon)
      : x && typeof x === 'object'
        ? Object.fromEntries(
            Object.entries(x as Record<string, unknown>)
              .filter(([k, val]) => val !== undefined && k !== '_id' && k !== '_creationTime')
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, val]) => [k, canon(val)]),
          )
        : x;
  return JSON.stringify(canon(stored)) === JSON.stringify(canon(next));
}
const leased = { ...connId, lease: v.string() };

export const saveState = internalMutation({
  args: { userId: v.id('users'), stateHash: v.string(), returnTo: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    for (const s of await ctx.db
      .query('whoopStates')
      .withIndex('by_userId', (q) => q.eq('userId', args.userId))
      .take(20))
      await ctx.db.delete(s._id);
    await ctx.db.insert('whoopStates', { ...args, expiresAt: Date.now() + 10 * MINUTE });
    return null;
  },
});
export const consumeState = internalMutation({
  args: { stateHash: v.string() },
  returns: v.union(schema.doc('whoopStates'), v.null()),
  handler: async (ctx, { stateHash }) => {
    const s = await ctx.db
      .query('whoopStates')
      .withIndex('by_stateHash', (q) => q.eq('stateHash', stateHash))
      .unique();
    if (!s) return null;
    await ctx.db.delete(s._id);
    return s.expiresAt > Date.now() ? s : null;
  },
});
export const install = internalMutation({
  args: {
    userId: v.id('users'),
    whoopUserId: v.number(),
    accessToken: v.string(),
    refreshToken: v.string(),
    expiresAt: v.number(),
    scope: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const linked = await ctx.db
      .query('whoopConnections')
      .withIndex('by_whoopUserId', (q) => q.eq('whoopUserId', args.whoopUserId))
      .unique();
    if (linked && linked.userId !== args.userId)
      fail('This WHOOP account is already connected to another Lift account.');
    const old = await ctx.db
      .query('whoopConnections')
      .withIndex('by_userId', (q) => q.eq('userId', args.userId))
      .unique();
    // Reconnect invalidates every old worker. Require explicit disconnect before switching sensor accounts.
    if (old && old.whoopUserId !== args.whoopUserId) fail('Disconnect your previous WHOOP account first.');
    if (old?.status === 'disconnecting') fail('Disconnect is still finishing. Try again shortly.');
    if (old) await ctx.db.delete(old._id);
    await ctx.db.insert('whoopConnections', {
      ...(await sealTokens(ctx, args.userId, 'whoopConnections', args)),
      connectedAt: Date.now(),
      status: 'connected',
      backfilledAt: old?.backfilledAt,
      lastSyncedAt: old?.lastSyncedAt,
      syncedTo: old?.syncedTo,
    });
    await ctx.runMutation(internal.whoopStore.enqueue, { userId: args.userId });
    return null;
  },
});
export function syncFrom(c: Pick<Doc<'whoopConnections'>, 'syncedTo'>, now: number) {
  return Math.max(now - 60 * DAY, Math.min(now - 3 * DAY, (c.syncedTo ?? 0) - DAY));
}
async function startSync(ctx: MutationCtx, c: Doc<'whoopConnections'>) {
  if (c.status === 'reconnect' || c.status === 'disconnecting') return;
  const now = Date.now();
  if (c.leaseUntil && c.leaseUntil > now) return;
  if (c.lastAttemptAt && now - c.lastAttemptAt < MINUTE) return;
  await ctx.db.patch(c._id, {
    status: 'syncing',
    error: undefined,
    retryCount: 0,
    job: c.job ?? { start: syncFrom(c, now), end: now, resource: 0 },
  });
  await ctx.scheduler.runAfter(0, internal.whoopSync.page, { connectionId: c._id });
}
export const enqueue = internalMutation({
  args: { userId: v.id('users') },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    const c = await ctx.db
      .query('whoopConnections')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .unique();
    if (c) await startSync(ctx, c);
    return null;
  },
});
export const claim = internalMutation({
  args: { ...connId, lease: v.string() },
  returns: v.union(schema.doc('whoopConnections'), v.null()),
  handler: async (ctx, { connectionId, lease }) => {
    const c = await ctx.db.get(connectionId);
    if (!c || c.status !== 'syncing' || !c.job || (c.leaseUntil ?? 0) > Date.now()) return null;
    if (c.refreshInFlight) {
      // An interrupted refresh may already have rotated at WHOOP. Never replay that refresh token.
      await ctx.db.patch(c._id, {
        status: 'reconnect',
        error: 'A token refresh was interrupted. Reconnect WHOOP to continue.',
        lease: undefined,
        leaseUntil: undefined,
      });
      return null;
    }
    await ctx.db.patch(c._id, { lease, leaseUntil: Date.now() + 120_000, lastAttemptAt: Date.now() });
    return { ...(await openTokens(ctx, 'whoopConnections', c)), lease };
  },
});
export const budget = internalMutation({
  args: { count: v.optional(v.number()) },
  returns: v.number(),
  handler: async (ctx, { count = 1 }) => {
    const minute = await limits.limit(ctx, 'whoopMinute', { count });
    if (!minute.ok) return minute.retryAfter;
    const daily = await limits.limit(ctx, 'whoopDay', { count });
    return daily.ok ? 0 : daily.retryAfter;
  },
});
export const beginRefresh = internalMutation({
  args: leased,
  returns: v.boolean(),
  handler: async (ctx, { connectionId, lease }) => {
    const c = await ctx.db.get(connectionId);
    if (!c || c.lease !== lease || c.status !== 'syncing' || (c.leaseUntil ?? 0) < Date.now() || c.refreshInFlight)
      return false;
    await ctx.db.patch(c._id, { refreshInFlight: true });
    return true;
  },
});
export const tokens = internalMutation({
  args: { ...leased, accessToken: v.string(), refreshToken: v.string(), expiresAt: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { connectionId, lease, ...tokens }) => {
    const c = await ctx.db.get(connectionId);
    if (!c || c.lease !== lease || c.status !== 'syncing') return false;
    await ctx.db.patch(c._id, {
      ...(await sealTokens(ctx, c.userId, 'whoopConnections', tokens)),
      refreshInFlight: false,
      refreshedAt: Date.now(),
      refreshCount: (c.refreshCount ?? 0) + 1,
    });
    return true;
  },
});
export const finishPage = internalMutation({
  args: {
    ...leased,
    records: v.array(record),
    seen: v.optional(v.array(v.string())),
    nextJob: v.optional(job),
    waitMs: v.optional(v.number()),
    eventDoneId: v.optional(v.id('whoopEvents')),
    remove: v.optional(v.object({ kind, externalId: v.string() })),
  },
  returns: v.null(),
  handler: async (ctx, { connectionId, lease, records, seen, nextJob, waitMs, eventDoneId, remove }) => {
    const c = await ctx.db.get(connectionId);
    if (!c || c.lease !== lease || c.status !== 'syncing') return null;
    let recovered = remove?.kind === 'sleep' || remove?.kind === 'recovery';
    for (const data of records) {
      const old = await ctx.db
        .query('whoopRecords')
        .withIndex('by_userId_and_kind_and_externalId', (q) =>
          q.eq('userId', c.userId).eq('kind', data.kind).eq('externalId', data.externalId),
        )
        .unique();
      let startAt = data.startAt;
      if (data.kind === 'sleep' || data.kind === 'recovery') {
        const cycle = await ctx.db
          .query('whoopRecords')
          .withIndex('by_userId_and_kind_and_externalId', (q) =>
            q
              .eq('userId', c.userId)
              .eq('kind', 'cycle')
              .eq('externalId', data.cycleId ?? ''),
          )
          .unique();
        if (cycle) startAt = cycle.startAt;
      }
      if (!old || data.updatedAt >= old.updatedAt) {
        const value = { ...data, startAt, userId: c.userId };
        if (old && sameRecord(old, value)) continue;
        if (old) await ctx.db.replace(old._id, value);
        else await ctx.db.insert('whoopRecords', value);
        if (data.kind === 'recovery') recovered = true;
        if (data.kind === 'cycle') {
          for (const k of ['sleep', 'recovery'] as const) {
            for (const child of await ctx.db
              .query('whoopRecords')
              .withIndex('by_userId_and_kind_and_cycleId', (q) =>
                q.eq('userId', c.userId).eq('kind', k).eq('cycleId', data.externalId),
              )
              .take(20)) {
              if (child.startAt === data.startAt) continue;
              await ctx.db.patch(child._id, { startAt: data.startAt });
              if (k === 'recovery') recovered = true;
            }
          }
        }
      }
    }
    if (remove) {
      const direct = await ctx.db
        .query('whoopRecords')
        .withIndex('by_userId_and_kind_and_externalId', (q) =>
          q.eq('userId', c.userId).eq('kind', remove.kind).eq('externalId', remove.externalId),
        )
        .unique();
      if (direct) await ctx.db.delete(direct._id);
      if (remove.kind === 'sleep' || remove.kind === 'recovery') {
        const linked = await ctx.db
          .query('whoopRecords')
          .withIndex('by_userId_and_kind_and_sleepId', (q) =>
            q.eq('userId', c.userId).eq('kind', 'recovery').eq('sleepId', remove.externalId),
          )
          .take(20);
        for (const r of linked) await ctx.db.delete(r._id);
      }
    }
    if (eventDoneId) {
      const event = await ctx.db.get(eventDoneId);
      if (event?.userId === c.userId) await ctx.db.patch(eventDoneId, { done: true });
    }
    const range = !nextJob && c.job && !c.job.target ? c.job : null;
    const joinsUp = range && range.start <= Math.max(c.syncedTo ?? 0, Date.now() - 59 * DAY);
    const syncedTo = joinsUp ? range.end : c.syncedTo;
    if (!nextJob) {
      const event = await ctx.db
        .query('whoopEvents')
        .withIndex('by_userId_and_done_and_at', (q) => q.eq('userId', c.userId).eq('done', false))
        .first();
      if (event)
        nextJob = {
          start: Date.now(),
          end: Date.now(),
          resource: 0,
          target: {
            eventId: event._id,
            kind: event.kind,
            externalId: event.externalId,
            deleted: event.deleted,
            phase: 0,
          },
        };
    }
    await ctx.db.patch(c._id, {
      job: nextJob,
      lease: undefined,
      leaseUntil: undefined,
      retryCount: 0,
      error: undefined,
      ...(remove || records.length || seen ? { seen } : {}),
      syncedTo,
      ...(nextJob
        ? {}
        : { status: 'connected' as const, lastSyncedAt: Date.now(), backfilledAt: c.backfilledAt ?? Date.now() }),
    });
    if (nextJob) await ctx.scheduler.runAfter(Math.max(1100, waitMs ?? 0), internal.whoopSync.page, { connectionId });
    // Fresh recovery shows on today's gym event.
    if (recovered) await requestCalendarSync(ctx, c.userId, 5000, { routine: true });
    return null;
  },
});
export const failed = internalMutation({
  args: { ...leased, revoked: v.boolean(), message: v.string(), retryMs: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { connectionId, lease, revoked, message, retryMs }) => {
    const c = await ctx.db.get(connectionId);
    if (!c || c.lease !== lease || c.status !== 'syncing') return null;
    const count = (c.retryCount ?? 0) + 1;
    const reconnect = revoked || c.refreshInFlight === true;
    await ctx.db.patch(c._id, {
      lease: undefined,
      leaseUntil: undefined,
      retryCount: count,
      error: message,
      status: reconnect ? 'reconnect' : count >= 5 ? 'error' : 'syncing',
      ...(reconnect ? { accessToken: '', refreshToken: '', refreshInFlight: false } : {}),
    });
    if (!reconnect && count < 5)
      await ctx.scheduler.runAfter(
        Math.max(retryMs ?? 0, Math.min(15 * MINUTE, 2 ** count * 5000)),
        internal.whoopSync.page,
        { connectionId },
      );
    return null;
  },
});
export const defer = internalMutation({
  args: { ...leased, delay: v.number() },
  returns: v.null(),
  handler: async (ctx, { connectionId, lease, delay }) => {
    const c = await ctx.db.get(connectionId);
    if (!c || c.lease !== lease || c.status !== 'syncing') return null;
    await ctx.db.patch(c._id, { lease: undefined, leaseUntil: undefined });
    await ctx.scheduler.runAfter(Math.max(1000, delay), internal.whoopSync.page, { connectionId });
    return null;
  },
});
export const sweep = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query('whoopConnections')
      .withIndex('by_userId')
      .paginate({ cursor: cursor ?? null, numItems: 50 });
    if (!backgroundSyncOff()) for (const c of page.page) await startSync(ctx, c);
    if (!page.isDone) await ctx.scheduler.runAfter(1000, internal.whoopStore.sweep, { cursor: page.continueCursor });
    const expired = await ctx.db
      .query('whoopStates')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', Date.now()))
      .take(100);
    for (const s of expired) await ctx.db.delete(s._id);
    for (const e of await ctx.db
      .query('whoopEvents')
      .withIndex('by_done_and_at', (q) => q.eq('done', true).lt('at', Date.now() - DAY))
      .take(100))
      await ctx.db.delete(e._id);
    return null;
  },
});
export const erase = internalMutation({
  args: connId,
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    const c = await ctx.db.get(connectionId);
    if (!c || c.status !== 'disconnecting') return null;
    const rows = await ctx.db
      .query('whoopRecords')
      .withIndex('by_userId_and_startAt', (q) => q.eq('userId', c.userId))
      .take(200);
    for (const r of rows) await ctx.db.delete(r._id);
    const events = await ctx.db
      .query('whoopEvents')
      .withIndex('by_userId_and_done_and_at', (q) => q.eq('userId', c.userId))
      .take(200);
    for (const e of events) await ctx.db.delete(e._id);
    if (rows.length === 200 || events.length === 200)
      await ctx.scheduler.runAfter(0, internal.whoopStore.erase, { connectionId });
    else await ctx.db.delete(c._id);
    return null;
  },
});

export const readConnection = internalMutation({
  args: connId,
  returns: v.union(schema.doc('whoopConnections'), v.null()),
  handler: async (ctx, { connectionId }) => {
    const c = await ctx.db.get(connectionId);
    return c && (await openTokens(ctx, 'whoopConnections', c));
  },
});

/** Explicitly used for end-to-end token-rotation verification; never callable by clients. */
export const expireForRefresh = internalMutation({
  args: connId,
  returns: v.boolean(),
  handler: async (ctx, { connectionId }) => {
    const c = await ctx.db.get(connectionId);
    if (!c || c.status !== 'connected' || (c.leaseUntil ?? 0) > Date.now()) return false;
    await ctx.db.patch(c._id, { expiresAt: 0, lastAttemptAt: 0 });
    await ctx.runMutation(internal.whoopStore.enqueue, { userId: c.userId });
    return true;
  },
});

export const webhook = internalMutation({
  args: { whoopUserId: v.number(), traceId: v.string(), kind, externalId: v.string(), deleted: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (
      await ctx.db
        .query('whoopEvents')
        .withIndex('by_traceId', (q) => q.eq('traceId', args.traceId))
        .unique()
    )
      return null;
    const c = await ctx.db
      .query('whoopConnections')
      .withIndex('by_whoopUserId', (q) => q.eq('whoopUserId', args.whoopUserId))
      .unique();
    if (!c || c.status === 'disconnecting') return null;
    const { whoopUserId: _, ...event } = args;
    const eventId = await ctx.db.insert('whoopEvents', { ...event, userId: c.userId, done: false, at: Date.now() });
    if (c.status !== 'reconnect' && !c.job && (c.leaseUntil ?? 0) <= Date.now()) {
      await ctx.db.patch(c._id, {
        status: 'syncing',
        job: {
          start: Date.now(),
          end: Date.now(),
          resource: 0,
          target: { eventId, kind: args.kind, externalId: args.externalId, deleted: args.deleted, phase: 0 },
        },
        lease: undefined,
        leaseUntil: undefined,
      });
      await ctx.scheduler.runAfter(0, internal.whoopSync.page, { connectionId: c._id });
    }
    return null;
  },
});

/** Operator diagnostics: counts and sync/refresh metadata only, never token material. */
export const diagnostics = internalMutation({
  args: { email: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      connectionId: v.id('whoopConnections'),
      status: v.string(),
      error: v.optional(v.string()),
      lastSyncedAt: v.optional(v.number()),
      backfilledAt: v.optional(v.number()),
      refreshCount: v.number(),
      refreshedAt: v.optional(v.number()),
      counts: v.record(v.string(), v.number()),
    }),
  ),
  handler: async (ctx, { email }) => {
    const users = await ctx.db
      .query('users')
      .withIndex('email', (q) => q.eq('email', email))
      .take(10);
    for (const u of users) {
      const c = await ctx.db
        .query('whoopConnections')
        .withIndex('by_userId', (q) => q.eq('userId', u._id))
        .unique();
      if (!c) continue;
      const counts: Record<string, number> = { cycle: 0, recovery: 0, sleep: 0, workout: 0 };
      for (const r of await ctx.db
        .query('whoopRecords')
        .withIndex('by_userId_and_startAt', (q) => q.eq('userId', u._id))
        .take(5000))
        counts[r.kind]++;
      return {
        connectionId: c._id,
        status: c.status,
        error: c.error,
        lastSyncedAt: c.lastSyncedAt,
        backfilledAt: c.backfilledAt,
        refreshCount: c.refreshCount ?? 0,
        refreshedAt: c.refreshedAt,
        counts,
      };
    }
    return null;
  },
});
