import { v } from 'convex/values';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { access } from '../lib/access';
import { defineAction, defineMutation, defineQuery } from '../lib/commands';
import { fail, own } from '../lib/util';
import { StatementError } from '../money/errors';
import { reviewKey } from '../money/match';
import { maskText } from '../money/merchant';
import { direction } from '../money/model';
import type { Rule } from '../money/prepare';
import { canSeal, seal } from '../money/seal';
import {
  catMap,
  categoriesOf,
  checkCategory,
  ensureCategories,
  INSTITUTION_NAMES,
  exactTransaction,
} from '../money/store';

const MONEY = access('money', 'read');

const statementResult = v.object({
  id: v.string(),
  fileName: v.string(),
  format: v.string(),
  institution: v.string(),
  bank: v.string(),
  last4: v.string(),
  status: v.string(),
  error: v.string(),
  from: v.string(),
  to: v.string(),
  rows: v.number(),
  fresh: v.number(),
  duplicates: v.number(),
  added: v.number(),
  merchantCoverage: v.number(),
  createdAt: v.number(),
  keptOriginal: v.boolean(),
  originalUntil: v.number(),
});

async function statementOut(ctx: QueryCtx, s: Doc<'moneyStatements'>) {
  const account = s.accountId ? await ctx.db.get(s.accountId) : null;
  return {
    id: s._id,
    fileName: s.fileName,
    format: s.format,
    institution: s.institution,
    bank: INSTITUTION_NAMES[s.institution],
    last4: account?.last4 ?? '',
    status: s.status,
    error: s.error ?? '',
    from: s.from ?? '',
    to: s.to ?? '',
    rows: s.rows,
    fresh: s.fresh,
    duplicates: s.duplicates,
    added: s.added ?? 0,
    merchantCoverage: s.merchantCoverage,
    createdAt: s.createdAt,
    keptOriginal: s.rawFileId !== undefined && s.keepRaw,
    originalUntil: s.rawFileId !== undefined && !s.keepRaw ? (s.rawDeleteAt ?? 0) : 0,
  };
}

export const listStatements = defineQuery(MONEY, {
  name: 'list_statements',
  description:
    'Imported bank statements, newest first: the bank, period, how many rows were new or duplicates, and the parse status.',
  args: { limit: v.optional(v.number()) },
  returns: v.array(statementResult),
  run: async (ctx, { userId }, { limit }) => {
    const rows = await ctx.db
      .query('moneyStatements')
      .withIndex('by_userId_and_createdAt', (q) => q.eq('userId', userId))
      .order('desc')
      .take(Math.max(1, Math.min(100, Math.round(limit ?? 30))));
    const out = [];
    for (const s of rows) {
      if (s.status === 'discarded' || (s.status === 'review' && s.rows === 0)) continue;
      out.push(await statementOut(ctx, s));
    }
    return out;
  },
});

export const getStatement = defineQuery(MONEY, {
  name: 'get_statement',
  description: 'One statement and, while it waits for review, its parsed rows (duplicates marked).',
  args: { id: v.string() },
  returns: v.object({
    statement: statementResult,
    lastAddedMonth: v.string(),
    lines: v.array(
      v.object({
        order: v.number(),
        date: v.string(),
        amountPaise: v.number(),
        direction,
        merchant: v.string(),
        named: v.boolean(),
        categoryKey: v.string(),
        categoryName: v.string(),
        tint: v.string(),
        duplicate: v.boolean(),
        skip: v.boolean(),
        guess: v.boolean(),
        confirms: v.boolean(),
        possibleMatch: v.optional(v.boolean()),
      }),
    ),
  }),
  run: async (ctx, { userId }, { id }) => {
    const s = await own(ctx, userId, 'moneyStatements', id);
    const cats = catMap(await categoriesOf(ctx, userId));
    const lines = await ctx.db
      .query('moneyStatementLines')
      .withIndex('by_statementId_and_order', (q) => q.eq('statementId', s._id))
      .take(5000);
    return {
      statement: await statementOut(ctx, s),
      lastAddedMonth: s.lastAddedMonth ?? (s.added && s.to ? s.to.slice(0, 7) : ''),
      lines: lines.map((l) => ({
        order: l.order,
        date: l.date,
        amountPaise: l.amountPaise,
        direction: l.direction,
        merchant: l.merchant,
        named: l.named,
        categoryKey: l.categoryKey,
        categoryName: cats.get(l.categoryKey)?.name ?? 'Other',
        tint: cats.get(l.categoryKey)?.tint ?? 'area.c8',
        duplicate: l.duplicate,
        skip: l.skip,
        guess: l.guess === true,
        confirms: l.duplicate && l.confirmsId !== undefined,
        possibleMatch: !l.duplicate && l.confirmsId !== undefined,
      })),
    };
  },
});

