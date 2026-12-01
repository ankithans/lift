import { describe, expect, test } from 'vitest';
import {
  availableIn,
  budgetAt,
  type BudgetRow,
  daysInMonth,
  daysLeft,
  isTransferPair,
  partsOf,
  safeToSpend,
  spendOf,
  splitProblem,
  statusOf,
  totalsOf,
  transferMatch,
  type SpendRow,
} from './budget';
import { DEFAULT_CATEGORIES } from './categories';

const kinds = new Map(DEFAULT_CATEGORIES.map((c) => [c.key, c.kind]));
const kindOf = (key: string) => kinds.get(key);

const row = (r: Partial<SpendRow> & Pick<SpendRow, 'amountPaise'>): SpendRow => ({
  date: '2026-11-10',
  direction: 'debit',
  categoryKey: 'food',
  merchant: 'Swiggy',
  ...r,
});

describe('spend totals', () => {
  test('debits in spend categories are spend; credits in income categories are income', () => {
    const t = totalsOf(
      [
        row({ amountPaise: 45200 }),
        row({ amountPaise: 120000, categoryKey: 'groceries', merchant: 'BigBasket' }),
        row({ amountPaise: 500000, categoryKey: 'invest', merchant: 'Groww' }),
        row({ amountPaise: 9000000, direction: 'credit', categoryKey: 'salary', merchant: 'Acme' }),
        row({ amountPaise: 2000, direction: 'credit', categoryKey: 'refund' }),
      ],
      kindOf,
    );
    expect(t.spent).toBe(165200);
    expect(t.income).toBe(9002000);
    expect(t.byCategory.get('food')).toEqual({ paise: 45200, count: 1 });
    expect(t.byCategory.has('invest')).toBe(false);
  });

  test('a self-transfer is neither spend nor income, and is totalled on its own', () => {
    const rows = [
      row({ amountPaise: 1000000, categoryKey: 'other', merchant: 'To savings', selfTransfer: true }),
      row({
        amountPaise: 1000000,
        direction: 'credit',
        categoryKey: 'income',
        merchant: 'From current',
        selfTransfer: true,
      }),
      row({ amountPaise: 30000 }),
    ];
    const t = totalsOf(rows, kindOf);
    expect(t.spent).toBe(30000);
    expect(t.income).toBe(0);
    expect(t.transfers).toEqual({ paise: 1000000, count: 1 });
    expect(spendOf(rows[0], kindOf)).toBe(0);
    expect(partsOf(rows[0])).toEqual([]);
  });

  test('a split counts each part in its own category and the whole once in the total', () => {
    const bill = row({
      amountPaise: 250050,
      categoryKey: 'groceries',
      merchant: 'DMart',
      splits: [
        { amountPaise: 150050, categoryKey: 'groceries' },
        { amountPaise: 60000, categoryKey: 'shopping' },
        { amountPaise: 40000, categoryKey: 'invest' },
      ],
    });
    const t = totalsOf([bill], kindOf);
    expect(t.byCategory.get('groceries')?.paise).toBe(150050);
    expect(t.byCategory.get('shopping')?.paise).toBe(60000);
    expect(t.spent).toBe(210050);
    expect(spendOf(bill, kindOf)).toBe(210050);
    expect(t.byMerchant.get('dmart')).toEqual({ name: 'DMart', paise: 210050, count: 1 });
    const parts = partsOf(bill).reduce((n, p) => n + p.paise, 0);
    expect(parts).toBe(bill.amountPaise);
  });

  test('days hold money out and in', () => {
    const t = totalsOf(
      [
        row({ amountPaise: 100, date: '2026-11-01' }),
        row({ amountPaise: 250, date: '2026-11-01', direction: 'credit', categoryKey: 'salary' }),
        row({ amountPaise: 300, date: '2026-11-02' }),
      ],
      kindOf,
    );
    expect(t.byDay.get('2026-11-01')).toEqual({ out: 100, in: 250 });
    expect(t.byDay.get('2026-11-02')).toEqual({ out: 300, in: 0 });
  });
});

describe('splits', () => {
  test('the parts must add up to the transaction exactly, in whole paise', () => {
    expect(splitProblem(1000, [{ amountPaise: 600 }, { amountPaise: 400 }])).toBeNull();
    expect(splitProblem(1000, [{ amountPaise: 600 }, { amountPaise: 300 }])).toMatch(/less/);
    expect(splitProblem(1000, [{ amountPaise: 600 }, { amountPaise: 500 }])).toMatch(/more/);
    expect(splitProblem(1000, [{ amountPaise: 1000 }])).toMatch(/at least two/);
    expect(splitProblem(1000, [{ amountPaise: 999.5 }, { amountPaise: 0.5 }])).toMatch(/above zero/);
    expect(splitProblem(1000, [{ amountPaise: 1000 }, { amountPaise: 0 }])).toMatch(/above zero/);
    expect(
      splitProblem(
        11,
        Array.from({ length: 11 }, () => ({ amountPaise: 1 })),
      ),
    ).toMatch(/at most 10/);
  });
});

