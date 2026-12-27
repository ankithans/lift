import { getFunctionName, type FunctionReference } from 'convex/server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { NativeModule, Storage, Store } from '../../mobile/app.contract.d.ts';

const lift = vi.hoisted(() => ({
  live: new Map<string, unknown>(),
  offline: false,
  write: async (): Promise<unknown> => null,
}));

vi.mock('../../mobile/node_modules/@exact/convex/index.ts', () => {
  class ConvexFailure extends Error {}
  type Ask = [
    rev: number,
    ref: FunctionReference<'query'>,
    args: Record<string, unknown>,
    shape?: (v: unknown) => unknown,
  ];
  return {
    ConvexFailure,
    convex: () => ({
      setAuth: () => {},
      mutation: () => lift.write(),
      action: () => lift.write(),
      query: (...[, ref, args, shape = (v) => v]: Ask): unknown => {
        const asked = [getFunctionName(ref), args.part].filter(Boolean).join(' ');
        if (lift.live.has(asked)) return shape(lift.live.get(asked));
        if (lift.offline) throw new ConvexFailure('Not connected to Convex');
        return new Promise(() => {});
      },
    }),
  };
});

const files = new Map<string, Uint8Array>();
const fs = {
  readFile: async (path: string) =>
    files.get(path)?.slice().buffer ?? Promise.reject(Object.assign(new Error('no such file'), { code: 'ENOENT' })),
  atomicWriteFile: async (path: string, data: Uint8Array) => void files.set(path, data),
};
const storage = { fs } as unknown as Storage;
const store = { get: () => 'r1|s1', set: () => {}, forget: () => {}, has: () => true } as unknown as Store;
const native = {} as NativeModule;

beforeEach(() => {
  vi.resetModules();
  lift.live.clear();
  lift.offline = false;
  lift.write = async () => null;
  files.clear();
});

async function phone() {
  const { api, act, holdSession, mutate, read, readPair } = await import('../../mobile/data/core.ts');
  const { sources } = await import('../../mobile/data/account.ts');
  const show = (ref: FunctionReference<'query'>, args: Record<string, unknown> = {}): unknown =>
    read(1, ref, args, (v: unknown) => v);
  return { api, act, holdSession, mutate, readPair, sources, show };
}
type App = Awaited<ReturnType<typeof phone>>;

const SCREENS: [string, (app: App) => unknown][] = [
  ['Notes', ({ api, show }) => show(api.notes.list, { kind: 'note', limit: 100 })],
  ['the Library', ({ api, show }) => show(api.library.search, { limit: 400 })],
  ['Money', ({ api, show }) => show(api.money.overview, { month: '2026-12', today: '2026-12-03' })],
];
const QUERY = ['notes:list', 'library:search', 'money:overview'];

test.each(SCREENS.map(([screen, look], i) => ({ screen, look, name: QUERY[i] })))(
  'going back to $screen shows what it last showed, until Lift answers',
  async ({ look, name }) => {
    const app = await phone();
    expect(look(app)).toBeInstanceOf(Promise);
    lift.live.set(name, ['before']);
    expect(look(app)).toEqual(['before']);
    lift.live.clear();
    expect(look(app)).toEqual(['before']);
    lift.live.set(name, ['now']);
    expect(look(app)).toEqual(['now']);
  },
);

test('none of it reaches the phone’s disk', async () => {
  const app = await phone();
  lift.live.set('habits:list', ['everyday']);
  app.show(app.api.habits.list);
  for (const name of QUERY) lift.live.set(name, ['private']);
  for (const [, look] of SCREENS) look(app);
  expect(await app.sources.accountKeep([], store, storage, native)).toEqual({ saved: true });
  const text = new TextDecoder().decode(files.get('app:/data/answers.json'));
  expect(text).toContain('everyday');
  expect(text).not.toContain('private');
});

test('signing out leaves none of it for the next person', async () => {
  const app = await phone();
  for (const name of QUERY) lift.live.set(name, ['private']);
  for (const [, look] of SCREENS) look(app);
  lift.live.clear();
  for (const [, look] of SCREENS) expect(look(app)).toEqual(['private']);
  expect(await app.sources.accountSignOut([true, 0], store, storage, native)).toMatchObject({ ended: true });
  for (const [, look] of SCREENS) expect(look(app)).toBeInstanceOf(Promise);
});

test('the trash is never remembered: a note put back elsewhere could be deleted for good from it', async () => {
  const app = await phone();
  const trash = () => app.show(app.api.notes.list, { deleted: true, limit: 100 });
  lift.live.set('notes:list', ['deleted']);
  expect(trash()).toEqual(['deleted']);
  lift.live.clear();
  expect(trash()).toBeInstanceOf(Promise);
});

