import type { Doc, Id, TableNames } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { agentLabel } from './sentence';

const DAY = 86_400_000;
export const MARK_DAYS = 30;
const DAY_ENTRIES = 100;
const DAY_IDS = 600;
export const UNMARKED: ReadonlySet<TableNames> = new Set<TableNames>(['noteTerms', 'exerciseStats']);
const dayOf = (at: number) => Math.floor(at / DAY);

async function markDay(ctx: QueryCtx, userId: Id<'users'>, at: number) {
  return await ctx.db
    .query('agentMarks')
    .withIndex('by_userId_and_day', (q) => q.eq('userId', userId).eq('day', dayOf(at)))
    .unique();
}

type Marked = Pick<Doc<'activity'>, '_id' | 'userId' | 'at' | 'actorName'>;

export async function addMark(ctx: MutationCtx, row: Marked, ids: readonly string[]) {
  if (!ids.length) return;
  const entry = { activityId: row._id, at: row.at, by: agentLabel(row.actorName), ids: [...new Set(ids)] };
  const day = await markDay(ctx, row.userId, row.at);
  if (!day) {
    await ctx.db.insert('agentMarks', { userId: row.userId, day: dayOf(row.at), entries: [entry] });
    return;
  }
  if (day.entries.some((e) => e.activityId === row._id)) return;
  let left = DAY_IDS;
  const entries = [...day.entries, entry]
    .sort((a, b) => b.at - a.at)
    .slice(0, DAY_ENTRIES)
    .filter((e) => (left -= e.ids.length) >= 0);
  await ctx.db.patch(day._id, { entries });
}

export async function dropMark(ctx: MutationCtx, row: Pick<Doc<'activity'>, '_id' | 'userId' | 'at'>) {
  const day = await markDay(ctx, row.userId, row.at);
  if (day) await ctx.db.patch(day._id, { entries: day.entries.filter((e) => e.activityId !== row._id) });
}

export async function marksOf(ctx: QueryCtx, userId: Id<'users'>) {
  const days = await ctx.db
    .query('agentMarks')
    .withIndex('by_userId_and_day', (q) => q.eq('userId', userId))
    .order('desc')
    .take(MARK_DAYS + 2);
  const seen = new Map<string, { id: string; by: string; at: number }>();
  for (const e of days.flatMap((d) => d.entries).sort((a, b) => b.at - a.at))
    for (const id of e.ids) if (!seen.has(id)) seen.set(id, { id, by: e.by, at: e.at });
  return [...seen.values()];
}

export async function pruneMarks(ctx: MutationCtx) {
  const old = await ctx.db
    .query('agentMarks')
    .withIndex('by_day', (q) => q.lt('day', dayOf(Date.now()) - MARK_DAYS))
    .take(200);
  for (const row of old) await ctx.db.delete(row._id);
}
