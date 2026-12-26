/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import type { FunctionReturnType } from 'convex/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import schema from '../../convex/schema';
import { notesFirstCut, notesListed, type NotesKind } from '../../shared/notes';
import { Meter } from './meter';

const modules = import.meta.glob('../../convex/**/*.ts');
const START = Date.parse('2026-12-01T15:00:00Z');
const MIN = 60_000;
const DAY = 86_400_000;
const KB = 1024;
type Rows = FunctionReturnType<typeof api.notes.list>;
type Part = 'recent' | 'older' | 'whole';

afterEach(() => {
  vi.useRealTimers();
});

const words = (n: number, from: number) => Array.from({ length: n }, (_, i) => `word${(from + i) * 7919}`).join(' ');

async function openList(kind: NotesKind, count: number, parts: readonly Part[]) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  const meter = new Meter();
  const t = convexTest(schema, meter.modules(modules));
  const userId = await t.run((ctx) => ctx.db.insert('users', {}));
  const user = t.withIdentity({ subject: `${userId}|session` });
  const ids = await t.run(async (ctx) => {
    const made: Id<'notes'>[] = [];
    for (let i = 0; i < count; i++) {
      const at = START - (count - i) * DAY;
      const body = words(220, i);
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
  await meter.settle();
  const cut = notesFirstCut(START);
  const has: Partial<Record<Part, Rows>> = {};
  let sent = 0;
  const heard = (part: Part) => async () => {
    const rows =
      part === 'whole'
        ? await user.query(api.notes.list, { kind, limit: 200 })
        : await user.query(api.notes.listPart, { kind, part, cut: cut.at });
    has[part] = rows;
    sent += JSON.stringify(rows).length;
  };
  for (const part of parts) await meter.subscribe(`list:${part}`, { kind, part }, 'app', heard(part));
  const read = () => [...meter.tally].reduce((sum, [name, x]) => sum + (/^notes:list/.test(name) ? x.read : 0), 0);
  const save = async (id: Id<'notes'>, body: string) => {
    vi.setSystemTime(Date.now() + MIN / 60);
    const before = { read: read(), sent };
    await user.mutation(api.notes.update, { id, body });
    await meter.settle();
    return { read: read() - before.read, sent: sent - before.sent };
  };
  const pin = async (id: Id<'notes'>) => {
    await user.mutation(api.notes.pin, { id, pinned: true });
    await meter.settle();
  };
  const shown = () => has.whole ?? notesListed(kind, cut, { recent: has.recent, older: has.older }).rows;
  const today = () => user.query(api.notes.list, { kind, limit: 200 });
  return { ids, save, pin, shown, today };
}

const HALVES = ['recent', 'older'] as const;
const LIMIT = { read: 8 * KB, sent: 2 * KB };

describe('a save with the notes list on screen', () => {
  test.each([
    { kind: 'note', count: 60 },
    { kind: 'note', count: 300 },
    { kind: 'journal', count: 60 },
    { kind: 'journal', count: 300 },
  ] as const)('rereads and resends a little, with $count of $kind', { timeout: 60_000 }, async ({ kind, count }) => {
    const list = await openList(kind, count, HALVES);
    const id = list.ids[list.ids.length - 1];
    const first = await list.save(id, words(221, 1));
    const later = [];
    for (let i = 0; i < 4; i++) later.push(await list.save(id, words(222 + i, 1)));
    if (process.env.USAGE_TABLE) console.log(kind, count, 'first save', first, 'later saves', later);
    for (const cost of later) {
      expect(cost.read).toBeGreaterThan(0);
      expect(cost.read).toBeLessThan(kind === 'note' ? LIMIT.read : 7 * LIMIT.read);
      expect(cost.sent).toBeLessThan(kind === 'note' ? LIMIT.sent : 4 * LIMIT.sent);
    }
    expect(list.shown()).toEqual(await list.today());
  });

  test('is as cheap for a pinned note, and for a new one from its first save', { timeout: 60_000 }, async () => {
    const list = await openList('note', 100, HALVES);
    const pinned = list.ids[40];
    await list.pin(pinned);
    await list.save(pinned, words(221, 1));
    const cost = await list.save(pinned, words(222, 1));
    expect(cost.read).toBeLessThan(2 * LIMIT.read);
    expect(cost.sent).toBeLessThan(LIMIT.sent);
    expect(list.shown()).toEqual(await list.today());
  });

  test(
    'cost the whole list again, every time, as one query: what this guards against',
    { timeout: 60_000 },
    async () => {
      const list = await openList('note', 300, ['whole']);
      const id = list.ids[299];
      await list.save(id, words(221, 1));
      const cost = await list.save(id, words(222, 1));
      if (process.env.USAGE_TABLE) console.log('one query', cost);
      expect(cost.read).toBeGreaterThan(50 * LIMIT.read);
      expect(cost.sent).toBeGreaterThan(20 * LIMIT.sent);
    },
  );
});
