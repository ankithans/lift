import { v } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { access } from '../lib/access';
import { defineMutation, defineQuery } from '../lib/commands';
import { randomUrlSafe } from '../lib/crypto';
import { fail, own } from '../lib/util';
import { formatInr, isPaise } from '../money/amount';
import { isDate, isMonth, monthOf } from '../money/dates';
import { partsOf, spendOf, splitProblem, totalsOf, transferMatch, TRANSFER_WINDOW_DAYS } from '../money/budget';
import { budgetFocus, budgetsFor, dayRows, kindOfCats, monthRows, overNudge } from '../money/spend';
import { knownMerchant, maskText } from '../money/merchant';
import { categorize } from '../money/prepare';
import { channel, direction, split } from '../money/model';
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
  spendPaise: v.number(),
  selfTransfer: v.boolean(),
  transferPeerId: v.string(),
  splits: v.array(
    v.object({
      amountPaise: v.number(),
      categoryKey: v.string(),
      categoryName: v.string(),
      tint: v.string(),
      note: v.string(),
    }),
  ),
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
    spendPaise: spendOf(t, kindOfCats(cats)),
    selfTransfer: t.selfTransfer === true,
    transferPeerId: t.transferPeerId ?? '',
    splits: (t.splits ?? []).map((p) => ({
      amountPaise: p.amountPaise,
      categoryKey: p.categoryKey,
      categoryName: cats.get(p.categoryKey)?.name ?? 'Other',
      tint: cats.get(p.categoryKey)?.tint ?? 'area.c8',
      note: p.note ?? '',
    })),
  };
}

export const getMoneyOverview = defineQuery(MONEY, {
  name: 'get_money_overview',
  description:
    "The person's money at a glance for a month (YYYY-MM): how many transactions bank SMS alerts added in the last 24 hours (`fromAlerts`), spent (debits in spend categories, in integer paise; transfers between their own accounts excluded, split transactions counted by part), income, today's and yesterday's spend, the top categories, budgets (what's left, safe to spend today, any over), how many statements wait for review, and when they last imported one. `today` is their local date (YYYY-MM-DD). Start here before listing transactions.",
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
    hasBudgets: v.boolean(),
    safeTodayPaise: v.number(),
    budgetLeftPaise: v.number(),
    budgetLine: v.string(),
    overLine: v.string(),
    overCount: v.number(),
    fromAlerts: v.number(),
  }),
  run: async (ctx, { userId }, { month, today }) => {
    if (!isMonth(month)) fail('month must be YYYY-MM.');
    if (!isDate(today)) fail('today must be YYYY-MM-DD.');
    const cats = catMap(await categoriesOf(ctx, userId));
    const kindOf = kindOfCats(cats);
    const rows = await monthRows(ctx, userId, month);
    const totals = totalsOf(rows, kindOf);
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
    const todayPaise = totals.byDay.get(today)?.out ?? 0;
    const yesterdayRows =
      monthOf(yesterday) === month ? rows.filter((t) => t.date === yesterday) : await dayRows(ctx, userId, yesterday);
    const yesterdayTotals = totalsOf(yesterdayRows, kindOf);
    const yesterdayPaise = yesterdayTotals.spent;
    const statements = await ctx.db
      .query('moneyStatements')
      .withIndex('by_userId_and_createdAt', (q) => q.eq('userId', userId))
      .order('desc')
      .take(50);
    const reviewCount = statements.filter((s) => s.status === 'review' && s.rows > 0).length;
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
    const top = [...totals.byCategory.entries()]
      .sort((a, b) => b[1].paise - a[1].paise)
      .slice(0, 3)
      .map(([key, c]) => ({
        key,
        name: cats.get(key)?.name ?? 'Other',
        tint: cats.get(key)?.tint ?? 'area.c8',
        paise: c.paise,
      }));
    const budgets = await budgetsFor(ctx, userId, { month, today, cats, totals, rows });
    const hasBudgets = budgets.lines.length > 0 || budgets.overall !== null;
    const yesterdayTop = [...yesterdayTotals.byCategory.entries()]
      .filter(([key]) => budgets.lines.some((l) => l.key === key))
      .sort((a, b) => b[1].paise - a[1].paise)[0]?.[0];
    const budgetLine = hasBudgets ? budgetFocus(budgets, yesterdayTop ?? null) : '';
    const line = !anyTxn
      ? 'Import a bank statement to see where your money goes.'
      : budgetLine !== '' && monthOf(today) === month
        ? `${formatInr(yesterdayPaise, { short: true })} spent yesterday · ${budgetLine}`
        : `${formatInr(yesterdayPaise, { short: true })} spent yesterday · ${formatInr(totals.spent, { short: true })} this month`;
    const overLine = hasBudgets ? overNudge(budgets) : '';
    return {
      hasData: anyTxn,
      month,
      spentPaise: totals.spent,
      incomePaise: totals.income,
      todayPaise,
      yesterdayPaise,
      count: rows.length,
      top,
      reviewCount,
      lastImportAt: lastImport?.importedAt ?? 0,
      accounts: accounts.length,
      line,
      hasBudgets,
      safeTodayPaise: budgets.safe ? budgets.safe.todayPaise : -1,
      budgetLeftPaise: budgets.totalAvailablePaise - budgets.totalSpentPaise,
      budgetLine,
      overLine,
      overCount: (budgets.overall?.status === 'over' ? 1 : 0) + budgets.lines.filter((l) => l.status === 'over').length,
      fromAlerts: (
        await ctx.db
          .query('moneyAlerts')
          .withIndex('by_userId_and_createdAt', (q) => q.eq('userId', userId).gte('createdAt', Date.now() - DAY_MS))
          .take(100)
      ).filter((a) => a.status === 'added' || a.status === 'confirmed').length,
    };
  },
});

