import { v } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { access } from '../lib/access';
import { defineMutation, defineQuery } from '../lib/commands';
import { randomUrlSafe } from '../lib/crypto';
import { fail, own } from '../lib/util';
import { formatInr, isPaise } from '../money/amount';
import { isDate, isMonth, monthOf, nextMonth } from '../money/dates';
import { knownMerchant, maskText } from '../money/merchant';
import { categorize } from '../money/prepare';
import { channel, direction } from '../money/model';
import { catMap, categoriesOf, checkCategory, DAY_MS, ensureCategories, rulesOf, type Category } from '../money/store';

const MONEY = access('money', 'read');

const txnResult = v.object({
  id: v.string(),
  date: v.string(),
  amountPaise: v.number(),
  direction,
  merchant: v.string(),
  narration: v.string(),
  vpa: v.string(),
  channel,
  categoryKey: v.string(),
  categoryName: v.string(),
  tint: v.string(),
  kind: v.string(),
  note: v.string(),
  source: v.string(),
  accountId: v.string(),
  accountName: v.string(),
  last4: v.string(),
});

async function toResult(
  ctx: QueryCtx,
  t: Doc<'moneyTransactions'>,
  cats: Map<string, Category>,
  accounts: Map<string, Doc<'moneyAccounts'> | null>,
) {
  const cat = cats.get(t.categoryKey) ?? cats.get('other');
  let account: Doc<'moneyAccounts'> | null = null;
  if (t.accountId) {
    if (!accounts.has(t.accountId)) accounts.set(t.accountId, await ctx.db.get(t.accountId));
    account = accounts.get(t.accountId) ?? null;
  }
  return {
    id: t._id,
    date: t.date,
    amountPaise: t.amountPaise,
    direction: t.direction,
    merchant: t.merchant,
    narration: t.narration,
    vpa: t.vpa ?? '',
    channel: t.channel,
    categoryKey: t.categoryKey,
    categoryName: cat?.name ?? 'Other',
    tint: cat?.tint ?? 'area.c8',
    kind: cat?.kind ?? 'spend',
    note: t.note ?? '',
    source: t.source,
    accountId: account?._id ?? '',
    accountName: account?.name ?? (t.source === 'manual' ? 'Cash' : ''),
    last4: account?.last4 ?? '',
  };
}

async function monthRows(ctx: QueryCtx, userId: Id<'users'>, month: string) {
  return await ctx.db
    .query('moneyTransactions')
    .withIndex('by_userId_and_date', (q) =>
      q
        .eq('userId', userId)
        .gte('date', `${month}-01`)
        .lt('date', `${nextMonth(month)}-01`),
    )
    .order('desc')
    .take(3000);
}

const isSpend = (t: { direction: string; categoryKey: string }, cats: Map<string, Category>) =>
  t.direction === 'debit' && (cats.get(t.categoryKey)?.kind ?? 'spend') === 'spend';
const isIncome = (t: { direction: string; categoryKey: string }, cats: Map<string, Category>) =>
  t.direction === 'credit' && (cats.get(t.categoryKey)?.kind ?? 'income') === 'income';

export const getMoneyOverview = defineQuery(MONEY, {
  name: 'get_money_overview',
  description:
    "The person's money at a glance for a month (YYYY-MM): spent (debits in spend categories, in integer paise), income, today's and yesterday's spend, the top categories, how many statements wait for review, and when they last imported one. `today` is their local date (YYYY-MM-DD). Start here before listing transactions.",
  args: { month: v.string(), today: v.string() },
  returns: v.object({
    hasData: v.boolean(),
    month: v.string(),
    spentPaise: v.number(),
    incomePaise: v.number(),
    todayPaise: v.number(),
    yesterdayPaise: v.number(),
    count: v.number(),
    top: v.array(v.object({ key: v.string(), name: v.string(), tint: v.string(), paise: v.number() })),
    reviewCount: v.number(),
    lastImportAt: v.number(),
    accounts: v.number(),
    line: v.string(),
  }),
  run: async (ctx, { userId }, { month, today }) => {
    if (!isMonth(month)) fail('month must be YYYY-MM.');
    if (!isDate(today)) fail('today must be YYYY-MM-DD.');
    const cats = catMap(await categoriesOf(ctx, userId));
    const rows = await monthRows(ctx, userId, month);
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
    let spent = 0;
    let income = 0;
    let todayPaise = 0;
    let yesterdayPaise = 0;
    const byCat = new Map<string, number>();
    for (const t of rows) {
      if (isSpend(t, cats)) {
        spent += t.amountPaise;
        byCat.set(t.categoryKey, (byCat.get(t.categoryKey) ?? 0) + t.amountPaise);
        if (t.date === today) todayPaise += t.amountPaise;
        if (t.date === yesterday) yesterdayPaise += t.amountPaise;
      } else if (isIncome(t, cats)) income += t.amountPaise;
    }
    if (monthOf(yesterday) !== month) {
      const before = await ctx.db
        .query('moneyTransactions')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).eq('date', yesterday))
        .take(500);
      for (const t of before) if (isSpend(t, cats)) yesterdayPaise += t.amountPaise;
    }
    const statements = await ctx.db
      .query('moneyStatements')
      .withIndex('by_userId_and_createdAt', (q) => q.eq('userId', userId))
      .order('desc')
      .take(50);
    const reviewCount = statements.filter((s) => s.status === 'review').length;
    const lastImport = statements.find((s) => s.status === 'imported');
    const anyTxn =
      rows.length > 0 ||
      (await ctx.db
        .query('moneyTransactions')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId))
        .first()) !== null;
    const accounts = await ctx.db
      .query('moneyAccounts')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .take(50);
    const top = [...byCat.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([key, paise]) => ({
        key,
        name: cats.get(key)?.name ?? 'Other',
        tint: cats.get(key)?.tint ?? 'area.c8',
        paise,
      }));
    const line = !anyTxn
      ? 'Import a bank statement to see where your money goes.'
      : `${formatInr(yesterdayPaise, { short: true })} spent yesterday · ${formatInr(spent, { short: true })} this month`;
    return {
      hasData: anyTxn,
      month,
      spentPaise: spent,
      incomePaise: income,
      todayPaise,
      yesterdayPaise,
      count: rows.length,
      top,
      reviewCount,
      lastImportAt: lastImport?.importedAt ?? 0,
      accounts: accounts.length,
      line,
    };
  },
});

