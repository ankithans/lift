import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from './_generated/server';
import * as c from './core/account';
import { userAction, userQuery } from './lib/commands';
import { NOT_EXPORTED, OWNED_TABLES, REDACTED_FIELDS, rowsOf, type OwnedTable } from './lib/owned';
import { grant, revocation, type Grant } from './lib/revoke';
import { open, openTokens, SEALED_FIELDS, type SealedTable } from './lib/vault';
import { forgetPartner } from './partners/links';

export const exportData = userAction(c.exportData);
export const deleteAccount = userAction(c.deleteAccount);
export const data = userQuery(c.accountData);
export const signInMethods = userQuery(c.signInMethods);

const EXPORTED = OWNED_TABLES.filter((t) => !NOT_EXPORTED.has(t));
const BATCH = 400;

function redact(row: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row))
    out[key] = REDACTED_FIELDS.has(key) && value !== '' && value !== undefined ? '[withheld]' : value;
  return out;
}

const isSealedTable = (table: string): table is SealedTable => Object.hasOwn(SEALED_FIELDS, table);

async function opened(ctx: QueryCtx, userId: Id<'users'>, table: string, row: Record<string, unknown>) {
  if (!isSealedTable(table)) return row;
  const fields: readonly string[] = SEALED_FIELDS[table];
  const openValue = async (field: string, value: unknown): Promise<unknown> => {
    if (typeof value === 'string' && fields.includes(field)) return await open(ctx, userId, table, field, value);
    if (Array.isArray(value)) return await Promise.all(value.map((x) => openValue(field, x)));
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(value)) out[k] = await openValue(k, x);
      return out;
    }
    return value;
  };
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(row)) out[k] = await openValue(k, x);
  return out;
}

export const exportTables = internalQuery({
  args: {},
  returns: v.array(v.string()),
  handler: () => Promise.resolve(EXPORTED),
});

export const exportPage = internalQuery({
  args: { userId: v.id('users'), table: v.string(), cursor: v.union(v.string(), v.null()) },
  returns: v.object({ rows: v.array(v.any()), cursor: v.string(), done: v.boolean() }),
  handler: async (ctx, { userId, table, cursor }) => {
    const owned = EXPORTED.find((t) => t === table);
    if (!owned) return { rows: [], cursor: '', done: true };
    const page = await rowsOf(ctx.db, owned, userId).paginate({ cursor, numItems: 500 });
    const rows = [];
    for (const row of page.page) rows.push(redact(await opened(ctx, userId, owned, row)));
    return { rows, cursor: page.continueCursor, done: page.isDone };
  },
});

export const exportUser = internalQuery({
  args: { userId: v.id('users') },
  returns: v.any(),
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    return user && redact(user);
  },
});

export const appleGrants = internalQuery({
  args: { userId: v.id('users') },
  returns: v.array(v.object({ refreshToken: v.string(), clientId: v.string() })),
  handler: async (ctx, { userId }) => {
    const rows = await ctx.db
      .query('appleGrants')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .take(16);
    return await Promise.all(
      rows
        .filter((g) => g.refreshToken !== '')
        .map(async (g) => ({
          refreshToken: await open(ctx, userId, 'appleGrants', 'refreshToken', g.refreshToken),
          clientId: g.clientId,
        })),
    );
  },
});

export const takeGrants = internalMutation({
  args: { userId: v.id('users') },
  returns: v.array(grant),
  handler: async (ctx, { userId }) => {
    const grants: Grant[] = [];
    for (const row of await ctx.db
      .query('whoopConnections')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .take(5)) {
      const t = await openTokens(ctx, 'whoopConnections', row);
      grants.push({
        provider: 'whoop',
        accessToken: t.accessToken,
        refreshToken: t.refreshToken,
        expiresAt: t.expiresAt,
      });
      await ctx.db.patch(row._id, { status: 'disconnecting', accessToken: '', refreshToken: '', job: undefined });
    }
    for (const row of await ctx.db
      .query('calendarConnections')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .take(5)) {
      const t = await openTokens(ctx, 'calendarConnections', row);
      grants.push({ provider: 'google_calendar', ...pick(t) });
      await ctx.db.patch(row._id, { status: 'reconnect', accessToken: '', refreshToken: '' });
    }
    for (const row of await ctx.db
      .query('musicConnections')
      .withIndex('by_userId_and_provider', (q) => q.eq('userId', userId))
      .take(5)) {
      const t = await openTokens(ctx, 'musicConnections', row);
      grants.push({ provider: row.provider, ...pick(t) });
      await ctx.db.patch(row._id, { status: 'reconnect', accessToken: '', refreshToken: '' });
    }
    return grants;
  },
});

const pick = (t: { accessToken: string; refreshToken: string; expiresAt: number }) => ({
  accessToken: t.accessToken,
  refreshToken: t.refreshToken,
  expiresAt: t.expiresAt,
});

