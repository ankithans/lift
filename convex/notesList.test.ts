/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import rateLimiter from '@convex-dev/rate-limiter/test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  NOTES_LISTED,
  NOTES_RECENT,
  notesCutAt,
  notesFirstCut,
  notesListed,
  type NotesCut,
  type NotesKind,
} from '../shared/notes';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const START = Date.parse('2026-12-01T15:00:00Z');
const MIN = 60_000;
const DAY = 86_400_000;
const KINDS = ['note', 'journal'] as const;

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.useRealTimers();
});

function dice(seed: number) {
  let s = seed;
  const next = () => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
    return s / 2_147_483_648;
  };
  const below = (n: number) => Math.floor(next() * n);
  return { below, pick: <T>(of: readonly T[]): T => of[below(of.length)] };
}

async function person() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const signUp = async () => {
    const userId = await t.run((ctx) => ctx.db.insert('users', {}));
    return { userId, user: t.withIdentity({ subject: `${userId}|session` }) };
  };
  return { ...(await signUp()), signUp, t };
}
type World = Awaited<ReturnType<typeof person>>;
type Person = World['user'];

type Entry = { kind: NotesKind; pinned?: boolean; deleted?: boolean };
const SHAPES: Entry[] = [
  { kind: 'note' },
  { kind: 'journal' },
  { kind: 'note', deleted: true },
  { kind: 'journal', deleted: true },
  { kind: 'note', pinned: true },
  { kind: 'journal', pinned: true },
];
const run = (n: number, entry: Entry) => Array.from({ length: n }, () => entry);
const HOUR = 3_600_000;

async function write({ t, userId }: World, newestFirst: readonly Entry[]) {
  await t.run(async (ctx) => {
    for (const [i, { kind, pinned, deleted }] of newestFirst.entries()) {
      const at = START - (i + 1) * HOUR;
      await ctx.db.insert('notes', {
        userId,
        kind,
        title: `${kind} ${i}`,
        body: '',
        snippet: 'words',
        words: 1,
        itemIds: [],
        source: 'user',
        createdAt: at,
        updatedAt: at,
        ...(kind === 'journal' ? { date: new Date(START - i * DAY).toISOString().slice(0, 10) } : {}),
        ...(pinned ? { pinned } : {}),
        ...(deleted ? { deletedAt: START } : {}),
      });
    }
  });
}

const keys = (rows: { _id: Id<'notes'> }[] | undefined) => rows?.map((n) => n._id);
const listOf = async (user: Person, kind: NotesKind) => keys(await user.query(api.notes.list, { kind, limit: 200 }));
async function mergedAt(user: Person, kind: NotesKind, cut: number) {
  const [recent, older] = [
    await user.query(api.notes.listPart, { kind, part: 'recent', cut }),
    await user.query(api.notes.listPart, { kind, part: 'older', cut }),
  ];
  return keys(notesListed(kind, notesCutAt(cut), { recent, older }).rows);
}

function screen(user: Person, clockError: number) {
  const cuts = { note: notesFirstCut(Date.now() + clockError), journal: notesFirstCut(Date.now() + clockError) };
  let moves = 0;
  const half = (kind: NotesKind, part: 'recent' | 'older', cut: number) =>
    user.query(api.notes.listPart, { kind, part, cut });
  const shown = async (kind: NotesKind) => {
    const was: NotesCut = cuts[kind];
    const { rows, cut } = notesListed(kind, was, {
      recent: await half(kind, 'recent', was.at),
      older: await half(kind, 'older', was.at),
      ...(was.next === null
        ? {}
        : { nextRecent: await half(kind, 'recent', was.next), nextOlder: await half(kind, 'older', was.next) }),
    });
    if (cut.at !== was.at) moves++;
    cuts[kind] = cut;
    return rows;
  };
  return { shown, cuts, moves: () => moves };
}

const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

