import { RateLimiter, MINUTE } from '@convex-dev/rate-limiter';
import { v } from 'convex/values';
import { components, internal } from './_generated/api';
import { httpAction, internalMutation, internalQuery } from './_generated/server';
import * as commands from './core/moneyLinks';
import { userAction, userMutation, userQuery } from './lib/commands';
import { sha256Hex } from './lib/crypto';
import { fail } from './lib/util';
import { seal, open, fingerprint } from './lib/vault';
import { exchange } from './money/linkAuth';
import { linkProvider } from './money/model';

export const connect = userAction(commands.connectMoneyProvider);
export const confirm = userMutation(commands.confirmMoneyProvider);
export const status = userQuery(commands.getMoneyLinks);
export const snapshot = userAction(commands.getProviderSnapshot);
export const disconnect = userMutation(commands.disconnectMoneyProvider);
const limits = new RateLimiter(components.rateLimiter, {
  moneyConnect: { kind: 'token bucket', rate: 6, period: MINUTE, capacity: 4 },
  moneySnapshot: { kind: 'token bucket', rate: 15, period: MINUTE, capacity: 6 },
});
const id = v.id('moneyLinks');
const userId = v.id('users');
const expired = 'The sign-in link expired. Please start again.';
export const start = internalMutation({
  args: { userId, provider: linkProvider, stateHash: v.string() },
  returns: id,
  handler: async (ctx, args) => {
    if (!(await limits.limit(ctx, 'moneyConnect', { key: args.userId })).ok)
      fail('Too many attempts. Try again in a minute.');
    if (!(await ctx.db.get(args.userId))) fail('Sign in again to connect.');
    const existing = await commands.currentLink(ctx, args.userId, args.provider);
    if (existing?.accessToken && !existing.proofHash && existing.expiresAt > Date.now())
      fail('Disconnect this account before linking another one.');
    if (existing) await ctx.db.delete(existing._id);
    const expiresAt = Date.now() + 10 * MINUTE;
    const key = await ctx.db.insert('moneyLinks', { ...args, expiresAt });
    await ctx.scheduler.runAt(expiresAt, internal.moneyLinks.expire, { id: key });
    return key;
  },
});
export const prepare = internalMutation({
  args: { id, pending: v.string() },
  returns: v.null(),
  handler: async (ctx, { id, pending }) => {
    const row = await ctx.db.get(id);
    if (!row?.stateHash || row.expiresAt <= Date.now()) return fail(expired);
    await ctx.db.patch(id, { pending: await seal(ctx, row.userId, 'moneyLinks', row.provider + '.pending', pending) });
    return null;
  },
});
export const claim = internalMutation({
  args: { provider: linkProvider, stateHash: v.string() },
  returns: v.union(v.null(), v.object({ id, pending: v.string() })),
  handler: async (ctx, { provider, stateHash }) => {
    const row = await ctx.db
      .query('moneyLinks')
      .withIndex('by_stateHash', (q) => q.eq('stateHash', stateHash))
      .unique();
    if (!row?.pending || row.provider !== provider || row.expiresAt <= Date.now()) return null;
    const pending = await open(ctx, row.userId, 'moneyLinks', provider + '.pending', row.pending);
    await ctx.db.patch(row._id, { stateHash: undefined, pending: undefined });
    return { id: row._id, pending };
  },
});
export const install = internalMutation({
  args: { id, accessToken: v.string(), expiresAt: v.number(), proof: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { id, accessToken, expiresAt, proof }) => {
    const row = await ctx.db.get(id);
    if (
      !row ||
      row.accessToken ||
      row.stateHash ||
      row.expiresAt <= Date.now() ||
      expiresAt <= Date.now() ||
      !(await ctx.db.get(row.userId))
    )
      return false;
    const proofUntil = Math.min(Date.now() + 5 * MINUTE, expiresAt);
    await ctx.db.patch(id, {
      proofHash: await fingerprint(row.userId, 'link-' + id, proof),
      proofUntil,
      accessToken: await seal(ctx, row.userId, 'moneyLinks', row.provider + '.token', accessToken),
      expiresAt,
    });
    await ctx.scheduler.runAt(proofUntil, internal.moneyLinks.expire, { id });
    await ctx.scheduler.runAt(expiresAt, internal.moneyLinks.expire, { id });
    return true;
  },
});
export const credentials = internalMutation({
  args: { userId, provider: linkProvider },
  returns: v.union(v.null(), v.object({ id, token: v.string() })),
  handler: async (ctx, { userId, provider }) => {
    if (!(await limits.limit(ctx, 'moneySnapshot', { key: userId })).ok)
      fail('Please wait a minute before refreshing again.');
    const row = await commands.currentLink(ctx, userId, provider);
    if (!row?.accessToken || row.proofHash) return null;
    if (row.expiresAt <= Date.now()) {
      await ctx.db.patch(row._id, { accessToken: undefined, expired: true });
      return null;
    }
    return { id: row._id, token: await open(ctx, userId, 'moneyLinks', provider + '.token', row.accessToken) };
  },
});
export const stillLinked = internalQuery({
  args: { id, userId, now: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { id, userId, now }) => {
    const row = await ctx.db.get(id);
    return row?.userId === userId && !row.proofHash && !!row.accessToken && row.expiresAt > now;
  },
});
export const expire = internalMutation({
  args: { id, revoked: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { id, revoked }) => {
    const row = await ctx.db.get(id);
    if (row && !row.expired && (revoked || (row.proofUntil ?? row.expiresAt) <= Date.now())) {
      if (row.accessToken && !row.proofHash) await ctx.db.patch(id, { accessToken: undefined, expired: true });
      else await ctx.db.delete(id);
    }
    return null;
  },
});
export const forget = internalMutation({
  args: { id },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if (await ctx.db.get(id)) await ctx.db.delete(id);
    return null;
  },
});

function page(proof?: string) {
  return new Response(
    proof
      ? `Finish connecting in Lift

${proof}

Return to Money → Banks and investments and enter this code within 5 minutes.

Only use it in your own Lift account. Never share it. If someone sent you a link, close this tab without entering the code.`
      : 'No account was linked. Return to Lift and start again.',
    {
      status: proof ? 200 : 400,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
}
export const callback = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const provider = url.pathname.split('/').at(-1);
  const state = url.searchParams.get('state');
  if ((provider !== 'fold' && provider !== 'groww' && provider !== 'kite') || !state || !/^[a-f0-9]{64}$/.test(state))
    return page();
  const claim = await ctx.runMutation(internal.moneyLinks.claim, { provider, stateHash: await sha256Hex(state) });
  if (!claim) return page();
  const code = url.searchParams.get('code');
  if (code && code.length <= 8192 && !url.searchParams.has('error')) {
    try {
      const token = await exchange(provider, claim.pending, code);
      const proof = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100000000).padStart(8, '0');
      if (await ctx.runMutation(internal.moneyLinks.install, { id: claim.id, proof, ...token })) return page(proof);
    } catch {
      await ctx.runMutation(internal.moneyLinks.forget, { id: claim.id });
      return page();
    }
  }
  await ctx.runMutation(internal.moneyLinks.forget, { id: claim.id });
  return page();
});