async function eraseChildren(ctx: MutationCtx, userId: Id<'users'>, budget: number) {
  let deleted = 0;
  const drop = async (id: Parameters<MutationCtx['db']['delete']>[0]) => {
    await ctx.db.delete(id);
    deleted++;
  };
  for (const conn of await ctx.db
    .query('musicConnections')
    .withIndex('by_userId_and_provider', (q) => q.eq('userId', userId))
    .take(5))
    for (const row of await ctx.db
      .query('musicCache')
      .withIndex('by_connectionId_and_key', (q) => q.eq('connectionId', conn._id))
      .take(budget - deleted))
      await drop(row._id);
  const sessions = await ctx.db
    .query('authSessions')
    .withIndex('userId', (q) => q.eq('userId', userId))
    .take(200);
  const sessionIds = new Set<string>(sessions.map((s) => s._id));
  for (const s of sessions) {
    if (deleted >= budget) return deleted;
    for (const row of await ctx.db
      .query('authRefreshTokens')
      .withIndex('sessionId', (q) => q.eq('sessionId', s._id))
      .take(budget - deleted))
      await drop(row._id);
  }
  if (sessionIds.size)
    for await (const row of ctx.db.query('authVerifiers'))
      if (row.sessionId && sessionIds.has(row.sessionId) && deleted < budget) await drop(row._id);
  for (const account of await ctx.db
    .query('authAccounts')
    .withIndex('userIdAndProvider', (q) => q.eq('userId', userId))
    .take(20)) {
    if (deleted >= budget) return deleted;
    for (const row of await ctx.db
      .query('authVerificationCodes')
      .withIndex('accountId', (q) => q.eq('accountId', account._id))
      .take(budget - deleted))
      await drop(row._id);
  }
  // A kept statement original is a file in storage, not a row: delete it before its statement goes.
  for (const statement of await ctx.db
    .query('moneyStatements')
    .withIndex('by_userId_and_createdAt', (q) => q.eq('userId', userId))
    .take(budget - deleted)) {
    if (!statement.rawFileId) continue;
    await ctx.storage.delete(statement.rawFileId);
    await ctx.db.patch(statement._id, { rawFileId: undefined, rawDeleteAt: undefined });
  }
  for (const photo of await ctx.db
    .query('progressPhotos')
    .withIndex('by_userId_and_date', (q) => q.eq('userId', userId))
    .take(budget - deleted)) {
    await ctx.storage.delete(photo.storageId);
    await drop(photo._id);
  }
  if (deleted < budget) deleted += await forgetPartner(ctx, userId, budget - deleted);
  const user = await ctx.db.get(userId);
  // The beta waitlist is keyed by email (people join before they have an account).
  const email = user?.email?.trim().toLowerCase();
  if (email && deleted < budget)
    for (const row of await ctx.db
      .query('betaSignups')
      .withIndex('by_email', (q) => q.eq('email', email))
      .take(budget - deleted))
      await drop(row._id);
  for (const identifier of [user?.email, user?.phone]) {
    if (!identifier || deleted >= budget) continue;
    for (const row of await ctx.db
      .query('authRateLimits')
      .withIndex('identifier', (q) => q.eq('identifier', identifier))
      .take(budget - deleted))
      await drop(row._id);
  }
  return deleted;
}

async function eraseStatsBeforeTheirSets(ctx: MutationCtx, userId: Id<'users'>) {
  const rows = await rowsOf(ctx.db, 'exerciseStats', userId).take(BATCH);
  for (const row of rows) await ctx.db.delete(row._id);
  return rows.length;
}

export async function eraseBatch(ctx: MutationCtx, userId: Id<'users'>) {
  let deleted = await eraseStatsBeforeTheirSets(ctx, userId);
  if (deleted >= BATCH) return { done: false, deleted };
  deleted += await eraseChildren(ctx, userId, BATCH - deleted);
  if (deleted >= BATCH) return { done: false, deleted };
  for (const table of OWNED_TABLES satisfies OwnedTable[]) {
    for (const row of await rowsOf(ctx.db, table, userId).take(BATCH - deleted)) {
      await ctx.db.delete(row._id);
      deleted++;
    }
    if (deleted >= BATCH) return { done: false, deleted };
  }
  if (await ctx.db.get(userId)) {
    await ctx.db.delete(userId);
    deleted++;
  }
  return { done: true, deleted };
}

export const erase = internalMutation({
  args: { userId: v.id('users') },
  returns: v.object({ done: v.boolean(), deleted: v.number() }),
  handler: async (ctx, { userId }) => await eraseBatch(ctx, userId),
});

export const purge = internalAction({
  args: { userId: v.id('users') },
  returns: v.object({ deleted: v.number(), revoked: v.array(revocation) }),
  handler: async (ctx, { userId }) => await c.purgeAccount(ctx, userId),
});
