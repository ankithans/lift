/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';
import { sha256Hex } from './lib/crypto';

const modules = import.meta.glob('./**/*.ts');
const fixtureFiles = import.meta.glob<string>('./money/fixtures/*', {
  query: '?inline',
  import: 'default',
  eager: true,
});
const bytesOf = (name: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob((fixtureFiles[`./money/fixtures/${name}`] ?? '').split(',')[1] ?? ''), (c) => c.charCodeAt(0));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const TOKEN = 'lift_test-token-for-money';
const TEST_KEY = btoa(String.fromCharCode(...new Uint8Array(32)));

async function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const { userId, other } = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {});
    const other = await ctx.db.insert('users', {});
    await ctx.db.insert('apiTokens', {
      userId,
      name: 'Claude',
      tokenHash: await sha256Hex(TOKEN),
      prefix: TOKEN.slice(0, 10),
      scopes: ['all'],
    });
    return { userId, other };
  });
  const user = t.withIdentity({ subject: `${userId}|session` });
  const stranger = t.withIdentity({ subject: `${other}|session` });
  const upload = (name: string, password?: string) =>
    user.action(api.money.importStatement, {
      fileName: name,
      bytes: bytesOf(name).buffer,
      ...(password ? { password } : {}),
    });
  return { t, user, stranger, userId, upload };
}

type T = Awaited<ReturnType<typeof setup>>['t'];
const transactions = (t: T, userId: Id<'users'>) =>
  t.run(
    async (ctx) =>
      await ctx.db
        .query('moneyTransactions')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId))
        .collect(),
  );