async function anything(user: Person, d: ReturnType<typeof dice>) {
  const all = [
    ...(await user.query(api.notes.list, { limit: 200 })),
    ...(await user.query(api.notes.list, { deleted: true, limit: 200 })),
  ];
  const n = d.pick(all);
  const live = all.filter((x) => x.deletedAt === null);
  const roll = d.below(15);
  if (roll < 4 && live.length)
    await user.mutation(api.notes.update, { id: d.pick(live)._id, body: `edit ${d.below(1e6)}` });
  else if (roll === 4 || roll > 11) await user.mutation(api.notes.create, { title: `New ${d.below(1e6)}` });
  else if (roll === 5 && live.length) await user.mutation(api.notes.append, { id: d.pick(live)._id, text: 'more' });
  else if (roll <= 7 && live.length) {
    const on = d.pick(live);
    await user.mutation(api.notes.pin, { id: on._id, pinned: !on.pinned });
  } else if (roll === 8 && live.length) await user.mutation(api.notes.remove, { id: d.pick(live)._id });
  else if (roll === 9 && n?.deletedAt) await user.mutation(api.notes.remove, { id: n._id, forever: true });
  else if (roll === 10 && n?.deletedAt) {
    const taken = live.some((x) => x.kind === 'journal' && x.date === n.date);
    if (n.kind === 'note' || !taken) await user.mutation(api.notes.restore, { id: n._id });
  } else
    await user.mutation(api.notes.writeJournal, {
      date: dayKey(Date.now() - d.below(16) * DAY),
      note: `day ${d.below(1e6)}`,
    });
}

