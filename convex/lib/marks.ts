import type { Doc, Id, TableNames } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { agentLabel } from './sentence';

const DAY = 86_400_000;
export const MARK_DAYS = 30;
const DAY_ENTRIES = 100;
const DAY_IDS = 600;
export const UNMARKED: ReadonlySet<TableNames> = new Set<TableNames>(['noteTerms', 'exerciseStats', 'restTimers']);
const dayOf = (at: number) => Math.floor(at / DAY);

async function markDay(ctx: QueryCtx, userId: Id<'users'>, at: number) {
  return await ctx.db
    .query('agentMarks')
    .withIndex('by_userId_and_day', (q) => q.eq('userId', userId).eq('day', dayOf(at)))
    .unique();
}

type Marked = Pick<Doc<'activity'>, '_id' | 'userId' | 'at' | 'actorName'>;

type Day = Pick<Doc<'agentMarks'>, 'entries' | 'trimmed'>;

const idCount = (entries: Day['entries']) => entries.reduce((n, e) => n + e.ids.length, 0);

function withMark(day: Day, row: Marked, ids: readonly string[]): Day {
  if (!ids.length || day.entries.some((e) => e.activityId === row._id)) return day;
  const entry = { activityId: row._id, at: row.at, by: agentLabel(row.actorName), ids: [...new Set(ids)] };
  const all = [...day.entries, entry].sort((a, b) => b.at - a.at || (a.activityId < b.activityId ? 1 : -1));
  const entries: Day['entries'] = [];
  for (const e of all.slice(0, DAY_ENTRIES)) {
    const room = DAY_IDS - idCount(entries);
    if (room > 0) entries.push({ ...e, ids: e.ids.slice(0, room) });
  }
  return { entries, trimmed: day.trimmed || idCount(entries) < idCount(all) };
}

export async function addMark(ctx: MutationCtx, row: Marked, ids: readonly string[]) {
  if (!ids.length) return;
  const day = await markDay(ctx, row.userId, row.at);
  const next = withMark(day ?? { entries: [] }, row, ids);
  if (!day) await ctx.db.insert('agentMarks', { userId: row.userId, day: dayOf(row.at), ...next });
  else if (next !== day) await ctx.db.patch(day._id, next);
}

const markedIds = (ctx: QueryCtx, ids: readonly string[]) =>
  ids.filter((id) => ![...UNMARKED].some((t) => ctx.db.normalizeId(t, id)));

async function markFromLog(ctx: MutationCtx, userId: Id<'users'>, day: number) {
  const rows = await ctx.db
    .query('activity')
    .withIndex('by_userId_and_actor_and_at', (q) =>
      q
        .eq('userId', userId)
        .eq('actor', 'agent')
        .gte('at', day * DAY)
        .lt('at', (day + 1) * DAY),
    )
    .order('desc')
    .take(300);
  let marks: Day = { entries: [], trimmed: rows.length === 300 };
  for (const row of rows) marks = withMark(marks, row, idsToMark(ctx, row));
  if (marks.entries.length) await ctx.db.insert('agentMarks', { userId, day, ...marks });
}

function idsToMark(ctx: QueryCtx, row: Doc<'activity'>) {
  if (row.actor !== 'agent' || row.kind === 'read' || row.undoneAt) return [];
  return markedIds(ctx, row.touched ?? []);
}

export const markRow = (ctx: MutationCtx, row: Doc<'activity'>) => addMark(ctx, row, idsToMark(ctx, row));

export async function dropMark(ctx: MutationCtx, row: Pick<Doc<'activity'>, '_id' | 'userId' | 'at'>) {
  const day = await markDay(ctx, row.userId, row.at);
  if (!day) return;
  if (!day.trimmed) {
    await ctx.db.patch(day._id, { entries: day.entries.filter((e) => e.activityId !== row._id) });
    return;
  }
  await ctx.db.delete(day._id);
  await markFromLog(ctx, row.userId, day.day);
}

export async function marksOf(ctx: QueryCtx, userId: Id<'users'>, from = 0, before = Number.MAX_SAFE_INTEGER) {
  const days = await ctx.db
    .query('agentMarks')
    .withIndex('by_userId_and_day', (q) => q.eq('userId', userId).gte('day', from).lt('day', before))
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
  return old.length === 200;
}
