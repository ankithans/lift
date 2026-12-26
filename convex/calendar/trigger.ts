import { internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { unrecorded } from '../lib/undo';

export type SyncScope = { routine?: boolean; date?: string };

/**
 * Ask for the user's calendar to be brought up to date. Cheap and safe to call
 * from any mutation: does nothing without a connection, coalesces bursts of
 * edits into one sync, and re-runs once if something changes mid-sync.
 */
export async function requestCalendarSync(ctx: MutationCtx, userId: Id<'users'>, delayMs = 1500, why: SyncScope = {}) {
  const db = unrecorded(ctx.db);
  const c = await db
    .query('calendarConnections')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .unique();
  if (!c || c.status !== 'connected') return;
  if (!why.routine && c.planned !== undefined) {
    const edited = c.edited ?? [];
    if (!why.date) await db.patch(c._id, { planned: undefined, edited: undefined });
    else if (!edited.includes(why.date)) await db.patch(c._id, { edited: [...edited, why.date] });
  }
  const now = Date.now();
  if (c.lease && (c.leaseUntil ?? 0) > now) {
    if (!c.dirty) await db.patch(c._id, { dirty: true });
    return;
  }
  if (c.queuedAt && c.queuedAt > now - 60_000) return;
  await db.patch(c._id, { queuedAt: now });
  await ctx.scheduler.runAfter(delayMs, internal.calendarSync.run, { userId });
}
