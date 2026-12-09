import { v } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { addDays, localToEpoch } from '../calendar/render';
import {
  itemKind,
  itemSource,
  itemStatus,
  importance,
  type ItemKind,
  type ItemLink,
  type ItemSource,
  type ItemStatus,
} from '../inbox/model';
import { access } from '../lib/access';
import { defineMutation, defineQuery, type Actor } from '../lib/commands';
import { dayLabel } from '../lib/sentence';
import { isDate, localDate, tzOffsetMs } from '../lib/time';
import { fail, own, type Ctx } from '../lib/util';
import { fingerprint, openField, seal } from '../lib/vault';
import { DAY_END } from '../planner/engine';
import { loadAreas, minuteOfDay, placeBlock, resolveRange, splitOffPlan, timezoneOf } from './planner';

const TITLE_MAX = 200;
const SUMMARY_MAX = 4000;
const URL_MAX = 2000;
const LIST_MAX = 200;
const COUNT_CAP = 99;
const OPEN: readonly ItemStatus[] = ['inbox', 'kept', 'scheduled'];

const CAPTURE_OPT_IN =
  'Capturing is what an assistant is for: an agent may add a note, task or reminder to the inbox. Each capture is a sentence in What your AI did and can be undone for 24 hours; agents cannot change or remove what is already there.';

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

function splitText(text: string) {
  const lines = text.replace(/\r\n?/g, '\n').trim().split('\n');
  const title = oneLine(lines[0] ?? '').slice(0, TITLE_MAX);
  const rest = lines.slice(1).join('\n').trim().slice(0, SUMMARY_MAX);
  return { title, rest };
}

const URL_ONLY = /^https?:\/\/\S+$/i;

export function guessKind(title: string, dueAt: number | undefined): ItemKind {
  if (URL_ONLY.test(title)) return 'link';
  if (dueAt !== undefined || /^remind(\s+me)?\b/i.test(title)) return 'reminder';
  if (/^(todo|to do|task)\b[:\s-]/i.test(title) || /^\[\s?\]\s/.test(title)) return 'task';
  return 'note';
}

const KIND_WORD: Record<ItemKind, string> = { note: 'a note', task: 'a task', reminder: 'a reminder', link: 'a link' };

const sameWords = (title: string, summary: string) =>
  `${oneLine(title)
    .toLowerCase()
    .replace(/[.!\s]+$/, '')}|${oneLine(summary).toLowerCase()}`;

async function sourceKeyOf(userId: Id<'users'>, source: ItemSource, sourceId: string | undefined, words: string) {
  if (sourceId !== undefined && sourceId.trim() !== '')
    return `x:${await fingerprint(userId, `item-source|${source}`, sourceId.trim())}`;
  return `t:${await fingerprint(userId, `item-words|${source}`, words)}`;
}

async function sealOpt(ctx: MutationCtx, userId: Id<'users'>, field: 'summary' | 'url', value: string | undefined) {
  return value ? await seal(ctx, userId, 'items', field, value) : undefined;
}

async function openLinks(ctx: Ctx, userId: Id<'users'>, links: ItemLink[]) {
  const out: ItemLink[] = [];
  for (const l of links)
    out.push(l.kind === 'url' ? { kind: 'url', url: (await openField(ctx, userId, 'items', 'url', l.url)) ?? '' } : l);
  return out;
}

const itemView = v.object({
  _id: v.id('items'),
  kind: itemKind,
  title: v.string(),
  summary: v.union(v.string(), v.null()),
  source: itemSource,
  status: itemStatus,
  importance,
  occurredAt: v.number(),
  dueAt: v.union(v.number(), v.null()),
  url: v.union(v.string(), v.null()),
  block: v.union(v.object({ date: v.string(), key: v.string() }), v.null()),
  triagedAt: v.union(v.number(), v.null()),
});

async function viewOf(ctx: Ctx, item: Doc<'items'>) {
  const links = await openLinks(ctx, item.userId, item.links);
  const url = links.find((l) => l.kind === 'url');
  const block = links.find((l) => l.kind === 'block');
  return {
    _id: item._id,
    kind: item.kind,
    title: (await openField(ctx, item.userId, 'items', 'title', item.title)) ?? '',
    summary: (await openField(ctx, item.userId, 'items', 'summary', item.summary)) ?? null,
    source: item.source,
    status: item.status,
    importance: item.importance,
    occurredAt: item.occurredAt,
    dueAt: item.dueAt ?? null,
    url: url?.kind === 'url' ? url.url : null,
    block: block?.kind === 'block' ? { date: block.date, key: block.key } : null,
    triagedAt: item.triagedAt ?? null,
  };
}

