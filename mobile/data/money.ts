import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import { act, api, explain, isBake, MONTHS, MONTHS_LONG, mutate, read, refusal, WEEKDAYS, write } from './core.ts';
import { spendSources } from './money-spend.ts';

type RawList = FunctionReturnType<typeof api.money.list>;
type RawTxn = RawList['items'][number];
type RawStatement = FunctionReturnType<typeof api.money.statement>;

export const PICKED = 'app:/tmp/picked';

export function groupIndian(whole: number): string {
  const digits = String(Math.trunc(Math.abs(whole)));
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${digits.slice(-3)}`;
}

export function inr(paise: number, sign: '' | '+' | '−' = ''): string {
  const abs = Math.abs(Math.trunc(paise));
  const p = abs % 100;
  return `${sign}₹${groupIndian(Math.floor(abs / 100))}${p === 0 ? '' : `.${String(p).padStart(2, '0')}`}`;
}

export function paiseOf(text: string): number | null {
  const m = /^(\d{0,9})(?:\.(\d{0,2}))?$/.exec(text.replace(/[,\s₹]/g, ''));
  if (!m || (m[1] === '' && !m[2])) return null;
  const paise = Number(m[1] || '0') * 100 + Number(((m[2] ?? '') + '00').slice(0, 2));
  return paise > 0 ? paise : null;
}

const monthLabel = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS_LONG[m - 1] ?? ''} ${y}`;
};

export function dayLabelOf(date: string, today: string): string {
  if (date === today) return 'Today';
  const t = Date.parse(`${today}T00:00:00Z`);
  const d = Date.parse(`${date}T00:00:00Z`);
  if (t - d === 86400000) return 'Yesterday';
  const day = new Date(d);
  const label = `${WEEKDAYS[day.getUTCDay()]}, ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`;
  return day.getUTCFullYear() === new Date(t).getUTCFullYear() ? label : `${label} ${day.getUTCFullYear()}`;
}

const initialOf = (name: string) => (name.trim().match(/[A-Za-z0-9]/)?.[0] ?? '₹').toUpperCase();
const accountText = (t: { accountName: string; last4: string }) =>
  t.accountName === '' ? '' : t.last4 === '' ? t.accountName : `${t.accountName} ••${t.last4}`;

function rowOf(t: RawTxn, amountPaise: number) {
  const credit = t.direction === 'credit';
  const account = accountText(t);
  const tag = t.selfTransfer ? 'Self-transfer' : t.splits.length > 0 ? `Split (${t.splits.length})` : t.categoryName;
  return {
    id: t.id,
    merchant: t.merchant,
    initial: initialOf(t.merchant),
    sub: account === '' ? tag : `${tag} · ${account}`,
    amount: inr(amountPaise, credit ? '+' : '−'),
    credit,
    tint: t.tint,
    note: t.note,
    selfTransfer: t.selfTransfer,
    splitCount: t.splits.length,
  };
}

function listOf(raw: RawList, month: string, today: string, categoryKey: string): Result<'moneyList'> {
  const days: Result<'moneyList'>['days'] = [];
  for (const t of raw.items) {
    let day = days.at(-1);
    if (!day || day.key !== t.date) {
      day = { key: t.date, label: dayLabelOf(t.date, today), total: '', spent: 0, rows: [] };
      days.push(day);
    }
    const share =
      categoryKey && t.splits.length
        ? t.splits.reduce((sum, p) => sum + (p.categoryKey === categoryKey ? p.amountPaise : 0), 0)
        : null;
    if (!t.selfTransfer && t.spendPaise > 0) day.spent += share ?? t.spendPaise;
    day.rows.push(rowOf(t, share ?? t.amountPaise));
  }
  for (const d of days) d.total = d.spent > 0 ? inr(d.spent, '−') : '';
  return { month, label: monthLabel(month), days, count: raw.items.length, more: raw.more };
}

const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

function overviewOf(o: FunctionReturnType<typeof api.money.overview>, today: string) {
  const rest = o.spentPaise - o.top.reduce((n, c) => n + c.paise, 0);
  const segments = o.top.map((c) => ({
    key: c.key,
    name: c.name,
    tint: c.tint,
    frac: o.spentPaise > 0 ? c.paise / o.spentPaise : 0,
    amount: inr(c.paise),
  }));
  if (rest > 0 && o.spentPaise > 0)
    segments.push({
      key: 'rest',
      name: 'Everything else',
      tint: 'faint',
      frac: rest / o.spentPaise,
      amount: inr(rest),
    });
  return {
    has: o.hasData,
    month: o.month,
    label: monthLabel(o.month),
    spent: inr(o.spentPaise),
    spentPaise: o.spentPaise,
    income: inr(o.incomePaise),
    today: inr(o.todayPaise),
    yesterday: inr(o.yesterdayPaise),
    count: o.count,
    line: o.line,
    review: o.reviewCount,
    prev: shiftMonth(o.month, -1),
    next: o.month < today.slice(0, 7) ? shiftMonth(o.month, 1) : '',
    segments,
    hasBudgets: o.hasBudgets,
    safeToday: o.safeTodayPaise >= 0 ? inr(o.safeTodayPaise) : '',
    safeTodayPaise: o.safeTodayPaise,
    budgetLine: o.budgetLine,
    overLine: o.overLine,
    overCount: o.overCount,
  };
}

