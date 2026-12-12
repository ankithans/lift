/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';
import { sha256Hex } from './lib/crypto';
import { TOOL_BY_NAME } from './tools/registry';

const modules = import.meta.glob('./**/*.ts');

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const MCP_TOKEN = 'lift_test-token-for-alerts';
const HOUR = 3600_000;

const istDate = (at: number) => new Date(at + 330 * 60000).toISOString().slice(0, 10);
const ddmmyy = (at: number) => {
  const [y, m, d] = istDate(at).split('-');
  return `${d}-${m}-${y.slice(2)}`;
};

async function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const userId = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {});
    await ctx.db.insert('profiles', {
      userId,
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 120,
      timezone: 'Asia/Kolkata',
    });
    await ctx.db.insert('apiTokens', {
      userId,
      name: 'Claude',
      tokenHash: await sha256Hex(MCP_TOKEN),
      prefix: MCP_TOKEN.slice(0, 10),
      scopes: ['all'],
    });
    return userId;
  });
  const user = t.withIdentity({ subject: `${userId}|session` });
  const post = (key: string | null, payload: unknown) =>
    t.fetch('/money/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(payload),
    });
  return { t, user, userId, post };
}

type T = Awaited<ReturnType<typeof setup>>['t'];

const txns = (t: T, userId: Id<'users'>) =>
  t.run(
    async (ctx) =>
      await ctx.db
        .query('moneyTransactions')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId))
        .collect(),
  );

const alertRows = (t: T, userId: Id<'users'>) =>
  t.run(
    async (ctx) =>
      await ctx.db
        .query('moneyAlerts')
        .withIndex('by_userId_and_createdAt', (q) => q.eq('userId', userId))
        .collect(),
  );

const hdfcUpi = (at: number, amount = '250.00', ref = '433212345678') => ({
  sender: 'VM-HDFCBK-S',
  body: `Sent Rs.${amount}\nFrom HDFC Bank A/C *1234\nTo SWIGGY\nOn ${ddmmyy(at).replace(/-/g, '/')}\nRef ${ref}\nNot You?`,
  receivedAt: at,
});

const hdfcCard = (at: number, time = '08:15:03') => ({
  sender: 'VM-HDFCBK-S',
  body: `Spent Rs.180.00 On HDFC Bank Card 5678 At STARBUCKS On ${istDate(at)}:${time} Not You? Call 18002586161`,
  receivedAt: at,
});

