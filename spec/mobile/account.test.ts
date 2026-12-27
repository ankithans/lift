import { getFunctionName, type FunctionReference } from 'convex/server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { NativeModule, Storage, Store } from '../../mobile/app.contract.d.ts';
import { PAIR, SESSION, sources as account, WIDGETS_KEPT } from '../../mobile/data/account.ts';
import { sources as alerts } from '../../mobile/data/money-alerts.ts';
import { sources as music } from '../../mobile/data/music.ts';

type Answer = (args: Record<string, unknown>) => unknown;
const lift = vi.hoisted(() => ({
  auth: [] as (string | undefined)[],
  calls: new Map<string, Answer>(),
  opened: Promise.resolve(),
  asked: [] as string[],
}));

vi.mock('../../mobile/data/core.ts', async (load) => {
  const core = await load<typeof import('../../mobile/data/core.ts')>();
  const call = async (
    ref: FunctionReference<'action' | 'mutation'>,
    args: Record<string, unknown>,
    allowed = () => {},
  ) => {
    lift.asked.push(getFunctionName(ref));
    if (getFunctionName(ref) !== 'auth:signIn') await lift.opened;
    allowed();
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
vi.mock('../../mobile/data/workout.ts', () => ({
  forgetOutbox: async () => true,
  isAgreed: () => true,
  sendSetsAs: () => {},
  setsToForget: async () => 0,
}));
const widgets = vi.hoisted(() => ({ clear: async () => {}, close: vi.fn() }));
vi.mock('../../mobile/data/widgets.ts', () => ({
  forgetWidgets: () => widgets.clear(),
  openWidgets: () => {},
  closeWidgets: widgets.close,
}));

function phone() {
  const kept = new Map<string, string>();
  const store = {
    get: (name: string) => kept.get(name) ?? null,
    set: (name: string, value: string) => void kept.set(name, value),
    forget: (name: string) => void kept.delete(name),
    has: (name: string) => kept.has(name),
  } as Store;
  const readFile = async () => {
    throw Object.assign(new Error('no such file'), { code: 'ENOENT' });
  };
  return { kept, store, storage: { fs: { readFile } } as unknown as Storage };
}

beforeEach(() => {
  widgets.clear = async () => {};
  lift.auth = [];
  lift.calls.clear();
  lift.asked = [];
  lift.opened = Promise.resolve();
});

test('a renewal Lift answers after this phone signed out restores nothing', async () => {
  const { kept, store, storage } = phone();
  kept.set(SESSION, 'refresh-1');
  let answer: (v: unknown) => void = () => {};
  lift.calls.set('auth:signIn', () => new Promise((resolve) => (answer = resolve)));
  const resuming = account.accountResume([], store, storage);
  expect(await account.accountSignOut([true, 0], store, storage)).toEqual({
    ok: true,
    error: '',
    ended: true,
    sets: 0,
  });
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
  await account.accountSignOut([true, 0], store, storage);
  who = 'bob';
  expect((await browse()).map((i) => i.id)).toEqual(['bob-first', 'bob-p2']);
});

const EMPTY_NOTICE = { id: '', message: '', undo: false };
async function dayDone() {
  const { remember, sources: plan } = await import('../../mobile/data/plan.ts');
  const { store, storage } = phone();
  lift.calls.set('planner:updateBlock', () => null).set('planner:restoreDay', () => null);
  remember({ date: '2026-12-28', blocks: [], snapshot: {} } as unknown as Parameters<typeof remember>[0]);
  const done = async (title: string) => {
    await plan.planStatus(['2026-12-28', 'b1', 'done', title], store, storage, {} as NativeModule);
    return plan.planNotice([0], store, storage, {} as NativeModule);
  };
  expect(await done('Therapy')).toMatchObject({ message: 'Therapy done', undo: true });
  return { plan, done, notice: () => plan.planNotice([0], store, storage, {} as NativeModule) };
}

test('after signing out, the next person sees no notice of this one’s plan, and can undo none of it', async () => {
  const { store, storage } = phone();
  const { plan, done, notice } = await dayDone();
  const { id } = await notice();
  await account.accountSignOut([true, 0], store, storage);
  expect(notice()).toEqual(EMPTY_NOTICE);
  const restoreDay = vi.fn();
  lift.calls.set('planner:restoreDay', restoreDay);
  await plan.planUndo([id], store, storage, {} as NativeModule);
  expect(restoreDay).not.toHaveBeenCalled();
  expect(await done('Run')).toMatchObject({ message: 'Run done', undo: false });
});

test.each([
  ['Lift ended the session', 'refresh-1'],
  ['this phone lost its session', null],
])('when %s, the next person to sign in sees no notice of the last one’s plan', async (_, session) => {
  const { kept, store, storage } = phone();
  const { done, notice } = await dayDone();
  if (session) kept.set(SESSION, session);
  lift.calls.set('auth:signIn', () => ({ tokens: null }));
  widgets.close.mockClear();
  expect(await account.accountResume([], store, storage)).toMatchObject({ signedIn: false });
  expect(widgets.close).toHaveBeenCalled();

  kept.set(PAIR, 'secret');
  lift.calls.set('auth:signIn', () => ({ tokens: { token: 'jwt-2', refreshToken: 'refresh-2' } }));
  lift.calls.set('profile:ensure', () => null);
  expect(await account.accountPairFinish([], store, storage, {} as NativeModule)).toMatchObject({ signedIn: true });
  expect(notice()).toEqual(EMPTY_NOTICE);
  expect(await done('Run')).toMatchObject({ message: 'Run done', undo: false });
});

test('an Undo that fails after signing out does not bring the notice back', async () => {
  const { store, storage } = phone();
  const { plan, notice } = await dayDone();
  const { id } = await notice();
  let fail = () => {};
  lift.calls.set('planner:restoreDay', () => new Promise((_, reject) => (fail = () => reject(new Error('dropped')))));
  const undoing = plan.planUndo([id], store, storage, {} as NativeModule);
  await account.accountSignOut([true, 0], store, storage);
  fail();
  expect(await undoing).toMatchObject({ ok: false });
  expect(notice()).toEqual(EMPTY_NOTICE);
});

function library() {
  let who = 'ann';
  const held: (() => void)[] = [];
  lift.calls.set('music:browse', (args) => {
    const page = {
      items: [{ id: `${who}-${String(args.cursor ?? 'first')}`, title: who, subtitle: '', url: '', kind: 'track' }],
      next: args.cursor ? null : 'p2',
    };
    return held.length ? new Promise((resolve) => held.push(() => resolve(page))) : page;
  });
  return {
    as: (name: string) => (who = name),
    hold: () => held.push(() => {}),
    release: () => held.splice(0).forEach((go) => go()),
  };
}

test('after a session Lift ended, the next person’s music library is theirs, page after page', async () => {
  const { kept, store, storage } = phone();
  const music$ = library();
  const browse = async () => (await music.musicBrowse(['spotify', 'liked', 'gone', 2, 0], store, storage)).items;
  expect((await browse()).map((i) => i.id)).toEqual(['ann-first', 'ann-p2']);
  kept.set(SESSION, 'refresh-1');
  lift.calls.set('auth:signIn', () => ({ tokens: null }));
  expect((await account.accountResume([], store, storage)).signedIn).toBe(false);
  music$.as('bob');
  expect((await browse()).map((i) => i.id)).toEqual(['bob-first', 'bob-p2']);
});

test('a page Lift answers after sign-out is not kept for the next person', async () => {
  const { store, storage } = phone();
  const music$ = library();
  const browse = async () => (await music.musicBrowse(['spotify', 'liked', '', 2, 0], store, storage)).items;
  await browse();
  music$.hold();
  const late = music.musicBrowse(['spotify', 'liked', 'mix', 2, 0], store, storage);
  await account.accountSignOut([true, 0], store, storage);
  music$.release();
  await late;
  music$.as('bob');
  expect((await music.musicBrowse(['spotify', 'liked', 'mix', 2, 0], store, storage)).items.map((i) => i.id)).toEqual([
    'bob-first',
    'bob-p2',
  ]);
});

test('signing out while the paired session sets up its profile leaves the phone signed out', async () => {
  const { kept, store, storage } = phone();
  kept.set(PAIR, 'secret');
  let ensured: (v: unknown) => void = () => {};
  lift.calls.set('auth:signIn', () => ({ tokens: { token: 'jwt', refreshToken: 'refresh' } }));
  lift.calls.set('profile:ensure', () => new Promise((resolve) => (ensured = resolve)));
  const pairing = account.accountPairFinish([], store, storage);
  await vi.waitFor(() => expect(kept.get(SESSION)).toBe('refresh'));
  expect(await account.accountSignOut([true, 0], store, storage)).toEqual({
    ok: true,
    error: '',
    ended: true,
    sets: 0,
  });
  ensured(null);
  expect(await pairing).toEqual({ signedIn: false, error: '' });
});

test('sign-out answers only once the widgets are cleared on disk, and says so when they are not', async () => {
  const { kept, store, storage } = phone();
  kept.set(SESSION, 'refresh-1');
  let land: () => void = () => {};
  widgets.clear = () => new Promise<void>((resolve) => (land = resolve));
  let answered = false;
  const out = Promise.resolve(account.accountSignOut([true, 0], store, storage)).then((r) => ((answered = true), r));
  await vi.waitFor(() => expect(kept.has(SESSION)).toBe(false));
  expect(answered).toBe(false);
  land();
  expect(await out).toEqual({ ok: true, error: '', ended: true, sets: 0 });

  kept.set(SESSION, 'refresh-2');
  widgets.clear = async () => {
    throw new Error('disk full');
  };
  expect(await account.accountSignOut([true, 0], store, storage)).toEqual({
    ok: false,
    error: WIDGETS_KEPT,
    ended: true,
    sets: 0,
  });
  expect(kept.has(SESSION)).toBe(false);
});

test('a sign-out Lift refuses ends nothing here', async () => {
  const { kept, store, storage } = phone();
  kept.set(SESSION, 'refresh-1');
  lift.calls.set('auth:signOut', () => {
    throw new Error('offline');
  });
  expect(await account.accountSignOut([false, 0], store, storage)).toMatchObject({ ok: false, ended: false });
  expect(kept.get(SESSION)).toBe('refresh-1');
});

test('a delayed permission reply cannot opt the next session in, and sign-out invalidates a running scan', async () => {
  const { store, storage } = phone();
  let answer: (reply: Record<string, unknown>) => void = () => {};
  let hold = true;
  const granted = { granted: true, blocked: false };
  const native: NativeModule = {
    available: true,
    call: () => ({}),
    watch: vi.fn(),
    later: async ({ op }) =>
      hold || op === 'scan' ? new Promise<Record<string, unknown>>((resolve) => (answer = resolve)) : granted,
  };
  const allow = () => alerts.moneySmsAsk(['ann'], store, storage, native);
  const status = () => alerts.moneySmsState(['ann'], store, storage, native);
  const delayed = allow();
  await account.accountSignOut([true, 0], store, storage);
  hold = false;
  answer(granted);
  expect((await delayed).granted).toBe(false);
  expect((await status()).granted).toBe(false);
  expect((await allow()).granted).toBe(true);
  const capture = vi.fn();
  lift.calls.set('money:captureAlerts', capture);
  const scan = alerts.moneySmsScan([0, 'ann'], store, storage, native);
  await account.accountSignOut([true, 0], store, storage);
  expect((await status()).granted).toBe(false);
  expect((await allow()).granted).toBe(true);
  answer({ messages: [], scannedTo: 42 });
  expect(await scan).toMatchObject({ ok: false });
  expect(capture).not.toHaveBeenCalled();
});

function bankPhone() {
  const { kept, store, storage } = phone();
  const as = (user: string) => ({ token: `h.${btoa(JSON.stringify({ sub: `${user}|s` }))}.s`, refreshToken: 'r' });
  const signIn = (user: string) => {
    kept.set(PAIR, 'secret');
    lift.calls.set('auth:signIn', () => ({ tokens: as(user) })).set('profile:ensure', () => null);
    return account.accountPairFinish([], store, storage, {} as NativeModule);
  };
  const replies = new Map<string, (v: Record<string, unknown>) => void>();
  const native: NativeModule = {
    available: true,
    call: () => ({}),
    watch: vi.fn(),
    later: ({ op }) =>
      op === 'status'
        ? Promise.resolve({ granted: true, blocked: false })
        : new Promise<Record<string, unknown>>((resolve) => void replies.set(String(op), resolve)),
  };
  const capture = vi.fn(() => ({ added: 0, pending: 0, skipped: 0 }));
  lift.calls.set('money:captureAlerts', capture);
  return {
    signIn,
    capture,
    ask: () => alerts.moneySmsAsk(['ann'], store, storage, native),
    scan: () => alerts.moneySmsScan([0, 'ann'], store, storage, native),
    allowed: async (user: string) => (await alerts.moneySmsState([user], store, storage, native)).granted,
    allow: () => replies.get('ask')?.({ granted: true, blocked: false }),
    read: () => replies.get('scan')?.({ messages: [], scannedTo: 42 }),
    lose: () => {
      kept.delete(SESSION);
      return account.accountResume([], store, storage);
    },
  };
}
async function annAllowsBankAlerts() {
  const bank = bankPhone();
  await bank.signIn('ann');
  const asking = bank.ask();
  bank.allow();
  await asking;
  return bank;
}

test('someone who signs in again keeps their bank alert approval', async () => {
  const bank = await annAllowsBankAlerts();
  await bank.signIn('ann');
  expect(await bank.allowed('ann')).toBe(true);
  const scan = bank.scan();
  bank.read();
  expect(await scan).toMatchObject({ ok: true });
  expect(bank.capture).toHaveBeenCalledOnce();
});

test.each(['before the session was lost', 'before the next person signed in', 'after they signed in'])(
  'bank messages of a lost session, read %s, are not saved as the next person’s',
  async (when) => {
    const bank = await annAllowsBankAlerts();
    let open = () => {};
    lift.opened = new Promise((resolve) => (open = resolve));
    const scan = bank.scan();
    if (when.startsWith('before the session')) {
      bank.read();
      await vi.waitFor(() => expect(lift.asked).toContain('money:captureAlerts'));
    }
    await bank.lose();
    if (when.startsWith('before the next')) bank.read();
    const signingIn = bank.signIn('bob');
    await vi.waitFor(async () => expect(await bank.allowed('ann')).toBe(false));
    open();
    await signingIn;
    if (when.startsWith('after')) bank.read();
    expect(await scan).toMatchObject({ ok: false });
    expect(bank.capture).not.toHaveBeenCalled();
  },
);

test.each([true, false])(
  'a permission reply after someone else signed in allows nothing (loss seen: %s)',
  async (seen) => {
    const bank = bankPhone();
    await bank.signIn('ann');
    const asking = bank.ask();
    if (seen) await bank.lose();
    await bank.signIn('bob');
    bank.allow();
    expect((await asking).granted).toBe(false);
    expect(await bank.allowed('ann')).toBe(false);
  },
);

test('an expired session clears this phone’s bank alert approval', async () => {
  const { store, storage } = phone();
  store.set(SESSION, 'refresh');
  const native: NativeModule = {
    available: true,
    call: () => ({}),
    watch: vi.fn(),
    later: async () => ({ granted: true, blocked: false }),
  };
  await alerts.moneySmsAsk(['ann'], store, storage, native);
  lift.calls.set('auth:signIn', () => ({ tokens: null }));
  expect(await account.accountResume([], store, storage)).toMatchObject({ signedIn: false });
  expect(await alerts.moneySmsState(['ann'], store, storage, native)).toMatchObject({ granted: false });
});