export const listTransactions = defineQuery(MONEY, {
  name: 'list_transactions',
  description:
    'Transactions, newest first. With `month` (YYYY-MM): that month, optionally only one `categoryKey`, or those whose merchant, narration or note contains `search`. Without `month`: the latest ones. Amounts are integer paise; `direction` is debit (money out) or credit (money in). Account numbers are only ever their last four digits.',
  args: {
    month: v.optional(v.string()),
    categoryKey: v.optional(v.string()),
    search: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    month: v.string(),
    items: v.array(txnResult),
    debitPaise: v.number(),
    creditPaise: v.number(),
    more: v.boolean(),
  }),
  run: async (ctx, { userId }, { month, categoryKey, search, limit }) => {
    const max = Math.max(1, Math.min(500, Math.round(limit ?? 300)));
    const cats = catMap(await categoriesOf(ctx, userId));
    let rows: Doc<'moneyTransactions'>[];
    if (month !== undefined && month !== '') {
      if (!isMonth(month)) fail('month must be YYYY-MM.');
      rows = await monthRows(ctx, userId, month);
    } else {
      rows = await ctx.db
        .query('moneyTransactions')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId))
        .order('desc')
        .take(max + 1);
    }
    if (categoryKey) rows = rows.filter((t) => t.categoryKey === categoryKey);
    const q = (search ?? '').trim().toLowerCase();
    if (q)
      rows = rows.filter((t) =>
        `${t.merchant} ${t.narration} ${t.note ?? ''} ${t.vpa ?? ''}`.toLowerCase().includes(q),
      );
    let debit = 0;
    let credit = 0;
    for (const t of rows) {
      if (t.direction === 'debit') debit += t.amountPaise;
      else credit += t.amountPaise;
    }
    const accounts = new Map<string, Doc<'moneyAccounts'> | null>();
    const items = [];
    for (const t of rows.slice(0, max)) items.push(await toResult(ctx, t, cats, accounts));
    return { month: month ?? '', items, debitPaise: debit, creditPaise: credit, more: rows.length > max };
  },
});

export const getTransaction = defineQuery(MONEY, {
  name: 'get_transaction',
  description:
    'One transaction by id: its amount (integer paise), merchant, category, note and the bank’s narration (long numbers masked).',
  args: { id: v.string() },
  returns: txnResult,
  run: async (ctx, { userId }, { id }) => {
    const t = await own(ctx, userId, 'moneyTransactions', id);
    return await toResult(ctx, t, catMap(await categoriesOf(ctx, userId)), new Map());
  },
});

export const listMoneyCategories = defineQuery(MONEY, {
  name: 'list_money_categories',
  description: 'The spending and income categories (key, name, kind: spend, income, transfer or invest).',
  args: {},
  returns: v.array(v.object({ key: v.string(), name: v.string(), kind: v.string(), tint: v.string() })),
  run: async (ctx, { userId }) => await categoriesOf(ctx, userId),
});

export const listMoneyAccounts = defineQuery(MONEY, {
  name: 'list_money_accounts',
  description:
    'Bank accounts, cards and UPI apps statements came from: name, bank, kind and the last four digits only.',
  args: {},
  returns: v.array(
    v.object({ id: v.string(), name: v.string(), institution: v.string(), kind: v.string(), last4: v.string() }),
  ),
  run: async (ctx, { userId }) => {
    const rows = await ctx.db
      .query('moneyAccounts')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .take(100);
    return rows.map((a) => ({ id: a._id, name: a.name, institution: a.institution, kind: a.kind, last4: a.last4 }));
  },
});

