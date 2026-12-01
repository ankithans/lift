import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import { api, areaTint, explain, isBake, MONTHS, mutate, read, shortDay, write, ymd } from './core.ts';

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

function rowOf(n: Summary, snippet: string): Result<'notesList'>[number] {
  return {
    id: n._id,
    kind: n.kind,
    heading: n.heading,
    text: snippet || n.preview,
    dateKey: n.date ?? '',
    date: dateText(n.date),
    area: n.area?.name ?? '',
    tint: n.area ? areaTint(n.area.colorId) : '',
    energy: n.energy ?? 0,
    agent: n.source === 'agent',
    updatedAt: n.updatedAt,
    words: n.words,
  };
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
    blocks: blocksOf(n.body),
    items: n.items.map((i) => ({ id: i._id, title: i.title, status: i.status })),
  };
}

type Saved = Result<'notesSave'>;
const savedFail = (e: unknown): Saved => {
  if (isBake(e)) throw e;
  return { ok: false, error: explain(e).message, id: '' };
};

export const sources: Pick<
  Sources,
  'notesDay' | 'notesList' | 'notesGet' | 'notesSave' | 'notesRemove' | 'notesFromItem'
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

  notesList: ([kind, query, rev]) => {
    const q = query.trimStart();
    const k = isKind(kind) ? { kind } : {};
    return q.trim() !== ''
      ? read(rev, api.notes.search, { query: q, limit: 50, ...k }, (hits) => hits.map((h) => rowOf(h, h.snippet)))
      : read(rev, api.notes.list, { limit: 100, ...k }, (rows) => rows.map((n) => rowOf(n, '')));
  },

  notesGet: ([id, rev]) => (isNoteId(id) ? read(rev, api.notes.get, { id }, fullOf) : missing),

  notesSave: async ([id, title, body, date, areaId, energy, win, change]) => {
    try {
      if (!isNoteId(id)) {
        const r = await mutate(api.notes.create, {
          ...(title.trim() ? { title: title.trim() } : {}),
          ...(body.trim() ? { body } : {}),
          ...(date ? { date } : {}),
          ...(isAreaId(areaId) ? { areaId } : {}),
        });
        return { ok: true, error: '', id: r.id };
      }
      await mutate(api.notes.update, {
        id,
        title: title.trim(),
        body,
        date: date || null,
        areaId: isAreaId(areaId) ? areaId : null,
        ...(energy >= 0
          ? { energy: energy > 0 ? energy : null, win: win.trim() || null, change: change.trim() || null }
          : {}),
      });
      return { ok: true, error: '', id };
    } catch (e) {
      return savedFail(e);
    }
  },

  notesRemove: ([id]) => {
    if (!isNoteId(id)) return Promise.resolve({ ok: false, error: 'That note is gone.' });
    return write(api.notes.remove, { id });
  },

  notesFromItem: async ([itemId]) => {
    if (!isItemId(itemId)) return { ok: false, error: 'Pick an item first.', id: '' };
    try {
      const r = await mutate(api.notes.fromInboxItem, { itemId });
      return { ok: true, error: '', id: r.id };
    } catch (e) {
      return savedFail(e);
    }
  },
};
