import { getFunctionName, type FunctionReference } from 'convex/server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Storage, Store } from '../../mobile/app.contract.d.ts';
import { PAIR, SESSION, sources as account } from '../../mobile/data/account.ts';
import { sources as music } from '../../mobile/data/music.ts';

type Answer = (args: Record<string, unknown>) => unknown;
const lift = vi.hoisted(() => ({
  auth: [] as (string | undefined)[],
  calls: new Map<string, Answer>(),
}));

vi.mock('../../mobile/data/core.ts', async (load) => {
  const core = await load<typeof import('../../mobile/data/core.ts')>();
  const call = async (ref: FunctionReference<'action' | 'mutation'>, args: Record<string, unknown>) => {
    const answer = lift.calls.get(getFunctionName(ref));
    if (!answer) throw new core.LiftError('refused', `no fixture for ${getFunctionName(ref)}`);
    return answer(args);
  };
  return {
    ...core,
    cx: { setAuth: (token: string | undefined) => lift.auth.push(token) },
    act: call,
    mutate: call,
  };
});
vi.mock('../../mobile/data/workout.ts', () => ({ forgetOutbox: async () => {} }));
vi.mock('../../mobile/data/widgets.ts', () => ({ forgetWidgets: () => {} }));

function phone() {
  const kept = new Map<string, string>();
  const store = {
    get: (name: string) => kept.get(name) ?? null,
    set: (name: string, value: string) => void kept.set(name, value),
    forget: (name: string) => void kept.delete(name),
    has: (name: string) => kept.has(name),
  } as Store;
  return { kept, store, storage: {} as Storage };
}

beforeEach(() => {
  lift.auth = [];
  lift.calls.clear();
});

test('a renewal Lift answers after this phone signed out restores nothing', async () => {
  const { kept, store, storage } = phone();
  kept.set(SESSION, 'refresh-1');
  let answer: (v: unknown) => void = () => {};
  lift.calls.set('auth:signIn', () => new Promise((resolve) => (answer = resolve)));
  const resuming = account.accountResume([], store, storage);
  expect(await account.accountSignOut([true], store, storage)).toEqual({ ok: true, error: '' });
  answer({ tokens: { token: 'jwt-2', refreshToken: 'refresh-2' } });
  expect(await resuming).toEqual({ signedIn: false, error: '' });
  expect(kept.has(SESSION)).toBe(false);
  expect(lift.auth).toEqual([undefined]);
});

test('a session opened by pairing stays open when setting up the profile fails', async () => {
  const { kept, store, storage } = phone();
  kept.set(PAIR, 'secret');
  lift.calls.set('auth:signIn', () => ({ tokens: { token: 'jwt', refreshToken: 'refresh' } }));
  lift.calls.set('profile:ensure', () => {
    throw new Error('Lift had a problem');
  });
  expect(await account.accountPairFinish([], store, storage)).toEqual({ signedIn: true, error: '' });
  expect(kept.get(SESSION)).toBe('refresh');
  expect(lift.auth).toEqual(['jwt']);
});

test('after signing out, the next person’s music library is theirs, page after page', async () => {
  const { store, storage } = phone();
  let who = 'ann';
  lift.calls.set('music:browse', (args) => ({
    items: [{ id: `${who}-${String(args.cursor ?? 'first')}`, title: who, subtitle: '', url: '', kind: 'track' }],
    next: args.cursor ? null : 'p2',
  }));
  const browse = async () => (await music.musicBrowse(['spotify', 'liked', '', 2, 0], store, storage)).items;
  expect((await browse()).map((i) => i.id)).toEqual(['ann-first', 'ann-p2']);
  await account.accountSignOut([true], store, storage);
  who = 'bob';
  expect((await browse()).map((i) => i.id)).toEqual(['bob-first', 'bob-p2']);
});

test('signing out while the paired session sets up its profile leaves the phone signed out', async () => {
  const { kept, store, storage } = phone();
  kept.set(PAIR, 'secret');
  let ensured: (v: unknown) => void = () => {};
  lift.calls.set('auth:signIn', () => ({ tokens: { token: 'jwt', refreshToken: 'refresh' } }));
  lift.calls.set('profile:ensure', () => new Promise((resolve) => (ensured = resolve)));
  const pairing = account.accountPairFinish([], store, storage);
  await vi.waitFor(() => expect(kept.get(SESSION)).toBe('refresh'));
  expect(await account.accountSignOut([true], store, storage)).toEqual({ ok: true, error: '' });
  ensured(null);
  expect(await pairing).toEqual({ signedIn: false, error: '' });
});