function txnOf(t: RawTxn, today: string) {
  const credit = t.direction === 'credit';
  return {
    found: true,
    id: t.id,
    merchant: t.merchant,
    initial: initialOf(t.merchant),
    amount: inr(t.amountPaise, credit ? '+' : '−'),
    amountPaise: t.amountPaise,
    credit,
    date: t.date,
    dateLabel: dayLabelOf(t.date, today),
    categoryKey: t.categoryKey,
    categoryName: t.categoryName,
    tint: t.tint,
    note: t.note,
    narration: t.narration,
    account: accountText(t) || (t.source === 'manual' ? 'Added by hand' : ''),
    via:
      t.channel === 'upi'
        ? t.vpa === ''
          ? 'UPI'
          : `UPI · ${t.vpa}`
        : t.channel === 'card'
          ? 'Card'
          : t.channel === 'cash'
            ? 'Cash'
            : '',
    source: t.source,
    selfTransfer: t.selfTransfer,
    transferPeerId: t.transferPeerId,
    splits: t.splits.map((p) => ({
      categoryKey: p.categoryKey,
      categoryName: p.categoryName,
      tint: p.tint,
      amount: inr(p.amountPaise),
      amountPaise: p.amountPaise,
      note: p.note,
    })),
  };
}

const noTxn = {
  found: false,
  id: '',
  merchant: '',
  initial: '',
  amount: '',
  amountPaise: 0,
  credit: false,
  date: '',
  dateLabel: '',
  categoryKey: '',
  categoryName: '',
  tint: 'faint',
  note: '',
  narration: '',
  account: '',
  via: '',
  source: '',
  selfTransfer: false,
  transferPeerId: '',
  splits: [],
};

const shortDate = (date: string) => {
  if (date === '') return '';
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};

function periodOf(from: string, to: string) {
  if (from === '' || to === '') return '';
  const year = to.slice(0, 4);
  return from === to ? `${shortDate(from)} ${year}` : `${shortDate(from)} – ${shortDate(to)} ${year}`;
}

function statementRow(s: RawStatement['statement']) {
  const title =
    s.status === 'failed' || s.format === 'alerts' ? s.fileName : s.last4 === '' ? s.bank : `${s.bank} ••${s.last4}`;
  const detail =
    s.status === 'imported'
      ? `${s.added} added${s.duplicates > 0 ? ` · ${s.duplicates} already in Lift` : ''}`
      : s.status === 'review'
        ? `${s.fresh} new · waiting for review`
        : s.error;
  return {
    id: s.id,
    title,
    period: periodOf(s.from, s.to),
    detail,
    status: s.status,
  };
}

function statementOf(raw: RawStatement, today: string) {
  const s = raw.statement;
  const lines = raw.lines.map((l) => ({
    order: l.order,
    date: dayLabelOf(l.date, today),
    merchant: l.merchant,
    initial: initialOf(l.merchant),
    amount: inr(l.amountPaise, l.direction === 'credit' ? '+' : '−'),
    credit: l.direction === 'credit',
    categoryKey: l.categoryKey,
    categoryName: l.categoryName,
    tint: l.tint,
    duplicate: l.duplicate,
    possibleMatch: l.possibleMatch ?? false,
    skip: l.skip,
  }));
  const keptUntil = s.originalUntil > 0 ? new Date(s.originalUntil).toISOString().slice(0, 10) : '';
  return {
    found: true,
    ...statementRow(s),
    lastAddedMonth: raw.lastAddedMonth ?? '',
    bank: s.bank,
    format: s.format.toUpperCase(),
    rows: s.rows,
    fresh: s.fresh,
    duplicates: s.duplicates,
    added: s.added,
    coverage: s.merchantCoverage,
    kept: s.keptOriginal,
    keptUntil: keptUntil === '' ? '' : `${shortDate(keptUntil)} ${keptUntil.slice(0, 4)}`,
    adding: lines.filter((l) => !l.duplicate && !l.skip).length,
    lines,
  };
}

const noStatement = {
  lastAddedMonth: '',
  found: false,
  id: '',
  title: '',
  period: '',
  detail: '',
  status: '',
  bank: '',
  format: '',
  rows: 0,
  fresh: 0,
  duplicates: 0,
  added: 0,
  coverage: 0,
  kept: false,
  keptUntil: '',
  adding: 0,
  lines: [],
};

