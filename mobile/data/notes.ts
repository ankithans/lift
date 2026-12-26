import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import {
  api,
  areaTint,
  currentZone,
  dayKeyOf,
  explain,
  isBake,
  MONTHS,
  mutate,
  read,
  readPair,
  shortDay,
  write,
  ymd,
} from './core.ts';
import { formatSource } from './notes-format.ts';
import { notesFirstCut, notesListed, notesMerged, type NotesCut } from './shared.gen.ts';

type Summary = FunctionReturnType<typeof api.notes.list>[number];
type Full = FunctionReturnType<typeof api.notes.get>;
type Kind = 'note' | 'journal';

const ENERGY = ['', 'Drained', 'Low', 'Okay', 'Good', 'Great'];

const isKind = (k: string): k is Kind => k === 'note' || k === 'journal';
const isNoteId = (id: string): id is Id<'notes'> => id.length > 0;
const isItemId = (id: string): id is Id<'items'> => id.length > 0;
const isAreaId = (id: string): id is Id<'areas'> => id.length > 0;

function dateText(date: string | null): string {
  if (!date) return '';
  return `${shortDay(date)} ${MONTHS[ymd(date).m - 1]}`;
}

type Row = Result<'notesDay'>['notes'][number];

export function previewAfterHeading(heading: string, preview: string): string {
  const text = preview.trim();
  const cut = heading.endsWith('…') && text !== heading.trim();
  const head = (cut ? heading.slice(0, -1) : heading).trim();
  if (!head || !text.toLowerCase().startsWith(head.toLowerCase())) return preview;
  if (cut) {
    const rest = text.slice(head.length).trim();
    return rest ? `…${rest}` : '';
  }
  const after = text.slice(head.length);
  if (/^[\p{L}\p{N}]/u.test(after)) return preview;
  return after.replace(/^[\s:·—–-]+/, '').trim();
}

function rowOf(n: Summary, snippet: string): Row {
  return {
    id: n._id,
    kind: n.kind,
    heading: n.heading,
    text: snippet || previewAfterHeading(n.heading, n.preview),
    dateKey: n.date ?? '',
    date: dateText(n.date),
    area: n.area?.name ?? '',
    tint: n.area ? areaTint(n.area.colorId) : '',
    energy: n.energy ?? 0,
    agent: n.source === 'agent',
    updatedAt: n.deletedAt ?? n.updatedAt,
    words: n.words,
    pinned: n.pinned,
    deleted: n.deletedAt !== null,
    tasks: n.tasksTotal > 0 ? `${n.tasksDone}/${n.tasksTotal}` : '',
  };
}

const dayNumber = (date: string) => {
  const d = ymd(date);
  return Math.round(Date.UTC(d.y, d.m - 1, d.d) / 86_400_000);
};

type Listed = { zone: string; on: string; row: Row };
const listed = new WeakMap<Summary, Listed>();

function listedOf(n: Summary): Listed {
  const zone = currentZone();
  const known = listed.get(n);
  if (known?.zone === zone) return known;
  const on = n.kind === 'journal' && n.date ? n.date : dayKeyOf(n.updatedAt);
  const made = { zone, on, row: rowOf(n, '') };
  listed.set(n, made);
  return made;
}

function groupName(n: Summary, today: string) {
  if (n.pinned) return 'Pinned';
  const { on } = listedOf(n);
  const days = today ? dayNumber(today) - dayNumber(on) : 0;
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return days < 7 ? 'This week' : 'Earlier';
}

function groupsOf(rows: Summary[], today: string): Result<'notesList'> {
  const out: Result<'notesList'> = [];
  for (const name of ['Pinned', 'Today', 'Yesterday', 'This week', 'Earlier']) {
    const mine = rows.filter((n) => groupName(n, today) === name).map((n) => listedOf(n).row);
    if (mine.length) out.push({ name, rows: mine });
  }
  return out;
}

const cuts = new Map<Kind, NotesCut>();
const partsAt = (kind: Kind, cut: number) =>
  [
    { ref: api.notes.listPart, args: { kind, part: 'recent', cut } },
    { ref: api.notes.listPart, args: { kind, part: 'older', cut } },
  ] as const;

type Groups = Result<'notesList'>;
const isOffline = (e: unknown) => !isBake(e) && explain(e).code === 'offline';
const wholeSince = new Map<Kind, number>();

