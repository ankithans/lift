import { beforeEach, expect, test, vi } from 'vitest';
import type { NativeModule, Storage, Store } from '../../mobile/app.contract.d.ts';

const CLOUD = 'wss://cloud.example';
const HOME = 'ws://home.example:8443';
const sent = vi.hoisted(() => [] as string[]);

vi.mock('../../mobile/node_modules/@exact/convex/index.ts', () => ({
  ConvexFailure: class extends Error {},
  convex: (address: string) => ({
    live: () => void sent.push(address),
    query: () => void sent.push(address),
    mutation: async () => void sent.push(address),
    action: async () => void sent.push(address),
    setAuth: () => {},
  }),
}));

function phone(saved?: string) {
  const kept = new Map<string, string>(saved ? [['lift.server', saved]] : []);
  const store = {
    get: (name: string) => kept.get(name) ?? null,
    set: (name: string, value: string) => void kept.set(name, value),
    forget: (name: string) => void kept.delete(name),
    has: (name: string) => kept.has(name),
  } as Store;
  return { kept, store };
}
async function launch(home: string | undefined, store: Store) {
  vi.resetModules();
  vi.stubEnv('LIFT_CONVEX', CLOUD);
  vi.stubEnv('LIFT_HOME', home);
  const app = await import('../../mobile/app.ts');
  const ask = (source: 'live' | 'settingsServer' | 'settingsServerPick', args: unknown[] = []) =>
    app.answer(source, args as never, store, {} as Storage, {} as NativeModule);
  return { grants: app.grants, ask };
}
beforeEach(() => void sent.splice(0));

test('a public build knows one server, and nothing on the phone can change it', async () => {
  const { store, kept } = phone('home');
  const app = await launch(undefined, store);
  await app.ask('live');
  expect(sent).toEqual([CLOUD]);
  expect(app.grants.split('\n').filter((g: string) => g.startsWith('net.websocket '))).toEqual([
    `net.websocket ${CLOUD}`,
    'net.websocket ws://127.0.0.1:3210',
  ]);
  expect(await app.ask('settingsServer')).toEqual({ choice: false, now: 'cloud', next: 'cloud' });
  expect(await app.ask('settingsServerPick', ['cloud'])).toMatchObject({ ok: false });
  expect(kept.get('lift.server')).toBe('home');
});

test('a build with a home server starts there, before anything is sent to the cloud', async () => {
  const app = await launch(HOME, phone().store);
  await app.ask('live');
  expect(sent).toEqual([HOME]);
  expect(app.grants).toContain(`net.websocket ${HOME}`);
  expect(app.grants).toContain(`net.websocket ${CLOUD}`);
});

test('picking the cloud counts from the next launch, and one launch writes to one server', async () => {
  const p = phone();
  const app = await launch(HOME, p.store);
  await app.ask('live');
  expect(await app.ask('settingsServerPick', ['cloud'])).toMatchObject({ ok: true });
  expect(await app.ask('settingsServer')).toEqual({ choice: true, now: 'home', next: 'cloud' });
  await app.ask('live');
  expect(sent).toEqual([HOME, HOME]);
  const next = await launch(HOME, p.store);
  await next.ask('live');
  expect(sent).toEqual([HOME, HOME, CLOUD]);
});

test('if the phone cannot read the choice, nothing is sent anywhere until it can', async () => {
  const { store } = phone();
  const app = await launch(HOME, {
    ...store,
    get: () => {
      throw new Error('the Keystore is busy');
    },
  } as Store);
  expect(() => app.ask('live')).toThrow('the Keystore is busy');
  expect(sent).toEqual([]);
});