export const listTransactions = defineQuery(MONEY, {
  name: 'list_transactions',
  description:
    'Transactions, newest first. With `month` (YYYY-MM): that month, optionally only one `categoryKey` (a split transaction shows under each of its parts’ categories), or those whose merchant, narration or note contains `search`. Without `month`: the latest ones. Amounts are integer paise; `direction` is debit (money out) or credit (money in). Account numbers are only ever their last four digits.',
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
    if (categoryKey)
      rows = rows.filter((t) => partsOf(t).some((p) => p.categoryKey === categoryKey) || t.categoryKey === categoryKey);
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
    'Change a transaction’s merchant name, category or note (a new category replaces a split). `remember` makes the category this merchant’s from now on, and applies it to their recent transactions.',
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
      ...(a.categoryKey !== undefined ? { categoryKey: a.categoryKey, splits: undefined } : {}),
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
          r.direction === t.direction &&
          !r.selfTransfer &&
          !(r.splits && r.splits.length > 0)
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
    if (t.transferPeerId) {
      const peer = await ctx.db.get(t.transferPeerId);
      if (peer && peer.userId === userId) await ctx.db.patch(peer._id, { transferPeerId: undefined });
    }
    await ctx.db.delete(t._id);
    return null;
  },
});

export const splitTransaction = defineMutation(MONEY, {
  name: 'split_transaction',
  description:
    'Split one transaction across categories (a supermarket bill that was half groceries, half household). The parts, in integer paise, must add up to the transaction exactly; an empty list removes the split.',
  args: { id: v.string(), parts: v.array(split) },
  returns: v.object({ parts: v.number() }),
  run: async (ctx, { userId }, { id, parts }) => {
    const t = await own(ctx, userId, 'moneyTransactions', id);
    if (parts.length === 0) {
      await ctx.db.patch(t._id, { splits: undefined });
      return { parts: 0 };
    }
    if (t.selfTransfer) fail('A transfer between your accounts can’t be split.');
    const problem = splitProblem(t.amountPaise, parts);
    if (problem) fail(problem);
    await ensureCategories(ctx, userId);
    const cats = await categoriesOf(ctx, userId);
    const byKey = catMap(cats);
    for (const p of parts) {
      checkCategory(p.categoryKey, cats);
      if (t.direction === 'credit' && byKey.get(p.categoryKey)?.kind !== 'income')
        fail('Choose an income category for each part of this deposit.');
      if (t.direction === 'debit' && byKey.get(p.categoryKey)?.kind === 'income')
        fail('Choose a spending or investment category for each part of this payment.');
    }
    const clean = parts.map((p) => {
      const note = p.note?.replace(/\s+/g, ' ').trim().slice(0, 80);
      return { amountPaise: p.amountPaise, categoryKey: p.categoryKey, ...(note ? { note: maskText(note) } : {}) };
    });
    const largest = clean.reduce((a, b) => (b.amountPaise > a.amountPaise ? b : a));
    await ctx.db.patch(t._id, { splits: clean, categoryKey: largest.categoryKey });
    return { parts: clean.length };
  },
});