const byStatus = (ctx: Ctx, userId: Id<'users'>, status: ItemStatus) =>
  ctx.db
    .query('items')
    .withIndex('by_userId_and_status_and_occurredAt', (q) => q.eq('userId', userId).eq('status', status))
    .order('desc');

function sourceFor(actor: Actor, asked: ItemSource | undefined): ItemSource {
  if (actor === 'agent') return 'agent';
  return asked === 'share' ? 'share' : 'app';
}

export async function capture(
  ctx: MutationCtx,
  userId: Id<'users'>,
  actor: Actor,
  a: {
    text: string;
    kind?: ItemKind;
    summary?: string;
    dueAt?: number;
    importance?: 'low' | 'normal' | 'high';
    url?: string;
    source?: ItemSource;
    sourceId?: string;
  },
) {
  const { title: firstLine, rest } = splitText(a.text);
  const url = a.url?.trim().slice(0, URL_MAX) || (URL_ONLY.test(firstLine) ? firstLine : undefined);
  const title = firstLine || url || '';
  if (!title) fail('Write something to capture.');
  if (a.dueAt !== undefined && !Number.isFinite(a.dueAt)) fail('dueAt must be a time in milliseconds.');
  if (url !== undefined && !/^https?:\/\//i.test(url)) fail('A link must start with http:// or https://.');
  const summary = (a.summary?.trim() || rest).slice(0, SUMMARY_MAX) || undefined;
  const kind = a.kind ?? guessKind(title, a.dueAt);
  const source = sourceFor(actor, a.source);
  const sourceKey = await sourceKeyOf(userId, source, a.sourceId ?? url, sameWords(title, summary ?? ''));
  const same = await ctx.db
    .query('items')
    .withIndex('by_userId_and_source_and_sourceKey', (q) =>
      q.eq('userId', userId).eq('source', source).eq('sourceKey', sourceKey),
    )
    .order('desc')
    .take(20);
  const blocking = sourceKey.startsWith('x:') ? same[0] : same.find((s) => OPEN.includes(s.status));
  if (blocking) return { id: blocking._id, duplicate: true, status: blocking.status, kind: blocking.kind };
  const links: ItemLink[] = url ? [{ kind: 'url', url: await seal(ctx, userId, 'items', 'url', url) }] : [];
  const id = await ctx.db.insert('items', {
    userId,
    source,
    sourceKey,
    kind,
    title: await seal(ctx, userId, 'items', 'title', title),
    ...(summary ? { summary: await sealOpt(ctx, userId, 'summary', summary) } : {}),
    occurredAt: Date.now(),
    ...(a.dueAt !== undefined ? { dueAt: Math.round(a.dueAt) } : {}),
    status: 'inbox',
    importance: a.importance ?? 'normal',
    links,
  });
  return { id, duplicate: false, status: 'inbox' as const, kind };
}

export const captureToInbox = defineMutation(access('inbox', 'write', CAPTURE_OPT_IN), {
  name: 'capture_to_inbox',
  description:
    "Capture a note, task or reminder into the person's Lift inbox, for them to triage later (done, schedule into the day, keep, dismiss). `text`: the first line is the title, the rest its body. `kind` note | task | reminder | link (guessed when left out); `dueAt` epoch ms for a reminder; `url` a page it is about; `sourceId` your own id for the thing (a message id, a URL), so capturing it again never makes a second item. The same words captured twice while the first is still open is one item too: the reply says `duplicate: true`.",
  args: {
    text: v.string(),
    kind: v.optional(itemKind),
    summary: v.optional(v.string()),
    dueAt: v.optional(v.number()),
    importance: v.optional(importance),
    url: v.optional(v.string()),
    source: v.optional(itemSource),
    sourceId: v.optional(v.string()),
  },
  returns: v.object({ id: v.id('items'), duplicate: v.boolean(), status: itemStatus, kind: itemKind }),
  run: async (ctx, { userId, actor }, a) => await capture(ctx, userId, actor, a),
  summarize: (a, r) =>
    r.duplicate
      ? `found ${KIND_WORD[r.kind]} already in your inbox, so added nothing`
      : `added ${KIND_WORD[r.kind]} to your inbox${a.dueAt !== undefined ? ', with a due time' : ''}`,
  touches: (_a, r) => [r.id],
});

const VIEWS = { inbox: ['inbox'], kept: ['kept', 'scheduled'], done: ['done', 'dismissed'] } as const;
const view = v.union(v.literal('inbox'), v.literal('kept'), v.literal('done'));

export const listInbox = defineQuery(access('inbox', 'read'), {
  name: 'list_inbox',
  description:
    "The person's inbox, newest first: `view` inbox (waiting for triage, the default) | kept (kept for later and scheduled into the plan) | done (done and dismissed). Each item: kind, title, summary, due time, the link it is about, and the planner block it was scheduled into (date, key).",
  args: { view: v.optional(view), limit: v.optional(v.number()) },
  returns: v.array(itemView),
  run: async (ctx, { userId }, { view, limit }) => {
    const take = Math.max(1, Math.min(Math.round(limit ?? 100), LIST_MAX));
    const rows: Doc<'items'>[] = [];
    for (const status of VIEWS[view ?? 'inbox']) rows.push(...(await byStatus(ctx, userId, status).take(take)));
    const at = (r: Doc<'items'>) => ((view ?? 'inbox') === 'inbox' ? r.occurredAt : (r.triagedAt ?? r.occurredAt));
    rows.sort((a, b) => at(b) - at(a));
    const out = [];
    for (const r of rows.slice(0, take)) out.push(await viewOf(ctx, r));
    return out;
  },
  summarize: (a, r) =>
    `looked at ${a.view === 'done' ? 'what you cleared from your inbox' : a.view === 'kept' ? 'what you kept for later' : 'your inbox'} (${r.length} ${r.length === 1 ? 'item' : 'items'})`,
});

export const inboxSummary = defineQuery(access('inbox', 'read'), {
  name: 'get_inbox_summary',
  description:
    'How much is waiting in the inbox (capped at 99, with `more`), how many open items are due by the end of today, and the newest three titles: what Today shows.',
  args: {},
  returns: v.object({
    waiting: v.number(),
    more: v.boolean(),
    kept: v.number(),
    dueToday: v.number(),
    newest: v.array(v.object({ _id: v.id('items'), title: v.string(), kind: itemKind })),
  }),
  run: async (ctx, { userId }) => {
    const waiting = await byStatus(ctx, userId, 'inbox').take(COUNT_CAP + 1);
    const kept = await byStatus(ctx, userId, 'kept').take(COUNT_CAP + 1);
    const tz = await timezoneOf(ctx, userId);
    const endOfToday = localToEpoch(addDays(localDate(Date.now(), tz), 1), '00:00', tz);
    const dueToday = [...waiting, ...kept].filter((i) => i.dueAt !== undefined && i.dueAt < endOfToday).length;
    const newest = [];
    for (const i of waiting.slice(0, 3))
      newest.push({
        _id: i._id,
        title: (await openField(ctx, userId, 'items', 'title', i.title)) ?? '',
        kind: i.kind,
      });
    return {
      waiting: Math.min(waiting.length, COUNT_CAP),
      more: waiting.length > COUNT_CAP,
      kept: Math.min(kept.length, COUNT_CAP),
      dueToday,
      newest,
    };
  },
  summarize: (_a, r) => `looked at how much is in your inbox (${r.waiting}${r.more ? '+' : ''} waiting)`,
});

const triageTo = v.union(v.literal('inbox'), v.literal('kept'), v.literal('done'), v.literal('dismissed'));

async function blockDone(ctx: MutationCtx, userId: Id<'users'>, links: ItemLink[]) {
  for (const l of links) {
    if (l.kind !== 'block') continue;
    const day = await ctx.db
      .query('planDays')
      .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).eq('date', l.date))
      .unique();
    if (!day || !day.blocks.some((b) => b.key === l.key && b.status === 'planned')) continue;
    await ctx.db.patch(day._id, {
      blocks: day.blocks.map((b) => (b.key === l.key ? { ...b, status: 'done' as const } : b)),
    });
  }
}

