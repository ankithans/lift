import { beforeEach, expect, test, vi } from 'vitest';
import type { NativeModule, Storage, Store } from '../../mobile/app.contract.d.ts';
import { sources as alerts } from '../../mobile/data/money-alerts.ts';
import { sources as money } from '../../mobile/data/money.ts';

const lift = vi.hoisted(() => ({
  capture: vi.fn(),
  write: vi.fn(),
  items: [] as object[],
}));

vi.mock('../../mobile/data/core.ts', async (load) => ({
  ...(await load<typeof import('../../mobile/data/core.ts')>()),
  act: (_ref: unknown, args: object) => lift.capture(args),
  write: (_ref: unknown, args: object) => lift.write(args),
  read: (_rev: number, _ref: unknown, _args: unknown, shape: (value: object) => unknown) =>
    shape({ items: lift.items, more: false }),
}));

const local = new Map<string, string>();
const store = {
  get: (key: string) => local.get(key) ?? null,
  set: (key: string, value: string) => void local.set(key, value),
  forget: (key: string) => void local.delete(key),
} as Store;
const storage = {} as Storage;

beforeEach(() => {
  local.clear();
  lift.items = [];
  lift.capture.mockReset();
  lift.write.mockReset();
});

test('a manual payment keeps the note and the exact amount, and zero never reaches Lift', async () => {
  lift.write.mockResolvedValue({ ok: true, error: '' });
  const add = (amount: string) =>
    money.moneyAdd(['2026-11-10', amount, 'debit', 'Cafe', 'dining', 'Lunch'], store, storage);
  expect(await add('0')).toMatchObject({ ok: false });
  expect(lift.write).not.toHaveBeenCalled();
  expect(await add('125.05')).toMatchObject({ ok: true });
  expect(lift.write).toHaveBeenCalledWith({
    date: '2026-11-10',
    amountPaise: 12505,
    direction: 'debit',
    merchant: 'Cafe',
    categoryKey: 'dining',
    note: 'Lunch',
  });
});

test('an oversized statement is rejected locally before upload', async () => {
  const picked = { ...storage, fs: { ...storage.fs, readFile: async () => new ArrayBuffer(8 * 1024 * 1024 + 1) } };
  const result = await money.moneyImport(['app:/tmp/picked/statement.pdf', 'statement.pdf', ''], store, picked);
  expect(result.status).toBe('failed');
  expect(result.error).toContain('8 MB');
  expect(lift.capture).not.toHaveBeenCalled();
});

test('a large SMS scan saves progress before the minute limit and resumes without skipping a tied timestamp', async () => {
  const messages = Array.from({ length: 75 }, (_, i) => ({
    sender: 'VM-HDFCBK-S',
    body: `Sent Rs.${i + 1} From HDFC Bank A/C *1234 To SWIGGY`,
    receivedAt: i === 50 ? 50 : i + 1,
  }));
  const native: NativeModule = {
    available: true,
    call: () => ({}),
    watch: vi.fn(),
    later: async ({ op, since }) =>
      op === 'ask'
        ? { granted: true, blocked: false }
        : { messages: messages.filter((m) => m.receivedAt > Number(since)), scannedTo: 90 },
  };
  lift.capture.mockImplementation(({ messages }) => ({
    added: messages.length,
    review: 0,
    duplicate: 0,
    unread: 0,
  }));
  await alerts.moneySmsAsk(['ann'], store, storage, native);
  const first = await alerts.moneySmsScan([0, 'ann'], store, storage, native);
  expect(first.summary).toContain('49 added');
  expect(lift.capture).toHaveBeenCalledTimes(1);
  expect(lift.capture).toHaveBeenLastCalledWith({ messages: messages.slice(0, 49), scannedTo: 49 });
  await alerts.moneySmsScan([49, 'ann'], store, storage, native);
  expect(lift.capture).toHaveBeenLastCalledWith({ messages: messages.slice(49), scannedTo: 90 });
});

test('a category shows only its share of a split bill in the row and day total', async () => {
  lift.items = [
    {
      id: 'txn',
      date: '2026-11-05',
      direction: 'debit',
      merchant: 'DMart',
      categoryName: 'Groceries',
      accountName: 'Cash',
      last4: '',
      amountPaise: 250050,
      spendPaise: 250050,
      selfTransfer: false,
      splits: [
        { categoryKey: 'groceries', amountPaise: 160050 },
        { categoryKey: 'shopping', amountPaise: 90000 },
      ],
    },
  ];
  const day = async (key: string) =>
    (await money.moneyList(['2026-11', key, '', '2026-11-05', 0], store, storage)).days[0];
  expect(await day('shopping')).toMatchObject({ total: '−₹900', rows: [{ amount: '−₹900' }] });
  expect(await day('')).toMatchObject({ total: '−₹2,500.50', rows: [{ amount: '−₹2,500.50' }] });
});

test('Android permission alone cannot import messages into another account or after turning off', async () => {
  const later = vi.fn(async () => ({ granted: true, blocked: false }));
  const native: NativeModule = { available: true, call: () => ({}), watch: vi.fn(), later };
  const state = (who: string) => alerts.moneySmsState([who], store, storage, native);
  const scan = (who: string) => alerts.moneySmsScan([0, who], store, storage, native);
  expect(await state('ann')).toMatchObject({ granted: false });
  expect(await alerts.moneySmsAsk(['ann'], store, storage, native)).toMatchObject({ granted: true });
  expect(await state('ann')).toMatchObject({ granted: true });
  expect(await state('bob')).toMatchObject({ granted: false });
  later.mockClear();
  expect(await scan('bob')).toMatchObject({ ok: false });
  expect(later).not.toHaveBeenCalled();
  lift.write.mockResolvedValue({ ok: false, error: 'Offline' });
  await alerts.moneyAlertSet(['android', false], store, storage);
  expect(await scan('ann')).toMatchObject({ ok: false });
  expect(later).not.toHaveBeenCalled();
  expect(lift.capture).not.toHaveBeenCalled();
});
