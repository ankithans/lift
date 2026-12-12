import { HOUR, MINUTE, RateLimiter } from '@convex-dev/rate-limiter';
import { v } from 'convex/values';
import { components } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, internalQuery, type MutationCtx } from './_generated/server';
import { timezoneOf } from './core/planner';
import { cleanNarration, maskText } from './money/merchant';
import { findTwin, strengthOf, type Probe } from './money/match';
import { alertVia, direction } from './money/model';
import { categorize } from './money/prepare';
import { fail, type Ctx } from './lib/util';
import { ensureCategories, exactTransaction, INSTITUTION_NAMES, rulesOf } from './money/store';
import type { Rule } from './money/prepare';

const limits = new RateLimiter(components.rateLimiter, {
  alertsMinute: { kind: 'token bucket', rate: 60, period: MINUTE, capacity: 60 },
  alertsHour: { kind: 'fixed window', rate: 600, period: HOUR },
});

export const REPEAT_WINDOW_MS = 6 * 60 * 60 * 1000;

const bank = v.union(
  v.literal('hdfc'),
  v.literal('icici'),
  v.literal('sbi'),
  v.literal('axis'),
  v.literal('kotak'),
  v.literal('paytm'),
  v.literal('phonepe'),
  v.literal('gpay'),
  v.literal('other'),
);

export const alertV = v.object({
  institution: bank,
  kind: v.union(v.literal('bank'), v.literal('card')),
  last4: v.string(),
  direction,
  amountPaise: v.number(),
  date: v.string(),
  counterparty: v.string(),
  vpa: v.optional(v.string()),
  ref: v.optional(v.string()),
  balancePaise: v.optional(v.number()),
  channel: v.union(
    v.literal('upi'),
    v.literal('card'),
    v.literal('neft'),
    v.literal('imps'),
    v.literal('rtgs'),
    v.literal('atm'),
    v.literal('nach'),
    v.literal('cheque'),
    v.literal('interest'),
    v.literal('charge'),
    v.literal('cash'),
    v.literal('other'),
  ),
  parser: v.string(),
  confident: v.boolean(),
});

const countsV = v.object({
  added: v.number(),
  review: v.number(),
  duplicate: v.number(),
  unread: v.number(),
  ignored: v.number(),
});

export type Counts = { added: number; review: number; duplicate: number; unread: number; ignored: number };

export const captureOf = (ctx: Ctx, userId: Id<'users'>) =>
  ctx.db
    .query('moneyCapture')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .unique();

export const byToken = internalQuery({
  args: { tokenHash: v.string() },
  returns: v.union(v.null(), v.id('users')),
  handler: async (ctx, { tokenHash }) => {
    const row = await ctx.db
      .query('moneyCapture')
      .withIndex('by_tokenHash', (q) => q.eq('tokenHash', tokenHash))
      .unique();
    return row?.userId ?? null;
  },
});

export const context = internalQuery({
  args: {
    userId: v.id('users'),
    via: alertVia,
    messages: v.array(v.object({ fingerprint: v.string(), receivedAt: v.number() })),
  },
  returns: v.object({
    on: v.boolean(),
    aiAssist: v.boolean(),
    timeZone: v.string(),
    known: v.array(v.string()),
  }),
  handler: async (ctx, a) => {
    const row = await captureOf(ctx, a.userId);
    const on = a.via === 'android' ? row?.android === true : row?.tokenHash !== undefined;
    const known: string[] = [];
    for (const m of a.messages) {
      const seen = await ctx.db
        .query('moneyAlerts')
        .withIndex('by_userId_and_fingerprint', (q) => q.eq('userId', a.userId).eq('fingerprint', m.fingerprint))
        .order('desc')
        .first();
      if (seen && Math.abs(m.receivedAt - seen.receivedAt) < REPEAT_WINDOW_MS) known.push(m.fingerprint);
    }
    return { on, aiAssist: row?.aiAssist === true, timeZone: await timezoneOf(ctx, a.userId), known };
  },
});

export const spend = internalMutation({
  args: { userId: v.id('users'), count: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { userId, count }) => {
    const n = Math.max(1, count);
    const minute = await limits.limit(ctx, 'alertsMinute', { key: userId, count: n });
    if (!minute.ok) return false;
    const hour = await limits.limit(ctx, 'alertsHour', { key: userId, count: n });
    return hour.ok;
  },
});