async function onceHeard(
  answer: Promise<Groups>,
  then: (groups: Groups) => Groups | Promise<Groups>,
  instead: (e: unknown) => Groups | Promise<Groups>,
): Promise<Groups> {
  let groups: Groups;
  try {
    groups = await answer;
  } catch (e) {
    return await instead(e);
  }
  return await then(groups);
}

function mainList(rev: number, kind: Kind, today: string, opened: number): Groups | Promise<Groups> {
  const whole = () => read(rev, api.notes.list, { limit: 200, kind }, (rows) => groupsOf(rows, today));
  const isWhole = () => wholeSince.get(kind) === opened;
  if (isWhole()) return whole();
  const cut = cuts.get(kind) ?? notesFirstCut(opened);
  cuts.set(kind, cut);

  const failed = (e: unknown) => {
    if (isBake(e) || isOffline(e)) throw e;
    wholeSince.set(kind, opened);
  };
  const nextHalves = () => {
    if (cut.next === null) return null;
    try {
      const got = readPair(rev, ...partsAt(kind, cut.next), (nextRecent, nextOlder) => ({ nextRecent, nextOlder }));
      if (!(got instanceof Promise)) return got;
      got.catch((e) => console.log(`the notes list keeps its earlier split: ${String(e)}`));
    } catch (e) {
      if (!isOffline(e)) failed(e);
    }
    return null;
  };
  const untilWhole = (groups: Groups | null) => {
    if (!isWhole()) return groups ?? [];
    const all = whole();
    if (!groups || !(all instanceof Promise)) return all;
    all.catch((e) => console.log(`the notes list shows its halves until all of it is in: ${String(e)}`));
    return groups;
  };
  const instead = (e: unknown) => {
    failed(e);
    const next = nextHalves();
    return untilWhole(next && groupsOf(notesMerged(kind, next.nextRecent, next.nextOlder), today));
  };
  try {
    const answer = readPair(rev, ...partsAt(kind, cut.at), (recent, older) => {
      const list = notesListed(kind, cut, { recent, older, ...nextHalves() });
      if (cuts.get(kind) === cut) cuts.set(kind, list.cut);
      return groupsOf(list.rows ?? [], today);
    });
    return answer instanceof Promise ? onceHeard(answer, untilWhole, instead) : untilWhole(answer);
  } catch (e) {
    return instead(e);
  }
}

function blocksOf(body: string): Result<'notesGet'>['blocks'] {
  const out: string[] = [];
  let fenced = false;
  let cur: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    if (line.trim().startsWith('```')) fenced = !fenced;
    if (!fenced && line.trim() === '') {
      if (cur.length) out.push(cur.join('\n'));
      cur = [];
    } else cur.push(line);
  }
  if (cur.length) out.push(cur.join('\n'));
  return out.map((text, id) => ({ id, text }));
}

const missing: Result<'notesGet'> = {
  found: false,
  id: '',
  kind: 'note',
  heading: '',
  title: '',
  body: '',
  dateKey: '',
  date: '',
  areaId: '',
  area: '',
  tint: '',
  energy: 0,
  energyLabel: '',
  win: '',
  change: '',
  agent: false,
  words: 0,
  updatedAt: 0,
  pinned: false,
  deleted: false,
  blocks: [],
  items: [],
};

function fullOf(n: Full): Result<'notesGet'> {
  return {
    found: true,
    id: n._id,
    kind: n.kind,
    heading: n.heading,
    title: n.title,
    body: n.body,
    dateKey: n.date ?? '',
    date: dateText(n.date),
    areaId: n.area?._id ?? '',
    area: n.area?.name ?? '',
    tint: n.area ? areaTint(n.area.colorId) : '',
    energy: n.energy ?? 0,
    energyLabel: ENERGY[n.energy ?? 0] ?? '',
    win: n.win ?? '',
    change: n.change ?? '',
    agent: n.source === 'agent',
    words: n.words,
    updatedAt: n.updatedAt,
    pinned: n.pinned,
    deleted: n.deletedAt !== null,
    blocks: blocksOf(n.body),
    items: n.items.map((i) => ({ id: i._id, title: i.title, status: i.status })),
  };
}