describe('statement import', () => {
  test('CSV imports keep compact Dr/Cr suffixes and ISO timestamps, including refunds', async () => {
    const { user } = await setup();
    const csv = [
      'Transaction Date,Description,Amount',
      '2026-11-01T08:20:00+05:30,Swiggy,125.50DR',
      '2026-11-02,Amazon,80.00Cr',
      '2026-11-02,Starbucks,20.00 Dr',
    ].join('\n');
    const staged = await user.action(api.money.importStatement, {
      fileName: 'bank.csv',
      bytes: new TextEncoder().encode(csv).buffer,
    });
    expect(staged.status).toBe('review');
    const { lines } = await user.query(api.money.statement, { id: staged.statementId });
    expect(lines.map((l) => [l.date, l.direction, l.amountPaise])).toEqual([
      ['2026-11-01', 'debit', 12550],
      ['2026-11-02', 'credit', 8000],
      ['2026-11-02', 'debit', 2000],
    ]);
  });

  test('a statement is staged, reviewed and confirmed; importing it again adds nothing', async () => {
    const { t, user, userId, upload } = await setup();
    const first = await upload('hdfc-nov-2026.pdf');
    expect(first).toMatchObject({ status: 'review', error: '' });
    const staged = await user.query(api.money.statement, { id: first.statementId });
    expect(staged.statement).toMatchObject({
      bank: 'HDFC Bank',
      last4: '5678',
      rows: 25,
      fresh: 25,
      duplicates: 0,
      status: 'review',
    });
    expect(staged.statement.merchantCoverage).toBeGreaterThanOrEqual(95);
    expect(staged.lines[0]).toMatchObject({ merchant: 'Swiggy', amountPaise: 45200, categoryName: 'Food delivery' });

    await user.mutation(api.money.setLine, { statementId: first.statementId, order: 3, categoryKey: 'dining' });
    await user.mutation(api.money.setLine, { statementId: first.statementId, order: 4, skip: true });
    expect(await user.mutation(api.money.confirm, { statementId: first.statementId })).toEqual({
      added: 24,
      duplicates: 0,
    });
    const reviewed = await user.query(api.money.statement, { id: first.statementId });
    expect(reviewed.lastAddedMonth).toBe('2026-11');
    let rows = await transactions(t, userId);
    expect(rows).toHaveLength(24);
    expect(rows.find((r) => r.merchant === 'Rahul Sharma')?.categoryKey).toBe('dining');
    for (const r of rows) expect(Number.isSafeInteger(r.amountPaise)).toBe(true);
    for (const r of rows) expect(`${r.narration} ${r.vpa ?? ''}`).not.toMatch(/\d{9,}/);

    expect(await upload('hdfc-nov-2026.pdf')).toMatchObject({ status: 'already', statementId: first.statementId });
    expect(await upload('hdfc-nov-2026-locked.pdf')).toMatchObject({ status: 'password' });
    expect(await upload('hdfc-nov-2026-locked.pdf', 'nope')).toMatchObject({ status: 'wrong-password' });
    const again = await upload('hdfc-nov-2026-locked.pdf', 'TEST1234');
    expect(again.status).toBe('review');
    const second = await user.query(api.money.statement, { id: again.statementId });
    expect(second.statement).toMatchObject({ fresh: 1, duplicates: 24 });
    expect(await user.mutation(api.money.confirm, { statementId: again.statementId })).toEqual({
      added: 1,
      duplicates: 24,
    });
    rows = await transactions(t, userId);
    expect(rows).toHaveLength(25);
    const stored = await t.run(async (ctx) => await ctx.db.query('moneyStatements').collect());
    expect(JSON.stringify(stored)).not.toContain('TEST1234');
  });

  test('a UPI app’s export does not double a payment the bank statement already has', async () => {
    const { t, user, userId, upload } = await setup();
    const bank = await upload('hdfc-nov-2026.pdf');
    await user.mutation(api.money.confirm, { statementId: bank.statementId });
    const paytm = await upload('paytm-upi-nov-2026.xlsx');
    const staged = await user.query(api.money.statement, { id: paytm.statementId });
    expect(staged.lines.map((l) => [l.merchant, l.duplicate])).toEqual([
      ['Swiggy', true],
      ['Kaveri Tiffin Centre', false],
      ['Rohan Gupta', false],
      ['Jio', false],
    ]);
    await user.mutation(api.money.confirm, { statementId: paytm.statementId });
    expect(await transactions(t, userId)).toHaveLength(28);
  });

  test('a file that is not a statement is recorded as failed, with words, not its contents', async () => {
    const { user } = await setup();
    const bytes = new TextEncoder().encode('secret-note,1234567890123\nnothing,here\n');
    const r = await user.action(api.money.importStatement, {
      fileName: 'notes-50100012345678.csv',
      bytes: bytes.buffer,
    });
    expect(r.status).toBe('failed');
    const list = await user.query(api.money.statements, {});
    expect(list[0]).toMatchObject({ status: 'failed', fileName: 'notes-••5678.csv' });
    expect(JSON.stringify(list)).not.toContain('secret-note');
  });

  test('discarding a staged statement adds nothing', async () => {
    const { t, user, userId, upload } = await setup();
    const s = await upload('kotak-nov-2026.csv');
    await user.mutation(api.money.discard, { statementId: s.statementId });
    expect(await transactions(t, userId)).toHaveLength(0);
    expect(await user.query(api.money.statements, {})).toEqual([]);
  });

  test('another person cannot read or confirm my statement', async () => {
    const { stranger, upload } = await setup();
    const s = await upload('axis-nov-2026.csv');
    await expect(stranger.query(api.money.statement, { id: s.statementId })).rejects.toThrow(/not found/);
    await expect(stranger.mutation(api.money.confirm, { statementId: s.statementId })).rejects.toThrow(/not found/);
  });
});

