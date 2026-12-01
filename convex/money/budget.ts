import type { CategoryKind } from './categories';
import { prevMonth } from './dates';

export type Part = { categoryKey: string; paise: number };

export type SpendRow = {
  date: string;
  amountPaise: number;
  direction: 'debit' | 'credit';
  categoryKey: string;
  merchant: string;
  selfTransfer?: boolean;
  splits?: { amountPaise: number; categoryKey: string }[];
};

export type KindOf = (categoryKey: string) => CategoryKind | undefined;

export function partsOf(t: SpendRow): Part[] {
  if (t.selfTransfer) return [];
  if (t.splits && t.splits.length > 0)
    return t.splits.map((s) => ({ categoryKey: s.categoryKey, paise: s.amountPaise }));
  return [{ categoryKey: t.categoryKey, paise: t.amountPaise }];
}

export function spendOf(t: SpendRow, kindOf: KindOf): number {
  if (t.direction !== 'debit') return 0;
  let n = 0;
  for (const p of partsOf(t)) if ((kindOf(p.categoryKey) ?? 'spend') === 'spend') n += p.paise;
  return n;
}

export function incomeOf(t: SpendRow, kindOf: KindOf): number {
  if (t.direction !== 'credit') return 0;
  let n = 0;
  for (const p of partsOf(t)) if ((kindOf(p.categoryKey) ?? 'income') === 'income') n += p.paise;
  return n;
}

export type MonthTotals = {
  spent: number;
  income: number;
  count: number;
  byCategory: Map<string, { paise: number; count: number }>;
  byMerchant: Map<string, { name: string; paise: number; count: number }>;
  byDay: Map<string, { out: number; in: number }>;
  transfers: { paise: number; count: number };
};

export function totalsOf(rows: readonly SpendRow[], kindOf: KindOf): MonthTotals {
  const totals: MonthTotals = {
    spent: 0,
    income: 0,
    count: rows.length,
    byCategory: new Map(),
    byMerchant: new Map(),
    byDay: new Map(),
    transfers: { paise: 0, count: 0 },
  };
  for (const t of rows) {
    if (t.selfTransfer) {
      if (t.direction === 'debit') {
        totals.transfers.paise += t.amountPaise;
        totals.transfers.count++;
      }
      continue;
    }
    const day = totals.byDay.get(t.date) ?? { out: 0, in: 0 };
    if (t.direction === 'debit') {
      let spent = 0;
      for (const p of partsOf(t)) {
        if ((kindOf(p.categoryKey) ?? 'spend') !== 'spend') continue;
        spent += p.paise;
        const c = totals.byCategory.get(p.categoryKey) ?? { paise: 0, count: 0 };
        c.paise += p.paise;
        c.count++;
        totals.byCategory.set(p.categoryKey, c);
      }
      if (spent > 0) {
        totals.spent += spent;
        day.out += spent;
        const key = t.merchant.toLowerCase();
        const m = totals.byMerchant.get(key) ?? { name: t.merchant, paise: 0, count: 0 };
        m.paise += spent;
        m.count++;
        totals.byMerchant.set(key, m);
      }
    } else {
      const income = incomeOf(t, kindOf);
      totals.income += income;
      day.in += income;
    }
    totals.byDay.set(t.date, day);
  }
  return totals;
}

export const MAX_SPLIT_PARTS = 10;

export function splitProblem(totalPaise: number, parts: readonly { amountPaise: number }[]): string | null {
  if (parts.length < 2) return 'A split needs at least two parts.';
  if (parts.length > MAX_SPLIT_PARTS) return `A split has at most ${MAX_SPLIT_PARTS} parts.`;
  let sum = 0;
  for (const p of parts) {
    if (!Number.isSafeInteger(p.amountPaise) || p.amountPaise <= 0) return 'Each part needs an amount above zero.';
    sum += p.amountPaise;
  }
  if (sum !== totalPaise) {
    const diff = totalPaise - sum;
    return diff > 0
      ? 'The parts add up to less than the transaction.'
      : 'The parts add up to more than the transaction.';
  }
  return null;
}

