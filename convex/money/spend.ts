import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { fail } from '../lib/util';
import { formatInr } from './amount';
import {
  availableIn,
  budgetAt,
  type BudgetRow,
  type BudgetStatus,
  type KindOf,
  type MonthTotals,
  OVERALL,
  partsOf,
  rolloverMonths,
  safeToSpend,
  statusOf,
  totalsOf,
} from './budget';
import { nextMonth, prevMonth } from './dates';
import type { Category } from './store';

const METRICS_INTERVAL = 128;
const REPORT_RESERVE = { documents: 1024, bytes: 2 * 1024 * 1024 };

async function reportRows<T>(ctx: QueryCtx, range: AsyncIterable<T>): Promise<T[]> {
  const rows: T[] = [];
  for await (const row of range) {
    rows.push(row);
    if (rows.length % METRICS_INTERVAL !== 0) continue;
    const { documentsRead, bytesRead } = await ctx.meta.getTransactionMetrics();
    if (documentsRead.remaining < REPORT_RESERVE.documents || bytesRead.remaining < REPORT_RESERVE.bytes) {
      fail('This report has too many entries to show an accurate total. Check recent transactions instead.');
    }
  }
  return rows;
}

export function dayRows(ctx: QueryCtx, userId: Id<'users'>, date: string) {
  const range = ctx.db
    .query('moneyTransactions')
    .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).eq('date', date));
  return reportRows(ctx, range);
}

export function monthRows(ctx: QueryCtx, userId: Id<'users'>, month: string) {
  const range = ctx.db
    .query('moneyTransactions')
    .withIndex('by_userId_and_date', (q) =>
      q
        .eq('userId', userId)
        .gte('date', `${month}-01`)
        .lt('date', `${nextMonth(month)}-01`),
    )
    .order('desc');
  return reportRows(ctx, range);
}

export const kindOfCats =
  (cats: Map<string, Category>): KindOf =>
  (key) =>
    cats.get(key)?.kind;

export async function budgetRowsOf(ctx: QueryCtx, userId: Id<'users'>): Promise<BudgetRow[]> {
  const range = ctx.db
    .query('moneyBudgets')
    .withIndex('by_userId_and_categoryKey_and_from', (q) => q.eq('userId', userId));
  const rows = await reportRows(ctx, range);
  return rows.map(({ categoryKey, from, monthlyPaise, rollover }) => ({ categoryKey, from, monthlyPaise, rollover }));
}

export type BudgetLine = {
  key: string;
  name: string;
  tint: string;
  monthlyPaise: number;
  carryPaise: number;
  availablePaise: number;
  spentPaise: number;
  leftPaise: number;
  rollover: boolean;
  status: BudgetStatus;
};

export type BudgetView = {
  lines: BudgetLine[];
  overall: BudgetLine | null;
  totalAvailablePaise: number;
  totalSpentPaise: number;
  safe: { todayPaise: number; perDayPaise: number; overPaise: number; daysLeft: number } | null;
};