describe('the alert endpoint (iPhone Shortcut)', () => {
  test('needs an active key; a stopped key stops working at once', async () => {
    const { user, post } = await setup();
    const at = Date.now() - HOUR;
    expect((await user.query(api.money.alertCapture, {})).endpoint).toBe('');
    vi.stubEnv('CONVEX_SITE_URL', 'https://lift.example/');
    expect((await post(null, hdfcUpi(at))).status).toBe(401);
    expect((await post('lsms_not-a-real-key', hdfcUpi(at))).status).toBe(401);
    expect((await post('lift_an-mcp-token', hdfcUpi(at))).status).toBe(401);
    const { key, endpoint } = await user.action(api.money.createAlertKey, {});
    expect(key).toMatch(/^lsms_/);
    expect(endpoint).toBe('https://lift.example/money/alerts');
    const ok = await post(key, hdfcUpi(at));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, added: 1 });
    const status = await user.query(api.money.alertCapture, {});
    expect(status).toMatchObject({ shortcut: true, keyHint: key.slice(-4) });
    expect(JSON.stringify(status)).not.toContain(key);
    await user.mutation(api.money.setAlertCapture, { stopShortcut: true });
    expect((await post(key, hdfcUpi(at + 1000, '99.00', '433200000001'))).status).toBe(401);
  });

  test('a new key replaces the old one', async () => {
    const { user, post } = await setup();
    const first = await user.action(api.money.createAlertKey, {});
    const second = await user.action(api.money.createAlertKey, {});
    expect((await post(first.key, hdfcUpi(Date.now()))).status).toBe(401);
    expect((await post(second.key, hdfcUpi(Date.now()))).status).toBe(200);
  });

  test('rejects a malformed or oversized body, and slows a flood down', async () => {
    const { user, post } = await setup();
    const { key } = await user.action(api.money.createAlertKey, {});
    expect((await post(key, { nothing: true })).status).toBe(400);
    expect((await post(key, { sender: 'VM-HDFCBK', body: 'x'.repeat(5000) })).status).toBe(400);
    const otp = (i: number) => ({ sender: 'VM-HDFCBK', body: `${100000 + i} is your OTP. Do not share it.` });
    const batch = (from: number) => ({ messages: Array.from({ length: 50 }, (_, i) => otp(from + i)) });
    expect((await post(key, batch(0))).status).toBe(200);
    const slow = await post(key, batch(50));
    expect(slow.status).toBe(429);
    expect(slow.headers.get('Retry-After')).toBe('60');
  });

  test('takes the Shortcut’s own field names and an ISO date', async () => {
    const { t, user, userId, post } = await setup();
    const { key } = await user.action(api.money.createAlertKey, {});
    const at = Date.now() - 2 * HOUR;
    const m = hdfcUpi(at);
    const res = await post(key, { from: m.sender, content: m.body, date: new Date(at).toISOString() });
    expect(await res.json()).toMatchObject({ added: 1 });
    const [row] = await txns(t, userId);
    expect(row).toMatchObject({
      source: 'sms',
      date: istDate(at),
      amountPaise: 25000,
      merchant: 'Swiggy',
      upiRef: '433212345678',
    });
  });
});