type Saved = Result<'notesSave'>;
const savedFail = (e: unknown): Saved => {
  if (isBake(e)) throw e;
  return { ok: false, error: explain(e).message, id: '', updatedAt: 0 };
};

export const sources: Pick<
  Sources,
  | 'notesDay'
  | 'notesList'
  | 'notesGet'
  | 'notesSave'
  | 'notesRemove'
  | 'notesRestore'
  | 'notesPin'
  | 'notesFormat'
  | 'notesFromItem'
> = {
  notesDay: ([date, rev]) =>
    read(rev, api.notes.forDay, { date }, (d) => {
      const j = d.journal;
      return {
        date: d.date,
        has: j !== null,
        id: j?._id ?? '',
        energy: j?.energy ?? 0,
        energyLabel: ENERGY[j?.energy ?? 0] ?? '',
        win: j?.win ?? '',
        change: j?.change ?? '',
        note: j ? j.body.replace(/\s+/g, ' ').trim().slice(0, 140) : '',
        agent: j?.source === 'agent',
        notes: d.notes.filter((n) => n._id !== j?._id).map((n) => rowOf(n, '')),
        lastDate: d.lastNight?.date ?? '',
        lastChange: d.lastNight?.change ?? '',
        lastEnergy: d.lastNight?.energy ?? 0,
      };
    }),

  notesList: ([kind, query, deleted, today, opened, rev]) => {
    const q = query.trimStart();
    const k = isKind(kind) ? { kind } : {};
    if (deleted)
      return read(rev, api.notes.list, { deleted: true, limit: 100 }, (rows) =>
        rows.length ? [{ name: 'Recently deleted', rows: rows.map((n) => rowOf(n, '')) }] : [],
      );
    if (q.trim() !== '')
      return read(rev, api.notes.search, { query: q, limit: 50, ...k }, (hits) =>
        hits.length ? [{ name: `${hits.length} found`, rows: hits.map((h) => rowOf(h, h.snippet)) }] : [],
      );
    return mainList(rev, isKind(kind) ? kind : 'note', today, opened);
  },

  notesGet: ([id, rev]) => (isNoteId(id) ? read(rev, api.notes.get, { id }, fullOf) : missing),

  notesSave: async ([id, title, body, date, areaId, energy, win, change]) => {
    try {
      if (!isNoteId(id)) {
        if (!title.trim() && !body.trim()) return { ok: true, error: '', id: '', updatedAt: 0 };
        const r = await mutate(api.notes.create, {
          ...(title.trim() ? { title: title.trim() } : {}),
          ...(body.trim() ? { body } : {}),
          ...(date ? { date } : {}),
          ...(isAreaId(areaId) ? { areaId } : {}),
        });
        return { ok: true, error: '', id: r.id, updatedAt: r.updatedAt };
      }
      const r = await mutate(api.notes.update, {
        id,
        title: title.trim(),
        body,
        ...(energy >= 0
          ? { energy: energy > 0 ? energy : null, win: win.trim() || null, change: change.trim() || null }
          : { date: date || null, areaId: isAreaId(areaId) ? areaId : null }),
      });
      return { ok: true, error: '', id, updatedAt: r.updatedAt };
    } catch (e) {
      return savedFail(e);
    }
  },

  notesRemove: ([id, forever]) => {
    if (!isNoteId(id)) return Promise.resolve({ ok: false, error: 'That note is gone.' });
    return write(api.notes.remove, { id, ...(forever ? { forever: true } : {}) });
  },

  notesRestore: ([id]) => {
    if (!isNoteId(id)) return Promise.resolve({ ok: false, error: 'That note is gone.' });
    return write(api.notes.restore, { id });
  },

  notesPin: ([id, pinned]) => {
    if (!isNoteId(id)) return Promise.resolve({ ok: false, error: 'That note is gone.' });
    return write(api.notes.pin, { id, pinned });
  },

  notesFormat: ([body, start, end, command, drop]) => Promise.resolve(formatSource(body, start, end, command, drop)),

  notesFromItem: async ([itemId]) => {
    if (!isItemId(itemId)) return { ok: false, error: 'Pick an item first.', id: '', updatedAt: 0 };
    try {
      const r = await mutate(api.notes.fromInboxItem, { itemId });
      return { ok: true, error: '', id: r.id, updatedAt: 0 };
    } catch (e) {
      return savedFail(e);
    }
  },
};