describe('the original file', () => {
  test('without a key nothing raw is kept', async () => {
    const { t, upload } = await setup();
    await upload('sbi-nov-2026.xls');
    const s = await t.run(async (ctx) => await ctx.db.query('moneyStatements').first());
    expect(s?.rawFileId).toBeUndefined();
  });

  test('with a key it is kept sealed, then deleted when the window ends unless kept', async () => {
    vi.stubEnv('MONEY_FILE_KEY', TEST_KEY);
    const { t, user, upload } = await setup();
    const a = await upload('sbi-nov-2026.xls');
    const b = await upload('axis-nov-2026.csv');
    const docs = () =>
      t.run(async (ctx) => {
        const out = [];
        for (const id of [a.statementId, b.statementId]) {
          const sid = ctx.db.normalizeId('moneyStatements', id);
          const doc = sid ? await ctx.db.get(sid) : null;
          if (!doc) continue;
          const blob = doc.rawFileId ? await ctx.storage.get(doc.rawFileId) : null;
          out.push({ doc, stored: blob ? new TextDecoder().decode(await blob.arrayBuffer()) : '' });
        }
        return out;
      });
    const [sa] = await docs();
    expect(sa.doc.rawFileId).toBeDefined();
    expect(sa.stored).not.toContain('Txn Date');
    await user.mutation(api.money.confirm, { statementId: b.statementId, keepOriginal: true });
    await t.run(async (ctx) => {
      await ctx.db.patch(sa.doc._id, { rawDeleteAt: 1 });
    });
    expect(await t.mutation(internal.moneyStore.dropExpiredRaw, {})).toBe(1);
    const [after, kept] = (await docs()).map((d) => d.doc);
    expect(after?.rawFileId).toBeUndefined();
    expect(kept?.rawFileId).toBeDefined();
  });
});

describe('by hand, and the person’s own rules', () => {
  test('remembering a spending category does not hide later income, or vice versa', async () => {
    const { user } = await setup();
    const purchase = { date: '2026-11-01', amountPaise: 20000, merchant: 'Amazon', direction: 'debit' as const };
    const first = await user.mutation(api.money.add, purchase);
    await user.mutation(api.money.update, { id: first.id, categoryKey: 'groceries', remember: true });
    const refund = await user.mutation(api.money.add, { ...purchase, direction: 'credit' });
    expect(refund.categoryKey).toBe('refund');
    await user.mutation(api.money.update, { id: refund.id, categoryKey: 'income', remember: true });
    const next = await user.mutation(api.money.add, purchase);
    expect(next.categoryKey).toBe('shopping');
    expect(await user.query(api.money.overview, { month: '2026-11', today: purchase.date })).toMatchObject({
      spentPaise: 40000,
      incomePaise: 20000,
    });
  });

  test('a manual entry; "always" makes a merchant’s category stick for the next import', async () => {
    const { t, user, userId, upload } = await setup();
    const { id, categoryKey } = await user.mutation(api.money.add, {
      date: '2026-11-20',
      amountPaise: 12000,
      direction: 'debit',
      merchant: 'Chai point',
    });
    expect(categoryKey).toBe('other');
    await expect(
      user.mutation(api.money.add, { date: '2026-11-20', amountPaise: 12.5, direction: 'debit', merchant: 'x' }),
    ).rejects.toThrow(/amount/);
    await user.mutation(api.money.update, { id, categoryKey: 'dining', remember: true, note: 'with Asha' });
    expect(await user.query(api.money.get, { id })).toMatchObject({
      categoryKey: 'dining',
      note: 'with Asha',
      source: 'manual',
    });

    const s = await upload('axis-nov-2026.csv');
    await user.mutation(api.money.confirm, { statementId: s.statementId });
    const uber = (await transactions(t, userId)).find((r) => r.merchant === 'Uber');
    await user.mutation(api.money.update, { id: uber!._id, categoryKey: 'fun', remember: true });
    await t.run(async (ctx) => {
      await ctx.db.insert('moneyCategoryRules', {
        userId,
        match: 'merchant',
        pattern: 'swiggy',
        categoryKey: 'dining',
        createdAt: 1,
      });
    });
    const h = await upload('hdfc-nov-2026.pdf');
    const hdfc = await user.query(api.money.statement, { id: h.statementId });
    expect(hdfc.lines.find((l) => l.merchant === 'Swiggy')?.categoryKey).toBe('dining');
    expect(hdfc.lines.find((l) => l.merchant === 'Uber')?.categoryKey).toBe('fun');
  });

  test('the overview: spend, income, yesterday, the top categories and a line for Today', async () => {
    const { user, upload } = await setup();
    const empty = await user.query(api.money.overview, { month: '2026-11', today: '2026-11-11' });
    expect(empty).toMatchObject({
      hasData: false,
      spentPaise: 0,
      line: 'Import a bank statement to see where your money goes.',
    });
    const s = await upload('hdfc-nov-2026.pdf');
    expect((await user.query(api.money.overview, { month: '2026-11', today: '2026-11-11' })).reviewCount).toBe(1);
    await user.mutation(api.money.confirm, { statementId: s.statementId });
    const o = await user.query(api.money.overview, { month: '2026-11', today: '2026-11-11' });
    expect(o.hasData).toBe(true);
    expect(o.yesterdayPaise).toBe(86400 + 45200);
    expect(o.incomePaise).toBe(14500000 + 120000 + 21200 + 129900);
    expect(o.top[0]).toMatchObject({ key: 'rent', paise: 2800000 });
    expect(o.line).toBe('₹1,316 spent yesterday · ₹' + o.line.split('₹')[2]);
    const list = await user.query(api.money.list, { month: '2026-11', search: 'swig' });
    expect(list.items.map((i) => i.merchant)).toEqual(['Swiggy Instamart', 'Swiggy', 'Swiggy']);
  });
});