export const triageInboxItem = defineMutation(access('inbox', 'none'), {
  name: 'triage_inbox_item',
  syncsCalendar: true,
  description:
    'Move one inbox item: done, kept (for later), dismissed, or back to the inbox (what Undo does after a swipe). Done also marks the planner block it was scheduled into done; any other move takes that block out of the plan.',
  args: { id: v.id('items'), to: triageTo },
  returns: v.object({ status: itemStatus, was: itemStatus }),
  run: async (ctx, { userId }, { id, to }) => {
    const item = await own(ctx, userId, 'items', id);
    if (item.status === to) return { status: to, was: item.status };
    await ctx.db.patch(item._id, {
      status: to,
      ...(to === 'inbox' ? { triagedAt: undefined } : { triagedAt: Date.now() }),
    });
    if (to === 'done') await blockDone(ctx, userId, item.links);
    else if (item.links.some((l) => l.kind === 'block')) {
      await removeLinkedBlocks(ctx, userId, item.links);
      await ctx.db.patch(item._id, { links: item.links.filter((l) => l.kind !== 'block') });
    }
    return { status: to, was: item.status };
  },
});

const ceilTo = (m: number, step: number) => Math.ceil(m / step) * step;

export function firstFree(taken: { start: number; end: number }[], from: number, minutes: number): number | null {
  let at = from;
  for (const b of [...taken].sort((x, y) => x.start - y.start)) {
    if (b.end <= at) continue;
    if (b.start >= at + minutes) break;
    at = Math.max(at, b.end);
  }
  return at + minutes <= DAY_END ? at : null;
}