async function accountOf(
  ctx: MutationCtx,
  userId: Id<'users'>,
  a: { institution: Doc<'moneyAccounts'>['institution']; kind: 'bank' | 'card'; last4: string },
) {
  const mine = await ctx.db
    .query('moneyAccounts')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .take(100);
  const hint = /^\d{3,4}$/.test(a.last4) ? a.last4 : '';
  const sameKind = (x: Doc<'moneyAccounts'>) => (a.kind === 'card' ? x.kind === 'card' : x.kind !== 'card');
  const found =
    mine.find((x) => x.institution === a.institution && sameKind(x) && hint !== '' && x.last4.endsWith(hint)) ??
    (hint === '' ? mine.find((x) => x.institution === a.institution && sameKind(x) && x.last4 === '') : undefined);
  if (found) return found._id;
  const kindWord = a.kind === 'card' ? ' card' : '';
  return await ctx.db.insert('moneyAccounts', {
    userId,
    name: `${INSTITUTION_NAMES[a.institution]}${kindWord}`,
    institution: a.institution,
    kind: a.kind,
    last4: hint.length === 4 ? hint : '',
    createdAt: Date.now(),
  });
}

async function openReview(ctx: MutationCtx, userId: Id<'users'>) {
  const recent = await ctx.db
    .query('moneyStatements')
    .withIndex('by_userId_and_createdAt', (q) => q.eq('userId', userId))
    .order('desc')
    .take(50);
  return recent.find((s) => s.format === 'alerts' && s.status === 'review');
}

async function createReview(ctx: MutationCtx, userId: Id<'users'>) {
  const now = Date.now();
  const id = await ctx.db.insert('moneyStatements', {
    userId,
    fileName: 'Bank SMS alerts',
    format: 'alerts',
    institution: 'other',
    status: 'review',
    fileHash: `alerts:${userId}:${now}`,
    rows: 0,
    fresh: 0,
    duplicates: 0,
    merchantCoverage: 0,
    keepRaw: false,
    createdAt: now,
  });
  return (await ctx.db.get(id)) ?? fail('Lift couldn’t start a review for your alerts.');
}

type Item = {
  fingerprint: string;
  bank: string;
  receivedAt: number;
  alert?: typeof alertV.type;
};

async function land(
  ctx: MutationCtx,
  userId: Id<'users'>,
  via: 'android' | 'shortcut',
  autoAdd: boolean,
  rules: Rule[],
  item: Item,
  counts: Counts,
  pending: Doc<'moneyStatementLines'>[],
) {
  const base = {
    userId,
    fingerprint: item.fingerprint,
    via,
    bank: item.bank,
    receivedAt: item.receivedAt,
    createdAt: Date.now(),
  };
  const a = item.alert;
  if (!a || !Number.isSafeInteger(a.amountPaise) || a.amountPaise <= 0) {
    await ctx.db.insert('moneyAlerts', { ...base, status: 'unread', parser: a?.parser ?? 'none' });
    counts.unread++;
    return;
  }
  const facts = { amountPaise: a.amountPaise, direction: a.direction, date: a.date, parser: a.parser };
  const accountId = await accountOf(ctx, userId, a);
  const upiRef = a.ref && /^\d{12}$/.test(a.ref) ? a.ref : undefined;
  const who = a.counterparty || a.vpa || '';
  const cleaned = cleanNarration(`${a.channel === 'upi' ? 'UPI ' : ''}${who}`, a.vpa);
  const narration = maskText([a.channel.toUpperCase(), a.counterparty, a.vpa].filter(Boolean).join(' / ')).slice(
    0,
    300,
  );
  const channel = a.channel === 'other' ? cleaned.channel : a.channel;
  const merchant = cleaned.named ? cleaned.merchant : who ? maskText(who).slice(0, 48) : cleaned.merchant;
  // Some banks omit the date from their SMS body. Don't let an identical
  // message for another day turn into a permanent match on confirmation.
  const dedupHash = `sms:${item.fingerprint}:${a.date}`;
  const probe: Probe = {
    date: a.date,
    amountPaise: a.amountPaise,
    direction: a.direction,
    accountId,
    merchant,
    dedupHash,
    ...(upiRef ? { upiRef } : {}),
  };
  const exact = upiRef ? await exactTransaction(ctx, userId, probe) : null;
  const twin = exact ? { strength: 'same' as const, txn: exact } : await findTwin(ctx, userId, probe);
  if (twin?.strength === 'same') {
    await ctx.db.insert('moneyAlerts', { ...base, ...facts, status: 'duplicate', transactionId: twin.txn._id });
    counts.duplicate++;
    return;
  }
  const open = await openReview(ctx, userId);
  const staged = open
    ? await ctx.db
        .query('moneyStatementLines')
        .withIndex('by_statementId_and_order', (q) => q.eq('statementId', open._id))
        .take(1000)
    : [];
  const stagedTwin = staged.some((l) => strengthOf(probe, l) === 'same');
  if (stagedTwin) {
    await ctx.db.insert('moneyAlerts', { ...base, ...facts, status: 'duplicate' });
    counts.duplicate++;
    return;
  }
  const categoryKey = categorize({ ...cleaned, merchant, narration, direction: a.direction, channel }, rules);
  // A file still in review may be discarded, so don't consume this alert.
  const overlapsFile = pending.some((l) => strengthOf(probe, l) !== null);
  const added = autoAdd && a.confident && !twin && !overlapsFile;
  if (added) {
    const alertId = await ctx.db.insert('moneyAlerts', { ...base, ...facts, status: 'added' });
    const transactionId = await ctx.db.insert('moneyTransactions', {
      userId,
      accountId,
      date: a.date,
      amountPaise: a.amountPaise,
      direction: a.direction,
      merchant,
      narration,
      ...(cleaned.vpa || a.vpa ? { vpa: cleaned.vpa ?? a.vpa } : {}),
      channel,
      categoryKey,
      dedupHash,
      ...(upiRef ? { upiRef } : {}),
      ...(a.balancePaise !== undefined && Number.isSafeInteger(a.balancePaise) ? { balancePaise: a.balancePaise } : {}),
      source: 'sms',
      alertId,
      createdAt: Date.now(),
    });
    await ctx.db.patch(alertId, { transactionId });
    counts.added++;
    return;
  }
  const review = open ?? (await createReview(ctx, userId));
  const alertId = await ctx.db.insert('moneyAlerts', { ...base, ...facts, status: 'review', statementId: review._id });
  await ctx.db.insert('moneyStatementLines', {
    userId,
    statementId: review._id,
    order: review.rows,
    date: a.date,
    amountPaise: a.amountPaise,
    direction: a.direction,
    merchant,
    named: cleaned.named || who !== '',
    narration,
    ...(cleaned.vpa || a.vpa ? { vpa: cleaned.vpa ?? a.vpa } : {}),
    channel,
    categoryKey,
    dedupHash,
    ...(upiRef ? { upiRef } : {}),
    ...(a.balancePaise !== undefined && Number.isSafeInteger(a.balancePaise) ? { balancePaise: a.balancePaise } : {}),
    duplicate: false,
    skip: twin !== null,
    ...(twin ? { confirmsId: twin.txn._id } : {}),
    accountId,
    alertId,
    guess: !a.confident,
  });
  const from = review.from && review.from < a.date ? review.from : a.date;
  const to = review.to && review.to > a.date ? review.to : a.date;
  await ctx.db.patch(review._id, { rows: review.rows + 1, fresh: review.fresh + 1, from, to });
  counts.review++;
}

