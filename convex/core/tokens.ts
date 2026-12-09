import { v } from 'convex/values';
import { internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import { access, SCOPE_ALL, scopeProblem } from '../lib/access';
import { defineAction, defineMutation, defineQuery } from '../lib/commands';
import { quoted } from '../lib/sentence';
import { randomUrlSafe, sha256Hex } from '../lib/crypto';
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
      scopes: t.scopes,
      createdAt: t._creationTime,
      lastUsedAt: t.lastUsedAt ?? null,
    }));
}

export const listTokens = defineQuery(access('account', 'read'), {
  name: 'list_api_tokens',
  description:
    "The user's active Lift API tokens (Settings → AI access): name, prefix, created and last used. Secrets are never shown. New tokens can only be created in the app.",
  args: {},
  returns: v.array(
    v.object({
      _id: v.id('apiTokens'),
      name: v.string(),
      prefix: v.string(),
      scopes: v.array(v.string()),
      createdAt: v.number(),
      lastUsedAt: v.union(v.null(), v.number()),
    }),
  ),
  run: async (ctx, { userId }) => await activeTokens(ctx, userId),
});

export const revokeToken = defineMutation(access('account', 'write'), {
  name: 'revoke_api_token',
  description:
    'Revoke a Lift API token so it stops working immediately. Revoking the token making this call ends this connection’s access.',
  args: { tokenId: v.id('apiTokens') },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { tokenId }) => {
    const normal = ctx.db.normalizeId('apiTokens', tokenId);
    const token = normal ? await ctx.db.get(normal) : null;
    if (!token || token.userId !== userId) fail('Token not found');
    if (!token.revokedAt) await ctx.db.patch(token._id, { revokedAt: Date.now() });
    return null;
  },
  irreversible: 'A revoked token stays revoked; make a new one in Settings.',
  summarize: async (a, _r, look) => `revoked the AI access token ${quoted((await look.get(a.tokenId))?.name)}`,
});

export const createApiToken = defineAction(access('account', 'none'), {
  name: 'create_api_token',
  description:
    'Create a personal access token for MCP and agent tools, limited to `scopes` ("all", or <module>:read|write|*). Its secret is returned once and never stored.',
  args: { name: v.string(), scopes: v.optional(v.array(v.string())) },
  returns: v.object({ token: v.string() }),
  run: async (ctx, { userId }, { name, scopes = [SCOPE_ALL] }) => {
    const unique = [...new Set(scopes)];
    if (!unique.length) fail('Choose at least one thing this token may do.');
    const problem = unique.map(scopeProblem).find(Boolean);
    if (problem) fail(problem);
    const token = `lift_${randomUrlSafe(32)}`;
    await ctx.runMutation(internal.tokens.store, {
      userId,
      name: name.trim().slice(0, 60) || 'Agent',
      tokenHash: await sha256Hex(token),
      prefix: token.slice(0, 10),
      scopes: unique.includes(SCOPE_ALL) ? [SCOPE_ALL] : unique,
    });
    return { token };
  },
});
