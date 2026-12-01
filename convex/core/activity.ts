import { v } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { requestCalendarSync } from '../calendar/trigger';
import { access } from '../lib/access';
import { defineMutation, defineQuery } from '../lib/commands';
import { agentLabel, asClause, sentence } from '../lib/sentence';
import { applyUndo, planUndo, UNDO_WINDOW_MS } from '../lib/undo';
import { fail, own } from '../lib/util';

const MARK_DAYS = 30;
const PAGE = 60;
const MAX_PAGE = 300;

const undoState = v.union(v.literal('ready'), v.literal('done'), v.literal('never'), v.literal('expired'));

const feedItem = v.object({
  _id: v.id('activity'),
  at: v.number(),
  by: v.string(),
  agent: v.boolean(),
  kind: v.union(v.literal('write'), v.literal('read'), v.literal('undo')),
  module: v.union(v.string(), v.null()),
  command: v.string(),
  sentence: v.string(),
  undo: v.union(undoState, v.null()),
  undoUntil: v.union(v.number(), v.null()),
  reason: v.union(v.string(), v.null()),
});

export function byLine(row: Pick<Doc<'activity'>, 'actor' | 'actorName'>) {
  if (row.actor === 'agent') return agentLabel(row.actorName);
  if (row.actor === 'user') return 'You';
  return 'Lift';
}

function undoOf(row: Doc<'activity'>, now: number) {
  if (row.actor !== 'agent' || row.kind === 'read' || row.kind === 'undo')
    return { undo: null, undoUntil: null, reason: null };
  if (row.undoneAt) return { undo: 'done' as const, undoUntil: null, reason: null };
  if (row.undoable === undefined)
    return { undo: 'never' as const, undoUntil: null, reason: 'Made before Lift kept a way back.' };
  if (!row.undoable) return { undo: 'never' as const, undoUntil: null, reason: row.irreversible ?? null };
  const until = row.at + UNDO_WINDOW_MS;
  if (until < now) return { undo: 'expired' as const, undoUntil: until, reason: 'Changes can be undone for 24 hours.' };
  return { undo: 'ready' as const, undoUntil: until, reason: null };
}

function item(row: Doc<'activity'>, now: number) {
  const by = byLine(row);
  return {
    _id: row._id,
    at: row.at,
    by,
    agent: row.actor === 'agent',
    kind: row.kind ?? 'write',
    module: row.module ?? null,
    command: row.command,
    sentence: sentence(by, row.summary),
    ...undoOf(row, now),
  };
}

export const activityFeed = defineQuery(access('account', 'none'), {
  name: 'get_activity_feed',
  description:
    'What happened in Lift, newest first, as sentences ("Claude moved Push A to Thursday"), with whether each agent change can still be undone. `only: "agents"` keeps agent changes and reads.',
  args: {
    only: v.optional(v.union(v.literal('agents'), v.literal('all'))),
    before: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  returns: v.object({ items: v.array(feedItem), next: v.union(v.number(), v.null()) }),
  run: async (ctx, { userId }, { only, before, limit }) => {
    const until = before ?? Number.MAX_SAFE_INTEGER;
    const take = Math.max(1, Math.min(Math.round(limit ?? PAGE), MAX_PAGE));
    const rows =
      only === 'all'
        ? await ctx.db
            .query('activity')
            .withIndex('by_userId_and_at', (q) => q.eq('userId', userId).lt('at', until))
            .order('desc')
            .take(take)
        : await ctx.db
            .query('activity')
            .withIndex('by_userId_and_actor_and_at', (q) => q.eq('userId', userId).eq('actor', 'agent').lt('at', until))
            .order('desc')
            .take(take);
    const now = Date.now();
    return {
      items: rows.map((r) => item(r, now)),
      next: rows.length === take ? rows[rows.length - 1].at : null,
    };
  },
});

export const agentMarks = defineQuery(access('account', 'none'), {
  name: 'get_agent_marks',
  description:
    'What agents created or changed in the last 30 days and is still as they left it: ids of documents and of blocks inside a day, with who did it. Drives the "by Claude" chip.',
  args: {},
  returns: v.array(v.object({ id: v.string(), by: v.string(), at: v.number() })),
  run: async (ctx, { userId }) => {
    const rows = await ctx.db
      .query('activity')
      .withIndex('by_userId_and_actor_and_at', (q) =>
        q
          .eq('userId', userId)
          .eq('actor', 'agent')
          .gt('at', Date.now() - MARK_DAYS * 86400_000),
      )
      .order('desc')
      .take(300);
    const seen = new Map<string, { id: string; by: string; at: number }>();
    for (const r of rows) {
      if (r.undoneAt || r.kind === 'read') continue;
      for (const id of r.touched ?? []) if (!seen.has(id)) seen.set(id, { id, by: agentLabel(r.actorName), at: r.at });
    }
    return [...seen.values()];
  },
});

async function laterChange(ctx: QueryCtx, userId: Id<'users'>, row: Doc<'activity'>, docId: string) {
  const later = await ctx.db
    .query('activityChanges')
    .withIndex('by_userId_and_docId_and_at', (q) => q.eq('userId', userId).eq('docId', docId).gte('at', row.at))
    .take(20);
  for (const c of later) {
    const other = await ctx.db.get(c.activityId);
    if (other && other._creationTime > row._creationTime && !other.undoneAt)
      return `Undo “${sentence(byLine(other), other.summary)}” first: it changed the same thing afterwards.`;
  }
  return 'It has been changed again since, so undoing it now would overwrite that change.';
}

async function undo(ctx: MutationCtx, userId: Id<'users'>, id: Id<'activity'>) {
  const row = await own(ctx, userId, 'activity', id);
  if (row.actor !== 'agent' || row.kind === 'read') fail("Only an agent's change can be undone here.");
  if (row.undoneAt) fail('That change was already undone.');
  if (!row.undoable) fail(row.irreversible ?? "That change can't be undone.");
  if (Date.now() - row.at > UNDO_WINDOW_MS) fail('Changes can be undone for 24 hours, and this one is older.');
  const changes = await ctx.db
    .query('activityChanges')
    .withIndex('by_activityId', (q) => q.eq('activityId', row._id))
    .take(500);
  const plan = await planUndo(ctx, changes);
  if ('conflict' in plan) fail(await laterChange(ctx, userId, row, plan.conflict.docId));
  await applyUndo(ctx, plan.steps);
  for (const c of changes) await ctx.db.delete(c._id);
  const now = Date.now();
  await ctx.db.patch(row._id, { undoneAt: now });
  const summary = `undid ${byLine(row)}’s change: ${asClause(row.summary)}`.slice(0, 500);
  await ctx.db.insert('activity', {
    userId,
    actor: 'user',
    command: 'undo_activity',
    summary,
    at: now,
    kind: 'undo',
    module: row.module,
    undoOf: row._id,
  });
  await requestCalendarSync(ctx, userId);
  return sentence('You', summary);
}

export const undoActivity = defineMutation(access('account', 'none'), {
  name: 'undo_activity',
  description:
    "Put back what one agent change did, from the activity feed: within 24 hours, refused (with the reason) when the change can't be reversed or was changed again since.",
  args: { id: v.id('activity') },
  returns: v.object({ sentence: v.string() }),
  run: async (ctx, { userId }, { id }) => ({ sentence: await undo(ctx, userId, id) }),
});
