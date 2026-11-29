/**
 * Device pairing: how the native app (mobile/) signs in without its own OAuth flow.
 *
 * 1. The device POSTs /app/pair/start and gets a short `code` plus a long `secret` it keeps.
 * 2. It opens lift.ankithans.com/pair/<code> in a browser; the person, signed in there, approves it.
 *    Approving mints an ordinary API token (Settings → AI access lists and revokes it).
 * 3. The device POSTs /app/pair/poll with the secret until it receives that token, which is then
 *    deleted here. The app calls the MCP tools with it, as any agent does.
 *
 * The code alone never yields a token: only the secret's holder can claim one, and only after a
 * signed-in person approved that code. Every pairing ends ten minutes after it started.
 */
import { getAuthUserId } from '@convex-dev/auth/server';
import { isRateLimitError, MINUTE, RateLimiter } from '@convex-dev/rate-limiter';
import { ConvexError, v } from 'convex/values';
import { components, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { action, httpAction, internalAction, internalMutation, query, type ActionCtx } from './_generated/server';
import { randomToken, sha256Hex } from './tokens';

export const PAIRING_TTL_MS = 10 * MINUTE;
// No 0/O, 1/I/L: the code is read off one screen and typed into another.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const limits = new RateLimiter(components.rateLimiter, {
  pairStart: { kind: 'token bucket', rate: 30, period: MINUTE, capacity: 10 },
  pairApprove: { kind: 'token bucket', rate: 10, period: MINUTE, capacity: 5 },
});

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

/** Accepts "abcd efgh", "ABCD-EFGH", "abcdefgh". */
export function normalizeCode(raw: string) {
  const plain = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return plain.length === 8 ? `${plain.slice(0, 4)}-${plain.slice(4)}` : null;
}

const appUrl = () => (process.env.SITE_URL ?? 'https://lift.ankithans.com').replace(/\/$/, '');

export const insert = internalMutation({
  args: { code: v.string(), secretHash: v.string(), deviceName: v.string() },
  returns: v.number(),
  handler: async (ctx, args) => {
    await limits.limit(ctx, 'pairStart', { throws: true });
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

/** The device's poll: the token once approved (and the row is gone), else where it stands. */
export const claim = internalMutation({
  args: { secretHash: v.string() },
  returns: v.union(
    v.object({ status: v.literal('pending'), code: v.string() }),
    v.object({ status: v.literal('approved'), token: v.string() }),
    v.object({ status: v.literal('expired') }),
  ),
  handler: async (ctx, { secretHash }) => {
    const row = await ctx.db.query('devicePairings').withIndex('by_secretHash', (q) => q.eq('secretHash', secretHash)).unique();
    if (!row) return { status: 'expired' as const };
    if (Date.now() - row.createdAt > PAIRING_TTL_MS) {
      await ctx.db.delete(row._id);
      return { status: 'expired' as const };
    }
    if (!row.token) return { status: 'pending' as const, code: row.code };
    await ctx.db.delete(row._id);
    return { status: 'approved' as const, token: row.token };
  },
});

/** What the web's approval page shows for a code. */
export const lookup = query({
  args: { code: v.string() },
  returns: v.union(
    v.null(),
    v.object({ code: v.string(), deviceName: v.string(), createdAt: v.number(), expiresAt: v.number(), approved: v.boolean() }),
  ),
  handler: async (ctx, { code }) => {
    const userId = await getAuthUserId(ctx);
    const normal = normalizeCode(code);
    if (!userId || !normal) return null;
    const row = await ctx.db.query('devicePairings').withIndex('by_code', (q) => q.eq('code', normal)).unique();
    if (!row || (row.approvedBy && row.approvedBy !== userId)) return null;
    return {
      code: row.code,
      deviceName: row.deviceName,
      createdAt: row.createdAt,
      expiresAt: row.createdAt + PAIRING_TTL_MS,
      approved: row.approvedBy === userId,
    };
  },
});

export const grant = internalMutation({
  args: { code: v.string(), userId: v.id('users'), token: v.string(), tokenHash: v.string(), prefix: v.string() },
  returns: v.object({ deviceName: v.string() }),
  handler: async (ctx, { code, userId, token, tokenHash, prefix }) => {
    await limits.limit(ctx, 'pairApprove', { key: userId, throws: true });
    const row = await ctx.db.query('devicePairings').withIndex('by_code', (q) => q.eq('code', code)).unique();
    if (!row || Date.now() - row.createdAt > PAIRING_TTL_MS) throw new ConvexError('This code has expired. Start again on the device.');
    if (row.approvedBy) {
      if (row.approvedBy === userId) return { deviceName: row.deviceName };
      throw new ConvexError('This code has expired. Start again on the device.');
    }
    await ctx.db.insert('apiTokens', {
      userId,
      name: `Lift app · ${row.deviceName}`.slice(0, 60),
      tokenHash,
      prefix,
      scopes: ['all'],
    });
    await ctx.db.patch(row._id, { approvedBy: userId, approvedAt: Date.now(), token });
    return { deviceName: row.deviceName };
  },
});

async function approveAs(ctx: ActionCtx, code: string, userId: Id<'users'>): Promise<{ deviceName: string }> {
  const normal = normalizeCode(code);
  if (!normal) throw new ConvexError('Enter the 8-character code the app shows.');
  const token = randomToken();
  return await ctx.runMutation(internal.pairing.grant, {
    code: normal,
    userId,
    token,
    tokenHash: await sha256Hex(token),
    prefix: token.slice(0, 10),
  });
}

/** The signed-in person approves the device showing `code`. */
export const approve = action({
  args: { code: v.string() },
  returns: v.object({ deviceName: v.string() }),
  handler: async (ctx, { code }): Promise<{ deviceName: string }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError('Sign in first.');
    return await approveAs(ctx, code, userId);
  },
});

/** For an operator (CLI) to approve a pairing as a given user, e.g. a simulator with no browser sign-in. */
export const approveForUser = internalAction({
  args: { code: v.string(), userId: v.id('users') },
  returns: v.object({ deviceName: v.string() }),
  handler: async (ctx, { code, userId }): Promise<{ deviceName: string }> => approveAs(ctx, code, userId),
});

// --- HTTP: what the device calls (no session; CORS open, like /mcp) -------------------------------

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS } });

async function body(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await req.json();
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const startHttp = httpAction(async (ctx, req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const b = (await body(req)) ?? {};
  const deviceName = (typeof b.device === 'string' ? b.device : '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'a device';
  const secretBytes = crypto.getRandomValues(new Uint8Array(32));
  const secret = btoa(String.fromCharCode(...secretBytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const code = randomCode();
  try {
    const expiresAt = await ctx.runMutation(internal.pairing.insert, { code, secretHash: await sha256Hex(secret), deviceName });
    return json({ code, secret, url: `${appUrl()}/pair/${code}`, expiresAt });
  } catch (e) {
    if (isRateLimitError(e)) return json({ error: 'Too many sign-in attempts. Wait a minute and try again.' }, 429);
    throw e;
  }
});

export const pollHttp = httpAction(async (ctx, req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const b = await body(req);
  const secret = typeof b?.secret === 'string' ? b.secret : '';
  if (secret.length < 20 || secret.length > 100) return json({ error: 'Bad request' }, 400);
  return json(await ctx.runMutation(internal.pairing.claim, { secretHash: await sha256Hex(secret) }));
});
