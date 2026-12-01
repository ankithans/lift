import { createAccount, retrieveAccount } from '@convex-dev/auth/server';
import { MINUTE, RateLimiter } from '@convex-dev/rate-limiter';
import type { GenericActionCtx } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { components, internal } from './_generated/api';
import type { DataModel, Id } from './_generated/dataModel';
import { internalMutation, mutation } from './_generated/server';
import { appleRefreshToken, verifyIdToken, type IdProvider } from './accounts/identity';
import { randomUrlSafe, sha256Hex } from './lib/crypto';
import { seal } from './lib/vault';

export const NONCE_TTL_MS = 10 * MINUTE;

const limits = new RateLimiter(components.rateLimiter, {
  signInNonce: { kind: 'token bucket', rate: 240, period: MINUTE, capacity: 60, shards: 4 },
});

export const nonce = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    const limited = await limits.limit(ctx, 'signInNonce');
    if (!limited.ok) throw new ConvexError('Too many sign-in attempts. Wait a minute and try again.');
    const now = Date.now();
    const stale = await ctx.db
      .query('signInNonces')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', now))
      .take(8);
    for (const row of stale) await ctx.db.delete(row._id);
    const value = randomUrlSafe(24);
    await ctx.db.insert('signInNonces', { nonceHash: await sha256Hex(value), expiresAt: now + NONCE_TTL_MS });
    return value;
  },
});

export const consumeNonce = internalMutation({
  args: { nonce: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { nonce }) => {
    if (nonce.length < 16 || nonce.length > 128) return false;
    const nonceHash = await sha256Hex(nonce);
    const row = await ctx.db
      .query('signInNonces')
      .withIndex('by_nonceHash', (q) => q.eq('nonceHash', nonceHash))
      .unique();
    if (!row) return false;
    await ctx.db.delete(row._id);
    return row.expiresAt > Date.now();
  },
});

export const keepAppleGrant = internalMutation({
  args: { userId: v.id('users'), sub: v.string(), clientId: v.string(), refreshToken: v.string() },
  returns: v.null(),
  handler: async (ctx, grant) => {
    const kept = await ctx.db
      .query('appleGrants')
      .withIndex('by_userId', (q) => q.eq('userId', grant.userId))
      .take(16);
    for (const old of kept) if (old.sub === grant.sub && old.clientId === grant.clientId) await ctx.db.delete(old._id);
    const refreshToken = await seal(ctx, grant.userId, 'appleGrants', 'refreshToken', grant.refreshToken);
    await ctx.db.insert('appleGrants', { ...grant, refreshToken, createdAt: Date.now() });
    return null;
  },
});

const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';

export async function signInWithIdToken(
  ctx: GenericActionCtx<DataModel>,
  provider: IdProvider,
  params: Record<string, unknown>,
): Promise<{ userId: Id<'users'> } | null> {
  const token = text(params.token, 8192);
  const nonce = text(params.nonce, 128);
  if (!token || !nonce) return null;
  if (!(await ctx.runMutation(internal.signin.consumeNonce, { nonce }))) {
    throw new ConvexError('That sign-in took too long. Try again.');
  }
  const who = await verifyIdToken(provider, token, nonce);
  const accountProvider = provider === 'apple' ? 'apple' : 'google';
  const name = provider === 'apple' ? text(params.name, 80) : (who.name ?? '');

  const existing = await retrieveAccount(ctx, { provider: accountProvider, account: { id: who.sub } }).catch(
    () => null,
  );
  const userId: Id<'users'> =
    existing?.user._id ??
    (
      await createAccount(ctx, {
        provider: accountProvider,
        account: { id: who.sub },
        profile: {
          ...(who.email ? { email: who.email } : {}),
          ...(name ? { name } : {}),
          ...(who.emailVerified ? { emailVerified: true } : {}),
        },
        shouldLinkViaEmail: who.emailVerified,
      })
    ).user._id;

  if (provider === 'apple') {
    const code = text(params.code, 512);
    const refreshToken = code ? await appleRefreshToken(code, who.audience) : null;
    if (refreshToken) {
      await ctx.runMutation(internal.signin.keepAppleGrant, {
        userId,
        sub: who.sub,
        clientId: who.audience,
        refreshToken,
      });
    }
  }
  return { userId };
}
