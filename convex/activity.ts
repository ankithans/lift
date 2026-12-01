import { internal } from './_generated/api';
import { internalMutation } from './_generated/server';
import * as c from './core/activity';
import { userMutation, userQuery } from './lib/commands';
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
    if (old.length === 500) await ctx.scheduler.runAfter(0, internal.activity.prune, {});
    return null;
  },
});