async function areaFor(ctx: Ctx, userId: Id<'users'>, asked: Id<'areas'> | undefined) {
  if (asked) return (await own(ctx, userId, 'areas', asked))._id;
  const areas = (await loadAreas(ctx, userId)).filter((a) => !a.archived);
  const area = areas.find((a) => /personal/i.test(a.name)) ?? areas[0];
  if (!area) fail('Set up your plan first (Plan → Set up the week), so the block has an area to go in.');
  return area._id;
}

async function removeLinkedBlocks(ctx: MutationCtx, userId: Id<'users'>, links: ItemLink[]) {
  for (const l of links) {
    if (l.kind !== 'block') continue;
    const day = await ctx.db
      .query('planDays')
      .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).eq('date', l.date))
      .unique();
    if (day && day.blocks.some((b) => b.key === l.key))
      await ctx.db.patch(day._id, { blocks: day.blocks.filter((b) => b.key !== l.key) });
  }
}

export const scheduleInboxItem = defineMutation(access('inbox', 'none'), {
  name: 'schedule_inbox_item',
  syncsCalendar: true,
  description:
    "Put an inbox item into the day plan as a block on `date` (YYYY-MM-DD), and link the two: the item is scheduled, the block carries the item, and marking either done marks the other. `start` minutes from local midnight; left out, the first free `minutes` (30 by default) from now (today) or from 09:00. `areaId` defaults to the person's Personal area. Scheduling again moves it.",
  args: {
    id: v.id('items'),
    date: v.string(),
    start: v.optional(v.number()),
    minutes: v.optional(v.number()),
    areaId: v.optional(v.id('areas')),
  },
  returns: v.object({ date: v.string(), key: v.string(), start: v.number(), end: v.number() }),
  run: async (ctx, { userId }, a) => {
    if (!isDate(a.date)) fail('date must be YYYY-MM-DD');
    const item = await own(ctx, userId, 'items', a.id);
    const minutes = Math.max(5, Math.min(Math.round(a.minutes ?? 30), 8 * 60));
    const tz = await timezoneOf(ctx, userId);
    const now = Date.now();
    const today = localDate(now, tz);
    if (a.date < today) fail('Pick today or a later day.');
    await removeLinkedBlocks(ctx, userId, item.links);
    let start = a.start;
    if (start === undefined) {
      const local = new Date(now + tzOffsetMs(now, tz));
      const nowMin = local.getUTCHours() * 60 + local.getUTCMinutes();
      const from = a.date === today ? ceilTo(nowMin, 15) : 9 * 60;
      const [day] = await resolveRange(ctx, userId, a.date, a.date);
      const busy = await ctx.db
        .query('calendarBusy')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).eq('date', a.date))
        .take(50);
      const { onPlan } = await splitOffPlan(ctx, userId, a.date, tz, day.blocks);
      const taken = [
        ...onPlan.filter((b) => b.status !== 'skipped'),
        ...busy.map((b) => ({ start: minuteOfDay(b.startAt, a.date, tz), end: minuteOfDay(b.endAt, a.date, tz) })),
      ];
      start = firstFree(taken, from, minutes) ?? fail(`${dayLabel(a.date)} has no free ${minutes} minutes left.`);
    }
    const end = Math.min(start + minutes, DAY_END);
    const title = (await openField(ctx, userId, 'items', 'title', item.title)) ?? 'Inbox item';
    const summary = await openField(ctx, userId, 'items', 'summary', item.summary);
    const key = await placeBlock(ctx, userId, {
      date: a.date,
      areaId: await areaFor(ctx, userId, a.areaId),
      title,
      start,
      end,
      ...(summary ? { intent: summary } : {}),
      itemId: item._id,
    });
    await ctx.db.patch(item._id, {
      status: 'scheduled',
      triagedAt: now,
      links: [...item.links.filter((l) => l.kind !== 'block'), { kind: 'block', date: a.date, key }],
    });
    return { date: a.date, key, start, end };
  },
});

export const unscheduleInboxItem = defineMutation(access('inbox', 'none'), {
  name: 'unschedule_inbox_item',
  syncsCalendar: true,
  description:
    'Take a scheduled inbox item back out of the plan: its block is removed and the item goes back to the inbox.',
  args: { id: v.id('items') },
  returns: v.null(),
  run: async (ctx, { userId }, { id }) => {
    const item = await own(ctx, userId, 'items', id);
    await removeLinkedBlocks(ctx, userId, item.links);
    await ctx.db.patch(item._id, {
      status: 'inbox',
      triagedAt: undefined,
      links: item.links.filter((l) => l.kind !== 'block'),
    });
    return null;
  },
});
