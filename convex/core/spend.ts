import { v } from 'convex/values';
import { access } from '../lib/access';
import { defineMutation, defineQuery } from '../lib/commands';
import { fail } from '../lib/util';
import { isPaise } from '../money/amount';
import { daysInMonth, OVERALL, totalsOf } from '../money/budget';
import { isDate, isMonth, prevMonth } from '../money/dates';
import { budgetsFor, kindOfCats, monthRows } from '../money/spend';
import { catMap, categoriesOf, checkCategory } from '../money/store';

const MONEY = access('money', 'read');

const budgetLine = v.object({
  key: v.string(),
  name: v.string(),
  tint: v.string(),
  monthlyPaise: v.number(),
  carryPaise: v.number(),
  availablePaise: v.number(),
  spentPaise: v.number(),
  leftPaise: v.number(),
  rollover: v.boolean(),
  status: v.union(v.literal('ok'), v.literal('near'), v.literal('over')),
});

function checkDates(month: string, today: string) {
  if (!isMonth(month)) fail('month must be YYYY-MM.');
  if (!isDate(today)) fail('today must be YYYY-MM-DD.');
}

const daysOf = (month: string, upTo: number) =>
  Array.from({ length: upTo }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);

export const getSpendBreakdown = defineQuery(MONEY, {
  name: 'get_spend_breakdown',
  description:
    "A month's spending (YYYY-MM) against the month before: spend by category (each with last month's and its budget), the top merchants, income against spend, and day by day the money out, money in, cumulative spend and the running net (the cash-flow line), with last month's cumulative spend for the same days. Integer paise. Transfers between the person's own accounts are left out and totalled separately. `today` (YYYY-MM-DD) ends the current month's days.",
  args: { month: v.string(), today: v.string() },
  returns: v.object({
    month: v.string(),
    hasData: v.boolean(),
    spentPaise: v.number(),
    incomePaise: v.number(),
    prevSpentPaise: v.number(),
    prevIncomePaise: v.number(),
    prevSamePointPaise: v.number(),
    count: v.number(),
    transfersPaise: v.number(),
    transferCount: v.number(),
    categories: v.array(
      v.object({
        key: v.string(),
        name: v.string(),
        tint: v.string(),
        paise: v.number(),
        prevPaise: v.number(),
        count: v.number(),
        budgetPaise: v.number(),
      }),
    ),
    merchants: v.array(v.object({ name: v.string(), paise: v.number(), count: v.number() })),
    days: v.array(
      v.object({
        date: v.string(),
        outPaise: v.number(),
        inPaise: v.number(),
        cumSpentPaise: v.number(),
        netPaise: v.number(),
        prevCumSpentPaise: v.number(),
      }),
    ),
    daysInMonth: v.number(),
  }),
  run: async (ctx, { userId }, { month, today }) => {
    checkDates(month, today);
    const cats = catMap(await categoriesOf(ctx, userId));
    const kindOf = kindOfCats(cats);
    const before = prevMonth(month);
    const rows = await monthRows(ctx, userId, month);
    const totals = totalsOf(rows, kindOf);
    const prev = totalsOf(await monthRows(ctx, userId, before), kindOf);
    const budgets = await budgetsFor(ctx, userId, { month, today, cats, totals, rows, prev });
    const length = daysInMonth(month);
    const thisMonth = today.slice(0, 7);
    const upTo = month === thisMonth ? Number(today.slice(8, 10)) : month < thisMonth ? length : 0;
    const prevLength = daysInMonth(before);
    let cum = 0;
    let net = 0;
    let prevCum = 0;
    const prevDays = daysOf(before, prevLength);
    const days = daysOf(month, upTo).map((date, i) => {
      const d = totals.byDay.get(date) ?? { out: 0, in: 0 };
      cum += d.out;
      net += d.in - d.out;
      if (i < prevLength) prevCum += prev.byDay.get(prevDays[i])?.out ?? 0;
      return { date, outPaise: d.out, inPaise: d.in, cumSpentPaise: cum, netPaise: net, prevCumSpentPaise: prevCum };
    });
    const keys = new Set([...totals.byCategory.keys(), ...prev.byCategory.keys()]);
    const categories = [...keys]
      .map((key) => ({
        key,
        name: cats.get(key)?.name ?? 'Other',
        tint: cats.get(key)?.tint ?? 'area.c8',
        paise: totals.byCategory.get(key)?.paise ?? 0,
        prevPaise: prev.byCategory.get(key)?.paise ?? 0,
        count: totals.byCategory.get(key)?.count ?? 0,
        budgetPaise: budgets.lines.find((l) => l.key === key)?.availablePaise ?? 0,
      }))
      .sort((a, b) => b.paise - a.paise || b.prevPaise - a.prevPaise);
    const merchants = [...totals.byMerchant.values()]
      .sort((a, b) => b.paise - a.paise)
      .slice(0, 5)
      .map(({ name, paise, count }) => ({ name, paise, count }));
    const anyTxn =
      rows.length > 0 ||
      (await ctx.db
        .query('moneyTransactions')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId))
        .first()) !== null;
    return {
      month,
      hasData: anyTxn,
      spentPaise: totals.spent,
      incomePaise: totals.income,
      prevSpentPaise: prev.spent,
      prevIncomePaise: prev.income,
      prevSamePointPaise: month === thisMonth ? prevCum : prev.spent,
      count: rows.length,
      transfersPaise: totals.transfers.paise,
      transferCount: totals.transfers.count,
      categories,
      merchants,
      days,
      daysInMonth: length,
    };
  },
});