describe('capturing alerts', () => {
  test('a clear alert is added once; the same SMS again is a duplicate; OTPs are ignored and leave nothing', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    const at = Date.now() - HOUR;
    const otp = {
      sender: 'VM-HDFCBK',
      body: '482913 is OTP for txn of INR 1,299.00 at AMAZON. Do not share.',
      receivedAt: at,
    };
    const first = await user.action(api.money.captureAlerts, { messages: [hdfcUpi(at), otp], scannedTo: at });
    expect(first).toMatchObject({ added: 1, ignored: 1, review: 0 });
    const again = await user.action(api.money.captureAlerts, { messages: [hdfcUpi(at)] });
    expect(again).toMatchObject({ added: 0, duplicate: 1 });
    expect(await txns(t, userId)).toHaveLength(1);
    expect(await alertRows(t, userId)).toHaveLength(1);
    const o = await user.query(api.money.overview, { month: istDate(at).slice(0, 7), today: istDate(at) });
    expect(o.fromAlerts).toBe(1);
    expect(o.reviewCount).toBe(0);
    expect(await user.query(api.money.statements, {})).toEqual([]);
    expect((await user.query(api.money.alertCapture, {})).scanFrom).toBe(at);
  });

  test('empty Android scans move the cursor without inventing a last alert', async () => {
    const { user } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    const scannedTo = Date.now() - HOUR;
    await user.action(api.money.captureAlerts, { messages: [], scannedTo });
    expect(await user.query(api.money.alertCapture, {})).toMatchObject({ scanFrom: scannedTo, lastAt: 0 });
  });

  test('an existing empty alerts review stays hidden until an alert needs a decision', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true, autoAdd: false });
    const at = Date.now() - HOUR;
    const id = await t.run((ctx) =>
      ctx.db.insert('moneyStatements', {
        userId,
        fileName: 'Bank SMS alerts',
        format: 'alerts',
        institution: 'other',
        status: 'review',
        fileHash: 'alerts:empty',
        rows: 0,
        fresh: 0,
        duplicates: 0,
        merchantCoverage: 0,
        keepRaw: false,
        createdAt: at,
      }),
    );
    const dates = { month: istDate(at).slice(0, 7), today: istDate(at) };
    expect(await user.query(api.money.statements, {})).toEqual([]);
    expect((await user.query(api.money.overview, dates)).reviewCount).toBe(0);
    await user.action(api.money.captureAlerts, { messages: [hdfcUpi(at)] });
    expect(await user.query(api.money.statements, {})).toMatchObject([{ id, rows: 1 }]);
    expect((await user.query(api.money.overview, dates)).reviewCount).toBe(1);
  });

  test('Android capture refuses until the person turns it on', async () => {
    const { user } = await setup();
    await expect(user.action(api.money.captureAlerts, { messages: [hdfcUpi(Date.now())] })).rejects.toThrow(/off/);
  });

  test('an alert Lift only half-knows waits in To review; confirming it adds it', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    const at = Date.now() - HOUR;
    const body = `Rs 499.00 has been debited from your HDFC Bank A/c XX1234 towards NETFLIX on ${ddmmyy(at)}. Avl bal Rs 10,000.00`;
    const r = await user.action(api.money.captureAlerts, { messages: [{ sender: 'VM-HDFCBK', body, receivedAt: at }] });
    expect(r).toMatchObject({ added: 0, review: 1 });
    expect(await txns(t, userId)).toHaveLength(0);
    const [review] = await user.query(api.money.statements, {});
    expect(review).toMatchObject({ format: 'alerts', status: 'review', rows: 1 });
    const staged = await user.query(api.money.statement, { id: review.id });
    expect(staged.lines[0]).toMatchObject({ merchant: 'Netflix', amountPaise: 49900, guess: true, skip: false });
    expect(
      (await user.query(api.money.overview, { month: istDate(at).slice(0, 7), today: istDate(at) })).reviewCount,
    ).toBe(1);
    expect(await user.mutation(api.money.confirm, { statementId: review.id })).toEqual({ added: 1, duplicates: 0 });
    const [row] = await txns(t, userId);
    expect(row).toMatchObject({ source: 'sms', merchant: 'Netflix', categoryKey: 'fun' });
    expect((await alertRows(t, userId))[0]).toMatchObject({ status: 'confirmed', transactionId: row._id });
  });

  test('with "add straight away" off, every alert waits for review', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true, autoAdd: false });
    const at = Date.now() - HOUR;
    expect(await user.action(api.money.captureAlerts, { messages: [hdfcUpi(at)] })).toMatchObject({ review: 1 });
    expect(await txns(t, userId)).toHaveLength(0);
    const [review] = await user.query(api.money.statements, {});
    await user.mutation(api.money.discard, { statementId: review.id });
    expect((await alertRows(t, userId))[0].status).toBe('dismissed');
  });

  test('an unreadable bank alert is counted, not guessed, when AI reading is off', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    const body = 'HDFC Bank: your txn has been processed successfully with Rs. as per your instruction.';
    const r = await user.action(api.money.captureAlerts, {
      messages: [{ sender: 'VM-HDFCBK', body, receivedAt: Date.now() }],
    });
    expect(r.unread + r.ignored).toBe(1);
    expect(await txns(t, userId)).toHaveLength(0);
  });
});

