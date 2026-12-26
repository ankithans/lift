import { v } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { access } from '../lib/access';
import { defineMutation, defineQuery, type Actor } from '../lib/commands';
import { dayLabel } from '../lib/sentence';
import { addDays } from '../calendar/render';
import { isDate, localDate } from '../lib/time';
import { fail, own, type Ctx } from '../lib/util';
import { fingerprinter, openField, seal } from '../lib/vault';
import { noteKind, noteSource, type NoteKind } from '../notes/model';
import {
  countWords,
  firstImage,
  matchesAll,
  parseQuery,
  preview,
  snippet,
  tasksOf,
  termsOf,
  type QueryWord,
} from '../notes/text';
import { NOTES_LISTED } from '../../shared/notes';
import { halfList, live, mainList } from '../notes/list';
import { loadAreas, timezoneOf } from './planner';

const TITLE_MAX = 200;
const BODY_MAX = 50_000;
const LINE_MAX = 280;
const APPEND_MAX = 10_000;
const LIST_MAX = NOTES_LISTED;
const ITEMS_MAX = 20;
const CANDIDATES = 1000;
const VERIFY_MAX = 300;
const TERM = 'note-term';
const SNIPPET_MAX = 160;
export const DELETED_DAYS = 30;

const NOTES_WRITE_OPT_IN =
  'Notes are your own writing. Opting in lets an agent start a note, add to the end of one, or add to your journal; it can never rewrite or delete what is already there. Each write is a sentence in What your AI did and can be undone for 24 hours.';

type Sealed = 'title' | 'body' | 'win' | 'change' | 'snippet' | 'image';

