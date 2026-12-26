import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import { afterEach, expect, test, vi } from 'vitest';
import type { NativeModule, Result, Storage, Store } from '../../mobile/app.contract.d.ts';
import { api } from '../../convex/_generated/api';
import schema from '../../convex/schema';

const modules = import.meta.glob('../../convex/**/*.ts');
const START = Date.parse('2026-12-01T15:00:00Z');
const TODAY = '2026-12-01';
const store = {} as Store;
const storage = {} as Storage;
const native = {} as NativeModule;
type Groups = Result<'notesList'>;
type Event = { type: string; data?: string };
type Send = { send(data: string): void; close(): void };
type Frame = {
  type: string;
  newVersion: number;
  modifications: { type: string; queryId: number; udfPath: string; args: { part?: string }[] }[];
};

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const wireTs = (n: number) => Buffer.from(new BigUint64Array([BigInt(n)]).buffer).toString('base64');

async function phone(opened: number) {
  vi.stubEnv('LIFT_VAULT_KEY', 'dGVzdC1vbmx5LXZhdWx0LWtleS0zMi1ieXRlcy1sbmc');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  vi.resetModules();
  const t = convexTest(schema, modules);
  const userId = await t.run((ctx) => ctx.db.insert('users', {}));
  const user = t.withIdentity({ subject: `${userId}|session` });

  const queries = new Map<number, { path: string; args: { part?: string }; last: string }>();
  let version = { querySet: 0, identity: 0, ts: wireTs(0) };
  let clock = 1;
  let rev = 0;
  let sent = 0;
  let held: ((path: string, args: { part?: string }) => boolean) | null = null;
  let inbox: Frame[] = [];
  let toPhone = (_event: Event): { rev: number } => ({ rev: 0 });
  const socket: Send = { send: (data) => void inbox.push(JSON.parse(data)), close: () => {} };
  vi.stubGlobal('fetch', (_url: string, init: { exactStream(event: Event, s?: Send): { rev: number } }) => {
    toPhone = (event) => init.exactStream(event, socket);
    return new Promise(() => {});
  });

  const { cx } = await import('../../mobile/data/core.ts');
  const { sources } = await import('../../mobile/data/notes.ts');
  const list = (kind = 'note') => sources.notesList([kind, '', false, TODAY, opened, rev], store, storage, native);

  const deliver = async () => {
    for (const frame of inbox.splice(0)) {
      if (frame.type !== 'ModifyQuerySet') continue;
      for (const m of frame.modifications)
        if (m.type === 'Add') queries.set(m.queryId, { path: m.udfPath, args: m.args[0], last: '' });
        else queries.delete(m.queryId);
      await transition({ querySet: frame.newVersion });
    }
  };
  const transition = async (end: Partial<typeof version> = {}, between?: (parts: string[]) => void) => {
    const modifications = [];
    for (const [queryId, q] of queries) {
      if (held?.(q.path, q.args)) continue;
      const value = await user.query(makeFunctionReference<'query'>(q.path), q.args);
      const text = JSON.stringify(value);
      if (text === q.last) continue;
      q.last = text;
      sent += text.length;
      modifications.push({ type: 'QueryUpdated', queryId, value, logLines: [], journal: null });
    }
    const startVersion = version;
    version = { ...version, ...end, ts: wireTs(++clock) };
    const whole = JSON.stringify({ type: 'Transition', startVersion, endVersion: version, modifications });
    if (!between) return void ({ rev } = toPhone({ type: 'message', data: whole }));
    const chunks = [0, 1, 2].map((i) => whole.slice((i * whole.length) / 3, ((i + 1) * whole.length) / 3));
    for (const [partNumber, chunk] of chunks.entries()) {
      const part = { type: 'TransitionChunk', chunk, partNumber, totalParts: 3, transitionId: String(clock) };
      ({ rev } = toPhone({ type: 'message', data: JSON.stringify(part) }));
      if (partNumber < 2) between(modifications.map((m) => String(queries.get(m.queryId)?.args.part)));
    }
  };
  const hold = (which: typeof held) => {
    held = which;
  };

  void cx.live();
  ({ rev } = toPhone({ type: 'open' }));
  await deliver();
  return { user, list, deliver, transition, hold, sent: () => sent, queries };
}
type Phone = Awaited<ReturnType<typeof phone>>;

const ids = (groups: Groups) => groups.flatMap((g) => g.rows.map((r) => r.id));
const settled = async (app: Phone, kind?: string) => {
  const first = app.list(kind);
  await app.deliver();
  return await first;
};
const today = async (app: Phone, kind: 'note' | 'journal' = 'note') =>
  (await app.user.query(api.notes.list, { kind, limit: 200 })).map((n) => String(n._id));
const now = (answer: Groups | Promise<Groups>) => {
  if (answer instanceof Promise) throw new Error('the list went back to waiting');
  return answer;
};

