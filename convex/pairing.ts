/**
 * Device pairing: how the native app (mobile/) signs in without its own OAuth flow.
 *
 * 1. The device calls `start` and gets a short `code` plus a long `secret` it keeps.
 * 2. It opens lift.ankithans.com/pair/<code>; the person, signed in there, approves that code.
 * 3. The device watches `status` with its secret. Once approved, it signs in with Convex Auth's
 *    `device` provider (convex/auth.ts), which redeems the approval once and opens an ordinary
 *    session: the same short-lived JWT and rotating refresh token a browser gets, ended by sign-out.
 *
 * The code alone never signs anyone in: only the secret's holder can redeem it, only after a
 * signed-in person approved that code, and only once. Every pairing ends ten minutes after it started.
 */
import { getAuthUserId } from '@convex-dev/auth/server';
import { MINUTE, RateLimiter } from '@convex-dev/rate-limiter';
import { ConvexError, v } from 'convex/values';
import { components, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { action, internalMutation, mutation, query, type MutationCtx } from './_generated/server';
import { sha256Hex } from './tokens';

export const PAIRING_TTL_MS = 10 * MINUTE;
// No 0/O, 1/I/L: the code is read off one screen and typed into another.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const limits = new RateLimiter(components.rateLimiter, {
  // Signed out, there is no one to key on: a global bucket sharded so a burst cannot starve it.
  pairStart: { kind: 'token bucket', rate: 120, period: MINUTE, capacity: 40, shards: 4 },
  pairApprove: { kind: 'token bucket', rate: 10, period: MINUTE, capacity: 5 },
  pairRedeem: { kind: 'token bucket', rate: 20, period: MINUTE, capacity: 10 },
});

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

function randomSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Accepts "abcd efgh", "ABCD-EFGH", "abcdefgh". */
export function normalizeCode(raw: string) {
  const plain = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return plain.length === 8 ? `${plain.slice(0, 4)}-${plain.slice(4)}` : null;
}

const validSecret = (secret: string) => secret.length >= 40 && secret.length <= 64;
const appUrl = () => (process.env.SITE_URL ?? 'https://lift.ankithans.com').replace(/\/$/, '');
const cleanName = (raw: string) => raw.replace(/\s+/g, ' ').trim().slice(0, 40) || 'a device';

/** A device starts pairing: its code to show, and the secret only it keeps. */
export const start = action({
  args: { device: v.string() },
  returns: v.object({ code: v.string(), secret: v.string(), url: v.string(), expiresAt: v.number() }),
  handler: async (ctx, { device }): Promise<{ code: string; secret: string; url: string; expiresAt: number }> => {
    const secret = randomSecret();
    const code = randomCode();
    const expiresAt: number = await ctx.runMutation(internal.pairing.insert, {
      code,
      secretHash: await sha256Hex(secret),
      deviceName: cleanName(device),
    });
    return { code, secret, url: `${appUrl()}/pair/${code}`, expiresAt };
  },
});

export const insert = internalMutation({
  args: { code: v.string(), secretHash: v.string(), deviceName: v.string() },
  returns: v.number(),
  handler: async (ctx, args) => {
    const limited = await limits.limit(ctx, 'pairStart');
    if (!limited.ok) throw new ConvexError('Too many sign-in attempts. Wait a minute and try again.');
    const createdAt = Date.now();
    const id = await ctx.db.insert('devicePairings', { ...args, createdAt });
    await ctx.scheduler.runAfter(PAIRING_TTL_MS, internal.pairing.expire, { pairingId: id });
    return createdAt + PAIRING_TTL_MS;
  },
});

export const expire = internalMutation({
  args: { pairingId: v.id('devicePairings') },
  returns: v.null(),
  handler: async (ctx, { pairingId }) => {
    if (await ctx.db.get(pairingId)) await ctx.db.delete(pairingId);
    return null;
  },
});

