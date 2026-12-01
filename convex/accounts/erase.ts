import { v } from 'convex/values';
import { fail } from '../lib/util';
import { internal } from '../_generated/api';
import type { Id, TableNames } from '../_generated/dataModel';
import { internalMutation, internalQuery, type MutationCtx } from '../_generated/server';

type Step = {
  table: TableNames;
  index: string;
  field: string;
  children?: Step[];
};

const user = (table: TableNames, index: string, children?: Step[]): Step => ({
  table,
  index,
  field: 'userId',
  ...(children ? { children } : {}),
});

export const ERASE_PLAN: Step[] = [
  user('authSessions', 'userId', [{ table: 'authRefreshTokens', index: 'sessionId', field: 'sessionId' }]),
  user('authAccounts', 'userIdAndProvider', [
    { table: 'authVerificationCodes', index: 'accountId', field: 'accountId' },
  ]),
  user('appleGrants', 'by_userId'),
  user('apiTokens', 'by_userId'),
  user('screenLinks', 'by_userId'),
  user('whoopConnections', 'by_userId'),
  user('whoopStates', 'by_userId'),
  user('whoopRecords', 'by_userId_and_startAt'),
  user('whoopEvents', 'by_userId_and_done_and_at'),
  user('musicConnections', 'by_userId_and_provider', [
    { table: 'musicCache', index: 'by_connectionId_and_key', field: 'connectionId' },
  ]),
  user('musicStates', 'by_userId_and_provider'),
  user('calendarConnections', 'by_userId'),
  user('calendarEvents', 'by_userId_and_date'),
  user('calendarStates', 'by_userId'),
  user('calendarBusy', 'by_userId_and_date'),
  user('planDays', 'by_userId_and_date'),
  user('rhythmBlocks', 'by_userId'),
  user('areas', 'by_userId'),
  user('workouts', 'by_userId_and_startedAt', [
    { table: 'sets', index: 'by_workoutId', field: 'workoutId' },
    { table: 'workoutExercises', index: 'by_workoutId_and_order', field: 'workoutId' },
  ]),
  user('sets', 'by_userId_and_doneAt'),
  user('exerciseStats', 'by_userId_and_exerciseId'),
  user('bodyMetrics', 'by_userId_and_kind_and_measuredAt'),
  user('programs', 'by_userId', [
    {
      table: 'programDays',
      index: 'by_programId_and_order',
      field: 'programId',
      children: [{ table: 'programExercises', index: 'by_programDayId_and_order', field: 'programDayId' }],
    },
  ]),
  user('exercises', 'by_userId_and_name'),
  user('activity', 'by_userId_and_at'),
  user('profiles', 'by_userId'),
];

export const NOT_ERASED: Partial<Record<TableNames, string>> = {
  users: 'the person: deleted last, once every plan step is empty',
  devicePairings: 'short-lived: each pairing is deleted when redeemed or ten minutes after it started',
  authVerifiers: 'short-lived OAuth PKCE verifiers with no personal data, keyed by signature, not by person',
  signInNonces: 'one-use sign-in nonces, issued before anyone is signed in, deleted when used or expired',
};

export const BATCH = 400;

type Row = { _id: string };
const isLoose = <D extends object>(db: D): db is D & LooseDb => 'query' in db;
type LooseDb = {
  query(table: string): {
    withIndex(
      index: string,
      range: (q: { eq(field: string, value: unknown): unknown }) => unknown,
    ): {
      take(n: number): Promise<Row[]>;
    };
  };
  delete(id: string): Promise<void>;
};
function loose(db: MutationCtx['db']): LooseDb {
  if (!isLoose(db)) fail('The database could not be read.');
  return db;
}

async function drain(db: LooseDb, step: Step, value: string, budget: number): Promise<number> {
  let used = 0;
  while (used < budget) {
    const rows = await db
      .query(step.table)
      .withIndex(step.index, (q) => q.eq(step.field, value))
      .take(Math.min(64, budget - used));
    if (!rows.length) return used;
    for (const row of rows) {
      for (const child of step.children ?? []) {
        used += await drain(db, child, row._id, budget - used);
        if (used >= budget) return used;
      }
      await db.delete(row._id);
      used++;
      if (used >= budget) return used;
    }
  }
  return used;
}

async function eraseBatch(ctx: MutationCtx, userId: Id<'users'>, email: string | undefined) {
  const db = loose(ctx.db);
  let used = 0;
  for (const s of ERASE_PLAN) {
    used += await drain(db, s, userId, BATCH - used);
    if (used >= BATCH) {
      await ctx.scheduler.runAfter(0, internal.accounts.erase.step, { userId, ...(email ? { email } : {}) });
      return { done: false, erased: used };
    }
  }
  if (email) {
    const counters = await ctx.db
      .query('authRateLimits')
      .withIndex('identifier', (q) => q.eq('identifier', email))
      .take(16);
    for (const row of counters) await ctx.db.delete(row._id);
  }
  if (await ctx.db.get(userId)) await ctx.db.delete(userId);
  return { done: true, erased: used };
}

export const step = internalMutation({
  args: { userId: v.id('users'), email: v.optional(v.string()) },
  returns: v.object({ done: v.boolean(), erased: v.number() }),
  handler: async (ctx, { userId, email }) => await eraseBatch(ctx, userId, email),
});

export const begin = internalMutation({
  args: { userId: v.id('users') },
  returns: v.object({ done: v.boolean(), erased: v.number() }),
  handler: async (ctx, { userId }) => {
    const person = await ctx.db.get(userId);
    if (!person) return { done: true, erased: 0 };
    return await eraseBatch(ctx, userId, person.email);
  },
});

export const appleGrants = internalQuery({
  args: { userId: v.id('users') },
  returns: v.array(v.object({ refreshToken: v.string(), clientId: v.string() })),
  handler: async (ctx, { userId }) =>
    (
      await ctx.db
        .query('appleGrants')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .take(16)
    ).map((g) => ({ refreshToken: g.refreshToken, clientId: g.clientId })),
});