const oneLine = (s: string | undefined | null, max: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const normalizedBody = (s: string | undefined | null) =>
  (s ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
const cleanBody = (s: string | undefined | null) => normalizedBody(s).slice(0, BODY_MAX);

function checkEnergy(energy: number | undefined | null) {
  if (energy === undefined || energy === null) return undefined;
  if (!Number.isFinite(energy)) fail('Energy is a number from 1 to 5.');
  return Math.max(1, Math.min(5, Math.round(energy)));
}

function checkDate(date: string | undefined | null) {
  if (date === undefined || date === null || date === '') return undefined;
  if (!isDate(date)) fail('date must be YYYY-MM-DD');
  return date;
}

async function checkItems(ctx: Ctx, userId: Id<'users'>, ids: readonly string[] | undefined) {
  const out: Id<'items'>[] = [];
  for (const id of [...new Set(ids ?? [])].slice(0, ITEMS_MAX)) out.push((await own(ctx, userId, 'items', id))._id);
  return out;
}

async function checkArea(ctx: Ctx, userId: Id<'users'>, id: string | undefined | null) {
  if (id === undefined || id === null || id === '') return undefined;
  return (await own(ctx, userId, 'areas', id))._id;
}

const sealOpt = async (ctx: MutationCtx, userId: Id<'users'>, field: Sealed, value: string | undefined) =>
  value ? await seal(ctx, userId, 'notes', field, value) : undefined;

type Opened = { title: string; body: string; win: string | null; change: string | null };

async function openNote(ctx: Ctx, n: Doc<'notes'>): Promise<Opened> {
  return {
    title: (await openField(ctx, n.userId, 'notes', 'title', n.title)) ?? '',
    body: (await openField(ctx, n.userId, 'notes', 'body', n.body)) ?? '',
    win: (await openField(ctx, n.userId, 'notes', 'win', n.win)) ?? null,
    change: (await openField(ctx, n.userId, 'notes', 'change', n.change)) ?? null,
  };
}

const searchable = (o: { title: string; body: string; win: string | null; change: string | null }) =>
  [o.title, o.win ?? '', o.change ?? '', o.body].join('\n');

type Head = { title: string; preview: string; image: string | null };

const previewOf = (kind: NoteKind, o: Pick<Opened, 'body' | 'win'>) =>
  preview(kind === 'journal' ? [o.win ?? '', o.body].filter(Boolean).join(' · ') : o.body, SNIPPET_MAX);

const headOf = (kind: NoteKind, o: Opened): Head => ({
  title: o.title,
  preview: previewOf(kind, o),
  image: firstImage(o.body) || null,
});

async function openHead(ctx: Ctx, n: Doc<'notes'>): Promise<Head> {
  if (n.snippet === undefined) return headOf(n.kind, await openNote(ctx, n));
  return {
    title: (await openField(ctx, n.userId, 'notes', 'title', n.title)) ?? '',
    preview: (await openField(ctx, n.userId, 'notes', 'snippet', n.snippet)) ?? '',
    image: (await openField(ctx, n.userId, 'notes', 'image', n.image)) || null,
  };
}

async function derive(ctx: MutationCtx, userId: Id<'users'>, kind: NoteKind, o: Pick<Opened, 'body' | 'win'>) {
  const tasks = tasksOf(o.body);
  return {
    words: countWords(o.body),
    snippet: await seal(ctx, userId, 'notes', 'snippet', previewOf(kind, o)),
    image: await sealOpt(ctx, userId, 'image', firstImage(o.body) || undefined),
    tasksDone: tasks.done,
    tasksTotal: tasks.total,
  };
}

export async function backfillPreview(ctx: MutationCtx, n: Doc<'notes'>) {
  if (n.snippet !== undefined) return false;
  await ctx.db.patch(n._id, await derive(ctx, n.userId, n.kind, await openNote(ctx, n)));
  return true;
}

function headingOf(kind: NoteKind, date: string | undefined, h: Head) {
  if (h.title) return h.title;
  if (kind === 'journal' && date) return `Journal · ${dayLabel(date)}`;
  return preview(h.preview, 60) || 'Untitled note';
}

async function termsIn(userId: Id<'users'>, text: string) {
  const hash = await fingerprinter(userId, TERM);
  return new Set(await Promise.all([...termsOf(text)].map(hash)));
}

const addTerm = (ctx: MutationCtx, note: Doc<'notes'>, term: string) =>
  ctx.db.insert('noteTerms', { userId: note.userId, term, noteId: note._id, createdAt: note.createdAt });

export async function reindex(ctx: MutationCtx, note: Doc<'notes'>, text: string) {
  const want = await termsIn(note.userId, text);
  const have = await ctx.db
    .query('noteTerms')
    .withIndex('by_noteId', (q) => q.eq('noteId', note._id))
    .collect();
  for (const row of have) {
    if (want.has(row.term)) want.delete(row.term);
    else await ctx.db.delete(row._id);
  }
  for (const term of want) await addTerm(ctx, note, term);
}

async function retext(ctx: MutationCtx, note: Doc<'notes'>, was: string, next: string) {
  const [had, want] = [await termsIn(note.userId, was), await termsIn(note.userId, next)];
  const [gone, added] = [[...had].filter((t) => !want.has(t)), [...want].filter((t) => !had.has(t))];
  if (gone.length + added.length > 200) return await reindex(ctx, note, next);
  const rowsOf = (term: string) =>
    ctx.db
      .query('noteTerms')
      .withIndex('by_userId_and_term_and_createdAt', (q) =>
        q.eq('userId', note.userId).eq('term', term).eq('createdAt', note.createdAt),
      )
      .collect();
  for (const term of gone) for (const r of await rowsOf(term)) if (r.noteId === note._id) await ctx.db.delete(r._id);
  for (const term of added)
    if (!(await rowsOf(term)).some((r) => r.noteId === note._id)) await addTerm(ctx, note, term);
}

const areaView = v.union(v.null(), v.object({ _id: v.id('areas'), name: v.string(), colorId: v.string() }));

const summaryFields = {
  _id: v.id('notes'),
  kind: noteKind,
  heading: v.string(),
  title: v.string(),
  preview: v.string(),
  date: v.union(v.string(), v.null()),
  area: areaView,
  energy: v.union(v.number(), v.null()),
  words: v.number(),
  tasksDone: v.number(),
  tasksTotal: v.number(),
  image: v.union(v.string(), v.null()),
  pinned: v.boolean(),
  deletedAt: v.union(v.number(), v.null()),
  source: noteSource,
  createdAt: v.number(),
  updatedAt: v.number(),
};
const noteSummary = v.object(summaryFields);
const noteHit = v.object({ ...summaryFields, snippet: v.string() });
const noteView = v.object({
  ...summaryFields,
  body: v.string(),
  win: v.union(v.string(), v.null()),
  change: v.union(v.string(), v.null()),
  items: v.array(v.object({ _id: v.id('items'), title: v.string(), status: v.string() })),
});

type Areas = Map<string, Doc<'areas'>>;
const areasOf = async (ctx: Ctx, userId: Id<'users'>): Promise<Areas> =>
  new Map((await loadAreas(ctx, userId)).map((a) => [a._id as string, a]));

function summaryOf(n: Doc<'notes'>, h: Head, areas: Areas) {
  const area = n.areaId ? areas.get(n.areaId) : undefined;
  return {
    _id: n._id,
    kind: n.kind,
    heading: headingOf(n.kind, n.date, h),
    title: h.title,
    preview: h.preview,
    date: n.date ?? null,
    area: area ? { _id: area._id, name: area.name, colorId: area.colorId } : null,
    energy: n.energy ?? null,
    words: n.words,
    tasksDone: n.tasksDone ?? 0,
    tasksTotal: n.tasksTotal ?? 0,
    image: h.image,
    pinned: n.pinned === true,
    deletedAt: n.deletedAt ?? null,
    source: n.source,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

async function viewOf(ctx: Ctx, n: Doc<'notes'>, areas: Areas) {
  const o = await openNote(ctx, n);
  const items = [];
  for (const id of n.itemIds) {
    const item = await ctx.db.get(id);
    if (!item || item.userId !== n.userId) continue;
    items.push({
      _id: item._id,
      title: (await openField(ctx, n.userId, 'items', 'title', item.title)) ?? '',
      status: item.status,
    });
  }
  const tasks = tasksOf(o.body);
  return {
    ...summaryOf(n, headOf(n.kind, o), areas),
    tasksDone: tasks.done,
    tasksTotal: tasks.total,
    body: o.body,
    win: o.win,
    change: o.change,
    items,
  };
}

type Draft = {
  kind: NoteKind;
  title?: string;
  body?: string;
  date?: string;
  areaId?: Id<'areas'>;
  itemIds?: Id<'items'>[];
  energy?: number;
  win?: string;
  change?: string;
};

async function insertNote(ctx: MutationCtx, userId: Id<'users'>, actor: Actor, d: Draft) {
  const now = Date.now();
  const title = oneLine(d.title, TITLE_MAX);
  const body = cleanBody(d.body);
  const win = oneLine(d.win, LINE_MAX) || undefined;
  const change = oneLine(d.change, LINE_MAX) || undefined;
  const id = await ctx.db.insert('notes', {
    userId,
    kind: d.kind,
    title: await seal(ctx, userId, 'notes', 'title', title),
    body: await seal(ctx, userId, 'notes', 'body', body),
    ...(d.date ? { date: d.date } : {}),
    ...(d.areaId ? { areaId: d.areaId } : {}),
    itemIds: d.itemIds ?? [],
    ...(d.energy !== undefined ? { energy: d.energy } : {}),
    ...(win ? { win: await sealOpt(ctx, userId, 'win', win) } : {}),
    ...(change ? { change: await sealOpt(ctx, userId, 'change', change) } : {}),
    ...(await derive(ctx, userId, d.kind, { body, win: win ?? null })),
    source: actor === 'agent' ? 'agent' : 'user',
    createdAt: now,
    updatedAt: now,
  });
  const note = (await ctx.db.get(id)) ?? fail('The note could not be saved.');
  await reindex(ctx, note, searchable({ title, body, win: win ?? null, change: change ?? null }));
  return note;
}

const DERIVED: ReadonlySet<string> = new Set(['words', 'snippet', 'image', 'tasksDone', 'tasksTotal']);

type Change = {
  title?: string;
  body?: string;
  win?: string | null;
  change?: string | null;
  energy?: number | null;
  date?: string | null;
  areaId?: Id<'areas'> | null;
  itemIds?: Id<'items'>[];
};

async function changeNote(ctx: MutationCtx, note: Doc<'notes'>, c: Change) {
  const was = await openNote(ctx, note);
  const next: Opened = {
    title: c.title !== undefined ? oneLine(c.title, TITLE_MAX) : was.title,
    body: c.body !== undefined ? cleanBody(c.body) : was.body,
    win: c.win !== undefined ? oneLine(c.win, LINE_MAX) || null : was.win,
    change: c.change !== undefined ? oneLine(c.change, LINE_MAX) || null : was.change,
  };
  const patch: Partial<Doc<'notes'>> = {};
  const u = note.userId;
  if (next.title !== was.title) patch.title = await seal(ctx, u, 'notes', 'title', next.title);
  if (next.body !== was.body) patch.body = await seal(ctx, u, 'notes', 'body', next.body);
  if (next.body !== was.body || next.win !== was.win || note.snippet === undefined)
    Object.assign(patch, await derive(ctx, u, note.kind, next));
  if (next.win !== was.win) patch.win = await sealOpt(ctx, u, 'win', next.win ?? undefined);
  if (next.change !== was.change) patch.change = await sealOpt(ctx, u, 'change', next.change ?? undefined);
  if (c.energy !== undefined && (c.energy ?? undefined) !== note.energy) patch.energy = c.energy ?? undefined;
  if (c.date !== undefined && (c.date ?? undefined) !== note.date) patch.date = c.date ?? undefined;
  if (c.areaId !== undefined && (c.areaId ?? undefined) !== note.areaId) patch.areaId = c.areaId ?? undefined;
  if (c.itemIds !== undefined && c.itemIds.join() !== note.itemIds.join()) patch.itemIds = c.itemIds;
  const real = next.body !== was.body || next.win !== was.win || Object.keys(patch).some((k) => !DERIVED.has(k));
  if (Object.keys(patch).length === 0) return false;
  await ctx.db.patch(note._id, real ? { ...patch, updatedAt: Date.now() } : patch);
  if (!real) return false;
  if (searchable(next) !== searchable(was)) await retext(ctx, note, searchable(was), searchable(next));
  return true;
}

async function journalOn(ctx: Ctx, userId: Id<'users'>, date: string) {
  const newestFirst = ctx.db
    .query('notes')
    .withIndex('by_userId_and_kind_and_date', (q) => q.eq('userId', userId).eq('kind', 'journal').eq('date', date))
    .order('desc');
  for await (const row of newestFirst) if (live(row)) return row;
  return null;
}

function mustBeLive(note: Doc<'notes'>, actor: Actor) {
  if (live(note)) return note;
  return fail(actor === 'agent' ? 'notes not found' : 'That note is in Recently deleted. Restore it first.');
}

async function dropTerms(ctx: MutationCtx, id: Id<'notes'>) {
  const terms = await ctx.db
    .query('noteTerms')
    .withIndex('by_noteId', (q) => q.eq('noteId', id))
    .collect();
  for (const t of terms) await ctx.db.delete(t._id);
}

async function todayOf(ctx: Ctx, userId: Id<'users'>) {
  return localDate(Date.now(), await timezoneOf(ctx, userId));
}

function appended(body: string, text: string) {
  const add = cleanBody(text).slice(0, APPEND_MAX);
  if (!add) fail('Write something to add.');
  return body.trim() ? `${body.trimEnd()}\n\n${add}` : add;
}

async function summaries(ctx: Ctx, userId: Id<'users'>, rows: Doc<'notes'>[]) {
  const areas = await areasOf(ctx, userId);
  return await Promise.all(rows.map(async (n) => summaryOf(n, await openHead(ctx, n), areas)));
}

export const listNotes = defineQuery(access('notes', 'read'), {
  name: 'list_notes',
  description:
    "The person's notes, pinned ones first and then most recently changed first: each with its heading, a short preview, the day it is about (`date`), its area, word count, checklist progress (`tasksDone` of `tasksTotal`) and who wrote it. `kind` note | journal narrows it (a journal is one per day: the nightly 60-second close, energy 1–5, one win, one thing to change, and any notes); `date` (YYYY-MM-DD) or `areaId` narrows it to one day or area. Read one in full with get_note.",
  args: {
    kind: v.optional(noteKind),
    date: v.optional(v.string()),
    areaId: v.optional(v.id('areas')),
    limit: v.optional(v.number()),
    deleted: v.optional(v.boolean()),
  },
  returns: v.array(noteSummary),
  run: async (ctx, { userId, actor }, a) => {
    const take = Math.max(1, Math.min(Math.round(a.limit ?? 50), LIST_MAX));
    const date = checkDate(a.date);
    const keep = (n: Doc<'notes'>) => live(n) && (!a.kind || n.kind === a.kind);
    let rows: Doc<'notes'>[];
    if (a.deleted && actor !== 'agent')
      rows = await ctx.db
        .query('notes')
        .withIndex('by_userId_and_deletedAt', (q) => q.eq('userId', userId).gt('deletedAt', 0))
        .order('desc')
        .take(take);
    else if (date)
      rows = (
        await ctx.db
          .query('notes')
          .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).eq('date', date))
          .take(LIST_MAX)
      )
        .filter(keep)
        .sort((x, y) => y.updatedAt - x.updatedAt);
    else if (a.areaId) {
      const areaId = a.areaId;
      rows = (
        await ctx.db
          .query('notes')
          .withIndex('by_userId_and_areaId_and_updatedAt', (q) => q.eq('userId', userId).eq('areaId', areaId))
          .order('desc')
          .take(LIST_MAX)
      ).filter(keep);
    } else rows = await mainList(ctx, userId, a.kind, take);
    return await summaries(ctx, userId, rows.slice(0, take));
  },
  summarize: (a, r) =>
    `looked at your ${a.kind === 'journal' ? 'journal' : 'notes'}${a.date ? ` for ${dayLabel(a.date)}` : ''} (${r.length} ${r.length === 1 ? 'entry' : 'entries'})`,
});

export const listNotesPart = defineQuery(access('notes', 'none'), {
  name: 'list_notes_part',
  description:
    "One of the two halves of the app's notes list, split at `cut` so that saving a note rereads only the small half: `recent` is what changed after it, `older` is the rest. For the journal the split is by the entry's day, a week before `cut`. `scanned` and `pinnedScanned` count the entries looked at, shown or not, `places` is where each row stood among them, and `newest` is their latest change. notesMerged (shared/notes.ts) puts the halves together into exactly the list list_notes gives.",
  args: { kind: noteKind, part: v.union(v.literal('recent'), v.literal('older')), cut: v.number() },
  returns: v.object({
    rows: v.array(noteSummary),
    places: v.array(v.number()),
    scanned: v.number(),
    pinnedScanned: v.number(),
    newest: v.number(),
  }),
  run: async (ctx, { userId }, { kind, part, cut }) => {
    if (!(Math.abs(cut) < 8e15)) fail('cut must be a time in milliseconds');
    const { docs, ...found } = await halfList(ctx, userId, kind, { part, cut });
    return { rows: await summaries(ctx, userId, docs), ...found };
  },
});

async function candidates(ctx: Ctx, userId: Id<'users'>, query: QueryWord[]) {
  const hash = await fingerprinter(userId, TERM);
  let found: Map<Id<'notes'>, { at: number; exact: number }> | null = null;
  for (const q of query) {
    const terms = [`w:${q.word}`, ...(q.prefix && q.word.length >= 3 ? [`p:${q.word.slice(0, 3)}`] : [])];
    const here = new Map<Id<'notes'>, { at: number; exact: number }>();
    for (const [i, t] of terms.entries()) {
      const term = await hash(t);
      const rows = await ctx.db
        .query('noteTerms')
        .withIndex('by_userId_and_term_and_createdAt', (x) => x.eq('userId', userId).eq('term', term))
        .order('desc')
        .take(CANDIDATES);
      for (const r of rows) {
        const before = found ? found.get(r.noteId) : { at: r.createdAt, exact: 0 };
        if (!before || here.has(r.noteId)) continue;
        here.set(r.noteId, { at: r.createdAt, exact: before.exact + (i === 0 ? 1 : 0) });
      }
    }
    found = here;
    if (found.size === 0) break;
  }
  return [...(found ?? new Map<Id<'notes'>, { at: number; exact: number }>()).entries()]
    .sort(([, x], [, y]) => y.exact - x.exact || y.at - x.at)
    .map(([id]) => id);
}

export async function searchNotes(
  ctx: Ctx,
  userId: Id<'users'>,
  a: { query: string; kind?: NoteKind; limit?: number },
) {
  const query = parseQuery(a.query);
  if (query.length === 0) return [];
  const take = Math.max(1, Math.min(Math.round(a.limit ?? 20), 50));
  const ids = await candidates(ctx, userId, query);
  const areas = await areasOf(ctx, userId);
  const out = [];
  const pool = ids.slice(0, VERIFY_MAX);
  for (let at = 0; at < pool.length && out.length < take; at += take) {
    const notes = await Promise.all(pool.slice(at, at + take).map((id) => ctx.db.get(id)));
    const opened = await Promise.all(
      notes.map(async (n) =>
        n && n.userId === userId && live(n) && (!a.kind || n.kind === a.kind) ? { n, o: await openNote(ctx, n) } : null,
      ),
    );
    for (const hit of opened) {
      if (!hit) continue;
      const text = searchable(hit.o);
      if (!matchesAll(text, query)) continue;
      out.push({ ...summaryOf(hit.n, headOf(hit.n.kind, hit.o), areas), snippet: snippet(text, query) });
      if (out.length >= take) break;
    }
  }
  return out;
}

export const searchNotesCommand = defineQuery(access('notes', 'read'), {
  name: 'search_notes',
  description:
    "Find the person's notes and journal entries by any word in them (title, text, a journal's win or change), newest first, each with a snippet around the match. Every word must match; the last word also matches as the start of a word while it is being typed (no trailing space). `kind` note | journal narrows it. Read one in full with get_note.",
  args: { query: v.string(), kind: v.optional(noteKind), limit: v.optional(v.number()) },
  returns: v.array(noteHit),
  run: async (ctx, { userId }, a) => await searchNotes(ctx, userId, a),
  summarize: (_a, r) => `searched your notes (${r.length} found)`,
});

export const getNote = defineQuery(access('notes', 'read'), {
  name: 'get_note',
  description:
    'One note in full: its markdown `body`, the day and area it is linked to, the inbox items it is linked to (title, status), and for a journal entry its energy (1–5), win and change.',
  args: { id: v.id('notes') },
  returns: noteView,
  run: async (ctx, { userId, actor }, { id }) => {
    const note = await own(ctx, userId, 'notes', id);
    if (actor === 'agent') mustBeLive(note, actor);
    return await viewOf(ctx, note, await areasOf(ctx, userId));
  },
  summarize: (_a, r) => (r.kind === 'journal' && r.date ? `read your journal for ${dayLabel(r.date)}` : 'read a note'),
});

export const notesForDay = defineQuery(access('notes', 'read'), {
  name: 'get_notes_for_day',
  description:
    "What Today shows from notes for `date` (YYYY-MM-DD, default today): the day's journal in full (null until the day is closed or something was added to it), the notes linked to that day, and `lastNight`: the previous day's energy and its one thing to change.",
  args: { date: v.optional(v.string()) },
  returns: v.object({
    date: v.string(),
    journal: v.union(v.null(), noteView),
    notes: v.array(noteSummary),
    lastNight: v.union(
      v.null(),
      v.object({ date: v.string(), change: v.union(v.string(), v.null()), energy: v.union(v.number(), v.null()) }),
    ),
  }),
  run: async (ctx, { userId }, a) => {
    const date = checkDate(a.date) ?? (await todayOf(ctx, userId));
    const areas = await areasOf(ctx, userId);
    const journal = await journalOn(ctx, userId, date);
    const linked = await ctx.db
      .query('notes')
      .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).eq('date', date))
      .take(50);
    const notes = [];
    for (const n of linked.filter((x) => x.kind === 'note' && live(x)).sort((x, y) => y.updatedAt - x.updatedAt))
      notes.push(summaryOf(n, await openHead(ctx, n), areas));
    const before = await journalOn(ctx, userId, addDays(date, -1));
    const opened = before ? await openNote(ctx, before) : null;
    const lastNight =
      before && opened && (opened.change || before.energy !== undefined)
        ? { date: before.date ?? addDays(date, -1), change: opened.change, energy: before.energy ?? null }
        : null;
    return { date, journal: journal ? await viewOf(ctx, journal, areas) : null, notes, lastNight };
  },
  summarize: (_a, r) => `looked at your journal and notes for ${dayLabel(r.date)}`,
});

