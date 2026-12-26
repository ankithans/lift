/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import type { FunctionReturnType } from 'convex/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import schema from '../../convex/schema';
import { notesCutAt, notesFirstCut, notesListed, type NotesKind, type NotesParts } from '../../shared/notes';
import { Meter } from './meter';

const modules = import.meta.glob('../../convex/**/*.ts');
const START = Date.parse('2026-12-01T15:00:00Z');
const SECOND = 1000;
const DAY = 86_400_000;
const KB = 1024;
type Rows = FunctionReturnType<typeof api.notes.list>;
type Entry = { kind: NotesKind; daysAgo: number; body?: string };

afterEach(() => {
  vi.useRealTimers();
});

const words = (n: number, from: number) => Array.from({ length: n }, (_, i) => `word${(from + i) * 7919}`).join(' ');
const daily = (kind: NotesKind, count: number): Entry[] =>
  Array.from({ length: count }, (_, i) => ({ kind, daysAgo: count - i }));

async function person(entries: Entry[]) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  const meter = new Meter();
  const t = convexTest(schema, meter.modules(modules));
  const userId = await t.run((ctx) => ctx.db.insert('users', {}));
  const user = t.withIdentity({ subject: `${userId}|session` });
  const ids = await t.run(async (ctx) => {
    const made: Id<'notes'>[] = [];
    for (const [i, { kind, daysAgo, body = words(220, i) }] of entries.entries()) {
      const at = START - daysAgo * DAY;
      made.push(
        await ctx.db.insert('notes', {
          userId,
          kind,
          title: `Entry ${i}`,
          body,
          snippet: body.slice(0, 160),
          words: 220,
          itemIds: [],
          source: 'user',
          createdAt: at,
          updatedAt: at,
          ...(kind === 'journal' ? { date: new Date(at).toISOString().slice(0, 10) } : {}),
        }),
      );
    }
    return made;
  });
  let sent = 0;
  const answer = <T>(value: T) => {
    sent += JSON.stringify(value).length;
    return value;
  };
  const read = () => [...meter.tally].reduce((sum, [name, x]) => sum + (/^notes:list/.test(name) ? x.read : 0), 0);
  const cost = async <T>(change: () => Promise<T>, then = async () => {}) => {
    vi.setSystemTime(Date.now() + SECOND);
    const before = { read: read(), sent };
    const made = await change();
    await meter.settle();
    await then();
    return { made, read: read() - before.read, sent: sent - before.sent };
  };
  return { user, ids, meter, answer, cost };
}

async function openHalves(kind: NotesKind, entries: Entry[], splitDaysAgo = 0) {
  const { user, ids, meter, answer, cost } = await person(entries);
  let cut = notesFirstCut(START - splitDaysAgo * DAY);
  let has: NotesParts<Rows[number]> = {};
  let leave: (() => void)[] = [];
  const open = async (at: number) => {
    for (const stop of leave) stop();
    leave = [];
    has = {};
    for (const part of ['recent', 'older'] as const) {
      const hear = async () => {
        has = { ...has, [part]: answer(await user.query(api.notes.listPart, { kind, part, cut: at })) };
      };
      leave.push(await meter.subscribe(`list:${part}`, { kind, at }, 'app', hear));
    }
  };
  const follow = async () => {
    cut = notesListed(kind, cut, has).cut;
    if (cut.next === null) return;
    cut = notesCutAt(cut.next);
    await open(cut.at);
  };
  await open(cut.at);
  return {
    ids,
    save: (id: Id<'notes'>, body: string) => cost(() => user.mutation(api.notes.update, { id, body }), follow),
    create: (body: string) => cost(() => user.mutation(api.notes.create, { body }), follow),
    pin: (id: Id<'notes'>) => cost(() => user.mutation(api.notes.pin, { id, pinned: true }), follow),
    shown: () => notesListed(kind, cut, has).rows,
    today: () => user.query(api.notes.list, { kind, limit: 200 }),
  };
}

const LIMIT = { read: 8 * KB, sent: 2 * KB };
type Cost = { read: number; sent: number };
const say = (what: string, ...costs: Cost[]) => {
  if (process.env.USAGE_TABLE) console.log(what, ...costs.map(({ read, sent }) => `${read} read, ${sent} sent;`));
};
function expectSmall({ read, sent }: Cost, times = { read: 1, sent: 1 }) {
  expect(read).toBeGreaterThan(0);
  expect(read).toBeLessThan(times.read * LIMIT.read);
  expect(sent).toBeLessThan(times.sent * LIMIT.sent);
}

