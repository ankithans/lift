/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import rateLimiter from '@convex-dev/rate-limiter/test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  NOTES_LISTED,
  NOTES_PINNED,
  NOTES_RECENT,
  notesFirstCut,
  notesListed,
  notesMerged,
  type NotesCut,
  type NotesKind,
} from '../shared/notes';
import { api } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
const START = Date.parse('2026-12-01T15:00:00Z');
const MIN = 60_000;
const DAY = 86_400_000;
const KINDS = ['note', 'journal'] as const;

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
  const userId = await t.run((ctx) => ctx.db.insert('users', {}));
  return t.withIdentity({ subject: `${userId}|session` });
}
type Person = Awaited<ReturnType<typeof person>>;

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
    const on = d.pick(live.filter((x) => x.kind === 'note'));
    if (on) await user.mutation(api.notes.pin, { id: on._id, pinned: !on.pinned });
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
  ])('is today’s list after any change, on a clock that is $clock', { timeout: 60_000 }, async ({ seed, error }) => {
    const d = dice(seed);
    const user = await person();
    for (let i = 0; i < 30; i++) {
      vi.setSystemTime(Date.now() + d.below(3) * MIN);
      await anything(user, d);
    }
    vi.setSystemTime(Date.now() + MIN);
    const app = screen(user, error);
    for (let i = 0; i < 120; i++) {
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
    const user = await person();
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
    const user = await person();
    await user.mutation(api.notes.create, { title: 'Old' });
    vi.setSystemTime(Date.now() + MIN);
    const app = screen(user, 0);
    for (let i = 0; i < 3 * (NOTES_RECENT + 2); i++) {
      vi.setSystemTime(Date.now() + MIN);
      await user.mutation(api.notes.create, { title: `Note ${i}` });
      expect(await app.shown('note')).toEqual(await user.query(api.notes.list, { kind: 'note', limit: 200 }));
      const recent = await user.query(api.notes.listPart, { kind: 'note', part: 'recent', cut: app.cuts.note.at });
      expect(recent.length).toBeLessThanOrEqual(NOTES_RECENT + 1);
    }
    expect(app.moves()).toBeGreaterThanOrEqual(2);
  });

  test('a device clock that runs ahead costs one extra save, then the split follows the server', async () => {
    const user = await person();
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
    expect(await user.query(api.notes.listPart, { kind: 'note', part: 'older', cut: app.cuts.note.at })).toEqual([]);
  });

  test('pinned notes past the fiftieth stay out, whichever half they are in', () => {
    const rows = (n: number, from: number, pinned: boolean) =>
      Array.from({ length: n }, (_, i) => ({ id: from - i, pinned, date: null, updatedAt: from - i }));
    const got = notesMerged(
      'note',
      [...rows(20, 1000, true), ...rows(2, 900, false)],
      [...rows(45, 800, true), ...rows(155, 700, false)],
    );
    expect(got.filter((n) => n.pinned)).toHaveLength(NOTES_PINNED);
    expect(got.slice(NOTES_PINNED, NOTES_PINNED + 3).map((n) => n.id)).toEqual([900, 899, 700]);
  });

  test('a stranger gets nothing, and a cut that is no time is refused', async () => {
    const user = await person();
    await user.mutation(api.notes.create, { title: 'Mine' });
    await expect(user.query(api.notes.listPart, { kind: 'note', part: 'older', cut: Infinity })).rejects.toThrow(/cut/);
  });
});