async function reviewing(ctx: MutationCtx, userId: Id<'users'>, id: string) {
  const s = await own(ctx, userId, 'moneyStatements', id);
  if (s.status !== 'review') fail('That statement is no longer waiting for review.');
  return s;
}

export const setStatementLine = defineMutation(MONEY, {
  name: 'set_statement_line',
  description: 'Before confirming an import: change one row’s category, or leave it out.',
  args: {
    statementId: v.string(),
    order: v.number(),
    categoryKey: v.optional(v.string()),
    skip: v.optional(v.boolean()),
  },
  returns: v.null(),
  run: async (ctx, { userId }, a) => {
    const s = await reviewing(ctx, userId, a.statementId);
    const line = await ctx.db
      .query('moneyStatementLines')
      .withIndex('by_statementId_and_order', (q) => q.eq('statementId', s._id).eq('order', a.order))
      .unique();
    if (!line) fail('That row is not in the statement.');
    if (a.categoryKey !== undefined) checkCategory(a.categoryKey, await categoriesOf(ctx, userId));
    await ctx.db.patch(line._id, {
      ...(a.categoryKey !== undefined ? { categoryKey: a.categoryKey } : {}),
      ...(a.skip !== undefined ? { skip: a.skip } : {}),
      ...(!line.duplicate && a.skip !== undefined ? { confirmsId: undefined } : {}),
    });
    return null;
  },
});

async function confirmLine(
  ctx: MutationCtx,
  userId: Id<'users'>,
  s: Doc<'moneyStatements'>,
  l: Doc<'moneyStatementLines'>,
  now: number,
  inserted: Map<string, Id<'moneyTransactions'>[]>,
): Promise<'added' | 'duplicate' | 'skipped'> {
  const accountId = l.accountId ?? s.accountId;
  const original = await exactTransaction(ctx, userId, l);
  if (original) {
    if (
      !l.skip &&
      s.format !== 'alerts' &&
      !original.statementId &&
      (original.source === 'sms' || original.source === 'email')
    ) {
      await ctx.db.patch(original._id, {
        statementId: s._id,
        ...(original.upiRef === undefined && l.upiRef ? { upiRef: l.upiRef } : {}),
        ...(original.balancePaise === undefined && l.balancePaise !== undefined
          ? { balancePaise: l.balancePaise }
          : {}),
        ...(original.accountId === undefined && accountId ? { accountId } : {}),
      });
    }
    return 'duplicate';
  }
  if (l.skip) {
    if (!l.confirmsId || l.duplicate) return 'skipped';
    const suggested = await ctx.db.get(l.confirmsId);
    if (suggested?.userId === userId) return 'skipped';
  }
  const id = await ctx.db.insert('moneyTransactions', {
    userId,
    ...(accountId ? { accountId } : {}),
    date: l.date,
    amountPaise: l.amountPaise,
    direction: l.direction,
    merchant: l.merchant,
    narration: l.narration,
    ...(l.vpa ? { vpa: l.vpa } : {}),
    channel: l.channel,
    categoryKey: l.categoryKey,
    dedupHash: l.dedupHash,
    ...(l.upiRef ? { upiRef: l.upiRef } : {}),
    ...(l.balancePaise !== undefined ? { balancePaise: l.balancePaise } : {}),
    source: s.format === 'alerts' ? 'sms' : 'statement',
    ...(s.format === 'alerts' ? {} : { statementId: s._id }),
    ...(l.alertId ? { alertId: l.alertId } : {}),
    createdAt: now,
  });
  if (l.alertId) await ctx.db.patch(l.alertId, { transactionId: id });
  const key = reviewKey({ ...l, accountId });
  if (key) {
    const ids = inserted.get(key) ?? [];
    ids.push(id);
    inserted.set(key, ids);
  }
  return 'added';
}