describe('statement and alert reconciliation', () => {
  const at = Date.UTC(2026, 8, 10, 7);
  const date = istDate(at);
  const cardRow = (merchant = 'Starbucks', day = date, key = 'shop-1') => ({
    merchant,
    date: day,
    dedupHash: key,
    amountPaise: 18000,
    direction: 'debit' as const,
    named: true,
    narration: `Card purchase at ${merchant}`,
    channel: 'card' as const,
    categoryKey: 'dining',
  });
  const stage = (t: T, userId: Id<'users'>, fileHash: string, lines = [cardRow()]) =>
    t.mutation(internal.moneyStore.stageStatement, {
      userId,
      fileHash,
      fileName: 'card.csv',
      institution: 'hdfc',
      kind: 'card',
      format: 'csv',
      last4: '5678',
      lines,
    });

  test('one price on the same card does not merge different merchants or dates, in either order', async () => {
    for (const first of ['statement', 'alert']) {
      const { t, user, userId } = await setup();
      await user.mutation(api.money.setAlertCapture, { android: true });
      const capture = () => user.action(api.money.captureAlerts, { messages: [hdfcCard(at)] });
      if (first === 'alert') await capture();
      const statementId = await stage(t, userId, 'other', [
        cardRow('Blue Tokai'),
        cardRow('Starbucks', istDate(at - 24 * HOUR), 'yesterday'),
      ]);
      expect(await user.mutation(api.money.confirm, { statementId })).toEqual({ added: 2, duplicates: 0 });
      if (first === 'statement') expect(await capture()).toMatchObject({ added: 1, duplicate: 0 });
      expect(await txns(t, userId)).toHaveLength(3);
    }
  });

  test('same-day card purchases without references remain selectable even when the statement came first', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    await user.mutation(api.money.confirm, { statementId: await stage(t, userId, 'first') });
    expect(await user.action(api.money.captureAlerts, { messages: [hdfcCard(at)] })).toMatchObject({
      review: 1,
      duplicate: 0,
    });
    const [review] = await user.query(api.money.statements, {});
    const { lines } = await user.query(api.money.statement, { id: review.id });
    expect(lines[0]).toMatchObject({ duplicate: false, skip: true, possibleMatch: true, confirms: false });
    await user.mutation(api.money.setLine, { statementId: review.id, order: 0, skip: false });
    expect((await user.query(api.money.statement, { id: review.id })).lines[0].possibleMatch).toBe(false);
    expect(await user.mutation(api.money.confirm, { statementId: review.id })).toEqual({ added: 1, duplicates: 0 });
    expect(await txns(t, userId)).toHaveLength(2);
  });

  test('one manual entry suggests leaving out only one matching row and is never overwritten', async () => {
    const { t, user, userId } = await setup();
    const { id } = await user.mutation(api.money.add, {
      merchant: 'starbucks',
      direction: 'debit',
      date,
      amountPaise: 18000,
      note: 'my note',
    });
    const before = await user.query(api.money.get, { id });
    const statementId = await stage(t, userId, 'two', [
      cardRow(),
      cardRow('Starbucks', date, 'shop-2'),
      cardRow('Other shop', date, 'shop-3'),
    ]);
    const { lines } = await user.query(api.money.statement, { id: statementId });
    expect(lines.map((l) => [l.duplicate, l.skip, l.possibleMatch])).toEqual([
      [false, true, true],
      [false, false, false],
      [false, false, false],
    ]);
    expect(await user.mutation(api.money.confirm, { statementId })).toEqual({ added: 2, duplicates: 0 });
    expect(await user.query(api.money.get, { id })).toEqual(before);
    expect(await txns(t, userId)).toHaveLength(3);
  });

  test('an overlapping statement cannot recount a card SMS previously linked without a UPI reference', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    await user.action(api.money.captureAlerts, { messages: [hdfcCard(at)] });
    const [sms] = await txns(t, userId);
    const first = await stage(t, userId, 'first');
    await user.mutation(api.money.confirm, { statementId: first });
    // Existing confirmed SMS records have the alert fingerprint, not the bank row hash.
    await t.run(async (ctx) => {
      await ctx.db.patch(sms._id, { statementId: first });
    });
    const second = await stage(t, userId, 'second', [cardRow(), cardRow('Blue Tokai', date, 'other')]);
    const { lines } = await user.query(api.money.statement, { id: second });
    expect(lines[0]).toMatchObject({ duplicate: false, skip: true });
    expect(await user.mutation(api.money.confirm, { statementId: second })).toEqual({ added: 1, duplicates: 0 });
    expect(await txns(t, userId)).toHaveLength(2);
  });

  test('confirming rechecks a staged duplicate after its matching transaction is deleted', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.confirm, { statementId: await stage(t, userId, 'first') });
    const [original] = await txns(t, userId);
    const second = await stage(t, userId, 'second');
    expect((await user.query(api.money.statement, { id: second })).lines[0].duplicate).toBe(true);
    await user.mutation(api.money.remove, { id: original._id });
    expect(await user.mutation(api.money.confirm, { statementId: second })).toEqual({ added: 1, duplicates: 0 });
    expect(await txns(t, userId)).toHaveLength(1);
  });

  test('deleting a suggested match restores the row unless it was explicitly left out', async () => {
    for (const explicitSkip of [true, false]) {
      const { t, user, userId } = await setup();
      const { id } = await user.mutation(api.money.add, {
        merchant: 'Starbucks',
        amountPaise: 18000,
        date,
        direction: 'debit',
      });
      const statementId = await stage(t, userId, 'match');
      if (explicitSkip) await user.mutation(api.money.setLine, { statementId, order: 0, skip: true });
      await user.mutation(api.money.remove, { id });
      expect(await user.mutation(api.money.confirm, { statementId })).toEqual({
        added: explicitSkip ? 0 : 1,
        duplicates: 0,
      });
    }
  });

  test('a statement waiting for review and a subsequent matching card SMS do not both auto-add', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    const statementId = await stage(t, userId, 'first');
    expect(await user.action(api.money.captureAlerts, { messages: [hdfcCard(at)] })).toMatchObject({
      review: 1,
      added: 0,
    });
    expect(await user.mutation(api.money.confirm, { statementId })).toEqual({ added: 1, duplicates: 0 });
    expect(await txns(t, userId)).toHaveLength(1);
  });

  test('when both are in review, confirming either first suggests one match in the other review', async () => {
    for (const first of ['file', 'alert']) {
      const { t, user, userId } = await setup();
      await user.mutation(api.money.setAlertCapture, { android: true, autoAdd: false });
      await user.action(api.money.captureAlerts, { messages: [hdfcCard(at)] });
      const [alert] = await user.query(api.money.statements, {});
      const file = await stage(t, userId, 'overlap');
      const [statementId, other] = first === 'file' ? [file, alert.id] : [alert.id, file];
      expect(await user.mutation(api.money.confirm, { statementId })).toEqual({ added: 1, duplicates: 0 });
      expect((await user.query(api.money.statement, { id: other })).lines[0]).toMatchObject({
        possibleMatch: true,
        skip: true,
        duplicate: false,
      });
      expect(await user.mutation(api.money.confirm, { statementId: other })).toEqual({ added: 0, duplicates: 0 });
      expect(await txns(t, userId)).toHaveLength(1);
    }
  });

  test('discarding a pending file leaves its matching card SMS available', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    const statementId = await stage(t, userId, 'card');
    await user.action(api.money.captureAlerts, { messages: [hdfcCard(at)] });
    await user.mutation(api.money.discard, { statementId });
    const [alert] = await user.query(api.money.statements, {});
    expect(await user.mutation(api.money.confirm, { statementId: alert.id })).toEqual({ added: 1, duplicates: 0 });
  });
});