describe('self-transfers', () => {
  const debit = { id: 'a', date: '2026-11-10', amountPaise: 500000, direction: 'debit' as const, accountId: 'hdfc' };

  test('the other side is the same amount, the other way, in another account, within three days', () => {
    expect(
      isTransferPair(debit, { ...debit, id: 'b', direction: 'credit', accountId: 'icici', date: '2026-11-12' }),
    ).toBe(true);
    expect(isTransferPair(debit, { ...debit, id: 'b', direction: 'credit', accountId: 'hdfc' })).toBe(false);
    expect(isTransferPair(debit, { ...debit, id: 'b', direction: 'debit', accountId: 'icici' })).toBe(false);
    expect(
      isTransferPair(debit, { ...debit, id: 'b', direction: 'credit', accountId: 'icici', amountPaise: 500001 }),
    ).toBe(false);
    expect(
      isTransferPair(debit, { ...debit, id: 'b', direction: 'credit', accountId: 'icici', date: '2026-11-14' }),
    ).toBe(false);
  });

  test('the closest unmarked match wins', () => {
    const far = { ...debit, id: 'far', direction: 'credit' as const, accountId: 'icici', date: '2026-11-13' };
    const near = { ...far, id: 'near', date: '2026-11-11' };
    const marked = { ...far, id: 'marked', date: '2026-11-10', selfTransfer: true };
    expect(transferMatch(debit, [far, marked, near])?.id).toBe('near');
    expect(transferMatch(debit, [marked])).toBeNull();
  });
});

describe('budgets', () => {
  const rows: BudgetRow[] = [
    { categoryKey: 'food', from: '2026-09', monthlyPaise: 800000, rollover: false },
    { categoryKey: 'food', from: '2026-11', monthlyPaise: 1000000, rollover: false },
    { categoryKey: 'fun', from: '2026-10', monthlyPaise: 200000, rollover: false },
    { categoryKey: 'fun', from: '2026-12', monthlyPaise: 0, rollover: false },
  ];

  test('the budget in force is the latest set at or before the month; zero stops it', () => {
    expect(budgetAt(rows, 'food', '2026-08')).toBeNull();
    expect(budgetAt(rows, 'food', '2026-10')?.monthlyPaise).toBe(800000);
    expect(budgetAt(rows, 'food', '2026-11')?.monthlyPaise).toBe(1000000);
    expect(budgetAt(rows, 'food', '2027-03')?.monthlyPaise).toBe(1000000);
    expect(budgetAt(rows, 'fun', '2026-11')?.monthlyPaise).toBe(200000);
    expect(budgetAt(rows, 'fun', '2026-12')).toBeNull();
  });

  test('rollover is off by default: last month’s leftover does not carry', () => {
    const a = availableIn(rows, 'food', '2026-11', () => 0);
    expect(a).toEqual({ monthlyPaise: 1000000, carryPaise: 0, availablePaise: 1000000, rollover: false });
  });

  test('with rollover, leftover carries forward and overspend reduces next month, chained three months at most', () => {
    const roll: BudgetRow[] = [{ categoryKey: 'food', from: '2026-01', monthlyPaise: 1000000, rollover: true }];
    const spent: Record<string, number> = {
      '2026-07': 1000000,
      '2026-08': 900000,
      '2026-09': 1200000,
      '2026-10': 700000,
    };
    const a = availableIn(roll, 'food', '2026-11', (m) => spent[m] ?? 0);
    expect(a).toEqual({ monthlyPaise: 1000000, carryPaise: 200000, availablePaise: 1200000, rollover: true });
    const b = availableIn(roll, 'food', '2026-10', (m) => spent[m] ?? 0);
    expect(b?.carryPaise).toBe(-100000);
  });

  test('a rollover does not reach before the budget began', () => {
    const roll: BudgetRow[] = [{ categoryKey: 'food', from: '2026-11', monthlyPaise: 500000, rollover: true }];
    expect(availableIn(roll, 'food', '2026-11', () => 999)?.carryPaise).toBe(0);
    expect(availableIn(roll, 'food', '2026-12', () => 100000)?.carryPaise).toBe(400000);
  });

  test('status: near from 85%, over past what is available', () => {
    expect(statusOf(0, 1000)).toBe('ok');
    expect(statusOf(849, 1000)).toBe('ok');
    expect(statusOf(850, 1000)).toBe('near');
    expect(statusOf(1000, 1000)).toBe('near');
    expect(statusOf(1001, 1000)).toBe('over');
    expect(statusOf(1, 0)).toBe('over');
    expect(statusOf(0, -500)).toBe('over');
  });
});

describe('safe to spend today', () => {
  test('days in a month and days left, today included', () => {
    expect(daysInMonth('2026-02')).toBe(28);
    expect(daysInMonth('2028-02')).toBe(29);
    expect(daysInMonth('2026-11')).toBe(30);
    expect(daysLeft('2026-11-01')).toBe(30);
    expect(daysLeft('2026-11-30')).toBe(1);
  });

  test('what is left this morning, shared over the days left, minus what today spent', () => {
    const s = safeToSpend({
      availablePaise: 3000000,
      spentBeforeTodayPaise: 1200000,
      spentTodayPaise: 50000,
      today: '2026-11-21',
    });
    expect(s).toEqual({ todayPaise: 130000, perDayPaise: 180000, overPaise: 0, daysLeft: 10 });
  });

  test('rounds down to whole paise, never above what is left', () => {
    const s = safeToSpend({ availablePaise: 1000, spentBeforeTodayPaise: 0, spentTodayPaise: 0, today: '2026-11-28' });
    expect(s.perDayPaise).toBe(333);
    expect(s.perDayPaise * s.daysLeft).toBeLessThanOrEqual(1000);
  });

  test('today’s spend past its share leaves nothing for today', () => {
    const s = safeToSpend({
      availablePaise: 300000,
      spentBeforeTodayPaise: 0,
      spentTodayPaise: 50000,
      today: '2026-11-01',
    });
    expect(s.todayPaise).toBe(0);
    expect(s.overPaise).toBe(0);
  });

  test('over budget: nothing is safe, and it says by how much', () => {
    const s = safeToSpend({
      availablePaise: 100000,
      spentBeforeTodayPaise: 120000,
      spentTodayPaise: 5000,
      today: '2026-11-15',
    });
    expect(s).toEqual({ todayPaise: 0, perDayPaise: 0, overPaise: 25000, daysLeft: 16 });
  });
});