export const TRANSFER_WINDOW_DAYS = 3;

export type TransferSide = {
  id: string;
  date: string;
  amountPaise: number;
  direction: 'debit' | 'credit';
  accountId?: string;
  selfTransfer?: boolean;
};

const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86400000);

export function isTransferPair(a: TransferSide, b: TransferSide): boolean {
  if (a.id === b.id || a.direction === b.direction || a.amountPaise !== b.amountPaise) return false;
  if (a.accountId !== undefined && a.accountId === b.accountId) return false;
  return Math.abs(dayNumber(a.date) - dayNumber(b.date)) <= TRANSFER_WINDOW_DAYS;
}

export function transferMatch<T extends TransferSide>(a: TransferSide, candidates: readonly T[]): T | null {
  let best: T | null = null;
  for (const c of candidates) {
    if (c.selfTransfer || !isTransferPair(a, c)) continue;
    const gap = Math.abs(dayNumber(a.date) - dayNumber(c.date));
    if (!best || gap < Math.abs(dayNumber(a.date) - dayNumber(best.date))) best = c;
  }
  return best;
}

export const OVERALL = 'all';

export const ROLLOVER_MONTHS = 3;

export type BudgetRow = { categoryKey: string; from: string; monthlyPaise: number; rollover: boolean };

export function budgetAt(rows: readonly BudgetRow[], key: string, month: string): BudgetRow | null {
  let best: BudgetRow | null = null;
  for (const r of rows) {
    if (r.categoryKey !== key || r.from > month) continue;
    if (!best || r.from > best.from) best = r;
  }
  return best && best.monthlyPaise > 0 ? best : null;
}

export type Available = { monthlyPaise: number; carryPaise: number; availablePaise: number; rollover: boolean };

export function availableIn(
  rows: readonly BudgetRow[],
  key: string,
  month: string,
  spentIn: (month: string, key: string) => number,
  depth = ROLLOVER_MONTHS,
): Available | null {
  const b = budgetAt(rows, key, month);
  if (!b) return null;
  let carry = 0;
  if (b.rollover && depth > 0) {
    const before = prevMonth(month);
    const prev = availableIn(rows, key, before, spentIn, depth - 1);
    if (prev) carry = prev.availablePaise - spentIn(before, key);
  }
  return {
    monthlyPaise: b.monthlyPaise,
    carryPaise: carry,
    availablePaise: b.monthlyPaise + carry,
    rollover: b.rollover,
  };
}

export function rolloverMonths(month: string, depth = ROLLOVER_MONTHS): string[] {
  const out: string[] = [];
  let m = month;
  for (let i = 0; i < depth; i++) {
    m = prevMonth(m);
    out.unshift(m);
  }
  return out;
}

export type BudgetStatus = 'ok' | 'near' | 'over';

export function statusOf(spentPaise: number, availablePaise: number): BudgetStatus {
  if (spentPaise > availablePaise) return 'over';
  if (availablePaise > 0 && spentPaise * 100 >= availablePaise * 85) return 'near';
  return 'ok';
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function daysLeft(today: string): number {
  return daysInMonth(today.slice(0, 7)) - Number(today.slice(8, 10)) + 1;
}

export type Safe = {
  todayPaise: number;
  perDayPaise: number;
  overPaise: number;
  daysLeft: number;
};

export function safeToSpend(a: {
  availablePaise: number;
  spentBeforeTodayPaise: number;
  spentTodayPaise: number;
  today: string;
}): Safe {
  const left = daysLeft(a.today);
  const remaining = a.availablePaise - a.spentBeforeTodayPaise;
  if (remaining <= 0) {
    return { todayPaise: 0, perDayPaise: 0, overPaise: a.spentTodayPaise - remaining, daysLeft: left };
  }
  const perDay = Math.floor(remaining / left);
  const over = Math.max(0, a.spentTodayPaise - remaining);
  return { todayPaise: Math.max(0, perDay - a.spentTodayPaise), perDayPaise: perDay, overPaise: over, daysLeft: left };
}
