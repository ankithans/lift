import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import * as c from './core/screen';
import { userAction, userMutation, userQuery } from './lib/commands';

export const myLink = userQuery(c.getScreenLink);
export const createLink = userAction(c.createScreenLink);
export const revokeLink = userMutation(c.revokeScreenLink);
export const control = userMutation(c.controlScreenTool);

export const store = internalMutation({
  args: { userId: v.id('users'), token: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, token }) => {
    for (const old of await ctx.db
      .query('screenLinks')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .take(10))
      await ctx.db.delete(old._id);
    await ctx.db.insert('screenLinks', { userId, token, createdAt: Date.now() });
    return null;
  },
});