const noteArgs = {
  title: v.optional(v.string()),
  body: v.optional(v.string()),
  date: v.optional(v.string()),
  areaId: v.optional(v.id('areas')),
  itemIds: v.optional(v.array(v.id('items'))),
};

export const createNote = defineMutation(access('notes', 'write', NOTES_WRITE_OPT_IN), {
  name: 'create_note',
  description:
    'Start a new note. `body` is markdown; `title` is optional (the first words stand in for it). Link it to a day with `date` (YYYY-MM-DD), to an area of the plan with `areaId` (from get_rhythm), or to inbox items with `itemIds` (from list_inbox). Returns its id, for append_to_note.',
  args: noteArgs,
  returns: v.object({ id: v.id('notes'), updatedAt: v.number() }),
  run: async (ctx, { userId, actor }, a) => {
    if (!oneLine(a.title, TITLE_MAX) && !cleanBody(a.body)) fail('Write something in the note first.');
    const note = await insertNote(ctx, userId, actor, {
      kind: 'note',
      title: a.title,
      body: a.body,
      date: checkDate(a.date),
      areaId: await checkArea(ctx, userId, a.areaId),
      itemIds: await checkItems(ctx, userId, a.itemIds),
    });
    return { id: note._id, updatedAt: note.updatedAt };
  },
  summarize: (a) => `started a new note${a.date ? ` for ${dayLabel(a.date)}` : ''}`,
  touches: (_a, r) => [r.id],
});