export const confirmStatement = defineMutation(MONEY, {
  name: 'confirm_statement',
  description:
    'Add a reviewed statement’s new rows as transactions (duplicates and rows left out are skipped). `keepOriginal` keeps the sealed original file past the 30-day window.',
  args: { statementId: v.string(), keepOriginal: v.optional(v.boolean()) },
  returns: v.object({ added: v.number(), duplicates: v.number() }),
  run: async (ctx, { userId }, a) => {
    const s = await reviewing(ctx, userId, a.statementId);
    await ensureCategories(ctx, userId);
    const lines = await ctx.db
      .query('moneyStatementLines')
      .withIndex('by_statementId_and_order', (q) => q.eq('statementId', s._id))
      .take(5000);
    let added = 0;
    let duplicates = 0;
    let lastAddedMonth = '';
    const now = Date.now();
    const inserted = new Map<string, Id<'moneyTransactions'>[]>();
    for (const l of lines) {
      const outcome = await confirmLine(ctx, userId, s, l, now, inserted);
      if (outcome === 'duplicate') duplicates++;
      if (outcome === 'added') {
        added++;
        const month = l.date.slice(0, 7);
        if (month > lastAddedMonth) lastAddedMonth = month;
      }
      if (l.alertId) {
        const alert = await ctx.db.get(l.alertId);
        if (alert && alert.status === 'review')
          await ctx.db.patch(alert._id, {
            status: outcome === 'added' ? 'confirmed' : outcome === 'duplicate' ? 'duplicate' : 'dismissed',
          });
      }
      await ctx.db.delete(l._id);
    }
    // Pair concurrent reviews once per charge.
    if (inserted.size) {
      const pending = await ctx.db
        .query('moneyStatementLines')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .take(5000);
      for (const line of pending) {
        if (line.duplicate || line.skip || !!line.alertId === (s.format === 'alerts')) continue;
        const key = reviewKey(line);
        const confirmsId = key && inserted.get(key)?.pop();
        if (confirmsId) await ctx.db.patch(line._id, { skip: true, confirmsId });
      }
    }
    await ctx.db.patch(s._id, {
      status: 'imported',
      added,
      duplicates,
      importedAt: now,
      lastAddedMonth,
      ...(a.keepOriginal && s.rawFileId ? { keepRaw: true, rawDeleteAt: undefined } : {}),
    });
    return { added, duplicates };
  },
  summarize: (_a, r) => `Imported a statement: ${r.added} new, ${r.duplicates} already there`,
});

export const discardStatement = defineMutation(MONEY, {
  name: 'discard_statement',
  description: 'Drop a statement waiting for review: its rows are not added and its original is deleted now.',
  args: { statementId: v.string() },
  returns: v.null(),
  run: async (ctx, { userId }, a) => {
    const s = await reviewing(ctx, userId, a.statementId);
    const lines = await ctx.db
      .query('moneyStatementLines')
      .withIndex('by_statementId_and_order', (q) => q.eq('statementId', s._id))
      .take(5000);
    for (const l of lines) {
      const alert = l.alertId ? await ctx.db.get(l.alertId) : null;
      if (alert && alert.status === 'review') await ctx.db.patch(alert._id, { status: 'dismissed' });
      await ctx.db.delete(l._id);
    }
    if (s.rawFileId) await ctx.storage.delete(s.rawFileId);
    await ctx.db.patch(s._id, { status: 'discarded', rawFileId: undefined, rawDeleteAt: undefined, keepRaw: false });
    return null;
  },
});

