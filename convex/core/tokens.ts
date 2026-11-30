import { v } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import { defineMutation, defineQuery } from '../lib/commands';
import { fail, type Ctx } from '../lib/util';

/** The user's active (unrevoked) API tokens. Only names and prefixes: the secret is never stored. */
export async function activeTokens(ctx: Ctx, userId: Id<'users'>) {
  const rows = await ctx.db
    .query('apiTokens')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .take(500);
  return rows
    .filter((t) => !t.revokedAt)
    .map((t) => ({
      _id: t._id,
      name: t.name,
      prefix: t.prefix,
      createdAt: t._creationTime,
      lastUsedAt: t.lastUsedAt ?? null,
    }));
}

export const listTokens = defineQuery({
  name: 'list_api_tokens',
  description:
    "The user's active Lift API tokens (Settings → AI access): name, prefix, created and last used. Secrets are never shown. New tokens can only be created in the app.",
  args: {},
  run: async (ctx, { userId }) => await activeTokens(ctx, userId),
});

export const revokeToken = defineMutation({
  name: 'revoke_api_token',
  description:
    'Revoke a Lift API token so it stops working immediately. Only when the user asks. Revoking the token you are using ends your own access.',
  args: { tokenId: v.id('apiTokens') },
  audit: true,
  run: async (ctx, { userId }, { tokenId }) => {
    const token = await ctx.db.get(tokenId);
    if (!token || token.userId !== userId) fail('Token not found');
    if (!token.revokedAt) await ctx.db.patch(tokenId, { revokedAt: Date.now() });
    return null;
  },
  summarize: () => 'Revoked an API token',
});