export const getSpendCategory = defineQuery(MONEY, {
  name: 'get_spend_category',
  description:
    "One category's month (YYYY-MM): what it spent against last month and its budget, its top merchants, and its spend per week of the month. Integer paise; split transactions count only their part in this category. List its transactions with list_transactions and the same categoryKey.",
  args: { month: v.string(), categoryKey: v.string(), today: v.string() },
  returns: v.object({
    key: v.string(),
    name: v.string(),
    tint: v.string(),
    kind: v.string(),
    paise: v.number(),
    prevPaise: v.number(),
    count: v.number(),
    shareOfSpend: v.number(),
    budget: v.union(budgetLine, v.null()),
    merchants: v.array(v.object({ name: v.string(), paise: v.number(), count: v.number() })),
    weeks: v.array(v.object({ label: v.string(), paise: v.number() })),
  }),
  run: async (ctx, { userId }, { month, categoryKey, today }) => {
    checkDates(month, today);
    const list = await categoriesOf(ctx, userId);
    checkCategory(categoryKey, list);
    const cats = catMap(list);
    const kindOf = kindOfCats(cats);
    const rows = await monthRows(ctx, userId, month);
    const totals = totalsOf(rows, kindOf);
    const prev = totalsOf(await monthRows(ctx, userId, prevMonth(month)), kindOf);
    const merchants = new Map<string, { name: string; paise: number; count: number }>();
    const weeks = [0, 0, 0, 0, 0];
    for (const t of rows) {
      if (t.selfTransfer || t.direction !== 'debit') continue;
      const parts =
        t.splits && t.splits.length > 0 ? t.splits : [{ categoryKey: t.categoryKey, amountPaise: t.amountPaise }];
      const paise = parts.filter((p) => p.categoryKey === categoryKey).reduce((n, p) => n + p.amountPaise, 0);
      if (paise === 0) continue;
      const k = t.merchant.toLowerCase();
      const m = merchants.get(k) ?? { name: t.merchant, paise: 0, count: 0 };
      m.paise += paise;
      m.count++;
      merchants.set(k, m);
      weeks[Math.min(4, Math.floor((Number(t.date.slice(8, 10)) - 1) / 7))] += paise;
    }
    const length = daysInMonth(month);
    const weekLabels = ['1–7', '8–14', '15–21', '22–28', `29–${length}`];
    const budgets = await budgetsFor(ctx, userId, { month, today, cats, totals, rows, prev });
    const cat = cats.get(categoryKey);
    const spent = totals.byCategory.get(categoryKey);
    return {
      key: categoryKey,
      name: cat?.name ?? 'Other',
      tint: cat?.tint ?? 'area.c8',
      kind: cat?.kind ?? 'spend',
      paise: spent?.paise ?? 0,
      prevPaise: prev.byCategory.get(categoryKey)?.paise ?? 0,
      count: spent?.count ?? 0,
      shareOfSpend: totals.spent > 0 ? (spent?.paise ?? 0) / totals.spent : 0,
      budget: budgets.lines.find((l) => l.key === categoryKey) ?? null,
      merchants: [...merchants.values()].sort((a, b) => b.paise - a.paise).slice(0, 5),
      weeks: weekLabels
        .map((label, i) => ({ label, paise: weeks[i] }))
        .filter((w, i) => i < 4 || length > 28 || w.paise > 0),
    };
  },
});

