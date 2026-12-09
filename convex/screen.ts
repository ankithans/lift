import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation } from './_generated/server';
import * as c from './core/screen';
import { retiredScreenCheckIns } from './planner/model';
import { userAction, userMutation, userQuery } from './lib/commands';

export const myLink = userQuery(c.getScreenLink);
export const createLink = userAction(c.createScreenLink);
export const revokeLink = userMutation(c.revokeScreenLink);
export const control = userMutation(c.controlScreenTool);

export const store = internalMutation({
  args: { userId: v.id('users'), token: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, token }) => {
    await c.dropScreenLinks(ctx, userId);
    await ctx.db.insert('screenLinks', { userId, token, createdAt: Date.now() });
    return null;
  },
});

export const clearRetiredCheckIns = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.number(),
  handler: async (ctx, { cursor }) => {
    const fields = Object.keys(retiredScreenCheckIns) as (keyof typeof retiredScreenCheckIns)[];
    const page = await ctx.db.query('screenLinks').paginate({ numItems: 200, cursor: cursor ?? null });
    let changed = 0;
    for (const link of page.page) {
      if (fields.every((f) => link[f] === undefined)) continue;
      await ctx.db.patch(link._id, Object.fromEntries(fields.map((f) => [f, undefined])));
      changed++;
    }
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.screen.clearRetiredCheckIns, { cursor: page.continueCursor });
    return changed;
  },
});
