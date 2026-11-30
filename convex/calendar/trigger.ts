import { internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

/** Commands whose effects show up on the calendar. Each one requests a (debounced) sync. */
export const CALENDAR_TRIGGERS = new Set([
  // workouts
  'start_workout',
  'finish_workout',
  'delete_workout',
  'update_workout',
  'log_workout',
  // the plan
  'start_program_from_template',
  'create_program',
  'rename_program',
  'update_program_day',
  'arrange_week',
  'add_program_exercise',
  'update_program_exercise',
  'remove_program_exercise',
  'swap_program_exercise',
  'move_program_exercise',
  'override_day',
  'clear_day_override',
  // preferences
  'update_profile',
  // the planner
  'add_block',
  'update_block',
  'remove_block',
  'shift_day',
  'extend_block',
  'set_day_mode',
  'reset_day',
  'swap_blocks',
  'restore_day',
  'close_day',
  'set_rhythm_block',
  'remove_rhythm_block',
  'apply_rhythm_to_day',
  'set_area',
  'setup_planner',
]);

/**
 * Ask for the user's calendar to be brought up to date. Cheap and safe to call
 * from any mutation: does nothing without a connection, coalesces bursts of
 * edits into one sync, and re-runs once if something changes mid-sync.
 */
export async function requestCalendarSync(ctx: MutationCtx, userId: Id<'users'>, delayMs = 1500) {
  const c = await ctx.db
    .query('calendarConnections')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .unique();
  if (!c || c.status !== 'connected') return;
  const now = Date.now();
  if (c.lease && (c.leaseUntil ?? 0) > now) {
    if (!c.dirty) await ctx.db.patch(c._id, { dirty: true });
    return;
  }
  if (c.queuedAt && c.queuedAt > now - 60_000) return;
  await ctx.db.patch(c._id, { queuedAt: now });
  await ctx.scheduler.runAfter(delayMs, internal.calendarSync.run, { userId });
}
