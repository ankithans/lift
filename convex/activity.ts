import { internal } from './_generated/api';
import { internalMutation } from './_generated/server';
import * as c from './core/activity';
import { userMutation, userQuery } from './lib/commands';
import { isApplied, setApplied } from './lib/applied';
import { markRow, MARK_DAYS, pruneMarks } from './lib/marks';
import { KEEP_CHANGES_MS } from './lib/undo';
import { v } from 'convex/values';

export const feed = userQuery(c.activityFeed);
export const marks = userQuery(c.agentMarks);
export const undo = userMutation(c.undoActivity);

export const prune = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const old = await ctx.db
      .query('activityChanges')
      .withIndex('by_at', (q) => q.lt('at', Date.now() - KEEP_CHANGES_MS))
      .take(500);
    for (const row of old) await ctx.db.delete(row._id);
    const moreMarks = await pruneMarks(ctx);
    if (old.length === 500 || moreMarks) await ctx.scheduler.runAfter(0, internal.activity.prune, {});
    return null;
  },
});

const MARKS_VERSION = '1';

export const backfillMarks = internalMutation({
  args: { before: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { before }) => {
    if (before === undefined && (await isApplied(ctx, 'agentMarks', MARKS_VERSION))) return null;
    const rows = await ctx.db
      .query('activity')
      .withIndex('by_creation_time', (q) =>
        q
          .gt('_creationTime', Date.now() - MARK_DAYS * 86_400_000)
          .lt('_creationTime', before ?? Number.MAX_SAFE_INTEGER),
      )
      .order('desc')
      .take(500);
    for (const row of rows) await markRow(ctx, row);
    if (rows.length === 500)
      await ctx.scheduler.runAfter(0, internal.activity.backfillMarks, { before: rows[rows.length - 1]._creationTime });
    else await setApplied(ctx, 'agentMarks', MARKS_VERSION);
    return null;
  },
});