export const appendToNote = defineMutation(access('notes', 'write', NOTES_WRITE_OPT_IN), {
  name: 'append_to_note',
  description:
    "Add markdown `text` to the end of one of the person's notes (a new paragraph). What is already there is never changed.",
  args: { id: v.id('notes'), text: v.string() },
  returns: v.object({ id: v.id('notes'), words: v.number() }),
  run: async (ctx, { userId, actor }, { id, text }) => {
    const note = mustBeLive(await own(ctx, userId, 'notes', id), actor);
    const o = await openNote(ctx, note);
    await changeNote(ctx, note, { body: appended(o.body, text) });
    const after = (await ctx.db.get(note._id)) ?? note;
    return { id: note._id, words: after.words };
  },
  summarize: async (a, _r, look) => {
    const before = await look.get(a.id);
    return before?.kind === 'journal' && before.date
      ? `added to your journal for ${dayLabel(before.date)}`
      : 'added to one of your notes';
  },
  touches: (_a, r) => [r.id],
});

export const appendToJournal = defineMutation(access('notes', 'write', NOTES_WRITE_OPT_IN), {
  name: 'append_to_journal',
  description:
    "Add markdown `text` to the person's journal for `date` (YYYY-MM-DD, default today in their time zone), as a new paragraph; the day's journal is started if there is none yet. The person's energy, win and change are theirs to set when they close the day, so this only adds text.",
  args: { text: v.string(), date: v.optional(v.string()) },
  returns: v.object({ id: v.id('notes'), date: v.string(), started: v.boolean() }),
  run: async (ctx, { userId, actor }, a) => {
    const date = checkDate(a.date) ?? (await todayOf(ctx, userId));
    const existing = await journalOn(ctx, userId, date);
    if (!existing) {
      const note = await insertNote(ctx, userId, actor, { kind: 'journal', date, body: appended('', a.text) });
      return { id: note._id, date, started: true };
    }
    const o = await openNote(ctx, existing);
    await changeNote(ctx, existing, { body: appended(o.body, a.text) });
    return { id: existing._id, date, started: false };
  },
  summarize: (_a, r) => `${r.started ? 'started' : 'added to'} your journal for ${dayLabel(r.date)}`,
  touches: (_a, r) => [r.id],
});