describe('a save with the notes list on screen', { timeout: 60_000 }, () => {
  test.each([
    { kind: 'note', count: 60, times: { read: 1, sent: 1 } },
    { kind: 'note', count: 300, times: { read: 1, sent: 1 } },
    { kind: 'journal', count: 60, times: { read: 7, sent: 4 } },
    { kind: 'journal', count: 300, times: { read: 7, sent: 4 } },
  ] as const)('rereads and resends a little, with $count of $kind', async ({ kind, count, times }) => {
    const list = await openHalves(kind, daily(kind, count));
    const id = list.ids[count - 1];
    const first = await list.save(id, words(221, 1));
    const later = [];
    for (let i = 0; i < 4; i++) later.push(await list.save(id, words(222 + i, 1)));
    say(`${count} of ${kind}, first save then later`, first, ...later);
    for (const cost of later) expectSmall(cost, times);
    expect(list.shown()).toEqual(await list.today());
  });

  test('is as cheap for a pinned note', async () => {
    const list = await openHalves('note', daily('note', 100));
    await list.pin(list.ids[40]);
    await list.save(list.ids[40], words(221, 1));
    const cost = await list.save(list.ids[40], words(222, 1));
    say('a pinned note', cost);
    expectSmall(cost, { read: 2, sent: 1 });
    expect(list.shown()).toEqual(await list.today());
  });

  test('is as cheap for a new note, when it is made and from its first save', async () => {
    const list = await openHalves('note', daily('note', 300));
    const { made, ...making } = await list.create(words(20, 1));
    const first = await list.save(made.id, words(220, 1));
    say('a new note, made then first save', making, first);
    expectSmall(making);
    expectSmall(first);
    expect(list.shown()).toEqual(await list.today());
  });

  test('is cheap after a split saved long ago, with 300 journal entries beside one note', async () => {
    const list = await openHalves('note', [...daily('journal', 300), { kind: 'note', daysAgo: 1 }], 310);
    for (let i = 0; i < 2; i++) await list.save(list.ids[300], words(221 + i, 1));
    const cost = await list.save(list.ids[300], words(230, 1));
    say('a split from 310 days ago, third save', cost);
    expectSmall(cost);
    expect(list.shown()).toEqual(await list.today());
  });

  const heavy = (chars: number) =>
    Array.from({ length: 600 }, (_, i): Entry => {
      const daysAgo = 600 - i;
      if (daysAgo > 251) return { kind: 'note', daysAgo, body: 'x'.repeat(chars) };
      return { kind: daysAgo > 200 ? 'journal' : 'note', daysAgo, body: 'short' };
    });
  test.each([
    { chars: 24_000, onMain: 60_101 },
    { chars: 50_000, onMain: 60_101 },
  ])('a first save reads close to what main does, above old notes of $chars characters', async ({ chars, onMain }) => {
    const list = await openHalves('note', heavy(chars));
    const first = await list.save(list.ids[599], 'short!');
    const { user, ids, meter, answer, cost } = await person(heavy(chars));
    await meter.subscribe('list:whole', {}, 'app', async () => {
      answer(await user.query(api.notes.list, { kind: 'note', limit: 200 }));
    });
    const whole = await cost(() => user.mutation(api.notes.update, { id: ids[599], body: 'short!' }));
    say(`old notes of ${chars}, first save in halves then as one query`, first, whole);
    expect(first.read).toBeLessThan(onMain + 2 * chars);
    expect(whole.read).toBeLessThanOrEqual(onMain);
    expect(list.shown()).toEqual(await list.today());
  });

  test('costs the whole list again, every time, as one query: what this guards against', async () => {
    const { user, ids, meter, answer, cost } = await person(daily('note', 300));
    await meter.subscribe('list:whole', {}, 'app', async () => {
      answer(await user.query(api.notes.list, { kind: 'note', limit: 200 }));
    });
    await cost(() => user.mutation(api.notes.update, { id: ids[299], body: words(221, 1) }));
    const again = await cost(() => user.mutation(api.notes.update, { id: ids[299], body: words(222, 1) }));
    say('one query', again);
    expect(again.read).toBeGreaterThan(50 * LIMIT.read);
    expect(again.sent).toBeGreaterThan(20 * LIMIT.sent);
  });
});
