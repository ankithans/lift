/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { expect, test } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const dates = { month: '2026-11', today: '2026-11-30' };

async function fixture(transactionLimits: true | { documentsRead?: number; bytesRead?: number } = true) {
  const t = convexTest({ schema, modules, transactionLimits });
  const userId = await t.run((ctx) => ctx.db.insert('users', {}));
  const user = t.withIdentity({ subject: `${userId}|session` });
  async function statement(date: string, rows: number, amountPaise = 100) {
    await t.run(async (ctx) => {
      const statementId = await ctx.db.insert('moneyStatements', {
        userId,
        fileName: 'bank.csv',
        format: 'csv',
        institution: 'sbi',
        status: 'imported',
        fileHash: date,
        rows,
        fresh: rows,
        duplicates: 0,
        merchantCoverage: 100,
        keepRaw: false,
        createdAt: 1,
      });
      for (let i = 0; i < rows; i++) {
        await ctx.db.insert('moneyTransactions', {
          userId,
          date,
          amountPaise,
          direction: 'debit',
          merchant: 'Cafe',
          narration: 'Cafe',
          channel: 'upi',
          categoryKey: 'food',
          dedupHash: `${date}-${i}`,
          source: 'statement',
          statementId,
          createdAt: i,
        });
      }
    });
  }
  return { user, userId, statement, t };
}

test('spending, daily totals, category, budget and search include every statement in the month', async () => {
  const { user, statement } = await fixture();
  await statement('2026-11-01', 5000);
  await statement('2026-11-30', 7, 250);
  await statement('2026-10-15', 3001);
  await user.mutation(api.money.setBudget, {
    categoryKey: 'food',
    month: '2026-10',
    monthlyPaise: 400000,
    rollover: true,
  });
  const breakdown = await user.query(api.money.breakdown, dates);
  expect(breakdown).toMatchObject({ count: 5007, spentPaise: 501750, prevSpentPaise: 300100 });
  expect(breakdown.days[0].outPaise).toBe(500000);
  expect(breakdown.days.at(-1)).toMatchObject({ outPaise: 1750, cumSpentPaise: 501750 });
  expect(breakdown.merchants).toEqual([{ name: 'Cafe', count: 5007, paise: 501750 }]);
  const category = await user.query(api.money.category, { ...dates, categoryKey: 'food' });
  expect(category).toMatchObject({ count: 5007, paise: 501750, prevPaise: 300100 });
  expect(category.weeks[0].paise).toBe(500000);
  expect(category.budget).toMatchObject({ carryPaise: 99900, availablePaise: 499900, leftPaise: -1850 });
  expect((await user.query(api.money.budgets, dates)).totalSpentPaise).toBe(501750);
  expect(await user.query(api.money.overview, dates)).toMatchObject({
    count: 5007,
    spentPaise: 501750,
    todayPaise: 1750,
  });
  const list = await user.query(api.money.list, { month: dates.month, search: 'cafe', limit: 1 });
  expect(list).toMatchObject({ more: true, debitPaise: 501750 });
  expect(list.items[0].date).toBe(dates.today);
}, 15000);

test('read limits shared by consecutive months return an explicit error instead of partial financial totals', async () => {
  const { user, statement } = await fixture({ documentsRead: 1500 });
  await statement('2026-11-01', 400);
  await statement('2026-10-01', 400);
  expect((await user.query(api.money.budgets, dates)).spentPaise).toBe(40000);
  await expect(user.query(api.money.breakdown, dates)).rejects.toThrow('accurate total');
});

test('the first day of the month includes all of yesterday’s transactions', async () => {
  const { user, statement } = await fixture();
  await statement('2026-10-31', 501);
  await statement('2026-11-01', 2);
  expect(await user.query(api.money.overview, { ...dates, today: '2026-11-01' })).toMatchObject({
    count: 2,
    spentPaise: 200,
    todayPaise: 200,
    yesterdayPaise: 50100,
  });
});

test('disabled rollover stops historical reads before an unrelated large month', async () => {
  const { user, statement } = await fixture({ documentsRead: 1500 });
  await statement('2026-09-01', 800);
  await statement('2026-10-01', 2);
  await user.mutation(api.money.setBudget, {
    categoryKey: 'food',
    month: '2026-09',
    monthlyPaise: 500,
    rollover: true,
  });
  await user.mutation(api.money.setBudget, {
    categoryKey: 'food',
    month: '2026-10',
    monthlyPaise: 300,
    rollover: false,
  });
  await user.mutation(api.money.setBudget, {
    categoryKey: 'food',
    month: '2026-11',
    monthlyPaise: 400,
    rollover: true,
  });
  expect((await user.query(api.money.budgets, dates)).lines[0]).toMatchObject({ carryPaise: 100, availablePaise: 500 });
});

test('the read-byte reserve rejects a report instead of returning part of it', async () => {
  const { user, statement } = await fixture({ bytesRead: 2 * 1024 * 1024 });
  await statement('2026-11-01', 300);
  await expect(user.query(api.money.budgets, dates)).rejects.toThrow('accurate total');
});

test('a long budget history uses the latest setting and replacing it clears all later months', async () => {
  const { t, userId, user } = await fixture();
  await t.run(async (ctx) => {
    for (let i = 0; i < 1001; i++) {
      await ctx.db.insert('moneyBudgets', {
        userId,
        categoryKey: 'food',
        from: new Date(Date.UTC(1990, i, 1)).toISOString().slice(0, 7),
        monthlyPaise: i + 1,
        rollover: false,
        updatedAt: i,
      });
    }
  });
  const later = { month: '2074-01', today: '2074-01-01' };
  expect((await user.query(api.money.budgets, later)).lines[0].monthlyPaise).toBe(1001);
  await user.mutation(api.money.setBudget, { categoryKey: 'food', month: '2000-01', monthlyPaise: 500 });
  expect((await user.query(api.money.budgets, later)).lines[0].monthlyPaise).toBe(500);
});