describe('agents read money and nothing more', () => {
  const callAs = async (t: T, name: string, args: Record<string, unknown> = {}) => {
    const res = await t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    return (await res.json()) as { result?: { isError: boolean }; error?: { message: string } };
  };

  test('reads work and are logged without the data; writes are not tools', async () => {
    const { t, user, userId, upload } = await setup();
    const s = await upload('kotak-nov-2026.csv');
    await user.mutation(api.money.confirm, { statementId: s.statementId });
    expect((await callAs(t, 'list_transactions', { month: '2026-11' })).result?.isError).toBe(false);
    expect((await callAs(t, 'get_spend_breakdown', { month: '2026-11', today: '2026-11-20' })).result?.isError).toBe(
      false,
    );
    expect((await callAs(t, 'list_budgets', { month: '2026-11', today: '2026-11-20' })).result?.isError).toBe(false);
    for (const write of [
      'add_transaction',
      'update_transaction',
      'delete_transaction',
      'confirm_statement',
      'import_statement',
      'set_budget',
      'split_transaction',
      'mark_self_transfer',
    ]) {
      expect((await callAs(t, write, {})).error?.message).toMatch(/Unknown tool/);
    }
    const log = await t.run(
      async (ctx) =>
        await ctx.db
          .query('activity')
          .withIndex('by_userId_and_at', (q) => q.eq('userId', userId))
          .collect(),
    );
    expect(log.map((l) => [l.actor, l.command, l.summary])).toEqual([
      ['agent', 'list_transactions', 'looked at your transactions'],
      ['agent', 'get_spend_breakdown', 'looked at your spend breakdown'],
      ['agent', 'list_budgets', 'looked at your budgets'],
    ]);
  });
});