describe('the notes list in two halves', () => {
  test.each([
    { seed: 1, clock: 'right', error: 0 },
    { seed: 2, clock: 'a minute ahead', error: MIN },
    { seed: 3, clock: 'a month ahead', error: 30 * DAY },
    { seed: 4, clock: 'a month behind', error: -30 * DAY },
    { seed: 5, clock: 'years behind', error: -Date.parse('2020-01-01') },
  ])('is today’s list after any change, on a clock that is $clock', async ({ seed, error }) => {
    const d = dice(seed);
    const { user } = await person();
    for (let i = 0; i < 30; i++) {
      vi.setSystemTime(Date.now() + d.below(3) * MIN);
      await anything(user, d);
    }
    vi.setSystemTime(Date.now() + MIN);
    const app = screen(user, error);
    for (let i = 0; i < 80; i++) {
      for (const kind of KINDS)
        expect(await app.shown(kind), `${kind} after ${i} changes`).toEqual(
          await user.query(api.notes.list, { kind, limit: 200 }),
        );
      vi.setSystemTime(Date.now() + d.pick([0, 0, 1, 700, 5 * MIN, DAY / 4]));
      await anything(user, d);
    }
    expect(app.moves()).toBeGreaterThan(0);
    expect(app.moves()).toBeLessThan(30);
  });

  test('is today’s list when there are more notes than it shows, and it stays 200 long as they go', async () => {
    const { user } = await person();
    for (let i = 0; i < 215; i++) {
      vi.setSystemTime(START + i * MIN);
      await user.mutation(api.notes.create, { title: `Note ${i}` });
    }
    vi.setSystemTime(Date.now() + MIN);
    const app = screen(user, 0);
    const same = async () => {
      const today = await user.query(api.notes.list, { kind: 'note', limit: 200 });
      expect(await app.shown('note')).toEqual(today);
      return today;
    };
    const rows = await same();
    expect(rows).toHaveLength(NOTES_LISTED);
    for (const i of [0, 60, 199]) {
      vi.setSystemTime(Date.now() + 700);
      await user.mutation(api.notes.update, { id: rows[i]._id, body: 'later' });
      await user.mutation(api.notes.pin, { id: rows[i + (i ? -1 : 1)]._id, pinned: true });
      await same();
    }
    for (const n of rows.slice(3, 9)) {
      await user.mutation(api.notes.remove, { id: n._id });
      expect(await same()).toHaveLength(NOTES_LISTED);
    }
  });

  test('a list left open moves its split once the recent half has grown, and shows the same list while it does', async () => {
    const { user } = await person();
    await user.mutation(api.notes.create, { title: 'Old' });
    vi.setSystemTime(Date.now() + MIN);
    const app = screen(user, 0);
    for (let i = 0; i < 3 * (NOTES_RECENT + 2); i++) {
      vi.setSystemTime(Date.now() + MIN);
      await user.mutation(api.notes.create, { title: `Note ${i}` });
      expect(await app.shown('note')).toEqual(await user.query(api.notes.list, { kind: 'note', limit: 200 }));
      const recent = await user.query(api.notes.listPart, { kind: 'note', part: 'recent', cut: app.cuts.note.at });
      expect(recent.scanned).toBeLessThanOrEqual(NOTES_RECENT + 1);
    }
    expect(app.moves()).toBeGreaterThanOrEqual(2);
  });

  test('a device clock that runs ahead costs one extra save, then the split follows the server', async () => {
    const { user } = await person();
    const { id } = await user.mutation(api.notes.create, { title: 'Draft' });
    const app = screen(user, DAY);
    const save = async (body: string) => {
      vi.setSystemTime(Date.now() + 700);
      await user.mutation(api.notes.update, { id, body });
      await app.shown('note');
    };
    await app.shown('note');
    await save('one');
    expect(app.cuts.note.next).toBe(Date.now());
    await save('two');
    expect(app.cuts.note.at).toBeLessThan(Date.now());
    expect(await user.query(api.notes.listPart, { kind: 'note', part: 'older', cut: app.cuts.note.at })).toMatchObject({
      rows: [],
    });
  });

  test.each([
    {
      name: '401 journal entries between the notes',
      kind: 'note',
      entries: [...run(21, SHAPES[0]), ...run(401, SHAPES[1]), ...run(179, SHAPES[0])],
      splits: [0, 10, 21, 22, 300, 422, 601],
      length: 199,
    },
    {
      name: '21 journal entries deleted after the newest seven',
      kind: 'journal',
      entries: [...run(7, SHAPES[1]), ...run(21, SHAPES[3]), ...run(193, SHAPES[1])],
      splits: [0, 1, 24, 24 * 7, 24 * 30, 24 * 200],
      length: 199,
    },
    {
      name: 'a pinned journal entry above fifty pinned notes',
      kind: 'note',
      entries: [SHAPES[5], ...run(50, SHAPES[4])],
      splits: [0, 1, 2, 30, 51],
      length: 49,
    },
  ] as const)('stops where notes:list stops, at every split: $name', async ({ kind, entries, splits, length }) => {
    const world = await person();
    await write(world, entries);
    const today = await listOf(world.user, kind);
    expect(today).toHaveLength(length);
    for (const hours of splits)
      expect(await mergedAt(world.user, kind, START - hours * HOUR), `split ${hours} h ago`).toEqual(today);
  });

  test.each([11, 12, 13, 14])(
    'is today’s list for any mix of long runs, at any split, and a split that moves alone changes nothing (%i)',
    async (seed) => {
      const d = dice(seed);
      const world = await person();
      const { user } = world;
      const entries: Entry[] = [];
      while (entries.length < 700) entries.push(...run(d.pick([1, 5, 22, 60, 150, 260]), d.pick(SHAPES)));
      await write(world, entries);
      for (let step = 0; step < 3; step++) {
        for (const kind of KINDS) {
          const today = await listOf(user, kind);
          for (let i = 0; i < 3; i++) {
            const cut = START - d.below(entries.length + 20) * (kind === 'note' ? HOUR : DAY) + d.pick([0, 1, MIN]);
            expect(await mergedAt(user, kind, cut), `${kind}, step ${step}, split at ${cut}`).toEqual(today);
          }
          const app = screen(user, START - Date.now() - d.below(entries.length) * HOUR);
          for (let i = 0; i < 3; i++) expect(keys(await app.shown(kind)), `${kind} moving alone`).toEqual(today);
        }
        vi.setSystemTime(Date.now() + 700);
        for (let i = 0; i < 3; i++) await anything(user, d);
      }
    },
  );

  test('entries the list does not show still move the split, so a save never rereads months of them', async () => {
    const world = await person();
    await write(world, [...run(300, SHAPES[1]), SHAPES[0]]);
    const app = screen(world.user, -310 * DAY);
    await app.shown('note');
    await app.shown('note');
    expect(app.cuts.note.at).toBe(START - HOUR);
    expect(app.moves()).toBe(1);
  });

  test('a stranger gets nothing of someone else’s, in either half', async () => {
    const { user, signUp } = await person();
    await user.mutation(api.notes.create, { title: 'Mine' });
    const stranger = (await signUp()).user;
    for (const part of ['recent', 'older'] as const)
      for (const cut of [START - DAY, START + DAY]) {
        const got = await stranger.query(api.notes.listPart, { kind: 'note', part, cut });
        expect(got).toEqual({ rows: [], places: [], scanned: 0, pinnedScanned: 0, newest: 0 });
      }
    expect(await mergedAt(user, 'note', START + DAY)).toHaveLength(1);
  });

  test('a cut that is no time is refused', async () => {
    const { user } = await person();
    await expect(user.query(api.notes.listPart, { kind: 'note', part: 'older', cut: Infinity })).rejects.toThrow(/cut/);
  });
});