export const record = internalMutation({
  args: {
    userId: v.id('users'),
    via: alertVia,
    ignored: v.number(),
    scannedTo: v.optional(v.number()),
    items: v.array(
      v.object({ fingerprint: v.string(), bank: v.string(), receivedAt: v.number(), alert: v.optional(alertV) }),
    ),
  },
  returns: countsV,
  handler: async (ctx, a) => {
    const counts: Counts = { added: 0, review: 0, duplicate: 0, unread: 0, ignored: a.ignored };
    const row = await captureOf(ctx, a.userId);
    if (!row) return counts;
    await ensureCategories(ctx, a.userId);
    const rules = await rulesOf(ctx, a.userId);
    const seen = new Set<string>();
    const lines = a.items.length
      ? await ctx.db
          .query('moneyStatementLines')
          .withIndex('by_userId', (q) => q.eq('userId', a.userId))
          .take(5000)
      : [];
    const pending = lines.filter((l) => !l.alertId && !l.skip && !l.duplicate);
    for (const item of a.items) {
      const again = await ctx.db
        .query('moneyAlerts')
        .withIndex('by_userId_and_fingerprint', (q) => q.eq('userId', a.userId).eq('fingerprint', item.fingerprint))
        .order('desc')
        .first();
      if (seen.has(item.fingerprint) || (again && Math.abs(item.receivedAt - again.receivedAt) < REPEAT_WINDOW_MS)) {
        counts.duplicate++;
        continue;
      }
      seen.add(item.fingerprint);
      await land(ctx, a.userId, a.via, row.autoAdd, rules, item, counts, pending);
    }
    await ctx.db.patch(row._id, {
      ...(seen.size > 0 ? { lastAt: Date.now() } : {}),
      ...(a.scannedTo !== undefined && a.scannedTo > (row.scannedTo ?? 0) ? { scannedTo: a.scannedTo } : {}),
    });
    return counts;
  },
});

export const storeKey = internalMutation({
  args: { userId: v.id('users'), tokenHash: v.string(), tokenHint: v.string() },
  returns: v.null(),
  handler: async (ctx, a) => {
    const row = await captureOf(ctx, a.userId);
    const now = Date.now();
    if (row) await ctx.db.patch(row._id, { tokenHash: a.tokenHash, tokenHint: a.tokenHint, tokenAt: now });
    else
      await ctx.db.insert('moneyCapture', {
        userId: a.userId,
        android: false,
        tokenHash: a.tokenHash,
        tokenHint: a.tokenHint,
        tokenAt: now,
        autoAdd: true,
        aiAssist: false,
        createdAt: now,
      });
    return null;
  },
});
