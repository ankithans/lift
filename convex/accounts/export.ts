import { v } from 'convex/values';
import { fail } from '../lib/util';
import { internalQuery, type QueryCtx } from '../_generated/server';
import { ERASE_PLAN } from './erase';

const SKIPPED = new Set([
  'authSessions',
  'authAccounts',
  'appleGrants',
  'whoopStates',
  'musicStates',
  'calendarStates',
]);
const SECRET = /token|secret|hash|lease/i;

export const tables = internalQuery({
  args: {},
  returns: v.array(v.string()),
  handler: async () => ERASE_PLAN.map((s) => s.table).filter((t) => !SKIPPED.has(t)),
});

type Page = { page: Record<string, unknown>[]; isDone: boolean; continueCursor: string };
const isLoose = <D extends object>(db: D): db is D & LooseDb => 'query' in db;
type LooseDb = {
  query(table: string): {
    withIndex(
      index: string,
      range: (q: { eq(field: string, value: unknown): unknown }) => unknown,
    ): { paginate(opts: { numItems: number; cursor: string | null }): Promise<Page> };
  };
};
function loose(db: QueryCtx['db']): LooseDb {
  if (!isLoose(db)) fail('The database could not be read.');
  return db;
}

export const page = internalQuery({
  args: { userId: v.id('users'), table: v.string(), cursor: v.union(v.null(), v.string()) },
  returns: v.object({ rows: v.array(v.any()), cursor: v.union(v.null(), v.string()) }),
  handler: async (ctx, { userId, table, cursor }) => {
    const step = ERASE_PLAN.find((s) => s.table === table && !SKIPPED.has(s.table));
    if (!step) return { rows: [], cursor: null };
    const result = await loose(ctx.db)
      .query(step.table)
      .withIndex(step.index, (q) => q.eq(step.field, userId))
      .paginate({ numItems: 500, cursor });
    const rows = result.page.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !SECRET.test(key))));
    return { rows, cursor: result.isDone ? null : result.continueCursor };
  },
});
