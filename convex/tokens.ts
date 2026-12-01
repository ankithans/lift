import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import * as c from './core/tokens';
import { userAction, userMutation, userQuery } from './lib/commands';

export const list = userQuery(c.listTokens);
export const create = userAction(c.createApiToken);
export const revoke = userMutation(c.revokeToken);

export const store = internalMutation({
  args: {
    userId: v.id('users'),
    name: v.string(),
    tokenHash: v.string(),
    prefix: v.string(),
    scopes: v.array(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.insert('apiTokens', args);
    return null;
  },
});