describe('dedupe against what is already there', () => {
  test('same amount and account as a nearby email without a shared reference needs review', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    const at = Date.now() - HOUR;
    await t.run(async (ctx) => {
      const accountId = await ctx.db.insert('moneyAccounts', {
        userId,
        name: 'HDFC Bank',
        institution: 'hdfc',
        kind: 'bank',
        last4: '1234',
        createdAt: 1,
      });
      await ctx.db.insert('moneyTransactions', {
        userId,
        accountId,
        date: new Date(Date.parse(`${istDate(at)}T00:00:00Z`) - 86400000).toISOString().slice(0, 10),
        amountPaise: 25000,
        direction: 'debit',
        merchant: 'Swiggy',
        narration: 'email alert',
        channel: 'upi',
        categoryKey: 'food',
        dedupHash: 'email:1',
        source: 'email',
        createdAt: 1,
      });
    });
    expect(await user.action(api.money.captureAlerts, { messages: [hdfcUpi(at)] })).toMatchObject({
      review: 1,
      duplicate: 0,
      added: 0,
    });
    expect(await txns(t, userId)).toHaveLength(1);
  });

  test('the same amount with a different UPI reference is a different payment', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    const at = Date.now() - HOUR;
    await user.action(api.money.captureAlerts, { messages: [hdfcUpi(at, '250.00', '433211110000')] });
    await user.action(api.money.captureAlerts, { messages: [hdfcUpi(at + 60_000, '250.00', '433222220000')] });
    expect(await txns(t, userId)).toHaveLength(2);
  });

  test('the same card amount at the same shop on two days is two payments', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    const at = Date.now() - HOUR;
    const first = await user.action(api.money.captureAlerts, { messages: [hdfcCard(at - 24 * HOUR)] });
    expect(first).toMatchObject({ added: 1, duplicate: 0 });
    const second = await user.action(api.money.captureAlerts, { messages: [hdfcCard(at)] });
    expect(second).toMatchObject({ added: 1, duplicate: 0, review: 0 });
    expect((await txns(t, userId)).map((x) => x.date).sort()).toEqual([istDate(at - 24 * HOUR), istDate(at)]);
  });

  test('a second card alert for the same amount on the same day waits for review, left out until the person says', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    const at = Date.now() - HOUR;
    await user.action(api.money.captureAlerts, { messages: [hdfcCard(at, '08:15:03')] });
    const second = await user.action(api.money.captureAlerts, { messages: [hdfcCard(at, '13:40:10')] });
    expect(second).toMatchObject({ added: 0, duplicate: 0, review: 1 });
    expect(await txns(t, userId)).toHaveLength(1);
    const [review] = await user.query(api.money.statements, {});
    const staged = await user.query(api.money.statement, { id: review.id });
    expect(staged.lines).toHaveLength(1);
    expect(staged.lines[0]).toMatchObject({ amountPaise: 18000, skip: true });
    await user.mutation(api.money.setLine, { statementId: review.id, order: staged.lines[0].order, skip: false });
    expect(await user.mutation(api.money.confirm, { statementId: review.id })).toEqual({ added: 1, duplicates: 0 });
    expect(await txns(t, userId)).toHaveLength(2);
  });

  test('the same card SMS delivered again a day later is still a duplicate', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    const at = Date.now() - 30 * HOUR;
    const sms = hdfcCard(at);
    await user.action(api.money.captureAlerts, { messages: [sms] });
    const again = await user.action(api.money.captureAlerts, { messages: [{ ...sms, receivedAt: at + 26 * HOUR }] });
    expect(again).toMatchObject({ added: 0, duplicate: 1, review: 0 });
    expect(await txns(t, userId)).toHaveLength(1);
  });

  test('a statement row with the same UPI reference makes even a late alert a duplicate', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    const at = Date.now() - HOUR;
    await t.run(async (ctx) => {
      await ctx.db.insert('moneyTransactions', {
        userId,
        date: istDate(at - 4 * 24 * HOUR),
        amountPaise: 25000,
        direction: 'debit',
        merchant: 'Swiggy',
        narration: 'UPI/DR/433212345678/SWIGGY',
        channel: 'upi',
        categoryKey: 'food',
        dedupHash: 'statement:1',
        upiRef: '433212345678',
        source: 'statement',
        createdAt: 1,
      });
    });
    expect(await user.action(api.money.captureAlerts, { messages: [hdfcUpi(at)] })).toMatchObject({ duplicate: 1 });
  });

  test('a statement imported later confirms the alert’s row instead of adding a second', async () => {
    const { t, user, userId } = await setup();
    await user.mutation(api.money.setAlertCapture, { android: true });
    const at = Date.now() - HOUR;
    await user.action(api.money.captureAlerts, { messages: [hdfcUpi(at)] });
    const [alertTxn] = await txns(t, userId);
    const statementId = await t.mutation(internal.moneyStore.stageStatement, {
      userId,
      fileName: 'hdfc.csv',
      format: 'csv',
      fileHash: 'h1',
      institution: 'hdfc',
      kind: 'bank',
      last4: '1234',
      lines: [
        {
          date: istDate(at),
          amountPaise: 25000,
          direction: 'debit',
          merchant: 'Swiggy',
          named: true,
          narration: 'UPI-SWIGGY-swiggy@icici-433212345678',
          channel: 'upi',
          categoryKey: 'food',
          dedupHash: 'stmt-row-1',
          upiRef: '433212345678',
          balancePaise: 990000,
        },
        {
          date: istDate(at),
          amountPaise: 9900,
          direction: 'debit',
          merchant: 'Chai',
          named: true,
          narration: 'UPI-CHAI',
          channel: 'upi',
          categoryKey: 'food',
          dedupHash: 'stmt-row-2',
        },
      ],
    });
    const staged = await user.query(api.money.statement, { id: statementId });
    expect(staged.lines.map((l) => [l.duplicate, l.confirms, l.possibleMatch])).toEqual([
      [true, true, false],
      [false, false, false],
    ]);
    expect(await user.mutation(api.money.confirm, { statementId })).toEqual({ added: 1, duplicates: 1 });
    const rows = await txns(t, userId);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r._id === alertTxn._id)).toMatchObject({
      source: 'sms',
      statementId,
      balancePaise: 990000,
    });
  });
});