describe('spend, budgets, splits and transfers', () => {
  type User = Awaited<ReturnType<typeof setup>>['user'];
  const add = (user: User, date: string, rupees: number, categoryKey: string, merchant = 'Shop', credit = false) =>
    user.mutation(api.money.add, {
      date,
      amountPaise: Math.round(rupees * 100),
      direction: credit ? 'credit' : 'debit',
      merchant,
      categoryKey,
    });

  test('the month overview: categories against last month, top merchants, income and the cash-flow line', async () => {
    const { user } = await setup();
    await add(user, '2026-10-05', 900, 'food', 'Swiggy');
    await add(user, '2026-10-20', 2000, 'groceries', 'BigBasket');
    await add(user, '2026-11-01', 60000, 'salary', 'Acme', true);
    await add(user, '2026-11-02', 450, 'food', 'Swiggy');
    await add(user, '2026-11-03', 300, 'food', 'Zomato');
    await add(user, '2026-11-03', 1200, 'groceries', 'BigBasket');
    await add(user, '2026-11-04', 5000, 'invest', 'Groww');
    const b = await user.query(api.money.breakdown, { month: '2026-11', today: '2026-11-04' });
    expect(b).toMatchObject({ spentPaise: 195000, incomePaise: 6000000, prevSpentPaise: 290000, count: 5 });
    expect(b.prevSamePointPaise).toBe(0);
    expect(b.categories.map((c) => [c.key, c.paise, c.prevPaise])).toEqual([
      ['groceries', 120000, 200000],
      ['food', 75000, 90000],
    ]);
    expect(b.merchants[0]).toEqual({ name: 'BigBasket', paise: 120000, count: 1 });
    expect(b.merchants[1]).toEqual({ name: 'Swiggy', paise: 45000, count: 1 });
    expect(b.days.map((d) => [d.date, d.outPaise, d.cumSpentPaise, d.netPaise])).toEqual([
      ['2026-11-01', 0, 0, 6000000],
      ['2026-11-02', 45000, 45000, 5955000],
      ['2026-11-03', 150000, 195000, 5805000],
      ['2026-11-04', 0, 195000, 5805000],
    ]);
    const food = await user.query(api.money.category, { month: '2026-11', categoryKey: 'food', today: '2026-11-04' });
    expect(food).toMatchObject({ paise: 75000, prevPaise: 90000, count: 2, budget: null });
    expect(food.merchants.map((m) => m.name)).toEqual(['Swiggy', 'Zomato']);
    expect(food.weeks[0]).toEqual({ label: '1–7', paise: 75000 });
  });

  test('budgets: what is left, rollover off by default, safe to spend today, and the lines for Today and the Close', async () => {
    const { user, stranger } = await setup();
    await user.mutation(api.money.setBudget, { categoryKey: 'food', month: '2026-10', monthlyPaise: 1000000 });
    await user.mutation(api.money.setBudget, { categoryKey: 'fun', month: '2026-11', monthlyPaise: 100000 });
    await add(user, '2026-10-10', 4000, 'food');
    await add(user, '2026-11-02', 3000, 'food');
    await add(user, '2026-11-20', 1240, 'food', 'Swiggy');
    await add(user, '2026-11-21', 500, 'food');
    await add(user, '2026-11-15', 1500, 'fun', 'BookMyShow');
    const list = await user.query(api.money.budgets, { month: '2026-11', today: '2026-11-21' });
    const food = list.lines.find((l) => l.key === 'food');
    expect(food).toMatchObject({
      monthlyPaise: 1000000,
      carryPaise: 0,
      spentPaise: 474000,
      leftPaise: 526000,
      status: 'ok',
    });
    expect(list.lines.find((l) => l.key === 'fun')).toMatchObject({
      spentPaise: 150000,
      leftPaise: -50000,
      status: 'over',
    });
    expect(list.safe).toEqual({ todayPaise: 2600, perDayPaise: 52600, overPaise: 0, daysLeft: 10 });
    expect(list.unbudgeted.some((u) => u.key === 'groceries')).toBe(true);

    const o = await user.query(api.money.overview, { month: '2026-11', today: '2026-11-21' });
    expect(o.overLine).toBe('Over budget: Subscriptions & fun by ₹500.');
    expect(o.line).toBe('₹1,240 spent yesterday · Subscriptions & fun is ₹500 over budget');
    expect(o.safeTodayPaise).toBe(2600);

    await user.mutation(api.money.setBudget, { categoryKey: 'fun', month: '2026-11', monthlyPaise: 0 });
    const calm = await user.query(api.money.overview, { month: '2026-11', today: '2026-11-21' });
    expect(calm.line).toBe('₹1,240 spent yesterday · ₹5,260 left in Food delivery this month');
    expect(calm.overLine).toBe('');

    await user.mutation(api.money.setBudget, {
      categoryKey: 'food',
      month: '2026-10',
      monthlyPaise: 1000000,
      rollover: true,
    });
    const rolled = await user.query(api.money.budgets, { month: '2026-11', today: '2026-11-21' });
    expect(rolled.lines[0]).toMatchObject({ key: 'food', carryPaise: 600000, availablePaise: 1600000, rollover: true });
    const breakdown = await user.query(api.money.breakdown, { month: '2026-11', today: '2026-11-21' });
    expect(breakdown.categories.find((c) => c.key === 'food')?.budgetPaise).toBe(1600000);

    await expect(
      user.mutation(api.money.setBudget, { categoryKey: 'salary', month: '2026-11', monthlyPaise: 100 }),
    ).rejects.toThrow(/spending categories/);
    await expect(
      user.mutation(api.money.setBudget, { categoryKey: 'food', month: '2026-11', monthlyPaise: 10.5 }),
    ).rejects.toThrow(/whole amount/);
    expect((await stranger.query(api.money.budgets, { month: '2026-11', today: '2026-11-21' })).lines).toEqual([]);
  });

  test('a budget set from a month applies from then on, and replaces later settings', async () => {
    const { user } = await setup();
    await user.mutation(api.money.setBudget, { categoryKey: 'all', month: '2026-09', monthlyPaise: 5000000 });
    await user.mutation(api.money.setBudget, { categoryKey: 'all', month: '2026-12', monthlyPaise: 4000000 });
    await user.mutation(api.money.setBudget, { categoryKey: 'all', month: '2026-11', monthlyPaise: 4500000 });
    const at = async (month: string) =>
      (await user.query(api.money.budgets, { month, today: '2026-11-21' })).overall?.monthlyPaise ?? 0;
    expect(await at('2026-08')).toBe(0);
    expect(await at('2026-10')).toBe(5000000);
    expect(await at('2026-11')).toBe(4500000);
    expect(await at('2027-01')).toBe(4500000);
  });

  test('a split counts each part in its own category; the parts must add up', async () => {
    const { user, stranger } = await setup();
    const { id } = await add(user, '2026-11-03', 2500.5, 'groceries', 'DMart');
    await expect(
      user.mutation(api.money.split, {
        id,
        parts: [
          { amountPaise: 150050, categoryKey: 'groceries' },
          { amountPaise: 90000, categoryKey: 'shopping' },
        ],
      }),
    ).rejects.toThrow(/less than/);
    await user.mutation(api.money.split, {
      id,
      parts: [
        { amountPaise: 90000, categoryKey: 'shopping', note: 'Bedsheet' },
        { amountPaise: 160050, categoryKey: 'groceries' },
      ],
    });
    const got = await user.query(api.money.get, { id });
    expect(got.categoryKey).toBe('groceries');
    expect(got.splits.map((p) => [p.categoryKey, p.amountPaise, p.note])).toEqual([
      ['shopping', 90000, 'Bedsheet'],
      ['groceries', 160050, ''],
    ]);
    expect(got.spendPaise).toBe(250050);
    const b = await user.query(api.money.breakdown, { month: '2026-11', today: '2026-11-04' });
    expect(b.spentPaise).toBe(250050);
    expect(b.categories.map((c) => [c.key, c.paise])).toEqual([
      ['groceries', 160050],
      ['shopping', 90000],
    ]);
    const shopping = await user.query(api.money.list, { month: '2026-11', categoryKey: 'shopping' });
    expect(shopping.items.map((i) => i.id)).toEqual([id]);
    await expect(user.mutation(api.money.split, { id, parts: [] })).resolves.toEqual({ parts: 0 });
    expect((await user.query(api.money.get, { id })).splits).toEqual([]);
    await expect(stranger.mutation(api.money.split, { id, parts: [] })).rejects.toThrow();
  });

  test('a transfer between my own accounts is found, marked on both sides and left out of spend and income', async () => {
    const { t, user, userId } = await setup();
    const [from, to] = await t.run(async (ctx) => {
      const mk = (institution: 'hdfc' | 'icici', last4: string) =>
        ctx.db.insert('moneyAccounts', { userId, name: institution, institution, kind: 'bank', last4, createdAt: 0 });
      return [await mk('hdfc', '1111'), await mk('icici', '2222')];
    });
    const insert = (accountId: typeof from, date: string, direction: 'debit' | 'credit', categoryKey: string) =>
      t.run(
        async (ctx) =>
          await ctx.db.insert('moneyTransactions', {
            userId,
            accountId,
            date,
            amountPaise: 2500000,
            direction,
            merchant: direction === 'debit' ? 'Ankit ICICI' : 'Ankit HDFC',
            narration: '',
            channel: 'imps',
            categoryKey,
            dedupHash: `${date}:${direction}`,
            source: 'statement',
            createdAt: 0,
          }),
      );
    const out = await insert(from, '2026-11-05', 'debit', 'other');
    const into = await insert(to, '2026-11-06', 'credit', 'income');
    await add(user, '2026-11-05', 100, 'food');
    const before = await user.query(api.money.breakdown, { month: '2026-11', today: '2026-11-10' });
    expect(before).toMatchObject({ spentPaise: 2510000, incomePaise: 2500000 });

    const match = await user.query(api.money.transferMatch, { id: out });
    expect(match).toMatchObject({ found: true, id: into, last4: '2222', direction: 'credit' });
    await user.mutation(api.money.markTransfer, { id: out, on: true, peerId: into });
    const after = await user.query(api.money.breakdown, { month: '2026-11', today: '2026-11-10' });
    expect(after).toMatchObject({ spentPaise: 10000, incomePaise: 0, transfersPaise: 2500000, transferCount: 1 });
    const o = await user.query(api.money.overview, { month: '2026-11', today: '2026-11-10' });
    expect(o.spentPaise).toBe(10000);
    expect((await user.query(api.money.get, { id: into })).selfTransfer).toBe(true);
    expect((await user.query(api.money.transferMatch, { id: into })).id).toBe(out);

    await user.mutation(api.money.markTransfer, { id: into, on: false });
    expect((await user.query(api.money.get, { id: out })).selfTransfer).toBe(false);
    expect((await user.query(api.money.breakdown, { month: '2026-11', today: '2026-11-10' })).spentPaise).toBe(2510000);
    await expect(user.mutation(api.money.markTransfer, { id: out, on: true, peerId: out })).rejects.toThrow(
      /other way/,
    );
  });
});

test('a salary split cannot make part of the deposit disappear from income', async () => {
  const { user } = await setup();
  const { id } = await user.mutation(api.money.add, {
    date: '2026-11-02',
    amountPaise: 100000,
    direction: 'credit',
    merchant: 'Employer',
    categoryKey: 'salary',
  });
  const split = (categoryKey: string) =>
    user.mutation(api.money.split, {
      id,
      parts: [
        { amountPaise: 50000, categoryKey: 'salary' },
        { amountPaise: 50000, categoryKey },
      ],
    });
  await expect(split('other')).rejects.toThrow(/income/);
  await split('income');
  expect((await user.query(api.money.overview, { month: '2026-11', today: '2026-11-02' })).incomePaise).toBe(100000);
});
