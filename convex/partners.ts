import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import * as c from './core/partners';
import { userAction, userMutation, userQuery } from './lib/commands';

export const overview = userQuery(c.listPartners);
export const scoreboard = userQuery(c.getScoreboard);
export const invite = userMutation(c.invitePartner);
export const createLink = userAction(c.createPartnerLink);
export const preview = userQuery(c.getPartnerInvite);
export const acceptCode = userMutation(c.acceptPartnerCode);
export const answer = userMutation(c.answerPartnerInvite);
export const cancelInvite = userMutation(c.cancelPartnerInvite);
export const share = userMutation(c.setPartnerSharing);
export const remove = userMutation(c.removePartner);
export const createDisplay = userAction(c.createPartnerDisplay);
export const revokeDisplay = userMutation(c.revokePartnerDisplay);

export const storeLink = internalMutation({
  args: { userId: v.id('users'), codeHash: v.string() },
  returns: v.number(),
  handler: async (ctx, { userId, codeHash }) => await c.storePartnerLink(ctx, userId, codeHash),
});

export const storeDisplay = internalMutation({
  args: {
    userId: v.id('users'),
    name: v.string(),
    tokenHash: v.string(),
    partnerIds: v.optional(v.array(v.id('users'))),
  },
  returns: v.id('partnerDisplays'),
  handler: async (ctx, args) => await c.storePartnerDisplay(ctx, args),
});

export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const expired = await ctx.db
      .query('partnerInvites')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', Date.now()))
      .take(500);
    for (const invite of expired) await ctx.db.delete(invite._id);
    return null;
  },
});
