import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import type { Ctx } from '../lib/util';
import { linkBetween } from './gate';
import { MAX_DISPLAYS, MAX_PARTNERS, type Category } from './model';

export const linksOf = (ctx: Ctx, userId: Id<'users'>) =>
  ctx.db
    .query('partnerLinks')
    .withIndex('by_userId_and_partnerId', (q) => q.eq('userId', userId))
    .take(MAX_PARTNERS + 1);

export const displaysOf = (ctx: Ctx, userId: Id<'users'>) =>
  ctx.db
    .query('partnerDisplays')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .take(MAX_DISPLAYS + 1);

export function verifiedEmail(user: { email?: string; emailVerificationTime?: number } | null) {
  const email = user?.email?.trim().toLowerCase();
  return email && user?.emailVerificationTime !== undefined ? email : null;
}

export async function link(
  ctx: MutationCtx,
  a: { userId: Id<'users'>; shares: Category[] },
  b: { userId: Id<'users'>; shares: Category[] },
) {
  const since = Date.now();
  for (const [from, to] of [
    [a, b],
    [b, a],
  ]) {
    const existing = await linkBetween(ctx, from.userId, to.userId);
    if (existing) await ctx.db.patch(existing._id, { shares: from.shares });
    else await ctx.db.insert('partnerLinks', { userId: from.userId, partnerId: to.userId, shares: from.shares, since });
  }
}

async function offDisplays(ctx: MutationCtx, userId: Id<'users'>, gone: Id<'users'>) {
  for (const d of await displaysOf(ctx, userId))
    if (d.partnerIds?.includes(gone)) await ctx.db.patch(d._id, { partnerIds: d.partnerIds.filter((p) => p !== gone) });
}

export async function unlink(ctx: MutationCtx, a: Id<'users'>, b: Id<'users'>) {
  let removed = 0;
  for (const [from, to] of [
    [a, b],
    [b, a],
  ]) {
    const row = await linkBetween(ctx, from, to);
    if (row) {
      await ctx.db.delete(row._id);
      removed++;
    }
    await offDisplays(ctx, from, to);
  }
  return removed;
}

export async function forgetPartner(ctx: MutationCtx, userId: Id<'users'>, budget: number) {
  let deleted = 0;
  const pointing = await ctx.db
    .query('partnerLinks')
    .withIndex('by_partnerId', (q) => q.eq('partnerId', userId))
    .take(budget);
  for (const row of pointing) {
    await offDisplays(ctx, row.userId, userId);
    await ctx.db.delete(row._id);
    deleted++;
  }
  const email = verifiedEmail(await ctx.db.get(userId));
  if (email && deleted < budget)
    for (const invite of await ctx.db
      .query('partnerInvites')
      .withIndex('by_toEmail', (q) => q.eq('toEmail', email))
      .take(budget - deleted)) {
      await ctx.db.delete(invite._id);
      deleted++;
    }
  return deleted;
}