export function gone<T>(run: () => T | Promise<T>, fallback: T): T | Promise<T> {
  const missing = (e: unknown) => {
    if (isBake(e)) throw e;
    if (explain(e).message.includes('not found')) return fallback;
    throw e;
  };
  try {
    const answer = run();
    return answer instanceof Promise ? answer.catch(missing) : answer;
  } catch (e) {
    return missing(e);
  }
}

export const sources: Pick<
  Sources,
  | 'moneyOverview'
  | 'moneyList'
  | 'moneyTxn'
  | 'moneyCategories'
  | 'moneyStatements'
  | 'moneyStatement'
  | 'moneyAdd'
  | 'moneyEdit'
  | 'moneyRecategorize'
  | 'moneyDelete'
  | 'moneyLine'
  | 'moneyConfirm'
  | 'moneyDiscard'
  | 'moneyImport'
  | 'moneyPreview'
  | 'moneyBreakdown'
  | 'moneyCategory'
  | 'moneyBudgets'
  | 'moneySetBudget'
  | 'moneyTransferMatch'
  | 'moneyMarkTransfer'
  | 'moneySplitCheck'
  | 'moneySplit'
> = {
  ...spendSources,
  moneyOverview: ([month, today, rev]) => read(rev, api.money.overview, { month, today }, (o) => overviewOf(o, today)),
  moneyList: ([month, categoryKey, search, today, rev]) =>
    read(
      rev,
      api.money.list,
      {
        month,
        ...(categoryKey === '' ? {} : { categoryKey }),
        ...(search.trim() === '' ? {} : { search: search.trim() }),
        limit: 500,
      },
      (raw) => listOf(raw, month, today, categoryKey),
    ),
  moneyTxn: ([id, today, rev]) => gone(() => read(rev, api.money.get, { id }, (t) => txnOf(t, today)), noTxn),
  moneyCategories: ([rev]) => read(rev, api.money.categories, {}, (list) => list),
  moneyStatements: ([rev]) =>
    read(rev, api.money.statements, { limit: 50 }, (list) =>
      list.map(statementRow).sort((a, b) => Number(b.status === 'review') - Number(a.status === 'review')),
    ),
  moneyStatement: ([id, today, rev]) =>
    gone(() => read(rev, api.money.statement, { id }, (s) => statementOf(s, today)), noStatement),

  moneyPreview: ([text]) => {
    const paise = paiseOf(text) ?? 0;
    const [whole, frac] = text.split('.');
    return { text: `₹${groupIndian(Number(whole || '0'))}${frac === undefined ? '' : `.${frac}`}`, paise };
  },

  moneyAdd: async ([date, amount, direction, merchant, categoryKey, note]) => {
    const amountPaise = paiseOf(amount);
    if (amountPaise === null) return refusal('Enter an amount above zero.');
    return write(api.money.add, {
      date,
      amountPaise,
      direction: direction === 'credit' ? 'credit' : 'debit',
      merchant,
      ...(categoryKey === '' ? {} : { categoryKey }),
      ...(note.trim() === '' ? {} : { note }),
    });
  },
  moneyEdit: async ([id, field, value]) =>
    field === 'merchant'
      ? write(api.money.update, { id, merchant: value })
      : field === 'note'
        ? write(api.money.update, { id, note: value })
        : refusal('That can’t be changed.'),
  moneyRecategorize: async ([id, categoryKey, remember]) => write(api.money.update, { id, categoryKey, remember }),
  moneyDelete: async ([id]) => write(api.money.remove, { id }),
  moneyLine: async ([statementId, order, categoryKey, skip]) =>
    write(api.money.setLine, {
      statementId,
      order,
      ...(categoryKey === '' ? { skip } : { categoryKey }),
    }),
  moneyConfirm: async ([statementId, keepOriginal]) => {
    try {
      const r = await mutate(api.money.confirm, { statementId, keepOriginal });
      return { ok: true, error: '', added: r.added, duplicates: r.duplicates };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: explain(e).message, added: 0, duplicates: 0 };
    }
  },
  moneyDiscard: async ([statementId]) => write(api.money.discard, { statementId }),
  moneyImport: async ([path, name, password], _store, storage) => {
    try {
      const bytes = await storage.fs.readFile(path);
      if (bytes.byteLength > 8 * 1024 * 1024)
        return { status: 'failed', statementId: '', error: 'That file is over 8 MB. Download a shorter period.' };
      const buffer = new Uint8Array(bytes).buffer;
      const r = await act(api.money.importStatement, {
        fileName: name,
        bytes: buffer,
        ...(password === '' ? {} : { password }),
      });
      return { status: r.status, statementId: r.statementId, error: r.error };
    } catch (e) {
      if (isBake(e)) throw e;
      return { status: 'failed', statementId: '', error: explain(e).message };
    }
  },
};