test('answers a form saves back are never remembered', async () => {
  const app = await phone();
  const { api, show } = app;
  const forms = [
    () => show(api.notes.forDay, { date: '2026-12-03' }),
    () => show(api.notes.get, { id: 'n1' }),
    () => show(api.nutrition.day, { date: '2026-12-03' }),
    () => show(api.money.budgets, { month: '2026-12', today: '2026-12-03' }),
    () => show(api.money.get, { id: 't1' }),
    () => show(api.medical.list, { limit: 100 }),
    () => show(api.partners.overview),
  ];
  for (const name of ['notes:forDay', 'notes:get', 'nutrition:day', 'money:budgets', 'money:get', 'medical:list'])
    lift.live.set(name, ['before']);
  lift.live.set('partners:overview', ['before']);
  for (const look of forms) expect(look()).toEqual(['before']);
  lift.live.clear();
  for (const look of forms) expect(look()).toBeInstanceOf(Promise);
});

test('with no connection a screen says so, as before, and does not pass old answers off as today’s', async () => {
  const app = await phone();
  lift.live.set('money:overview', ['before']);
  const money = () => app.show(app.api.money.overview, { month: '2026-12', today: '2026-12-03' });
  expect(money()).toEqual(['before']);
  lift.live.clear();
  lift.offline = true;
  expect(money).toThrow('Can’t reach Lift');
});

test('what a person’s own change made old is not shown, while it is sent or after', async () => {
  const app = await phone();
  const notes = () => app.show(app.api.notes.list, { kind: 'note', limit: 100 });
  const money = () => app.show(app.api.money.categories);
  const seen = () => [notes, money].map((look) => !(look() instanceof Promise));
  const look = () => {
    lift.live.set('notes:list', ['a']).set('money:categories', ['b']);
    notes();
    money();
    lift.live.clear();
  };
  look();
  let land = () => {};
  lift.write = () => new Promise((resolve) => (land = () => resolve(null)));
  const id = 'n1' as never;
  const sending = app.mutate(app.api.notes.remove, { id });
  await vi.waitFor(() => expect(seen()).toEqual([false, true]));
  look();
  land();
  await sending;
  expect(seen()).toEqual([false, true]);
  lift.write = async () => null;
  look();
  await app.mutate(app.api.planner.checkIn, { date: '2026-12-03', energy: 3 });
  expect(seen()).toEqual([false, true]);
  look();
  lift.write = async () => Promise.reject(new Error('refused'));
  await expect(app.act(app.api.money.importStatement, {} as never)).rejects.toThrow();
  expect(seen()).toEqual([true, false]);
  lift.write = async () => null;
  look();
  await app.mutate(app.api.activity.undo, {} as never);
  expect(seen()).toEqual([false, false]);
});

test('a logged workout drops the Library’s dates of when each exercise was last done', async () => {
  const app = await phone();
  const library = () => app.show(app.api.library.search, { limit: 400 });
  lift.live.set('library:search', ['before']);
  library();
  lift.live.clear();
  expect(library()).toEqual(['before']);
  await app.mutate(app.api.workouts.finish, {} as never);
  expect(library()).toBeInstanceOf(Promise);
});

test('the two halves of Notes always come from one moment', async () => {
  const app = await phone();
  const half = (part: 'recent' | 'older') =>
    ({ ref: app.api.notes.listPart, args: { kind: 'note', part, cut: 1 } }) as const;
  const list = () => app.readPair(1, half('recent'), half('older'), (a, b) => [a, b] as unknown);
  lift.live.set('notes:listPart recent', 'r1').set('notes:listPart older', 'o1');
  expect(list()).toEqual(['r1', 'o1']);
  lift.live.clear();
  expect(list()).toEqual(['r1', 'o1']);
  lift.live.set('notes:listPart recent', 'r2');
  expect(list()).toEqual(['r1', 'o1']);
  lift.live.set('notes:listPart older', 'o2');
  expect(list()).toEqual(['r2', 'o2']);
});

test('Notes waits while the session opens again, and says when Lift can’t be reached', async () => {
  const app = await phone();
  const half = (part: 'recent' | 'older') =>
    ({ ref: app.api.notes.listPart, args: { kind: 'note', part, cut: 1 } }) as const;
  const list = () => app.readPair(1, half('recent'), half('older'), (a, b) => [a, b] as unknown);
  lift.live.set('notes:listPart recent', 'r1').set('notes:listPart older', 'o1');
  expect(list()).toEqual(['r1', 'o1']);
  lift.live.clear();
  app.holdSession();
  lift.offline = true;
  await expect(list()).rejects.toThrow('Can’t reach Lift');
});

test('typed searches are not remembered, and only the 24 newest answers are', async () => {
  const app = await phone();
  lift.live.set('library:search', ['x']).set('money:categories', ['y']);
  const search = () => app.show(app.api.library.search, { query: 'curl', limit: 400 });
  const day = (i: number) => app.show(app.api.money.categories, { month: `m${i}` });
  search();
  for (let i = 0; i < 40; i++) day(i);
  lift.live.clear();
  expect(search()).toBeInstanceOf(Promise);
  const shown = Array.from({ length: 40 }, (_, i) => i).filter((i) => !(day(i) instanceof Promise));
  expect(shown).toEqual(Array.from({ length: 24 }, (_, i) => i + 16));
});
