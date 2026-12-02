/// <reference types="vite/client" />
import type { GenericId } from 'convex/values';
import { expect, test } from 'vitest';
import schema from './schema';
import type { Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { createNote, searchNotes } from './core/notes';

const NOTES = 1000;
const BUDGET_MS = 300;

type Doc = Record<string, unknown> & { _id: string; _creationTime: number };
type Index = { fields: string[]; rows: Doc[] };

const indexesOf = (table: string): { indexDescriptor: string; fields: string[] }[] => {
  const def = Reflect.get(schema.tables, table) as { indexes?: { indexDescriptor: string; fields: string[] }[] };
  return def?.indexes ?? [];
};

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  return (a as number | string) < (b as number | string) ? -1 : 1;
}

function keyCompare(fields: string[], a: Doc, b: Doc) {
  for (const f of [...fields, '_creationTime', '_id']) {
    const c = compare(a[f], b[f]);
    if (c) return c;
  }
  return 0;
}

function lowerBound(rows: Doc[], fields: string[], probe: unknown[], upper: boolean) {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    let c = 0;
    for (let i = 0; i < probe.length && !c; i++) c = compare(rows[mid][fields[i]], probe[i]);
    if (c < 0 || (upper && c === 0)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function memoryDb() {
  const docs = new Map<string, Doc & { _table: string }>();
  const indexes = new Map<string, Index>();
  let seq = 0;
  const indexFor = (table: string, name: string) => {
    const key = `${table}.${name}`;
    let index = indexes.get(key);
    if (!index) {
      const fields = name === 'by_id' ? [] : (indexesOf(table).find((i) => i.indexDescriptor === name)?.fields ?? []);
      index = { fields, rows: [...docs.values()].filter((d) => d._table === table) };
      index.rows.sort((a, b) => keyCompare(fields, a, b));
      indexes.set(key, index);
    }
    return index;
  };
  const place = (table: string, doc: Doc, add: boolean) => {
    for (const [key, index] of indexes) {
      if (!key.startsWith(`${table}.`)) continue;
      const at = index.rows.indexOf(doc);
      if (at >= 0) index.rows.splice(at, 1);
      if (add) {
        let lo = 0;
        let hi = index.rows.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (keyCompare(index.fields, index.rows[mid], doc) < 0) lo = mid + 1;
          else hi = mid;
        }
        index.rows.splice(lo, 0, doc);
      }
    }
  };
  const query = (table: string) => {
    let index = indexFor(table, 'by_id');
    let probe: unknown[] = [];
    let desc = false;
    const range = () => {
      const from = lowerBound(index.rows, index.fields, probe, false);
      const to = lowerBound(index.rows, index.fields, probe, true);
      const rows = index.rows.slice(from, to);
      return desc ? rows.reverse() : rows;
    };
    const chain = {
      withIndex(name: string, build?: (q: { eq(f: string, v: unknown): unknown }) => unknown) {
        index = indexFor(table, name);
        const q = {
          eq(_f: string, v: unknown) {
            probe = [...probe, v];
            return q;
          },
        };
        build?.(q);
        return chain;
      },
      order(o: 'asc' | 'desc') {
        desc = o === 'desc';
        return chain;
      },
      take: (n: number) => Promise.resolve(range().slice(0, n)),
      collect: () => Promise.resolve(range()),
      first: () => Promise.resolve(range()[0] ?? null),
      unique: () => Promise.resolve(range()[0] ?? null),
    };
    return chain;
  };
  const db = {
    query,
    get: (id: GenericId<string>) => Promise.resolve(docs.get(id) ?? null),
    normalizeId: (table: string, id: string) => (docs.get(id)?._table === table ? id : null),
    insert: (table: string, value: Record<string, unknown>) => {
      const id = `${String(++seq).padStart(12, '0')}${table}`;
      const doc = { ...value, _id: id, _creationTime: seq, _table: table };
      docs.set(id, doc);
      place(table, doc, true);
      return Promise.resolve(id);
    },
    patch: (id: string, value: Record<string, unknown>) => {
      const doc = docs.get(id);
      if (!doc) return Promise.resolve();
      place(doc._table, doc, false);
      for (const [k, v] of Object.entries(value))
        if (v === undefined) delete doc[k];
        else doc[k] = v;
      place(doc._table, doc, true);
      return Promise.resolve();
    },
    delete: (id: string) => {
      const doc = docs.get(id);
      if (doc) place(doc._table, doc, false);
      docs.delete(id);
      return Promise.resolve();
    },
  };
  return db;
}

function wordSource(seed: number) {
  let s = seed;
  const next = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s;
  };
  const syllables = [
    'ka',
    'lo',
    'mir',
    'sen',
    'tu',
    'vex',
    'dra',
    'pol',
    'quin',
    'ra',
    'sto',
    'bel',
    'nor',
    'fi',
    'gat',
  ];
  const vocab = Array.from({ length: 3000 }, (_, i) => {
    let w = '';
    for (let n = 2 + (i % 3); n > 0; n--) w += syllables[next() % syllables.length];
    return `${w}${i % 7 === 0 ? i : ''}`;
  });
  return (count: number) => Array.from({ length: count }, () => vocab[next() % vocab.length]);
}

