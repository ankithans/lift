import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { fail } from '../lib/util';
import { CATEGORY_KEYS, DEFAULT_CATEGORIES, type CategoryKind } from './categories';
import type { Rule } from './prepare';

export const DAY_MS = 86400000;
export const RAW_RETENTION_MS = 30 * DAY_MS;

export type Category = { key: string; name: string; kind: CategoryKind; tint: string };

export async function categoriesOf(ctx: QueryCtx, userId: Id<'users'>): Promise<Category[]> {
  const rows = await ctx.db
    .query('moneyCategories')
    .withIndex('by_userId_and_order', (q) => q.eq('userId', userId))
    .take(200);
  if (rows.length === 0) return DEFAULT_CATEGORIES;
  return rows.map(({ key, name, kind, tint }) => ({ key, name, kind, tint }));
}

export async function ensureCategories(ctx: MutationCtx, userId: Id<'users'>) {
  const any = await ctx.db
    .query('moneyCategories')
    .withIndex('by_userId_and_order', (q) => q.eq('userId', userId))
    .first();
  if (any) return;
  for (const [order, c] of DEFAULT_CATEGORIES.entries()) {
    await ctx.db.insert('moneyCategories', { userId, ...c, order, builtIn: true });
  }
}

export async function rulesOf(ctx: QueryCtx, userId: Id<'users'>): Promise<Rule[]> {
  const rows = await ctx.db
    .query('moneyCategoryRules')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .order('desc')
    .take(500);
  return rows.map(({ match, pattern, categoryKey }) => ({ match, pattern, categoryKey }));
}

export const INSTITUTION_NAMES: Record<Doc<'moneyAccounts'>['institution'], string> = {
  hdfc: 'HDFC Bank',
  icici: 'ICICI Bank',
  sbi: 'SBI',
  axis: 'Axis Bank',
  kotak: 'Kotak',
  phonepe: 'PhonePe',
  gpay: 'Google Pay',
  paytm: 'Paytm',
  cash: 'Cash',
  other: 'Account',
};

export async function accountFor(
  ctx: MutationCtx,
  userId: Id<'users'>,
  a: Pick<Doc<'moneyAccounts'>, 'institution' | 'kind' | 'last4'>,
) {
  const last4 = /^\d{4}$/.test(a.last4) ? a.last4 : '';
  const found = await ctx.db
    .query('moneyAccounts')
    .withIndex('by_userId_and_institution_and_last4', (q) =>
      q.eq('userId', userId).eq('institution', a.institution).eq('last4', last4),
    )
    .first();
  return found?._id ?? (await addAccount(ctx, userId, { ...a, last4 }));
}

export async function addAccount(
  ctx: MutationCtx,
  userId: Id<'users'>,
  { institution, kind, last4 }: Pick<Doc<'moneyAccounts'>, 'institution' | 'kind' | 'last4'>,
) {
  const name = `${INSTITUTION_NAMES[institution]}${kind === 'card' ? ' card' : ''}`;
  return await ctx.db.insert('moneyAccounts', { userId, name, institution, kind, last4, createdAt: Date.now() });
}

export const catMap = (cats: Category[]) => new Map(cats.map((c) => [c.key, c]));

export function checkCategory(key: string, cats: Category[]) {
  if (!cats.some((c) => c.key === key) && !CATEGORY_KEYS.has(key)) fail(`There is no category ${key}.`);
}

export async function exactTransaction(
  ctx: QueryCtx,
  userId: Id<'users'>,
  l: { dedupHash: string; upiRef?: string; amountPaise: number; direction: string },
) {
  const same = await ctx.db
    .query('moneyTransactions')
    .withIndex('by_userId_and_dedupHash', (q) => q.eq('userId', userId).eq('dedupHash', l.dedupHash))
    .first();
  if (same) return same;
  if (!l.upiRef) return null;
  const upi = await ctx.db
    .query('moneyTransactions')
    .withIndex('by_userId_and_upiRef', (q) => q.eq('userId', userId).eq('upiRef', l.upiRef))
    .take(5);
  return upi.find((t) => t.amountPaise === l.amountPaise && t.direction === l.direction) ?? null;
}