export const addTransaction = defineMutation(MONEY, {
  name: 'add_transaction',
  description: 'Add a transaction by hand: a date, an amount in integer paise, debit or credit, who, and a category.',
  args: {
    date: v.string(),
    amountPaise: v.number(),
    direction,
    merchant: v.string(),
    categoryKey: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  returns: v.object({ id: v.string(), categoryKey: v.string() }),
  run: async (ctx, { userId }, a) => {
    if (!isDate(a.date)) fail('Pick a date.');
    if (!isPaise(a.amountPaise) || a.amountPaise === 0) fail('Enter an amount above zero.');
    if (a.amountPaise > 100_000_000_00) fail('That amount is too large.');
    await ensureCategories(ctx, userId);
    const merchant =
      maskText(a.merchant.replace(/\s+/g, ' ').trim()).slice(0, 60) || (a.direction === 'debit' ? 'Cash' : 'Income');
    const cats = await categoriesOf(ctx, userId);
    let categoryKey = a.categoryKey ?? '';
    if (categoryKey) checkCategory(categoryKey, cats);
    else {
      categoryKey = categorize(
        { merchant, narration: merchant, direction: a.direction, channel: 'cash', ...knownCategory(merchant) },
        await rulesOf(ctx, userId),
      );
    }
    const note = a.note?.trim().slice(0, 280);
    const id = await ctx.db.insert('moneyTransactions', {
      userId,
      date: a.date,
      amountPaise: a.amountPaise,
      direction: a.direction,
      merchant,
      narration: '',
      channel: 'cash',
      categoryKey,
      ...(note ? { note } : {}),
      dedupHash: `manual:${randomUrlSafe(12)}`,
      source: 'manual',
      createdAt: Date.now(),
    });
    return { id, categoryKey };
  },
});

function knownCategory(merchant: string): { category?: string } {
  const category = knownMerchant(merchant)?.category;
  return category ? { category } : {};
}

export const updateTransaction = defineMutation(MONEY, {
  name: 'update_transaction',
  description:
    'Change a transaction’s merchant name, category or note. `remember` makes the category this merchant’s from now on, and applies it to their recent transactions.',
  args: {
    id: v.string(),
    merchant: v.optional(v.string()),
    categoryKey: v.optional(v.string()),
    note: v.optional(v.string()),
    remember: v.optional(v.boolean()),
  },
  returns: v.object({ updated: v.number() }),
  run: async (ctx, { userId }, a) => {
    const t = await own(ctx, userId, 'moneyTransactions', a.id);
    await ensureCategories(ctx, userId);
    const cats = await categoriesOf(ctx, userId);
    if (a.categoryKey !== undefined) checkCategory(a.categoryKey, cats);
    const merchant =
      a.merchant !== undefined ? maskText(a.merchant.replace(/\s+/g, ' ').trim()).slice(0, 60) : undefined;
    if (merchant === '') fail('A merchant needs a name.');
    const note = a.note !== undefined ? a.note.trim().slice(0, 280) : undefined;
    await ctx.db.patch(t._id, {
      ...(merchant !== undefined ? { merchant } : {}),
      ...(a.categoryKey !== undefined ? { categoryKey: a.categoryKey } : {}),
      ...(note !== undefined ? { note: note || undefined } : {}),
    });
    let updated = 1;
    if (a.remember && a.categoryKey !== undefined) {
      const name = (merchant ?? t.merchant).toLowerCase();
      const existing = await ctx.db
        .query('moneyCategoryRules')
        .withIndex('by_userId_and_match_and_pattern', (q) =>
          q.eq('userId', userId).eq('match', 'merchant').eq('pattern', name),
        )
        .first();
      if (existing) await ctx.db.patch(existing._id, { categoryKey: a.categoryKey, createdAt: Date.now() });
      else
        await ctx.db.insert('moneyCategoryRules', {
          userId,
          match: 'merchant',
          pattern: name,
          categoryKey: a.categoryKey,
          createdAt: Date.now(),
        });
      const recent = await ctx.db
        .query('moneyTransactions')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId))
        .order('desc')
        .take(1000);
      for (const r of recent) {
        if (
          r._id !== t._id &&
          r.merchant.toLowerCase() === name &&
          r.categoryKey !== a.categoryKey &&
          r.direction === t.direction
        ) {
          await ctx.db.patch(r._id, { categoryKey: a.categoryKey });
          updated++;
        }
      }
    }
    return { updated };
  },
});

export const deleteTransaction = defineMutation(MONEY, {
  name: 'delete_transaction',
  description: 'Delete one transaction. A statement imported again would add it back.',
  args: { id: v.string() },
  returns: v.null(),
  run: async (ctx, { userId }, { id }) => {
    const t = await own(ctx, userId, 'moneyTransactions', id);
    await ctx.db.delete(t._id);
    return null;
  },
});