const isCtx = (value: object): value is MutationCtx => 'db' in value;

test(`search finds a note by any word within ${BUDGET_MS} ms among ${NOTES} notes`, { timeout: 120_000 }, async () => {
  const ctx: object = { db: memoryDb() };
  if (!isCtx(ctx)) throw new Error('not a context');
  const userId = await ctx.db.insert('users', {});
  const pick = wordSource(7);
  const seeded: { id: Id<'notes'>; unique: string; words: string[] }[] = [];
  for (let i = 0; i < NOTES; i++) {
    const words = pick(60 + (i % 80));
    const unique = `marker${i}x`;
    const { id } = await createNote.run(
      ctx,
      { userId, actor: 'user' },
      { title: words.slice(0, 4).join(' '), body: `${words.slice(4).join(' ')} ${unique}.` },
    );
    seeded.push({ id, unique, words });
  }
  const terms = await ctx.db.query('noteTerms').collect();
  expect(terms.length).toBeGreaterThan(NOTES * 50);
  const timed = async (query: string) => {
    const started = performance.now();
    const found = await searchNotes(ctx, userId, { query });
    return { found, ms: performance.now() - started };
  };
  await timed('warm up');
  const times: number[] = [];
  for (let k = 0; k < 40; k++) {
    const note = seeded[(k * 97) % seeded.length];
    const word = note.words[(k * 13) % note.words.length];
    const unique = await timed(note.unique);
    expect(
      unique.found.map((n) => n._id),
      note.unique,
    ).toEqual([note.id]);
    const exact = await timed(`${note.unique} `);
    expect(exact.found.map((n) => n._id)).toEqual([note.id]);
    const common = await timed(word);
    expect(common.found.length, word).toBeGreaterThan(0);
    const prefix = await timed(word.slice(0, 4));
    expect(prefix.found.length).toBeGreaterThan(0);
    const two = await timed(`${word} ${note.unique}`);
    expect(two.found.map((n) => n._id)).toEqual([note.id]);
    times.push(unique.ms, exact.ms, common.ms, prefix.ms, two.ms);
  }
  times.sort((a, b) => a - b);
  const at = (q: number) => times[Math.min(times.length - 1, Math.floor(times.length * q))].toFixed(1);
  console.log(
    `notes search over ${NOTES} notes, ${terms.length} index rows: median ${at(0.5)} ms, p95 ${at(0.95)} ms, worst ${at(1)} ms`,
  );
  expect(times[times.length - 1]).toBeLessThan(BUDGET_MS);
});