export const keepStatementOriginal = defineMutation(MONEY, {
  name: 'keep_statement_original',
  description: 'Keep a statement’s sealed original file, or let it go: deleted at once when `keep` is false.',
  args: { statementId: v.string(), keep: v.boolean() },
  returns: v.null(),
  run: async (ctx, { userId }, a) => {
    const s = await own(ctx, userId, 'moneyStatements', a.statementId);
    if (!s.rawFileId) fail('That statement has no original kept.');
    if (a.keep) await ctx.db.patch(s._id, { keepRaw: true, rawDeleteAt: undefined });
    else {
      await ctx.storage.delete(s.rawFileId);
      await ctx.db.patch(s._id, { keepRaw: false, rawFileId: undefined, rawDeleteAt: undefined });
    }
    return null;
  },
});

async function sha256Bytes(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const FORMATS = new Set(['csv', 'xls', 'xlsx', 'pdf']);

type ImportResult = {
  status: 'review' | 'password' | 'wrong-password' | 'already' | 'failed';
  statementId: string;
  error: string;
};

export const importStatement = defineAction(MONEY, {
  name: 'import_statement',
  description:
    'Read a bank or card statement (CSV, XLS, XLSX or PDF from HDFC, ICICI, SBI, Axis, Kotak, or a PhonePe, Google Pay or Paytm export) and stage its rows for review. A PDF password is used once to open it and never stored.',
  args: { fileName: v.string(), bytes: v.bytes(), password: v.optional(v.string()) },
  returns: v.object({
    status: v.union(
      v.literal('review'),
      v.literal('password'),
      v.literal('wrong-password'),
      v.literal('already'),
      v.literal('failed'),
    ),
    statementId: v.string(),
    error: v.string(),
  }),
  run: async (ctx, { userId }, a): Promise<ImportResult> => {
    const bytes = new Uint8Array(a.bytes);
    const fileName = maskText(a.fileName.split(/[\\/]/).pop() ?? 'statement').slice(0, 120);
    const fileHash = await sha256Bytes(bytes);
    const context: { already: string | null; rules: Rule[] } = await ctx.runQuery(internal.moneyStore.importContext, {
      userId,
      fileHash,
    });
    if (context.already) return { status: 'already' as const, statementId: context.already, error: '' };
    let format: 'csv' | 'xls' | 'xlsx' | 'pdf' = 'csv';
    try {
      const { readTable } = await import('../money/table');
      const { readStatement } = await import('../money/statement');
      const { prepareLines } = await import('../money/prepare');
      const table = await readTable(bytes, fileName, a.password || undefined);
      format = table.format;
      const parsed = readStatement(table.rows, fileName, table.format === 'pdf');
      if (parsed.lines.length > 5000)
        throw new StatementError('too-large', 'That statement has over 5,000 rows. Download a shorter period.');
      const lines = await prepareLines(parsed, context.rules);
      let rawFileId: Id<'_storage'> | undefined;
      if (canSeal()) {
        const sealed = await seal(bytes, `${userId}:${fileHash}`);
        rawFileId = await ctx.storage.store(new Blob([sealed], { type: 'application/octet-stream' }));
      }
      const statementId: Id<'moneyStatements'> = await ctx.runMutation(internal.moneyStore.stageStatement, {
        userId,
        fileName,
        format,
        fileHash,
        institution: parsed.institution,
        kind: parsed.kind,
        last4: parsed.last4,
        from: parsed.from,
        to: parsed.to,
        lines,
        ...(rawFileId ? { rawFileId } : {}),
      });
      return { status: 'review' as const, statementId, error: '' };
    } catch (e) {
      if (e instanceof StatementError) {
        if (e.code === 'password' || e.code === 'wrong-password')
          return { status: e.code, statementId: '', error: e.message };
        const statementId: Id<'moneyStatements'> = await ctx.runMutation(internal.moneyStore.recordFailure, {
          userId,
          fileName,
          format: FORMATS.has(format) ? format : 'csv',
          fileHash,
          error: e.message,
        });
        return { status: 'failed' as const, statementId, error: e.message };
      }
      const statementId: Id<'moneyStatements'> = await ctx.runMutation(internal.moneyStore.recordFailure, {
        userId,
        fileName,
        format,
        fileHash,
        error: 'Lift couldn’t read that file. Try another format from your bank.',
      });
      return {
        status: 'failed' as const,
        statementId,
        error: 'Lift couldn’t read that file. Try another format from your bank.',
      };
    }
  },
  summarize: (_a, r) => `Read a statement (${r.status})`,
});
