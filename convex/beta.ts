import { MINUTE, RateLimiter } from '@convex-dev/rate-limiter';
import { ConvexError, v, type Infer } from 'convex/values';
import { components } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { requireUser } from './lib/auth';
import { betaPlatform, betaStatus } from './schema';

const LIST_LIMIT = 2000;

const limits = new RateLimiter(components.rateLimiter, {
  betaJoinSignedOutShared: { kind: 'token bucket', rate: 60, period: MINUTE, capacity: 30, shards: 4 },
  betaJoinPerAddress: { kind: 'token bucket', rate: 3, period: MINUTE, capacity: 3 },
});

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@.]{2,}$/;

export function cleanEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

const cleanName = (raw: string) => raw.replace(/\s+/g, ' ').trim().slice(0, 80);
const cleanRef = (raw: string | undefined) => raw?.replace(/[^\w.:/-]/g, '').slice(0, 60) || undefined;

export const join = mutation({
  args: {
    name: v.string(),
    email: v.string(),
    platform: betaPlatform,
    usesAi: v.boolean(),
    whoop: v.boolean(),
    ref: v.optional(v.string()),
  },
  returns: v.object({ ok: v.literal(true) }),
  handler: async (ctx, args) => {
    const name = cleanName(args.name);
    const email = cleanEmail(args.email);
    if (!name) throw new ConvexError('Add your name.');
    if (!email) throw new ConvexError('That email address doesn’t look right.');
    const global = await limits.limit(ctx, 'betaJoinSignedOutShared');
    const one = await limits.limit(ctx, 'betaJoinPerAddress', { key: email });
    if (!global.ok || !one.ok) throw new ConvexError('Too many sign-ups right now. Try again in a minute.');

    const answers = { name, platform: args.platform, usesAi: args.usesAi, whoop: args.whoop };
    const existing = await ctx.db
      .query('betaSignups')
      .withIndex('by_email', (q) => q.eq('email', email))
      .unique();
    if (existing) await ctx.db.patch(existing._id, { ...answers, updatedAt: Date.now() });
    else await ctx.db.insert('betaSignups', { ...answers, email, ref: cleanRef(args.ref), status: 'waiting' });
    return { ok: true as const };
  },
});

async function adminId(ctx: QueryCtx | MutationCtx): Promise<Id<'users'> | null> {
  const userId = await requireUser(ctx);
  const user = await ctx.db.get(userId);
  const admins = (process.env.LIFT_ADMINS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return user?.email && admins.includes(user.email.toLowerCase()) ? userId : null;
}

async function requireAdmin(ctx: QueryCtx | MutationCtx): Promise<Id<'users'>> {
  const id = await adminId(ctx);
  if (!id) throw new ConvexError('Only Lift’s admins can do that.');
  return id;
}

const signup = v.object({
  _id: v.id('betaSignups'),
  _creationTime: v.number(),
  name: v.string(),
  email: v.string(),
  platform: betaPlatform,
  usesAi: v.boolean(),
  whoop: v.boolean(),
  ref: v.optional(v.string()),
  status: betaStatus,
  invitedAt: v.optional(v.number()),
  updatedAt: v.optional(v.number()),
});
export type BetaSignup = Infer<typeof signup>;

const view = (d: Doc<'betaSignups'>): BetaSignup => ({
  _id: d._id,
  _creationTime: d._creationTime,
  name: d.name,
  email: d.email,
  platform: d.platform,
  usesAi: d.usesAi,
  whoop: d.whoop,
  ref: d.ref,
  status: d.status,
  invitedAt: d.invitedAt,
  updatedAt: d.updatedAt,
});

export const admin = query({
  args: {},
  returns: v.union(
    v.object({ admin: v.literal(false) }),
    v.object({
      admin: v.literal(true),
      links: v.object({ ios: v.union(v.string(), v.null()), android: v.union(v.string(), v.null()) }),
      signups: v.array(signup),
      truncated: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    if (!(await adminId(ctx))) return { admin: false as const };
    const rows = await ctx.db
      .query('betaSignups')
      .order('desc')
      .take(LIST_LIMIT + 1);
    return {
      admin: true as const,
      links: { ios: process.env.BETA_TESTFLIGHT_URL || null, android: process.env.BETA_PLAY_URL || null },
      signups: rows.slice(0, LIST_LIMIT).map(view),
      truncated: rows.length > LIST_LIMIT,
    };
  },
});

export const setStatus = mutation({
  args: { ids: v.array(v.id('betaSignups')), status: betaStatus },
  returns: v.number(),
  handler: async (ctx, { ids, status }) => {
    await requireAdmin(ctx);
    if (ids.length > 500) throw new ConvexError('Mark at most 500 at a time.');
    let changed = 0;
    for (const id of ids) {
      const row = await ctx.db.get(id);
      if (!row || row.status === status) continue;
      await ctx.db.patch(id, {
        status,
        invitedAt: status === 'waiting' ? undefined : (row.invitedAt ?? Date.now()),
        updatedAt: Date.now(),
      });
      changed++;
    }
    return changed;
  },
});

export const remove = mutation({
  args: { id: v.id('betaSignups') },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    if (await ctx.db.get(id)) await ctx.db.delete(id);
    return null;
  },
});
