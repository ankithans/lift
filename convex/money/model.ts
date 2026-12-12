import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const institution = v.union(
  v.literal('hdfc'),
  v.literal('icici'),
  v.literal('sbi'),
  v.literal('axis'),
  v.literal('kotak'),
  v.literal('phonepe'),
  v.literal('gpay'),
  v.literal('paytm'),
  v.literal('cash'),
  v.literal('other'),
);

export const accountKind = v.union(v.literal('bank'), v.literal('card'), v.literal('upi'), v.literal('cash'));

export const direction = v.union(v.literal('debit'), v.literal('credit'));

export const channel = v.union(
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
);

export const categoryKind = v.union(
  v.literal('spend'),
  v.literal('income'),
  v.literal('transfer'),
  v.literal('invest'),
);

export const statementFormat = v.union(
  v.literal('csv'),
  v.literal('xls'),
  v.literal('xlsx'),
  v.literal('pdf'),
  v.literal('alerts'),
);

export const statementStatus = v.union(
  v.literal('review'),
  v.literal('imported'),
  v.literal('failed'),
  v.literal('discarded'),
);

export const txnSource = v.union(v.literal('statement'), v.literal('manual'), v.literal('email'), v.literal('sms'));

export const alertVia = v.union(v.literal('android'), v.literal('shortcut'));

export const alertStatus = v.union(
  v.literal('added'),
  v.literal('review'),
  v.literal('duplicate'),
  v.literal('confirmed'),
  v.literal('dismissed'),
  v.literal('unread'),
);

export const ruleMatch = v.union(v.literal('merchant'), v.literal('vpa'), v.literal('keyword'));

export const split = v.object({
  amountPaise: v.number(),
  categoryKey: v.string(),
  note: v.optional(v.string()),
});

export const linkProvider = v.union(v.literal('fold'), v.literal('groww'), v.literal('kite'));

export const moneyTables = {
  moneyLinks: defineTable({
    userId: v.id('users'),
    provider: linkProvider,
    stateHash: v.optional(v.string()),
    expiresAt: v.number(),
    pending: v.optional(v.string()),
    expired: v.optional(v.boolean()),
    proofHash: v.optional(v.string()),
    proofUntil: v.optional(v.number()),
    attempts: v.optional(v.number()),
    accessToken: v.optional(v.string()),
  })
    .index('by_userId_and_provider', ['userId', 'provider'])
    .index('by_stateHash', ['stateHash']),
  moneyBudgets: defineTable({
    userId: v.id('users'),
    categoryKey: v.string(),
    from: v.string(),
    monthlyPaise: v.number(),
    rollover: v.boolean(),
    updatedAt: v.number(),
  }).index('by_userId_and_categoryKey_and_from', ['userId', 'categoryKey', 'from']),

  moneyAccounts: defineTable({
    userId: v.id('users'),
    name: v.string(),
    institution,
    kind: accountKind,
    last4: v.string(),
    createdAt: v.number(),
  })
    .index('by_userId', ['userId'])
    .index('by_userId_and_institution_and_last4', ['userId', 'institution', 'last4']),

  moneyCategories: defineTable({
    userId: v.id('users'),
    key: v.string(),
    name: v.string(),
    kind: categoryKind,
    tint: v.string(),
    order: v.number(),
    builtIn: v.boolean(),
  })
    .index('by_userId_and_key', ['userId', 'key'])
    .index('by_userId_and_order', ['userId', 'order']),

  moneyCategoryRules: defineTable({
    userId: v.id('users'),
    match: ruleMatch,
    pattern: v.string(),
    categoryKey: v.string(),
    createdAt: v.number(),
  })
    .index('by_userId', ['userId'])
    .index('by_userId_and_match_and_pattern', ['userId', 'match', 'pattern']),

  moneyTransactions: defineTable({
    userId: v.id('users'),
    accountId: v.optional(v.id('moneyAccounts')),
    date: v.string(),
    amountPaise: v.number(),
    direction,
    merchant: v.string(),
    narration: v.string(),
    vpa: v.optional(v.string()),
    channel,
    categoryKey: v.string(),
    note: v.optional(v.string()),
    splits: v.optional(v.array(split)),
    selfTransfer: v.optional(v.boolean()),
    transferPeerId: v.optional(v.id('moneyTransactions')),
    dedupHash: v.string(),
    upiRef: v.optional(v.string()),
    balancePaise: v.optional(v.number()),
    source: txnSource,
    statementId: v.optional(v.id('moneyStatements')),
    alertId: v.optional(v.id('moneyAlerts')),
    createdAt: v.number(),
  })
    .index('by_userId_and_date', ['userId', 'date'])
    .index('by_userId_and_dedupHash', ['userId', 'dedupHash'])
    .index('by_userId_and_upiRef', ['userId', 'upiRef'])
    .index('by_userId_and_categoryKey_and_date', ['userId', 'categoryKey', 'date'])
    .index('by_statementId', ['statementId']),

  moneyStatements: defineTable({
    userId: v.id('users'),
    accountId: v.optional(v.id('moneyAccounts')),
    fileName: v.string(),
    format: statementFormat,
    institution,
    status: statementStatus,
    error: v.optional(v.string()),
    fileHash: v.string(),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    rows: v.number(),
    fresh: v.number(),
    duplicates: v.number(),
    merchantCoverage: v.number(),
    added: v.optional(v.number()),
    rawFileId: v.optional(v.id('_storage')),
    rawDeleteAt: v.optional(v.number()),
    keepRaw: v.boolean(),
    createdAt: v.number(),
    importedAt: v.optional(v.number()),
    lastAddedMonth: v.optional(v.string()),
  })
    .index('by_userId_and_createdAt', ['userId', 'createdAt'])
    .index('by_userId_and_fileHash', ['userId', 'fileHash'])
    .index('by_rawDeleteAt', ['rawDeleteAt']),

  moneyStatementLines: defineTable({
    userId: v.id('users'),
    statementId: v.id('moneyStatements'),
    order: v.number(),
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
    duplicate: v.boolean(),
    skip: v.boolean(),
    accountId: v.optional(v.id('moneyAccounts')),
    alertId: v.optional(v.id('moneyAlerts')),
    confirmsId: v.optional(v.id('moneyTransactions')),
    guess: v.optional(v.boolean()),
  })
    .index('by_statementId_and_order', ['statementId', 'order'])
    .index('by_userId', ['userId']),

  moneyCapture: defineTable({
    userId: v.id('users'),
    android: v.boolean(),
    tokenHash: v.optional(v.string()),
    tokenHint: v.optional(v.string()),
    tokenAt: v.optional(v.number()),
    autoAdd: v.boolean(),
    aiAssist: v.boolean(),
    lastAt: v.optional(v.number()),
    scannedTo: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_userId', ['userId'])
    .index('by_tokenHash', ['tokenHash']),

  moneyAlerts: defineTable({
    userId: v.id('users'),
    fingerprint: v.string(),
    via: alertVia,
    bank: v.string(),
    receivedAt: v.number(),
    status: alertStatus,
    parser: v.string(),
    amountPaise: v.optional(v.number()),
    direction: v.optional(direction),
    date: v.optional(v.string()),
    transactionId: v.optional(v.id('moneyTransactions')),
    statementId: v.optional(v.id('moneyStatements')),
    createdAt: v.number(),
  })
    .index('by_userId_and_fingerprint', ['userId', 'fingerprint'])
    .index('by_userId_and_createdAt', ['userId', 'createdAt'])
    .index('by_statementId', ['statementId']),
};
