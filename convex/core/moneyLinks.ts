import { v } from 'convex/values';
import { internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import { access } from '../lib/access';
import { defineAction, defineQuery, defineMutation } from '../lib/commands';
import { oauthState, randomUrlSafe } from '../lib/crypto';
import { fail, type Ctx } from '../lib/util';
import { register, type Provider } from '../money/linkAuth';
import { readSnapshot } from '../money/mcpRead';
import { fingerprint } from '../lib/vault';
import { linkProvider } from '../money/model';

export const currentLink = (ctx: Ctx, userId: Id<'users'>, provider: Provider) =>
  ctx.db
    .query('moneyLinks')
    .withIndex('by_userId_and_provider', (q) => q.eq('userId', userId).eq('provider', provider))
    .unique();

const person = access('money', 'none');
export const getMoneyLinks = defineQuery(person, {
  name: 'get_money_links',
  description: 'Check which banks or brokers are linked.',
  args: {},
  returns: v.array(
    v.object({
      provider: linkProvider,
      connected: v.boolean(),
      pending: v.boolean(),
      confirming: v.boolean(),
      expired: v.boolean(),
    }),
  ),
  async run(ctx, { userId }) {
    const links = await ctx.db
      .query('moneyLinks')
      .withIndex('by_userId_and_provider', (q) => q.eq('userId', userId))
      .take(3);
    return links.map((l) => ({
      provider: l.provider,
      connected: !!l.accessToken && !l.proofHash,
      pending: !l.expired && (!l.accessToken || !!l.proofHash),
      expired: !!l.expired,
      confirming: !!l.proofHash,
    }));
  },
});
export const confirmMoneyProvider = defineMutation(person, {
  name: 'confirm_money_provider',
  description: 'Finish linking this provider after approving access in the browser.',
  args: { provider: linkProvider, code: v.string() },
  returns: v.object({ ok: v.boolean(), error: v.string() }),
  async run(ctx, { userId }, { provider, code }) {
    const row = await currentLink(ctx, userId, provider);
    const expired = { ok: false, error: 'That code expired. Start again to get a new code.' };
    if (!row?.proofHash || !row.accessToken || !row.proofUntil) return expired;
    if (row.proofUntil <= Date.now()) {
      await ctx.db.delete(row._id);
      return expired;
    }
    const digits = code.trim().replace(/[ -]/g, '');
    if (!/^\d{8}$/.test(digits)) return { ok: false, error: 'Enter the 8 digits shown after approval.' };
    if ((await fingerprint(userId, 'link-' + row._id, digits)) !== row.proofHash) {
      const attempts = (row.attempts ?? 0) + 1;
      if (attempts >= 5) {
        await ctx.db.delete(row._id);
        return expired;
      }
      await ctx.db.patch(row._id, { attempts });
      return { ok: false, error: 'That code doesn’t match. Check the digits in your browser.' };
    }
    await ctx.db.patch(row._id, { proofHash: undefined, proofUntil: undefined, attempts: undefined });
    return { ok: true, error: '' };
  },
});
export const disconnectMoneyProvider = defineMutation(person, {
  name: 'disconnect_money_provider',
  description: 'Remove the provider session and cancel any unfinished sign-in.',
  args: { provider: linkProvider },
  returns: v.null(),
  async run(ctx, { userId }, { provider }) {
    const row = await currentLink(ctx, userId, provider);
    if (row) await ctx.db.delete(row._id);
    return null;
  },
});
export const connectMoneyProvider = defineAction(person, {
  name: 'connect_money_provider',
  description: 'Open the provider’s sign-in page for a read-only view in Lift.',
  args: { provider: linkProvider },
  returns: v.object({ url: v.string() }),
  async run(ctx, { userId }, { provider }): Promise<{ url: string }> {
    const { state, stateHash } = await oauthState();
    const id = await ctx.runMutation(internal.moneyLinks.start, { userId, provider, stateHash });
    try {
      const { url, pending } = await register(provider, state, randomUrlSafe(48));
      await ctx.runMutation(internal.moneyLinks.prepare, { id, pending });
      return { url };
    } catch {
      await ctx.runMutation(internal.moneyLinks.forget, { id });
      return fail('Couldn’t start sign-in. Check that MCP is enabled with your provider and try again.');
    }
  },
});
const row = v.object({ label: v.string(), value: v.string() });
const reconnect = 'Your provider session has ended. Connect again to see the latest figures.';
export const getProviderSnapshot = defineAction(person, {
  name: 'get_provider_snapshot',
  description: 'View bank balances or current investments once.',
  readOnly: true,
  args: { provider: linkProvider },
  returns: v.object({ rows: v.array(row), error: v.string() }),
  async run(ctx, { userId }, { provider }): Promise<{ rows: { label: string; value: string }[]; error: string }> {
    const auth = await ctx.runMutation(internal.moneyLinks.credentials, { userId, provider });
    if (!auth) return { rows: [], error: reconnect };
    try {
      const rows = await readSnapshot(provider, auth.token);
      if (!(await ctx.runQuery(internal.moneyLinks.stillLinked, { id: auth.id, userId, now: Date.now() })))
        return { rows: [], error: reconnect };
      return { rows, error: '' };
    } catch (e) {
      if (e instanceof Error && e.message === 'reconnect') {
        await ctx.runMutation(internal.moneyLinks.expire, { id: auth.id, revoked: true });
        return { rows: [], error: reconnect };
      }
      return { rows: [], error: 'Couldn’t read this account. Check access in the provider app, then try again.' };
    }
  },
});
