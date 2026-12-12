import { v } from 'convex/values';
import { internalMutation, internalQuery } from './_generated/server';
import { accountFor, ensureCategories, exactTransaction, RAW_RETENTION_MS, rulesOf } from './money/store';
import { isPaise } from './money/amount';
import { fail } from './lib/util';
import { findTwin } from './money/match';
import { channel, direction, statementFormat } from './money/model';

export const importContext = internalQuery({
  args: { userId: v.id('users'), fileHash: v.string() },
  returns: v.object({
    already: v.union(v.string(), v.null()),
    rules: v.array(
      v.object({
        match: v.union(v.literal('merchant'), v.literal('vpa'), v.literal('keyword')),
        pattern: v.string(),
        categoryKey: v.string(),
      }),
    ),
  }),
  handler: async (ctx, { userId, fileHash }) => {
    const same = await ctx.db
      .query('moneyStatements')
      .withIndex('by_userId_and_fileHash', (q) => q.eq('userId', userId).eq('fileHash', fileHash))
      .take(20);
    const live = same.find((s) => s.status === 'review' || s.status === 'imported');
    return { already: live?._id ?? null, rules: await rulesOf(ctx, userId) };
  },
});

const institution = v.union(
  v.literal('hdfc'),
  v.literal('icici'),
  v.literal('sbi'),
  v.literal('axis'),
  v.literal('kotak'),
  v.literal('phonepe'),
  v.literal('gpay'),
  v.literal('paytm'),
  v.literal('other'),
);

export const stageStatement = internalMutation({
  args: {
    userId: v.id('users'),
    fileName: v.string(),
    format: statementFormat,
    fileHash: v.string(),
    institution,
    kind: v.union(v.literal('bank'), v.literal('card'), v.literal('upi')),
    last4: v.string(),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    rawFileId: v.optional(v.id('_storage')),
    lines: v.array(
      v.object({
        date: v.string(),
        amountPaise: v.number(),
        direction,
        merchant: v.string(),
        named: v.boolean(),
        narration: v.string(),
        vpa: v.optional(v.string()),
        channel,
        categoryKey: v.string(),
        dedupHash: v.string(),
        upiRef: v.optional(v.string()),
        balancePaise: v.optional(v.number()),
      }),
    ),
  },
  returns: v.id('moneyStatements'),
  handler: async (ctx, a) => {
    await ensureCategories(ctx, a.userId);
    const accountId = await accountFor(ctx, a.userId, { institution: a.institution, kind: a.kind, last4: a.last4 });
    const now = Date.now();
    const statementId = await ctx.db.insert('moneyStatements', {
      userId: a.userId,
      accountId,
      fileName: a.fileName,
      format: a.format,
      institution: a.institution,
      status: 'review',
      fileHash: a.fileHash,
      ...(a.from ? { from: a.from } : {}),
      ...(a.to ? { to: a.to } : {}),
      rows: a.lines.length,
      fresh: 0,
      duplicates: 0,
      merchantCoverage: a.lines.length ? Math.round((100 * a.lines.filter((l) => l.named).length) / a.lines.length) : 0,
      ...(a.rawFileId ? { rawFileId: a.rawFileId, rawDeleteAt: now + RAW_RETENTION_MS } : {}),
      keepRaw: false,
      createdAt: now,
    });
    let fresh = 0;
    let duplicates = 0;
    // Reserve alerts with exact bank references before matching less specific rows.
    const exact = [];
    for (const line of a.lines) exact.push(await exactTransaction(ctx, a.userId, line));
    const claimed = new Set<string>(exact.flatMap((t) => (t ? [t._id] : [])));
    for (const [order, l] of a.lines.entries()) {
      if (!isPaise(l.amountPaise) || (l.balancePaise !== undefined && !Number.isSafeInteger(l.balancePaise))) {
        fail('Lift read an amount it couldn’t keep exactly. Nothing was imported.');
      }
      const original = exact[order];
      const suggested = original
        ? null
        : await findTwin(
            ctx,
            a.userId,
            { ...l, accountId },
            {
              sources: ['sms', 'email', 'manual'],
              exclude: claimed,
            },
          );
      if (suggested) claimed.add(suggested.txn._id);
      const duplicate = original !== null;
      const confirmsId =
        original && (original.source === 'sms' || original.source === 'email') && !original.statementId
          ? original._id
          : suggested?.txn._id;
      if (duplicate) duplicates++;
      else fresh++;
      await ctx.db.insert('moneyStatementLines', {
        userId: a.userId,
        statementId,
        order,
        ...l,
        accountId,
        duplicate,
        skip: suggested !== null,
        ...(confirmsId ? { confirmsId } : {}),
      });
    }
    await ctx.db.patch(statementId, { fresh, duplicates });
    return statementId;
  },
});

export const recordFailure = internalMutation({
  args: {
    userId: v.id('users'),
    fileName: v.string(),
    format: statementFormat,
    fileHash: v.string(),
    error: v.string(),
  },
  returns: v.id('moneyStatements'),
  handler: async (ctx, a) =>
    await ctx.db.insert('moneyStatements', {
      userId: a.userId,
      fileName: a.fileName,
      format: a.format,
      institution: 'other',
      status: 'failed',
      error: a.error.slice(0, 200),
      fileHash: a.fileHash,
      rows: 0,
      fresh: 0,
      duplicates: 0,
      merchantCoverage: 0,
      keepRaw: false,
      createdAt: Date.now(),
    }),
});

export const dropExpiredRaw = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const due = await ctx.db
      .query('moneyStatements')
      .withIndex('by_rawDeleteAt', (q) => q.gt('rawDeleteAt', 0).lte('rawDeleteAt', Date.now()))
      .take(50);
    let dropped = 0;
    for (const s of due) {
      if (!s.rawFileId || s.keepRaw) continue;
      await ctx.storage.delete(s.rawFileId);
      await ctx.db.patch(s._id, { rawFileId: undefined, rawDeleteAt: undefined });
      dropped++;
    }
    return dropped;
  },
});