export const updateNote = defineMutation(access('notes', 'none'), {
  name: 'update_note',
  description:
    'Change a note: title, markdown body, the day (`date`, null unlinks), area (`areaId`, null unlinks), linked inbox items, and for a journal its energy, win and change.',
  args: {
    id: v.id('notes'),
    title: v.optional(v.string()),
    body: v.optional(v.string()),
    date: v.optional(v.union(v.string(), v.null())),
    areaId: v.optional(v.union(v.id('areas'), v.null())),
    itemIds: v.optional(v.array(v.id('items'))),
    energy: v.optional(v.union(v.number(), v.null())),
    win: v.optional(v.union(v.string(), v.null())),
    change: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.object({ changed: v.boolean(), updatedAt: v.number() }),
  run: async (ctx, { userId, actor }, a) => {
    const note = mustBeLive(await own(ctx, userId, 'notes', a.id), actor);
    if (note.kind === 'journal' && a.date !== undefined && a.date !== note.date)
      fail("A journal entry belongs to its day: write in that day's journal instead.");
    const changed = await changeNote(ctx, note, {
      title: a.title,
      body: a.body,
      win: a.win,
      change: a.change,
      energy: a.energy === undefined ? undefined : (checkEnergy(a.energy) ?? null),
      date: a.date === undefined ? undefined : (checkDate(a.date) ?? null),
      areaId: a.areaId === undefined ? undefined : ((await checkArea(ctx, userId, a.areaId)) ?? null),
      itemIds: a.itemIds === undefined ? undefined : await checkItems(ctx, userId, a.itemIds),
    });
    return { changed, updatedAt: ((await ctx.db.get(note._id)) ?? note).updatedAt };
  },
});

export const deleteNote = defineMutation(access('notes', 'none'), {
  name: 'delete_note',
  description: `Move a note or journal entry to Recently deleted: it leaves the lists and search, and can be restored for ${DELETED_DAYS} days. \`forever\` deletes it now, for good.`,
  args: { id: v.id('notes'), forever: v.optional(v.boolean()) },
  returns: v.null(),
  run: async (ctx, { userId }, { id, forever }) => {
    const note = await own(ctx, userId, 'notes', id);
    if (forever && live(note) && searchable(await openNote(ctx, note)).trim())
      fail('That note was restored. It is back in your notes; delete it there first.');
    await dropTerms(ctx, note._id);
    if (forever) await ctx.db.delete(note._id);
    else if (live(note)) await ctx.db.patch(note._id, { deletedAt: Date.now(), pinned: undefined });
    return null;
  },
});

export const restoreNote = defineMutation(access('notes', 'none'), {
  name: 'restore_note',
  description:
    'Bring a note back from Recently deleted, into the lists and search. A journal entry comes back only while its day has no other journal.',
  args: { id: v.id('notes') },
  returns: v.null(),
  run: async (ctx, { userId }, { id }) => {
    const note = await own(ctx, userId, 'notes', id);
    if (live(note)) return null;
    if (note.kind === 'journal' && note.date && (await journalOn(ctx, userId, note.date)))
      fail('That day has a newer journal. Copy what you need from this one instead.');
    await ctx.db.patch(note._id, { deletedAt: undefined });
    await reindex(ctx, note, searchable(await openNote(ctx, note)));
    return null;
  },
});

export const pinNote = defineMutation(access('notes', 'none'), {
  name: 'pin_note',
  description: 'Pin a note to the top of the list, or unpin it.',
  args: { id: v.id('notes'), pinned: v.boolean() },
  returns: v.null(),
  run: async (ctx, { userId, actor }, { id, pinned }) => {
    const note = mustBeLive(await own(ctx, userId, 'notes', id), actor);
    if ((note.pinned === true) !== pinned) await ctx.db.patch(note._id, { pinned: pinned ? true : undefined });
    return null;
  },
});

export async function purgeDeletedNotes(ctx: MutationCtx, before: number, max: number) {
  const rows = await ctx.db
    .query('notes')
    .withIndex('by_deletedAt', (q) => q.gt('deletedAt', 0).lt('deletedAt', before))
    .take(max);
  for (const n of rows) {
    await dropTerms(ctx, n._id);
    await ctx.db.delete(n._id);
  }
  return rows.length;
}

export const writeJournal = defineMutation(access('notes', 'none'), {
  name: 'write_journal',
  description:
    "Save answers and an optional note in the day's journal. Omitted answers stay as written. Clear energy with null or a text answer with an empty string. With nothing to write, no journal is started (id null).",
  args: {
    date: v.string(),
    energy: v.optional(v.union(v.number(), v.null())),
    win: v.optional(v.string()),
    change: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  returns: v.object({ id: v.union(v.id('notes'), v.null()) }),
  run: async (ctx, { userId, actor }, a) => {
    const date = checkDate(a.date) ?? fail('date must be YYYY-MM-DD');
    const energy = checkEnergy(a.energy);
    const existing = await journalOn(ctx, userId, date);
    const note = normalizedBody(a.note);
    if (note.length > BODY_MAX) fail('Shorten the note to fit in this journal.');
    if ([a.win, a.change].some((s) => oneLine(s, LINE_MAX + 1).length > LINE_MAX))
      fail(`Shorten the win and change to ${LINE_MAX} characters each.`);
    if (!existing && energy === undefined && !oneLine(a.win, LINE_MAX) && !oneLine(a.change, LINE_MAX) && !note)
      return { id: null };
    if (!existing) {
      const made = await insertNote(ctx, userId, actor, {
        kind: 'journal',
        date,
        energy,
        win: a.win,
        change: a.change,
        body: note,
      });
      return { id: made._id };
    }
    let body: string | undefined;
    if (note) {
      const before = (await openNote(ctx, existing)).body;
      // A retry can repeat a whole entry. A phrase inside another paragraph is still a new note.
      if (!`\n\n${before}\n\n`.includes(`\n\n${note}\n\n`)) {
        body = before ? `${before}\n\n${note}` : note;
        if (body.length > BODY_MAX) fail('Shorten the note to fit in this journal.');
      }
    }
    await changeNote(ctx, existing, {
      energy: a.energy === null ? null : energy,
      win: a.win,
      change: a.change,
      body,
    });
    return { id: existing._id };
  },
});

export const noteFromInboxItem = defineMutation(access('notes', 'none'), {
  name: 'note_from_inbox_item',
  description:
    "Turn an inbox item into a note: its title and text become the note, linked to the item, and the item is marked done. Returns the note's id.",
  args: { itemId: v.id('items') },
  returns: v.object({ id: v.id('notes') }),
  run: async (ctx, { userId, actor }, { itemId }) => {
    const item = await own(ctx, userId, 'items', itemId);
    const title = (await openField(ctx, userId, 'items', 'title', item.title)) ?? '';
    const summary = (await openField(ctx, userId, 'items', 'summary', item.summary)) ?? '';
    const url = item.links.find((l) => l.kind === 'url');
    const link = url?.kind === 'url' ? ((await openField(ctx, userId, 'items', 'url', url.url)) ?? '') : '';
    const note = await insertNote(ctx, userId, actor, {
      kind: 'note',
      title,
      body: [summary, link && link !== title ? link : ''].filter(Boolean).join('\n\n'),
      itemIds: [item._id],
    });
    if (item.status !== 'done') await ctx.db.patch(item._id, { status: 'done', triagedAt: Date.now() });
    return { id: note._id };
  },
});

export const NOTE_LIMITS = { TITLE_MAX, BODY_MAX, LINE_MAX, APPEND_MAX };