export async function budgetsFor(
  ctx: QueryCtx,
  userId: Id<'users'>,
  a: {
    month: string;
    today: string;
    cats: Map<string, Category>;
    totals: MonthTotals;
    rows: readonly Doc<'moneyTransactions'>[];
    prev?: MonthTotals;
  },
): Promise<BudgetView> {
  const budgets = await budgetRowsOf(ctx, userId);
  const kindOf = kindOfCats(a.cats);
  const keys = [...new Set(budgets.map((b) => b.categoryKey))];
  const spentMonths = new Map<string, MonthTotals>([[a.month, a.totals]]);
  if (a.prev) spentMonths.set(prevMonth(a.month), a.prev);
  let rolling = keys.filter((key) => budgetAt(budgets, key, a.month)?.rollover);
  for (const m of rolloverMonths(a.month).reverse()) {
    rolling = rolling.filter((key) => budgetAt(budgets, key, m));
    if (rolling.length === 0) break;
    if (!spentMonths.has(m)) spentMonths.set(m, totalsOf(await monthRows(ctx, userId, m), kindOf));
    rolling = rolling.filter((key) => budgetAt(budgets, key, m)?.rollover);
  }
  const spentIn = (month: string, key: string) => {
    const t = spentMonths.get(month);
    if (!t) return 0;
    return key === OVERALL ? t.spent : (t.byCategory.get(key)?.paise ?? 0);
  };
  const lineOf = (key: string): BudgetLine | null => {
    const av = availableIn(budgets, key, a.month, spentIn);
    if (!av) return null;
    const spent = spentIn(a.month, key);
    const cat = a.cats.get(key);
    return {
      key,
      name: key === OVERALL ? 'Everything' : (cat?.name ?? key),
      tint: key === OVERALL ? 'accent' : (cat?.tint ?? 'area.c8'),
      monthlyPaise: av.monthlyPaise,
      carryPaise: av.carryPaise,
      availablePaise: av.availablePaise,
      spentPaise: spent,
      leftPaise: av.availablePaise - spent,
      rollover: av.rollover,
      status: statusOf(spent, av.availablePaise),
    };
  };
  const overall = lineOf(OVERALL);
  const order = [...a.cats.keys()];
  const lines = keys
    .filter((k) => k !== OVERALL && a.cats.get(k)?.kind !== 'income')
    .map(lineOf)
    .filter((l): l is BudgetLine => l !== null)
    .sort((x, y) => order.indexOf(x.key) - order.indexOf(y.key));
  const totalAvailable = overall ? overall.availablePaise : lines.reduce((n, l) => n + l.availablePaise, 0);
  const budgeted = new Set(lines.map((l) => l.key));
  const counts = (key: string) => overall !== null || budgeted.has(key);
  const totalSpent = overall ? overall.spentPaise : lines.reduce((n, l) => n + l.spentPaise, 0);
  let safe: BudgetView['safe'] = null;
  if (a.today.slice(0, 7) === a.month && (overall || lines.length > 0)) {
    let spentToday = 0;
    for (const t of a.rows) {
      if (t.date !== a.today || t.direction !== 'debit') continue;
      for (const p of partsOf(t)) {
        if ((kindOf(p.categoryKey) ?? 'spend') === 'spend' && counts(p.categoryKey)) spentToday += p.paise;
      }
    }
    safe = safeToSpend({
      availablePaise: totalAvailable,
      spentBeforeTodayPaise: totalSpent - spentToday,
      spentTodayPaise: spentToday,
      today: a.today,
    });
  }
  return { lines, overall, totalAvailablePaise: totalAvailable, totalSpentPaise: totalSpent, safe };
}

export function budgetFocus(view: BudgetView, focusKey: string | null): string {
  const over = view.lines.filter((l) => l.status === 'over');
  if (over.length > 0) {
    const l = over.sort((x, y) => x.leftPaise - y.leftPaise)[0];
    return `${l.name} is ${formatInr(-l.leftPaise, { short: true })} over budget`;
  }
  const pick =
    view.lines.find((l) => l.key === focusKey) ??
    [...view.lines].sort((x, y) => x.leftPaise / (x.availablePaise || 1) - y.leftPaise / (y.availablePaise || 1))[0];
  if (pick) return `${formatInr(Math.max(0, pick.leftPaise), { short: true })} left in ${pick.name} this month`;
  if (view.overall) {
    return view.overall.leftPaise >= 0
      ? `${formatInr(view.overall.leftPaise, { short: true })} left this month`
      : `${formatInr(-view.overall.leftPaise, { short: true })} over this month’s budget`;
  }
  return '';
}

export function overNudge(view: BudgetView): string {
  const over = [
    ...(view.overall?.status === 'over' ? [view.overall] : []),
    ...view.lines.filter((l) => l.status === 'over'),
  ];
  if (over.length === 0) return '';
  const first = over[0];
  const what = first.key === OVERALL ? 'this month’s budget' : `${first.name}`;
  const more = over.length > 1 ? ` and ${over.length - 1} more` : '';
  return `Over budget: ${what} by ${formatInr(-first.leftPaise, { short: true })}${more}.`;
}
