import { v } from 'convex/values';
import { internal } from '../_generated/api';
import { access } from '../lib/access';
import { defineAction, defineMutation, defineQuery } from '../lib/commands';
import { randomUrlSafe, sha256Hex } from '../lib/crypto';
import { clientRedirect } from '../lib/oauth';
import { describeScopes } from '../lib/scopes';
import { fail } from '../lib/util';
import { denyRequest } from '../oauth';

export const listConnectedApps = defineQuery(access('account', 'read'), {
  name: 'list_connected_apps',
  description:
    'Apps connected to Lift by sign-in (OAuth), such as ChatGPT or Claude: name, what each may see and change, when it was connected and last used.',
  args: {},
  returns: v.array(
    v.object({
      _id: v.id('oauthGrants'),
      name: v.string(),
      access: v.array(v.object({ area: v.string(), read: v.string(), write: v.union(v.null(), v.string()) })),
      scopes: v.array(v.string()),
      connectedAt: v.number(),
      lastUsedAt: v.union(v.null(), v.number()),
    }),
  ),
  run: async (ctx, { userId }) => {
    const grants = await ctx.db
      .query('oauthGrants')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .order('desc')
      .take(100);
    return grants
      .filter((g) => !g.revokedAt)
      .map((g) => ({
        _id: g._id,
        name: g.clientName,
        access: describeScopes(g.scopes).map(({ area, read, write }) => ({ area, read, write })),
        scopes: g.scopes,
        connectedAt: g._creationTime,
        lastUsedAt: g.lastUsedAt ?? null,
      }));
  },
});

export const disconnectApp = defineMutation(access('account', 'none'), {
  name: 'disconnect_app',
  description: 'Disconnect an app connected by sign-in: its access and refresh tokens stop working at once.',
  args: { grantId: v.id('oauthGrants') },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { grantId }) => {
    const grant = await ctx.db.get(grantId);
    if (!grant || grant.userId !== userId) fail('That app is not connected.');
    if (!grant.revokedAt) await ctx.db.patch(grantId, { revokedAt: Date.now() });
    return null;
  },
  summarize: () => 'Disconnected an app',
});

export const approveConnection = defineAction(access('account', 'none'), {
  name: 'approve_connection',
  description: 'Allow an app to use Lift with the chosen scopes; returns where the browser goes next.',
  args: { requestId: v.id('oauthRequests'), scopes: v.array(v.string()) },
  returns: v.object({ redirectUrl: v.string(), clientName: v.string() }),
  run: async (ctx, { userId }, { requestId, scopes }) => {
    const code = randomUrlSafe(32);
    const issued: { redirectUri: string; state?: string; clientName: string } = await ctx.runMutation(
      internal.oauth.issueCode,
      { userId, requestId, scopes, codeHash: await sha256Hex(code) },
    );
    return {
      redirectUrl: clientRedirect(issued.redirectUri, { code, state: issued.state }),
      clientName: issued.clientName,
    };
  },
});

export const denyConnection = defineMutation(access('account', 'none'), {
  name: 'deny_connection',
  description: 'Decline an app’s request to use Lift; returns where the browser goes next.',
  args: { requestId: v.id('oauthRequests') },
  returns: v.object({ redirectUrl: v.string() }),
  run: async (ctx, _caller, { requestId }) => ({ redirectUrl: await denyRequest(ctx, requestId) }),
});