const transferSide = v.object({
  found: v.boolean(),
  id: v.string(),
  date: v.string(),
  amountPaise: v.number(),
  direction,
  merchant: v.string(),
  accountName: v.string(),
  last4: v.string(),
});

const noSide = {
  found: false,
  id: '',
  date: '',
  amountPaise: 0,
  direction: 'debit' as const,
  merchant: '',
  accountName: '',
  last4: '',
};

async function sideOf(ctx: QueryCtx, t: Doc<'moneyTransactions'>) {
  const account = t.accountId ? await ctx.db.get(t.accountId) : null;
  return {
    found: true,
    id: t._id,
    date: t.date,
    amountPaise: t.amountPaise,
    direction: t.direction,
    merchant: t.merchant,
    accountName: account?.name ?? (t.source === 'manual' ? 'Cash' : ''),
    last4: account?.last4 ?? '',
  };
}

const shiftDate = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

async function findPeer(ctx: QueryCtx, userId: Id<'users'>, t: Doc<'moneyTransactions'>) {
  const near = await ctx.db
    .query('moneyTransactions')
    .withIndex('by_userId_and_date', (q) =>
      q
        .eq('userId', userId)
        .gte('date', shiftDate(t.date, -TRANSFER_WINDOW_DAYS))
        .lte('date', shiftDate(t.date, TRANSFER_WINDOW_DAYS)),
    )
    .take(1000);
  const side = (d: Doc<'moneyTransactions'>) => ({
    id: d._id as string,
    date: d.date,
    amountPaise: d.amountPaise,
    direction: d.direction,
    selfTransfer: d.selfTransfer,
    ...(d.accountId ? { accountId: d.accountId as string } : {}),
  });
  const match = transferMatch(
    side(t),
    near.map((d) => ({ ...side(d), doc: d })),
  );
  return match?.doc ?? null;
}

export const getTransferMatch = defineQuery(MONEY, {
  name: 'get_transfer_match',
  description:
    'For one transaction, the other side of a likely transfer between the person’s own accounts: the same amount the other way, in another account, within three days. `found` is false when there is none (or it is already paired).',
  args: { id: v.string() },
  returns: transferSide,
  run: async (ctx, { userId }, { id }) => {
    const t = await own(ctx, userId, 'moneyTransactions', id);
    if (t.transferPeerId) {
      const peer = await ctx.db.get(t.transferPeerId);
      return peer && peer.userId === userId ? await sideOf(ctx, peer) : noSide;
    }
    if (t.selfTransfer) return noSide;
    const peer = await findPeer(ctx, userId, t);
    return peer ? await sideOf(ctx, peer) : noSide;
  },
});

export const markSelfTransfer = defineMutation(MONEY, {
  name: 'mark_self_transfer',
  description:
    'Mark a transaction as money moving between the person’s own accounts (on: true), so it counts as neither spend nor income, or unmark it (on: false). `peerId` marks the other side too (from get_transfer_match); unmarking one side unmarks both.',
  args: { id: v.string(), on: v.boolean(), peerId: v.optional(v.string()) },
  returns: v.object({ marked: v.number() }),
  run: async (ctx, { userId }, { id, on, peerId }) => {
    const t = await own(ctx, userId, 'moneyTransactions', id);
    if (!on) {
      await ctx.db.patch(t._id, { selfTransfer: undefined, transferPeerId: undefined });
      let marked = 1;
      if (t.transferPeerId) {
        const peer = await ctx.db.get(t.transferPeerId);
        if (peer && peer.userId === userId) {
          await ctx.db.patch(peer._id, { selfTransfer: undefined, transferPeerId: undefined });
          marked++;
        }
      }
      return { marked };
    }
    let peer: Doc<'moneyTransactions'> | null = null;
    if (peerId) {
      peer = await own(ctx, userId, 'moneyTransactions', peerId);
      if (peer._id === t._id || peer.direction === t.direction || peer.amountPaise !== t.amountPaise) {
        fail('The other side must be the same amount, the other way.');
      }
      if (peer.transferPeerId && peer.transferPeerId !== t._id)
        fail('That transaction is already paired with another.');
    }
    await ctx.db.patch(t._id, { selfTransfer: true, splits: undefined, ...(peer ? { transferPeerId: peer._id } : {}) });
    if (peer) await ctx.db.patch(peer._id, { selfTransfer: true, splits: undefined, transferPeerId: t._id });
    return { marked: peer ? 2 : 1 };
  },
});