/** Where the device's pairing stands, live: it signs in as soon as this says `approved`. */
export const status = query({
  args: { secret: v.string() },
  returns: v.union(v.literal('pending'), v.literal('approved'), v.literal('expired')),
  handler: async (ctx, { secret }) => {
    if (!validSecret(secret)) return 'expired' as const;
    const secretHash = await sha256Hex(secret);
    const row = await ctx.db
      .query('devicePairings')
      .withIndex('by_secretHash', (q) => q.eq('secretHash', secretHash))
      .unique();
    if (!row || Date.now() - row.createdAt > PAIRING_TTL_MS) return 'expired' as const;
    return row.approvedBy ? ('approved' as const) : ('pending' as const);
  },
});

/**
 * The `device` provider's check (convex/auth.ts): the approving person's id, once. The row is
 * deleted as it is redeemed, so a secret signs in at most one session.
 */
export const redeem = internalMutation({
  args: { secret: v.string() },
  returns: v.union(v.null(), v.object({ userId: v.id('users'), deviceName: v.string() })),
  handler: async (ctx, { secret }) => {
    if (!validSecret(secret)) return null;
    const limited = await limits.limit(ctx, 'pairRedeem');
    if (!limited.ok) return null;
    const secretHash = await sha256Hex(secret);
    const row = await ctx.db
      .query('devicePairings')
      .withIndex('by_secretHash', (q) => q.eq('secretHash', secretHash))
      .unique();
    if (!row || !row.approvedBy || Date.now() - row.createdAt > PAIRING_TTL_MS) return null;
    await ctx.db.delete(row._id);
    return { userId: row.approvedBy, deviceName: row.deviceName };
  },
});

/** What the web's approval page shows for a code. */
export const lookup = query({
  args: { code: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      code: v.string(),
      deviceName: v.string(),
      createdAt: v.number(),
      expiresAt: v.number(),
      approved: v.boolean(),
    }),
  ),
  handler: async (ctx, { code }) => {
    const userId = await getAuthUserId(ctx);
    const normal = normalizeCode(code);
    if (!userId || !normal) return null;
    const row = await ctx.db
      .query('devicePairings')
      .withIndex('by_code', (q) => q.eq('code', normal))
      .unique();
    if (!row || Date.now() - row.createdAt > PAIRING_TTL_MS || (row.approvedBy && row.approvedBy !== userId))
      return null;
    return {
      code: row.code,
      deviceName: row.deviceName,
      createdAt: row.createdAt,
      expiresAt: row.createdAt + PAIRING_TTL_MS,
      approved: row.approvedBy === userId,
    };
  },
});

async function approveAs(ctx: MutationCtx, code: string, userId: Id<'users'>) {
  const normal = normalizeCode(code);
  if (!normal) throw new ConvexError('Enter the 8-character code the app shows.');
  const limited = await limits.limit(ctx, 'pairApprove', { key: userId });
  if (!limited.ok) throw new ConvexError('Too many approvals. Wait a minute and try again.');
  const row = await ctx.db
    .query('devicePairings')
    .withIndex('by_code', (q) => q.eq('code', normal))
    .unique();
  const expired = new ConvexError('This code has expired. Start again on the device.');
  if (!row || Date.now() - row.createdAt > PAIRING_TTL_MS) throw expired;
  if (row.approvedBy && row.approvedBy !== userId) throw expired;
  if (!row.approvedBy) await ctx.db.patch(row._id, { approvedBy: userId, approvedAt: Date.now() });
  return { deviceName: row.deviceName };
}

/** The signed-in person approves the device showing `code`. */
export const approve = mutation({
  args: { code: v.string() },
  returns: v.object({ deviceName: v.string() }),
  handler: async (ctx, { code }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError('Sign in first.');
    return await approveAs(ctx, code, userId);
  },
});

/** For an operator (CLI) to approve a pairing as a given user, e.g. a simulator with no browser sign-in. */
export const approveForUser = internalMutation({
  args: { code: v.string(), userId: v.id('users') },
  returns: v.object({ deviceName: v.string() }),
  handler: async (ctx, { code, userId }) => approveAs(ctx, code, userId),
});