test('a save reaches the open list as one step and a few hundred bytes', async () => {
  const app = await phone(START + 120_000);
  for (let i = 0; i < 60; i++) {
    vi.setSystemTime(START + i * 1000);
    await app.user.mutation(api.notes.create, { title: `Note ${i}`, body: 'word '.repeat(40) });
  }
  vi.setSystemTime(START + 125_000);
  expect(ids(await settled(app))).toEqual(await today(app));
  const id = (await app.user.query(api.notes.list, { kind: 'note', limit: 200 }))[30]._id;
  const costs = [];
  for (let i = 0; i < 4; i++) {
    vi.setSystemTime(Date.now() + 700);
    const before = app.sent();
    await app.user.mutation(api.notes.update, { id, body: `later ${i}` });
    await app.transition();
    costs.push(app.sent() - before);
    expect(ids(now(app.list()))).toEqual(await today(app));
    expect(now(app.list())[0].rows[0].text).toBe(`later ${i}`);
  }
  expect(costs[0]).toBeGreaterThan(10_000);
  for (const cost of costs.slice(1)) expect(cost).toBeLessThan(1000);
});

test('halves first heard apart, with a save in between, are never shown with a note missing or twice', async () => {
  const app = await phone(START + 10_000);
  for (const title of ['One', 'Two', 'Three']) await app.user.mutation(api.notes.create, { title });
  vi.setSystemTime(START + 60_000);
  app.hold((_path, args) => args.part === 'older');
  const first = app.list();
  await app.deliver();
  const id = (await app.user.query(api.notes.list, {}))[1]._id;
  await app.user.mutation(api.notes.update, { id, body: 'moved across the split' });
  app.hold(null);
  await app.transition();
  expect(ids(await first)).toEqual(await today(app));
  expect(ids(now(app.list()))).toEqual(await today(app));
});

test('a save that moves a note between the halves comes in one transition, and nothing shows until all of it is in', async () => {
  const app = await phone(START + 60_000);
  for (const title of ['One', 'Two', 'Three']) await app.user.mutation(api.notes.create, { title });
  vi.setSystemTime(START + 120_000);
  const was = ids(await settled(app));
  const id = (await app.user.query(api.notes.list, {}))[1]._id;
  await app.user.mutation(api.notes.update, { id, body: 'moved across the split' });
  let looks = 0;
  await app.transition({}, (parts) => {
    looks++;
    expect(parts.sort()).toEqual(['older', 'recent']);
    expect(ids(now(app.list()))).toEqual(was);
  });
  expect(looks).toBe(2);
  expect(ids(now(app.list()))).toEqual(await today(app));
  expect(ids(now(app.list()))[0]).toBe(id);
});

test.each([
  { clock: 'right', error: 0 },
  { clock: 'a day ahead', error: 86_400_000 },
  { clock: 'years behind', error: -Date.parse('2020-01-01') },
])('while the split moves the list never waits, on a clock that is $clock', async ({ error }) => {
  const app = await phone(START + 10_000 + error);
  for (let i = 0; i < 5; i++) await app.user.mutation(api.notes.create, { title: `Note ${i}` });
  vi.setSystemTime(START + 60_000);
  await settled(app);
  const cuts = new Set<string>();
  for (let i = 0; i < 60; i++) {
    vi.setSystemTime(Date.now() + 700);
    const rows = await app.user.query(api.notes.list, { kind: 'note', limit: 200 });
    if (i % 3 === 0) await app.user.mutation(api.notes.update, { id: rows[i % rows.length]._id, body: `edit ${i}` });
    else await app.user.mutation(api.notes.create, { title: `New ${i}` });
    await app.transition();
    expect(ids(now(app.list()))).toEqual(await today(app));
    await app.deliver();
    expect(ids(now(app.list()))).toEqual(await today(app));
    for (const q of app.queries.values()) cuts.add(JSON.stringify(q.args));
  }
  expect(cuts.size).toBeGreaterThan(2);
  expect(app.queries.size).toBeLessThanOrEqual(4);
});

test('the journal keeps its days in order, and tonight’s entry is a small save', async () => {
  const app = await phone(START + 10_000);
  for (let i = 1; i <= 30; i++)
    await app.user.mutation(api.notes.writeJournal, { date: `2026-11-${String(i).padStart(2, '0')}`, win: `Day ${i}` });
  expect(ids(await settled(app, 'journal'))).toEqual(await today(app, 'journal'));
  const before = app.sent();
  await app.user.mutation(api.notes.writeJournal, { date: TODAY, win: 'Slept well' });
  await app.transition();
  expect(ids(now(app.list('journal')))).toEqual(await today(app, 'journal'));
  expect(app.sent() - before).toBeLessThan(5000);
});