describe('AI reading, only when the person allows it', () => {
  test('masks long numbers before sending, and an AI reading always waits for review', async () => {
    const { t, user, userId } = await setup();
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    await user.mutation(api.money.setAlertCapture, { android: true, aiAssist: true });
    const sent: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { body: string }) => {
        sent.push(init.body);
        const read = {
          isTransaction: true,
          direction: 'debit',
          amount: '640.00',
          accountLast4: '1234',
          isCard: false,
          counterparty: 'BESCOM',
          date: '',
          channel: 'other',
        };
        return new Response(
          JSON.stringify({
            id: 'msg_1',
            type: 'message',
            role: 'assistant',
            model: 'claude-opus-5-5',
            content: [{ type: 'text', text: JSON.stringify(read) }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 10, output_tokens: 10 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );
    const body = 'HDFC Bank: Rs.640.00 paid via BillPay for BESCOM from account 50100012341234.';
    const r = await user.action(api.money.captureAlerts, {
      messages: [{ sender: 'VM-HDFCBK', body, receivedAt: Date.now() }],
    });
    expect(r).toMatchObject({ review: 1, added: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toContain('50100012341234');
    expect(sent[0]).toContain('••1234');
    expect(await txns(t, userId)).toHaveLength(0);
    expect((await alertRows(t, userId))[0]).toMatchObject({ parser: 'ai', status: 'review' });
  });
});

describe('agents', () => {
  test('may read how alerts are captured, and nothing else here is a tool', () => {
    expect(TOOL_BY_NAME.has('get_alert_capture')).toBe(true);
    for (const name of ['set_alert_capture', 'create_alert_key', 'capture_alerts'])
      expect(TOOL_BY_NAME.has(name)).toBe(false);
  });

  test('an agent’s read is logged and never carries the key', async () => {
    const { t, user, userId } = await setup();
    const { key } = await user.action(api.money.createAlertKey, {});
    const res = await t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${MCP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_alert_capture', arguments: {} },
      }),
    });
    const text = await res.text();
    expect(text).toContain('shortcut');
    expect(text).not.toContain(key);
    const log = await t.run(
      async (ctx) =>
        await ctx.db
          .query('activity')
          .withIndex('by_userId_and_at', (q) => q.eq('userId', userId))
          .collect(),
    );
    expect(log.map((l) => l.summary)).toContain('looked at how your bank alerts reach Lift');
  });
});