export const listBudgets = defineQuery(MONEY, {
  name: 'list_budgets',
  description:
    "The person's budgets in a month (YYYY-MM): per category the monthly amount, what rolled over from last month (rollover is off unless they turned it on), what's available, spent and left, and whether it is ok, near (85%) or over; an overall budget (key 'all') when set; and, for the current month, safe to spend today (what's left shared over the days left, minus today's spend). Integer paise. `unbudgeted` lists spend categories with spending but no budget.",
  args: { month: v.string(), today: v.string() },
  returns: v.object({
    month: v.string(),
    lines: v.array(budgetLine),
    overall: v.union(budgetLine, v.null()),
    totalAvailablePaise: v.number(),
    totalSpentPaise: v.number(),
    safe: v.union(
      v.object({ todayPaise: v.number(), perDayPaise: v.number(), overPaise: v.number(), daysLeft: v.number() }),
      v.null(),
    ),
    unbudgeted: v.array(v.object({ key: v.string(), name: v.string(), tint: v.string(), spentPaise: v.number() })),
    spentPaise: v.number(),
  }),
  run: async (ctx, { userId }, { month, today }) => {
    checkDates(month, today);
    const cats = catMap(await categoriesOf(ctx, userId));
    const rows = await monthRows(ctx, userId, month);
    const totals = totalsOf(rows, kindOfCats(cats));
    const view = await budgetsFor(ctx, userId, { month, today, cats, totals, rows });
    const budgeted = new Set(view.lines.map((l) => l.key));
    const unbudgeted = [...cats.values()]
      .filter((c) => c.kind === 'spend' && !budgeted.has(c.key))
      .map((c) => ({ key: c.key, name: c.name, tint: c.tint, spentPaise: totals.byCategory.get(c.key)?.paise ?? 0 }))
      .sort((a, b) => b.spentPaise - a.spentPaise);
    return { month, ...view, unbudgeted, spentPaise: totals.spent };
  },
});

export const MAX_BUDGET_PAISE = 100_000_000_00;

export const setBudget = defineMutation(MONEY, {
  name: 'set_budget',
  description:
    "Set a category's monthly budget (integer paise) from a month (YYYY-MM) on; 0 stops it from that month. categoryKey 'all' is the budget for all spending together. Rollover (off by default) carries what's left, or what was overspent, into the next month.",
  args: {
    categoryKey: v.string(),
    month: v.string(),
    monthlyPaise: v.number(),
    rollover: v.optional(v.boolean()),
  },
  returns: v.object({ monthlyPaise: v.number() }),
  run: async (ctx, { userId }, a) => {
    if (!isMonth(a.month)) fail('month must be YYYY-MM.');
    if (!isPaise(a.monthlyPaise)) fail('A budget is a whole amount in paise, zero or more.');
    if (a.monthlyPaise > MAX_BUDGET_PAISE) fail('That budget is too large.');
    if (a.categoryKey !== OVERALL) {
      const cats = await categoriesOf(ctx, userId);
      checkCategory(a.categoryKey, cats);
      const kind = cats.find((c) => c.key === a.categoryKey)?.kind;
      if (kind !== undefined && kind !== 'spend') fail('Budgets are for spending categories.');
    }
    const { databaseQueries, documentsWritten } = await ctx.meta.getTransactionMetrics();
    const maxChanges = Math.max(0, Math.min(databaseQueries.remaining, documentsWritten.remaining) - 8);
    const rows = await ctx.db
      .query('moneyBudgets')
      .withIndex('by_userId_and_categoryKey_and_from', (q) =>
        q.eq('userId', userId).eq('categoryKey', a.categoryKey).gte('from', a.month),
      )
      .take(maxChanges + 1);
    if (rows.length > maxChanges) fail('Too many budget changes to replace at once. Start with a later month.');
    for (const r of rows) if (r.from !== a.month) await ctx.db.delete(r._id);
    const same = rows.find((r) => r.from === a.month);
    const earlier = await ctx.db
      .query('moneyBudgets')
      .withIndex('by_userId_and_categoryKey_and_from', (q) =>
        q.eq('userId', userId).eq('categoryKey', a.categoryKey).lt('from', a.month),
      )
      .order('desc')
      .first();
    const rollover = a.rollover ?? same?.rollover ?? earlier?.rollover ?? false;
    if (a.monthlyPaise === 0 && !earlier) {
      if (same) await ctx.db.delete(same._id);
      return { monthlyPaise: 0 };
    }
    const fields = { monthlyPaise: a.monthlyPaise, rollover, updatedAt: Date.now() };
    if (same) await ctx.db.patch(same._id, fields);
    else await ctx.db.insert('moneyBudgets', { userId, categoryKey: a.categoryKey, from: a.month, ...fields });
    return { monthlyPaise: a.monthlyPaise };
  },
});
