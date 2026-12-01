import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import { api, MONTHS, MONTHS_LONG, read, refusal, write } from './core.ts';
import { dayLabelOf, gone, groupIndian, inr, paiseOf } from './money.ts';

type RawBreakdown = FunctionReturnType<typeof api.money.breakdown>;
type RawCategory = FunctionReturnType<typeof api.money.category>;
type RawBudgets = FunctionReturnType<typeof api.money.budgets>;
type RawBudgetLine = RawBudgets['lines'][number];
type RawPeer = FunctionReturnType<typeof api.money.transferMatch>;

const monthLabel = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS_LONG[m - 1] ?? ''} ${y}`;
};

const shortDay = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};

const inputOfPaise = (paise: number) => {
  const abs = Math.abs(Math.trunc(paise));
  const p = abs % 100;
  return p === 0 ? String(Math.floor(abs / 100)) : `${Math.floor(abs / 100)}.${String(p).padStart(2, '0')}`;
};

function deltaInfo(now: number, prev: number) {
  if (prev <= 0) return { text: '', tone: 'muted' };
  const diff = now - prev;
  if (diff === 0) return { text: 'Same as last mo', tone: 'muted' };
  const pct = Math.round((Math.abs(diff) / prev) * 100);
  return diff > 0
    ? { text: `↑ ${pct}% vs last mo`, tone: 'warning' }
    : { text: `↓ ${pct}% vs last mo`, tone: 'success' };
}

function chartOf(
  days: { date: string; y: number; prev?: number }[],
  opts: { zeroLine: boolean; summary: string },
): Result<'moneyBreakdown'>['spendChart'] {
  const w = 320;
  const h = 124;
  if (days.length === 0) {
    return {
      has: false,
      w,
      h,
      line: '',
      prevLine: '',
      area: '',
      endX: 0,
      endY: 0,
      zeroY: h - 12,
      hasZero: false,
      first: '',
      last: '',
      latest: '₹0',
      summary: opts.summary,
    };
  }
  const pad = { t: 10, r: 8, b: 10, l: 8 };
  const vals = days.flatMap((d) => (d.prev === undefined ? [d.y] : [d.y, d.prev]));
  let minY = Math.min(opts.zeroLine ? 0 : Math.min(...vals), ...vals);
  let maxY = Math.max(opts.zeroLine ? 0 : Math.max(...vals), ...vals);
  if (minY === maxY) {
    minY -= 100;
    maxY += 100;
  }
  const spanY = maxY - minY;
  const sx = (i: number) =>
    pad.l + (days.length === 1 ? (w - pad.l - pad.r) / 2 : (i / (days.length - 1)) * (w - pad.l - pad.r));
  const sy = (y: number) => pad.t + (1 - (y - minY) / spanY) * (h - pad.t - pad.b);
  const pts = days.map((d, i) => ({ x: sx(i), y: sy(d.y) }));
  const line =
    pts.length === 1
      ? `M${pad.l},${pts[0].y.toFixed(1)} L${(w - pad.r).toFixed(1)},${pts[0].y.toFixed(1)}`
      : pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const baseY = opts.zeroLine ? sy(0) : h - pad.b;
  const area =
    pts.length > 1
      ? `${line} L${pts[pts.length - 1].x.toFixed(1)},${baseY.toFixed(1)} L${pts[0].x.toFixed(1)},${baseY.toFixed(1)} Z`
      : '';
  const prevLine = days.some((d) => d.prev !== undefined)
    ? days.length === 1
      ? `M${pad.l},${sy(days[0].prev ?? 0).toFixed(1)} L${(w - pad.r).toFixed(1)},${sy(days[0].prev ?? 0).toFixed(1)}`
      : days.map((d, i) => `${i === 0 ? 'M' : 'L'}${sx(i).toFixed(1)},${sy(d.prev ?? 0).toFixed(1)}`).join(' ')
    : '';
  const lastVal = days[days.length - 1].y;
  const lastPt = pts[pts.length - 1];
  const latest = lastVal < 0 ? inr(-lastVal, '−') : opts.zeroLine && lastVal > 0 ? inr(lastVal, '+') : inr(lastVal);
  return {
    has: true,
    w,
    h,
    line,
    prevLine,
    area,
    endX: lastPt.x,
    endY: lastPt.y,
    zeroY: sy(0),
    hasZero: opts.zeroLine && minY < 0 && maxY > 0,
    first: shortDay(days[0].date),
    last: shortDay(days[days.length - 1].date),
    latest,
    summary: opts.summary,
  };
}

function breakdownOf(raw: RawBreakdown): Result<'moneyBreakdown'> {
  const netPaise = raw.incomePaise - raw.spentPaise;
  const maxBar = Math.max(raw.incomePaise, raw.spentPaise, 1);
  const maxCat = Math.max(...raw.categories.map((c) => c.paise), 1);
  const vs = deltaInfo(raw.spentPaise, raw.prevSamePointPaise);
  const categories = raw.categories.map((c) => {
    const d = deltaInfo(c.paise, c.prevPaise);
    const budgetOver = c.budgetPaise > 0 && c.paise > c.budgetPaise;
    const budgetText =
      c.budgetPaise > 0
        ? budgetOver
          ? `${inr(c.paise - c.budgetPaise)} over ${inr(c.budgetPaise)} budget`
          : `${inr(c.budgetPaise - c.paise)} left of ${inr(c.budgetPaise)}`
        : '';
    return {
      key: c.key,
      name: c.name,
      tint: c.tint,
      amount: inr(c.paise),
      paise: c.paise,
      prevAmount: inr(c.prevPaise),
      delta: d.text,
      deltaTone: d.tone,
      frac: c.paise / maxCat,
      prevFrac: c.prevPaise / maxCat,
      count: c.count,
      budgetText,
      budgetFrac: c.budgetPaise > 0 ? Math.min(1, c.paise / c.budgetPaise) : 0,
      budgetOver,
    };
  });
  return {
    has: raw.hasData,
    month: raw.month,
    label: monthLabel(raw.month),
    spent: inr(raw.spentPaise),
    income: inr(raw.incomePaise),
    net: inr(Math.abs(netPaise), netPaise >= 0 ? '+' : '−'),
    netPositive: netPaise >= 0,
    vsLast: vs.text,
    vsTone: vs.tone,
    spentFrac: raw.spentPaise / maxBar,
    incomeFrac: raw.incomePaise / maxBar,
    count: raw.count,
    transfers: inr(raw.transfersPaise),
    transferCount: raw.transferCount,
    categories,
    merchants: raw.merchants.map((m) => ({ name: m.name, amount: inr(m.paise), count: m.count })),
    spendChart: chartOf(
      raw.days.map((d) => ({ date: d.date, y: d.cumSpentPaise, prev: d.prevCumSpentPaise })),
      { zeroLine: false, summary: `Cumulative spend in ${monthLabel(raw.month)}: ${inr(raw.spentPaise)}` },
    ),
    netChart: chartOf(
      raw.days.map((d) => ({ date: d.date, y: d.netPaise })),
      {
        zeroLine: true,
        summary: `Net cash flow in ${monthLabel(raw.month)}: ${inr(Math.abs(netPaise), netPaise >= 0 ? '+' : '−')}`,
      },
    ),
  };
}

const emptyBudgetLine: Result<'moneyBudgets'>['overall'] = {
  key: '',
  name: '',
  tint: 'accent',
  monthly: '',
  monthlyPaise: 0,
  monthlyInput: '',
  carry: '',
  carryNote: '',
  available: '',
  spent: '',
  left: '',
  leftLabel: '',
  frac: 0,
  rollover: false,
  status: 'ok',
  barTone: 'accent',
};

function budgetLineOf(l: RawBudgetLine): Result<'moneyBudgets'>['overall'] {
  const over = l.leftPaise < 0;
  const barTone = l.status === 'over' ? 'danger' : l.status === 'near' ? 'warning' : l.tint;
  const carryNote =
    l.carryPaise === 0
      ? ''
      : l.carryPaise > 0
        ? `Includes +${inr(l.carryPaise)} rolled over`
        : `Includes −${inr(-l.carryPaise)} carried over`;
  return {
    key: l.key,
    name: l.name,
    tint: l.tint,
    monthly: inr(l.monthlyPaise),
    monthlyPaise: l.monthlyPaise,
    monthlyInput: inputOfPaise(l.monthlyPaise),
    carry: inr(Math.abs(l.carryPaise), l.carryPaise >= 0 ? '+' : '−'),
    carryNote,
    available: inr(Math.max(0, l.availablePaise)),
    spent: inr(l.spentPaise),
    left: inr(Math.abs(l.leftPaise)),
    leftLabel: over ? `${inr(-l.leftPaise)} over` : `${inr(l.leftPaise)} left`,
    frac: l.availablePaise > 0 ? l.spentPaise / l.availablePaise : l.spentPaise > 0 ? 1 : 0,
    rollover: l.rollover,
    status: l.status,
    barTone,
  };
}

function budgetsOf(raw: RawBudgets): Result<'moneyBudgets'> {
  const totalLeftPaise = raw.totalAvailablePaise - raw.totalSpentPaise;
  const safe = raw.safe
    ? {
        has: true,
        today: inr(raw.safe.todayPaise),
        perDay: inr(raw.safe.perDayPaise),
        over: inr(raw.safe.overPaise),
        daysLeft: raw.safe.daysLeft,
        isOver: raw.safe.overPaise > 0,
      }
    : { has: false, today: '', perDay: '', over: '', daysLeft: 0, isOver: false };
  return {
    month: raw.month,
    label: monthLabel(raw.month),
    hasAny: raw.overall !== null || raw.lines.length > 0,
    hasOverall: raw.overall !== null,
    overall: raw.overall ? budgetLineOf(raw.overall) : emptyBudgetLine,
    lines: raw.lines.map(budgetLineOf),
    unbudgeted: raw.unbudgeted.map((u) => ({ key: u.key, name: u.name, tint: u.tint, spent: inr(u.spentPaise) })),
    safe,
    totalAvailable: inr(Math.max(0, raw.totalAvailablePaise)),
    totalSpent: inr(raw.totalSpentPaise),
    totalLeft: totalLeftPaise >= 0 ? inr(totalLeftPaise) : inr(-totalLeftPaise, '−'),
    spent: inr(raw.spentPaise),
  };
}

const noCategoryDetail: Result<'moneyCategory'> = {
  found: false,
  key: '',
  name: '',
  tint: 'accent',
  spent: '₹0',
  prevSpent: '₹0',
  delta: '',
  deltaTone: 'muted',
  share: '',
  count: 0,
  hasBudget: false,
  budget: emptyBudgetLine,
  merchants: [],
  weeks: [],
};

function categoryOf(raw: RawCategory): Result<'moneyCategory'> {
  const d = deltaInfo(raw.paise, raw.prevPaise);
  const maxW = Math.max(...raw.weeks.map((w) => w.paise), 1);
  return {
    found: true,
    key: raw.key,
    name: raw.name,
    tint: raw.tint,
    spent: inr(raw.paise),
    prevSpent: inr(raw.prevPaise),
    delta: d.text,
    deltaTone: d.tone,
    share: raw.shareOfSpend > 0 ? `${Math.round(raw.shareOfSpend * 100)}% of spend` : '',
    count: raw.count,
    hasBudget: raw.budget !== null,
    budget: raw.budget ? budgetLineOf(raw.budget) : emptyBudgetLine,
    merchants: raw.merchants.map((m) => ({ name: m.name, amount: inr(m.paise), count: m.count })),
    weeks: raw.weeks.map((w) => ({
      label: w.label,
      amount: w.paise > 0 ? `₹${groupIndian(Math.round(w.paise / 100))}` : '—',
      frac: w.paise / maxW,
    })),
  };
}

const noPeer: Result<'moneyTransferMatch'> = {
  found: false,
  id: '',
  date: '',
  amount: '',
  credit: false,
  merchant: '',
  account: '',
};

function peerOf(raw: RawPeer, today: string): Result<'moneyTransferMatch'> {
  if (!raw.found) return noPeer;
  const account =
    raw.accountName === '' ? '' : raw.last4 === '' ? raw.accountName : `${raw.accountName} ••${raw.last4}`;
  return {
    found: true,
    id: raw.id,
    date: dayLabelOf(raw.date, today),
    amount: inr(raw.amountPaise, raw.direction === 'credit' ? '+' : '−'),
    credit: raw.direction === 'credit',
    merchant: raw.merchant,
    account,
  };
}

type SplitDraft = { categoryKey: string; amount: string; note: string };

function checkSplit(totalPaise: number, rows: SplitDraft[]): Result<'moneySplitCheck'> {
  if (rows.length < 2) {
    return {
      ok: false,
      remaining: inr(totalPaise),
      remainingPaise: totalPaise,
      over: false,
      error: 'Add at least two parts.',
    };
  }
  let sum = 0;
  let bad = false;
  for (const r of rows) {
    const p = paiseOf(r.amount);
    if (p === null) bad = true;
    else sum += p;
  }
  const rem = totalPaise - sum;
  const ok = !bad && rem === 0;
  return {
    ok,
    remaining: inr(Math.abs(rem)),
    remainingPaise: rem,
    over: rem < 0,
    error: bad
      ? 'Enter an amount for each part.'
      : rem === 0
        ? ''
        : rem > 0
          ? 'Assign the remaining amount.'
          : 'Total exceeds transaction.',
  };
}

export const spendSources: Pick<
  Sources,
  | 'moneyBreakdown'
  | 'moneyCategory'
  | 'moneyBudgets'
  | 'moneySetBudget'
  | 'moneyTransferMatch'
  | 'moneyMarkTransfer'
  | 'moneySplitCheck'
  | 'moneySplit'
> = {
  moneyBreakdown: ([month, today, rev]) => read(rev, api.money.breakdown, { month, today }, breakdownOf),
  moneyCategory: ([month, categoryKey, today, rev]) =>
    gone(() => read(rev, api.money.category, { month, categoryKey, today }, categoryOf), noCategoryDetail),
  moneyBudgets: ([month, today, rev]) => read(rev, api.money.budgets, { month, today }, budgetsOf),
  moneySetBudget: async ([categoryKey, month, amount, rollover]) => {
    const clean = amount.replace(/[,\s₹]/g, '');
    if (clean === '0' || clean === '0.00' || clean === '0.0') {
      return write(api.money.setBudget, { categoryKey, month, monthlyPaise: 0, rollover: false });
    }
    const monthlyPaise = paiseOf(amount);
    if (monthlyPaise === null) return refusal('Enter a monthly amount in rupees.');
    return write(api.money.setBudget, { categoryKey, month, monthlyPaise, rollover });
  },
  moneyTransferMatch: ([id, today, rev]) =>
    gone(() => read(rev, api.money.transferMatch, { id }, (p) => peerOf(p, today)), noPeer),
  moneyMarkTransfer: async ([id, on, peerId]) =>
    write(api.money.markTransfer, { id, on, ...(peerId === '' ? {} : { peerId }) }),
  moneySplitCheck: ([totalPaise, rows]) => checkSplit(totalPaise, rows),
  moneySplit: async ([id, rows]) => {
    if (rows.length === 0) return write(api.money.split, { id, parts: [] });
    const parts: { amountPaise: number; categoryKey: string; note?: string }[] = [];
    for (const r of rows) {
      const amountPaise = paiseOf(r.amount);
      if (amountPaise === null) return refusal('Each part needs an amount above zero.');
      const note = r.note.trim();
      parts.push({ amountPaise, categoryKey: r.categoryKey, ...(note ? { note } : {}) });
    }
    return write(api.money.split, { id, parts });
  },
};
