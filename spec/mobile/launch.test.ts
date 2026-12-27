import { getFunctionName, type FunctionReference } from 'convex/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { NativeModule, Storage, Store } from '../../mobile/app.contract.d.ts';

const lift = vi.hoisted(() => ({
  live: new Map<string, unknown>(),
  offline: false,
  asked: [] as string[],
  renew: async (): Promise<unknown> => ({ tokens: null }),
  log: async (_args: unknown): Promise<unknown> => null,
  leave: async (): Promise<unknown> => null,
  token: undefined as string | undefined,
}));

vi.mock('../../mobile/node_modules/@exact/convex/index.ts', () => {
  class ConvexFailure extends Error {}
  const run = async (ref: FunctionReference<'mutation' | 'action'>, args: unknown) => {
    const name = getFunctionName(ref);
    lift.asked.push(name);
    if (name === 'auth:signIn') return lift.renew();
    if (name === 'auth:signOut') return lift.leave();
    return name === 'workouts:updateSet' ? lift.log(args) : null;
  };
  return {
    ConvexFailure,
    convex: () => ({
      setAuth: (token: string | undefined) => void (lift.token = token),
      mutation: run,
      action: run,
      query: (
        _rev: number,
        ref: FunctionReference<'query'>,
        _args: unknown,
        shape: (v: unknown) => unknown = (v) => v,
      ): unknown => {
        const name = getFunctionName(ref);
        lift.asked.push(name);
        if (lift.live.has(name)) return shape(lift.live.get(name));
        if (lift.offline) throw new ConvexFailure('Not connected to Convex');
        return new Promise(() => {});
      },
    }),
  };
});

const me = { userId: 'u1', name: 'Nia Cole', profile: { timezone: 'Asia/Kolkata', unit: 'kg', onboardedAt: 1 } };
const week = (name: string) => [{ name, days: [] }];

function phone() {
  const kept = new Map<string, string>([['lift.session', 'r1|s1']]);
  const files = new Map<string, ArrayBuffer>();
  const store = {
    get: (name: string) => kept.get(name) ?? null,
    set: (name: string, value: string) => void kept.set(name, value),
    forget: (name: string) => void kept.delete(name),
    has: (name: string) => kept.has(name),
  } as Store;
  const fs = {
    readFile: async (path: string) => {
      const file = files.get(path);
      if (!file) throw Object.assign(new Error('no such file'), { code: 'ENOENT' });
      return file;
    },
    atomicWriteFile: async (path: string, data: Uint8Array) => void files.set(path, new Uint8Array(data).buffer),
  };
  return { kept, files, store, storage: { fs } as unknown as Storage };
}
type Phone = ReturnType<typeof phone>;
const native = {} as NativeModule;

async function launch({ store, storage }: Phone) {
  vi.resetModules();
  const { sources } = await import('../../mobile/data/account.ts');
  const core = await import('../../mobile/data/core.ts');
  const stored = await sources.accountStored([0, 0], store, storage, native);
  const saved = await sources.accountSaved([0], store, storage, native);
  return {
    stored,
    saved,
    core,
    sources,
    me: () => sources.account([1, 490000], store, storage, native),
    habits: () => core.read(1, core.api.habits.list, {}, (list) => list),
    renew: () => sources.accountResume([], store, storage, native),
    keep: () => sources.accountKeep([], store, storage, native),
  };
}

async function used(p: Phone) {
  lift.renew = async () => ({ tokens: { token: 'jwt', refreshToken: 'r2|s1' } });
  lift.live
    .set('profile:me', me)
    .set('habits:list', week('Read'))
    .set('notes:list', { page: ['private'] });
  const app = await launch(p);
  await app.renew();
  await app.me();
  await app.habits();
  await app.core.read(1, app.core.api.notes.list, {}, (n) => n);
  expect(await app.keep()).toEqual({ saved: true });
  lift.live.clear();
  lift.asked = [];
}

beforeEach(() => {
  lift.live.clear();
  lift.offline = false;
  lift.asked = [];
  lift.leave = async () => null;
});
afterEach(() => vi.useRealTimers());

test('a launch shows who is signed in and their day before Lift is asked anything', async () => {
  const p = phone();
  await used(p);
  const app = await launch(p);
  expect(app.stored).toEqual({ has: true });
  expect(app.saved).toEqual({ loaded: true });
  expect(app.me()).toMatchObject({ signedIn: true, firstName: 'Nia', onboarded: true });
  expect(app.habits()).toEqual(week('Read'));
  expect(lift.asked).toEqual([]);
});

test('with no network it stays open on the kept answers, and Lift’s own answer replaces them', async () => {
  const p = phone();
  await used(p);
  const app = await launch(p);
  await app.renew();
  lift.offline = true;
  expect(app.habits()).toEqual(week('Read'));
  lift.live.set('habits:list', week('Walk'));
  expect(app.habits()).toEqual(week('Walk'));
  lift.live.clear();
  expect(app.habits()).toEqual(week('Walk'));
});

test('a write made while the session is being renewed goes out once it opens, and is refused when it can’t', async () => {
  const p = phone();
  await used(p);
  const app = await launch(p);
  const tick = () => app.core.mutate(app.core.api.profile.ensure, {});
  lift.offline = true;
  await expect(tick()).rejects.toMatchObject({ code: 'offline' });
  lift.offline = false;
  lift.asked = [];
  let answer: (v: unknown) => void = () => {};
  lift.renew = () => new Promise((resolve) => (answer = resolve));
  const renewing = app.renew();
  const write = tick();
  await Promise.resolve();
  expect(lift.asked).toEqual(['auth:signIn']);
  answer({ tokens: { token: 'jwt', refreshToken: 'r3|s1' } });
  await Promise.all([renewing, write]);
  expect(lift.asked).toEqual(['auth:signIn', 'profile:ensure']);

  const again = await launch(p);
  lift.renew = async () => {
    throw new Error('dropped');
  };
  const failing = again.renew();
  await expect(again.core.mutate(again.core.api.profile.ensure, {})).rejects.toMatchObject({ code: 'offline' });
  expect(await failing).toMatchObject({ signedIn: true });
});

test('notes never reach the file', async () => {
  const p = phone();
  await used(p);
  const text = new TextDecoder().decode(p.files.get('app:/data/answers.json'));
  expect(text).toContain('habits:list');
  expect(text).not.toContain('private');
});

test('signing out empties the file, and another person’s session never opens it', async () => {
  const p = phone();
  await used(p);
  const file = () => new TextDecoder().decode(p.files.get('app:/data/answers.json'));
  expect(file()).toContain('Nia');
  p.kept.set('lift.session', 'r9|s2');
  expect((await launch(p)).saved).toEqual({ loaded: false });
  p.kept.set('lift.session', 'r2|s1');
  const app = await launch(p);
  await app.sources.accountSignOut([true, 2], p.store, p.storage, native);
  expect(file()).not.toContain('Nia');
});

test('a kept answer this version can’t read is dropped, not shown broken', async () => {
  const p = phone();
  await used(p);
  const app = await launch(p);
  await app.renew();
  lift.offline = true;
  const broken = () =>
    app.core.read(1, app.core.api.habits.list, {}, () => {
      throw new TypeError('shape changed');
    });
  expect(broken).toThrow('Can’t reach Lift');
});

test('a screen with nothing kept says the phone is offline, in Lift’s words', async () => {
  const p = phone();
  lift.offline = true;
  const app = await launch(p);
  expect(app.saved).toEqual({ loaded: false });
  await expect(app.habits()).rejects.toMatchObject({
    code: 'offline',
    message: 'Can’t reach Lift. Check your connection and try again.',
  });
});

test('reconnecting long after the last renewal keeps the day up while the session opens again', async () => {
  const p = phone();
  await used(p);
  const app = await launch(p);
  await app.renew();
  app.sources.accountStored([0, 1], p.store, p.storage, native);
  lift.live.set('profile:me', null);
  lift.asked = [];
  expect(app.me()).toMatchObject({ signedIn: true, firstName: 'Nia' });
  expect(lift.asked).toEqual([]);
});

test('in a browser, signing out leaves nothing in memory for the next person', async () => {
  vi.stubGlobal('exactHost', () => 'web');
  try {
    const p = phone();
    lift.renew = async () => ({ tokens: { token: 'jwt', refreshToken: 'r2|s1' } });
    lift.live.set('habits:list', week('Read'));
    const app = await launch(p);
    expect(app.habits()).toEqual(week('Read'));
    lift.live.clear();
    expect(app.habits()).toEqual(week('Read'));
    await app.sources.accountSignOut([true, 2], p.store, p.storage, native);
    lift.offline = true;
    expect(() => app.habits()).toThrow('Can’t reach Lift');
  } finally {
    vi.unstubAllGlobals();
  }
});

test('a sign-out that can’t erase the saved day says so, and it is erased once the phone can write', async () => {
  const p = phone();
  await used(p);
  const app = await launch(p);
  const { ANSWERS_KEPT } = await import('../../mobile/data/account.ts');
  const widgets = (await import('../../mobile/data/widgets.ts')).sources;
  const file = () => new TextDecoder().decode(p.files.get('app:/data/answers.json'));
  const write = p.storage.fs.atomicWriteFile;
  const full = async (path: string, data: Uint8Array) => {
    if (path.endsWith('answers.json')) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
    await write(path, data);
  };
  Object.assign(p.storage.fs, { atomicWriteFile: full });
  expect(await app.sources.accountSignOut([true, 2], p.store, p.storage, native)).toEqual({
    ok: false,
    error: ANSWERS_KEPT,
    ended: true,
    sets: 0,
  });
  await expect(widgets.widgetsClear([1, 0], p.store, p.storage, native)).rejects.toThrow('no space left');
  expect(file()).toContain('Nia');
  Object.assign(p.storage.fs, { atomicWriteFile: write });
  await widgets.widgetsClear([1, 1], p.store, p.storage, native);
  expect(file()).not.toContain('Nia');
});

test('who is signed in is always saved, however much was looked at since', async () => {
  const p = phone();
  await used(p);
  const app = await launch(p);
  await app.renew();
  lift.live.set('library:get', { name: 'Squat' });
  for (let n = 0; n < 90; n++) await app.core.read(1, app.core.api.library.get, { slug: `lift-${n}` }, (e) => e);
  expect(await app.keep()).toEqual({ saved: true });
  lift.live.clear();
  const next = await launch(p);
  expect(next.saved).toEqual({ loaded: true });
  expect(next.me()).toMatchObject({ signedIn: true, firstName: 'Nia' });
});

test('a screen with nothing kept gets Lift’s answer once the session opens', async () => {
  const p = phone();
  const app = await launch(p);
  lift.live.set('profile:me', null).set('habits:list', week('Read'));
  let answer: (v: unknown) => void = () => {};
  lift.renew = () => new Promise((resolve) => (answer = resolve));
  const renewing = app.renew();
  const habits = app.habits();
  await vi.waitFor(() => expect(lift.asked).toContain('auth:signIn'));
  answer({ tokens: { token: 'jwt', refreshToken: 'r2|s1' } });
  await renewing;
  expect(await habits).toEqual(week('Read'));
});

const tokensOf = (user: string, id: string) => {
  const claims = btoa(JSON.stringify({ sub: `${user}|${id}`, iss: 'x' }));
  expect(claims).toMatch(/=$/);
  return { token: `h.${claims.replace(/=+$/, '')}.s`, refreshToken: `r|${id}` };
};

test('sets a session ended on are not sent as the next person to sign in, and wait for their own', async () => {
  const p = phone();
  const app = await launch(p);
  const { sources: workout } = await import('../../mobile/data/workout.ts');
  const opens = (user: string, id: string) => async () => ({ tokens: tokensOf(user, id) });
  const edit = (set: string, user = 'u1') =>
    workout.workoutEditSet([set, 'reps', '8', 'weight_reps', 'kg', user, 1], p.store, p.storage, native);
  lift.renew = opens('u1', 's1');
  await app.renew();
  const sent: string[] = [];
  const send = (args: unknown) => {
    const { sub } = JSON.parse(atob(lift.token?.split('.')[1] ?? btoa('{"sub":"nobody"}'))) as { sub: string };
    sent.push(`${(args as { setId: string }).setId} as ${sub}`);
  };
  let answer: (v: unknown) => void = () => {};
  lift.log = (args) => {
    send(args);
    return new Promise((resolve) => (answer = resolve));
  };
  const first = edit('set1');
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  const second = edit('set2');

  lift.renew = async () => ({ tokens: null });
  expect(await app.renew()).toMatchObject({ signedIn: false });
  lift.log = async (args) => send(args);
  answer(null);
  expect(await first).toMatchObject({ ok: true, queued: false });
  expect(await second).toMatchObject({ ok: true, queued: true });
  p.kept.set('lift.pairing', 'secret');
  lift.renew = opens('u2', 's2');
  expect(await app.sources.accountPairFinish([], p.store, p.storage, native)).toMatchObject({ signedIn: true });
  expect(await edit('set3', 'u2')).toMatchObject({ ok: true, queued: false });

  expect(await app.sources.accountSignOut([true, 2], p.store, p.storage, native)).toMatchObject({ ok: true });
  p.kept.set('lift.session', 'r|s3');
  const back = await launch(p);
  lift.renew = opens('u1', 's3');
  await back.renew();
  const { sources: again } = await import('../../mobile/data/workout.ts');
  await again.workoutFlush(['u1', true], p.store, p.storage, native);
  expect(sent).toEqual(['set1 as u1|s1', 'set3 as u2|s2', 'set2 as u1|s3']);
});

test('a set goes out only if its own person is still signed in at the moment it leaves', async () => {
  const p = phone();
  await launch(p);
  const { begin } = await import('../../mobile/data/account.ts');
  const { sources: workout } = await import('../../mobile/data/workout.ts');
  let who = '';
  const signIn = (user: string) => {
    begin(p.store, tokensOf(user, 's1'));
    who = user;
  };
  const sentAs: string[] = [];
  lift.log = async () => void sentAs.push(who);
  const edit = (set: string) =>
    workout.workoutEditSet([set, 'reps', '8', 'weight_reps', 'kg', 'u1', 1], p.store, p.storage, native);
  const turnsBeforeTheSwitch = Array.from({ length: 40 }, (_, n) => n);
  for (const turns of turnsBeforeTheSwitch) {
    signIn('u1');
    const sending = edit(`set${turns}`);
    for (let n = 0; n < turns; n++) await Promise.resolve();
    signIn('u2');
    expect(await sending).toMatchObject({ ok: true });
  }
  signIn('u1');
  expect(await workout.workoutFlush(['u1', true], p.store, p.storage, native)).toMatchObject({ queued: 0 });
  expect(sentAs).toHaveLength(turnsBeforeTheSwitch.length);
  expect(new Set(sentAs)).toEqual(new Set(['u1']));
});

const OUTBOX_FILE = 'app:/data/workout-outbox.json';
function waitingFor(p: Phone, ...users: string[]) {
  const ops = users.map((user, n) => ({
    id: n + 1,
    name: 'updateSet',
    workoutId: 'w1',
    at: 1,
    user,
    args: { setId: `set${n + 1}`, reps: 8 },
  }));
  p.files.set(OUTBOX_FILE, new TextEncoder().encode(JSON.stringify(ops)).buffer);
}
const whoseWait = (p: Phone) =>
  (JSON.parse(new TextDecoder().decode(p.files.get(OUTBOX_FILE))) as { user: string }[]).map((op) => op.user);

test('signing out before the session has opened erases the sets of the person shown, and nobody else’s', async () => {
  const p = phone();
  await used(p);
  waitingFor(p, 'u1', 'u2');
  const app = await launch(p);
  expect(app.me()).toMatchObject({ signedIn: true, userId: 'u1' });
  await app.sources.accountSignOut([true, 2], p.store, p.storage, native);
  expect(whoseWait(p)).toEqual(['u2']);
});

test.each([true, false])('signing out twice (on this phone alone: %s) erases one person’s sets', async (localOnly) => {
  const p = phone();
  waitingFor(p, 'u1', 'u2');
  const app = await launch(p);
  lift.renew = async () => ({ tokens: tokensOf('u1', 's1') });
  await app.renew();
  const leave = () => app.sources.accountSignOut([localOnly, 2], p.store, p.storage, native);
  for (const reply of await Promise.all([leave(), leave()])) expect(reply).toMatchObject({ ok: true, ended: true });
  expect(await leave()).toMatchObject({ ended: true });
  expect(whoseWait(p)).toEqual(['u2']);
});

test.each(['answered', 'refused'])('a sign-out %s after the next person signed in leaves them alone', async (how) => {
  const p = phone();
  waitingFor(p, 'u1', 'u2');
  const app = await launch(p);
  lift.renew = async () => ({ tokens: tokensOf('u1', 's1') });
  await app.renew();
  let settle = () => {};
  lift.leave = () =>
    new Promise((resolve, reject) => {
      settle = () => (how === 'answered' ? resolve(null) : reject(new Error('dropped')));
    });
  const leaving = app.sources.accountSignOut([false, 2], p.store, p.storage, native);
  lift.renew = async () => ({ tokens: null });
  await app.renew();
  p.kept.set('lift.pairing', 'secret');
  const next = tokensOf('u2', 's2');
  lift.renew = async () => ({ tokens: next });
  await app.sources.accountPairFinish([], p.store, p.storage, native);
  settle();
  expect(await leaving).toEqual({ ok: true, error: '', ended: false, sets: 0 });
  expect(whoseWait(p)).toEqual(['u1', 'u2']);
  expect(p.kept.get('lift.session')).toBe('r|s2');
  expect(lift.token).toBe(next.token);
});

test.each(['their session ran out too', 'the phone cannot read its session'])(
  'a sign-out refused after the next person signed in leaves their sets alone when %s',
  async (then) => {
    const p = phone();
    waitingFor(p, 'u1', 'u2');
    const app = await launch(p);
    const expires = async () => ({ tokens: null });
    lift.renew = async () => ({ tokens: tokensOf('u1', 's1') });
    await app.renew();
    let refuse = () => {};
    lift.leave = () => new Promise((_, reject) => (refuse = () => reject(new Error('dropped'))));
    const leaving = app.sources.accountSignOut([false, 2], p.store, p.storage, native);
    lift.renew = expires;
    await app.renew();
    p.kept.set('lift.pairing', 'secret');
    lift.renew = async () => ({ tokens: tokensOf('u2', 's2') });
    await app.sources.accountPairFinish([], p.store, p.storage, native);
    if (then.startsWith('their')) {
      lift.renew = expires;
      await app.renew();
    } else {
      p.store.get = () => {
        throw new Error('locked');
      };
    }
    refuse();
    expect(await leaving).toMatchObject({ ended: false });
    expect(whoseWait(p)).toEqual(['u1', 'u2']);
  },
);

test.each([true, false])('a set begun before signing out is not sent on signing back in (known: %s)', async (known) => {
  const p = phone();
  const app = await launch(p);
  const { sources: workout, forgetOutbox } = await import('../../mobile/data/workout.ts');
  const signIn = async (session: string) => {
    p.kept.set('lift.pairing', 'secret');
    lift.renew = async () => ({ tokens: tokensOf('u1', session) });
    await app.sources.accountPairFinish([], p.store, p.storage, native);
  };
  const edit = (set: string) =>
    workout.workoutEditSet([set, 'reps', '8', 'weight_reps', 'kg', 'u1', 1], p.store, p.storage, native);
  await signIn('s1');
  const sent: string[] = [];
  let answer = () => {};
  lift.log = (args) => {
    sent.push((args as { setId: string }).setId);
    return sent.length === 1 ? new Promise((resolve) => (answer = () => resolve(null))) : Promise.resolve(null);
  };
  const first = edit('set1');
  await vi.waitFor(() => expect(sent).toEqual(['set1']));
  const second = edit('set2');
  await vi.waitFor(() => expect(whoseWait(p)).toEqual(['u1', 'u1']));
  if (known) await app.sources.accountSignOut([true, 2], p.store, p.storage, native);
  else await forgetOutbox(p.storage, null, 2);
  await signIn('s2');
  answer();
  await first;
  expect(await second).toMatchObject({ ok: false, error: expect.stringContaining('was deleted') });
  expect(await edit('set3')).toMatchObject({ ok: true });
  expect(sent).toEqual(['set1', 'set3']);
});

test('a renewal while a sign-out is on its way does not stop it', async () => {
  const p = phone();
  waitingFor(p, 'u1', 'u2');
  const app = await launch(p);
  lift.renew = async () => ({ tokens: tokensOf('u1', 's1') });
  await app.renew();
  let answer = () => {};
  lift.leave = () => new Promise((resolve) => (answer = () => resolve(null)));
  const leaving = app.sources.accountSignOut([false, 2], p.store, p.storage, native);
  await vi.waitFor(() => expect(lift.asked).toContain('auth:signOut'));
  await app.renew();
  answer();
  expect(await leaving).toMatchObject({ ok: true, ended: true });
  expect(whoseWait(p)).toEqual(['u2']);
  expect(p.kept.has('lift.session')).toBe(false);
});

test('a second sign-out answered late does not stop the next sign-in', async () => {
  const p = phone();
  const app = await launch(p);
  lift.renew = async () => ({ tokens: tokensOf('u1', 's1') });
  await app.renew();
  const answers: (() => void)[] = [];
  lift.leave = () => new Promise((resolve) => void answers.push(() => resolve(null)));
  const leave = () => app.sources.accountSignOut([false, 2], p.store, p.storage, native);
  const [first, second] = [leave(), leave()];
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[0]();
  expect(await first).toMatchObject({ ok: true, ended: true });
  p.kept.set('lift.pairing', 'secret');
  let paired = () => {};
  lift.renew = () => new Promise((resolve) => (paired = () => resolve({ tokens: tokensOf('u2', 's2') })));
  const pairing = app.sources.accountPairFinish([], p.store, p.storage, native);
  await vi.waitFor(() => expect(lift.asked.at(-1)).toBe('auth:signIn'));
  answers[1]();
  expect(await second).toMatchObject({ ok: true, ended: true });
  paired();
  expect(await pairing).toMatchObject({ signedIn: true });
  expect(p.kept.get('lift.session')).toBe('r|s2');
});

async function signedInWith(p: Phone, ...users: string[]) {
  waitingFor(p, ...users);
  const app = await launch(p);
  lift.renew = async () => ({ tokens: tokensOf('u1', 's1') });
  await app.renew();
  return {
    app,
    left: () => app.sources.accountSetsLeft([1, '1'], p.store, p.storage, native),
    leave: (agreed: number, localOnly = true) =>
      app.sources.accountSignOut([localOnly, agreed], p.store, p.storage, native),
  };
}
const ONE = '1 set hasn’t been sent to Lift. Signing out deletes it from this phone.';
const CANT_TELL = 'This phone can’t tell if it still has sets to send to Lift. Signing out may delete them.';
function unreadable(p: Phone) {
  const { readFile } = p.storage.fs;
  p.storage.fs.readFile = async (path: string) => {
    if (path === OUTBOX_FILE) throw Object.assign(new Error('no'), { code: 'EPERM' });
    return readFile(path);
  };
  return () => void (p.storage.fs.readFile = readFile);
}

test('the sets signing out would delete are this person’s, or everyone’s while it is not known who', async () => {
  const p = phone();
  waitingFor(p, 'u1', 'u2');
  const unknown = await launch(p);
  expect(await unknown.sources.accountSetsLeft([1, '1'], p.store, p.storage, native)).toMatchObject({ sets: 2 });
  expect(await unknown.sources.accountSignOut([true, 1], p.store, p.storage, native)).toMatchObject({
    ended: false,
    sets: 2,
  });
  const { left, leave } = await signedInWith(p, 'u1', 'u2');
  expect(await left()).toEqual({ sets: 1, note: ONE });
  expect(await leave(1)).toMatchObject({ ok: true, ended: true });
  expect(await left()).toEqual({ sets: 0, note: '' });
  expect(whoseWait(p)).toEqual(['u2']);
});

test.each([true, false])(
  'signing out before the count was shown ends nothing (this phone alone: %s)',
  async (local) => {
    const p = phone();
    const { leave } = await signedInWith(p, 'u1');
    lift.asked = [];
    expect(await leave(0, local)).toEqual({ ok: false, error: ONE, ended: false, sets: 1 });
    expect(lift.asked).not.toContain('auth:signOut');
    expect(whoseWait(p)).toEqual(['u1']);
    expect(p.kept.has('lift.session')).toBe(true);
    expect(await leave(1, local)).toMatchObject({ ok: true, ended: true });
    expect(whoseWait(p)).toEqual([]);
  },
);

/** Holds the next write of the sets' file; the function given back lets it through. */
function holdSave(p: Phone) {
  const { atomicWriteFile } = p.storage.fs;
  let through = () => {};
  const held = new Promise<void>((resolve) => (through = resolve));
  const began = vi.fn();
  Object.assign(p.storage.fs, {
    atomicWriteFile: async (path: string, data: Uint8Array) => {
      if (path === OUTBOX_FILE) {
        began();
        await held;
      }
      await atomicWriteFile.call(p.storage.fs, path, data);
    },
  });
  return { through, began };
}
async function edits(p: Phone, setId: string, user = 'u1') {
  const { sources: workout } = await import('../../mobile/data/workout.ts');
  return workout.workoutEditSet([setId, 'reps', '8', 'weight_reps', 'kg', user, 1], p.store, p.storage, native);
}
const offline = () =>
  void (lift.log = async () => {
    throw new Error('dropped');
  });

test('a set still being saved when signing out is counted, not lost', async () => {
  const p = phone();
  const { left, leave } = await signedInWith(p);
  offline();
  const { through, began } = holdSave(p);
  const edit = edits(p, 'set1');
  await vi.waitFor(() => expect(began).toHaveBeenCalled());
  const [count, leaving] = [left(), leave(0)];
  through();
  await edit;
  expect(await count).toMatchObject({ sets: 1 });
  expect(await leaving).toMatchObject({ ended: false, sets: 1 });
  expect(whoseWait(p)).toEqual(['u1']);
});

test.each([true, false])(
  'a sign-out still counting when the next person signs in leaves them alone (this phone alone: %s)',
  async (local) => {
    const p = phone();
    const { app, leave } = await signedInWith(p, 'u1', 'u2');
    offline();
    const { through, began } = holdSave(p);
    void edits(p, 'set9');
    await vi.waitFor(() => expect(began).toHaveBeenCalled());
    const leaving = leave(9, local);
    lift.renew = async () => ({ tokens: null });
    await app.renew();
    p.kept.set('lift.pairing', 'secret');
    lift.renew = async () => ({ tokens: tokensOf('u2', 's2') });
    await app.sources.accountPairFinish([], p.store, p.storage, native);
    lift.asked = [];
    through();
    expect(await leaving).toEqual({ ok: true, error: '', ended: false, sets: 0 });
    expect(lift.asked).not.toContain('auth:signOut');
    expect(p.kept.get('lift.session')).toBe('r|s2');
    expect(whoseWait(p)).toEqual(['u1', 'u2', 'u1']);
  },
);

const GIVE_UP_MS = 8000;
async function whileReopening(p: Phone, ...users: string[]) {
  const signedIn = await signedInWith(p, ...users);
  lift.live.set('profile:me', me);
  await signedIn.app.sources.accountStored([0, 1], p.store, p.storage, native);
  lift.asked = [];
  vi.useFakeTimers();
  return signedIn;
}

test('a sign-out caught by a lost connection while the session reopens gives up, and never happens later', async () => {
  const p = phone();
  const { app, leave } = await whileReopening(p, 'u1');
  let first: unknown = 'waiting';
  void Promise.resolve(leave(1, false)).then((r) => (first = r));
  await vi.advanceTimersByTimeAsync(GIVE_UP_MS - 100);
  expect(first).toBe('waiting');
  lift.live.clear();
  lift.offline = true;
  await vi.advanceTimersByTimeAsync(100);
  expect(first).toEqual({
    ok: false,
    error:
      'Lift isn’t answering, so nothing was signed out and nothing was deleted. Check your connection and try again.',
    ended: false,
    sets: 0,
  });
  expect(await leave(1, false)).toMatchObject({ ok: false, ended: false });

  lift.offline = false;
  await app.renew();
  await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
  expect(lift.asked).not.toContain('auth:signOut');
  expect(p.kept.get('lift.session')).toBe('r|s1');
  expect(whoseWait(p)).toEqual(['u1']);
  expect(await leave(1, false)).toMatchObject({ ok: true, ended: true });
  expect(whoseWait(p)).toEqual([]);
});

test('Lift’s answer to a sign-out given up on deletes nothing and leaves the person signed in', async () => {
  const p = phone();
  const { leave } = await signedInWith(p, 'u1');
  let answer = () => {};
  lift.leave = () => new Promise((resolve) => (answer = () => resolve(null)));
  vi.useFakeTimers();
  const leaving = leave(1, false);
  await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
  expect(await leaving).toEqual({
    ok: false,
    error: 'Lift didn’t answer in time. It may still sign this phone out, but nothing was deleted. Try again.',
    ended: false,
    sets: 0,
  });
  answer();
  await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
  expect(p.kept.get('lift.session')).toBe('r|s1');
  expect(whoseWait(p)).toEqual(['u1']);
});

test.each([true, false])(
  'a sign-out the phone’s storage holds up gives up, and never happens later (this phone alone: %s)',
  async (local) => {
    const p = phone();
    const { leave } = await signedInWith(p, 'u1');
    offline();
    const { through, began } = holdSave(p);
    void edits(p, 'set9');
    await vi.waitFor(() => expect(began).toHaveBeenCalled());
    lift.asked = [];
    vi.useFakeTimers();
    const leaving = leave(9, local);
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    expect(await leaving).toEqual({
      ok: false,
      error:
        'This phone couldn’t check for sets to send to Lift, so nothing was signed out and nothing was deleted. Try again.',
      ended: false,
      sets: 0,
    });
    through();
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    expect(lift.asked).not.toContain('auth:signOut');
    expect(p.kept.get('lift.session')).toBe('r|s1');
    expect(whoseWait(p)).toEqual(['u1', 'u1']);
  },
);

test('a sign-out is not cut short once it has begun to delete', async () => {
  const p = phone();
  const { leave } = await signedInWith(p, 'u1');
  const { through, began } = holdSave(p);
  vi.useFakeTimers();
  let reply: unknown = 'waiting';
  void Promise.resolve(leave(1)).then((r) => (reply = r));
  await vi.advanceTimersByTimeAsync(GIVE_UP_MS * 2);
  expect(began).toHaveBeenCalled();
  expect(reply).toBe('waiting');
  through();
  await vi.advanceTimersByTimeAsync(0);
  expect(reply).toMatchObject({ ok: true, ended: true });
});

test('a sign-out waiting for the session to reopen is not sent as the next person', async () => {
  const p = phone();
  const { app, leave } = await whileReopening(p, 'u1');
  const leaving = leave(1, false);
  await vi.advanceTimersByTimeAsync(0);
  p.kept.set('lift.pairing', 'secret');
  lift.renew = async () => ({ tokens: tokensOf('u2', 's2') });
  await app.sources.accountPairFinish([], p.store, p.storage, native);
  expect(await leaving).toEqual({ ok: true, error: '', ended: false, sets: 0 });
  expect(lift.asked).not.toContain('auth:signOut');
  expect(p.kept.get('lift.session')).toBe('r|s2');
});

async function nextPersonDuringStall(p: Phone, next: string, late = () => {}) {
  const { app, leave } = await signedInWith(p, 'u1');
  offline();
  let answer = () => {};
  lift.leave = () => new Promise((resolve) => (answer = () => resolve(null)));
  const leaving = leave(1, false);
  await vi.waitFor(() => expect(lift.asked).toContain('auth:signOut'));
  const { through, began } = holdSave(p);
  void edits(p, 'set9');
  await vi.waitFor(() => expect(began).toHaveBeenCalled());
  answer();
  await vi.waitFor(() => expect(p.kept.has('lift.session')).toBe(false));
  late();
  p.kept.set('lift.pairing', 'secret');
  lift.renew = async () => ({ tokens: tokensOf(next, 's2') });
  await app.sources.accountPairFinish([], p.store, p.storage, native);
  through();
  await leaving;
}

test.each(['u1', 'u2'])(
  'a sign-out held up by the phone’s storage does not refuse the next sets of %s',
  async (next) => {
    const p = phone();
    await nextPersonDuringStall(p, next);
    const before = whoseWait(p).length;
    void edits(p, 'set10', next);
    await vi.waitFor(() => expect(whoseWait(p).slice(before)).toEqual([next]));
  },
);

test('a set logged after signing out is refused, also when someone else has signed in by then', async () => {
  const p = phone();
  let late: unknown = null;
  await nextPersonDuringStall(p, 'u2', () => (late = edits(p, 'set10', 'u1')));
  const settled = await Promise.race([late, new Promise((r) => setTimeout(r, 1000, 'kept'))]);
  expect(settled).toMatchObject({ ok: false });
  expect(whoseWait(p)).toEqual(['u1', 'u1']);
});

test('a set logged while Lift is told of the sign-out is kept, and the person is told', async () => {
  const p = phone();
  const { leave } = await signedInWith(p, 'u1');
  offline();
  let answer = () => {};
  lift.leave = () => new Promise((resolve) => (answer = () => resolve(null)));
  lift.asked = [];
  const leaving = leave(1, false);
  await vi.waitFor(() => expect(lift.asked).toContain('auth:signOut'));
  void edits(p, 'set9');
  await vi.waitFor(() => expect(whoseWait(p)).toEqual(['u1', 'u1']));
  answer();
  const { SETS_KEPT } = await import('../../mobile/data/account.ts');
  expect(await leaving).toMatchObject({ ok: false, error: SETS_KEPT, ended: true });
  expect(whoseWait(p)).toEqual(['u1', 'u1']);
});

test('sets that could not be read when asked, and can when signing out, are not deleted unasked', async () => {
  const p = phone();
  const works = unreadable(p);
  const { left, leave } = await signedInWith(p, 'u1');
  expect(await left()).toEqual({ sets: -1, note: CANT_TELL });
  works();
  expect(await leave(-1)).toEqual({ ok: false, error: ONE, ended: false, sets: 1 });
  expect(whoseWait(p)).toEqual(['u1']);
  expect(await leave(1)).toMatchObject({ ok: true, ended: true });
});

test('while the sets cannot be read, signing out says so once, then leaves them alone', async () => {
  const p = phone();
  unreadable(p);
  const { leave } = await signedInWith(p, 'u1');
  expect(await leave(0)).toEqual({ ok: false, error: CANT_TELL, ended: false, sets: -1 });
  expect(p.kept.has('lift.session')).toBe(true);
  expect(await leave(-1)).toMatchObject({ ok: false, ended: true });
  expect(p.kept.has('lift.session')).toBe(false);
  expect(whoseWait(p)).toEqual(['u1']);
});

test('fewer sets than the person was told of do not hold up signing out', async () => {
  const p = phone();
  const { leave } = await signedInWith(p, 'u1');
  expect(await leave(5)).toMatchObject({ ok: true, ended: true });
  expect(whoseWait(p)).toEqual([]);
});

test('a deleted account signs out whatever waits', async () => {
  const p = phone();
  const { app } = await signedInWith(p, 'u1', 'u2');
  expect(await app.sources.accountGone([], p.store, p.storage, native)).toMatchObject({ ok: true, ended: true });
  expect(whoseWait(p)).toEqual(['u2']);
});

test('sets are counted as the cards show them: its changes once, and once more for another exercise', async () => {
  const p = phone();
  const op = { name: 'updateSet', args: { setId: 's1', reps: 8 }, user: 'u1', workoutId: 'w1', at: 1, unsent: true };
  const ops = [
    { ...op, exerciseId: 'bench' },
    { ...op, exerciseId: 'bench' },
    { ...op, exerciseId: 'squat' },
  ].map((o, i) => ({ ...o, id: i + 1 }));
  p.files.set(OUTBOX_FILE, new TextEncoder().encode(JSON.stringify(ops)).buffer);
  const app = await launch(p);
  await app.renew();
  expect(await app.sources.accountSetsLeft([1, '1'], p.store, p.storage, native)).toMatchObject({ sets: 2 });
  const { sources: workout } = await import('../../mobile/data/workout.ts');
  expect(await workout.workoutFlush(['u1', false], p.store, p.storage, native)).toMatchObject({ unsent: 2 });
});

test.each(['written', 'read'])('a sign-out says so when the waiting sets cannot be %s', async (how) => {
  const p = phone();
  waitingFor(p, 'u1');
  const app = await launch(p);
  lift.renew = async () => ({ tokens: tokensOf('u1', 's1') });
  await app.renew();
  const { SETS_KEPT } = await import('../../mobile/data/account.ts');
  const method = how === 'written' ? 'atomicWriteFile' : 'readFile';
  const works = p.storage.fs[method] as (path: string, data?: unknown) => Promise<unknown>;
  Object.assign(p.storage.fs, {
    [method]: async (path: string, data?: unknown) => {
      if (path === OUTBOX_FILE) throw Object.assign(new Error('no'), { code: 'EPERM' });
      return works(path, data);
    },
  });
  expect(await app.sources.accountSignOut([true, how === 'read' ? -1 : 1], p.store, p.storage, native)).toEqual({
    ok: false,
    error: SETS_KEPT,
    ended: true,
    sets: 0,
  });
  expect(whoseWait(p)).toEqual(['u1']);
});

test.each(['answered', 'refused'])(
  'a sign-out %s after the session ran out still erases that person’s sets',
  async (how) => {
    const p = phone();
    waitingFor(p, 'u1', 'u2');
    const app = await launch(p);
    lift.renew = async () => ({ tokens: tokensOf('u1', 's1') });
    await app.renew();
    let settle = () => {};
    lift.leave = () =>
      new Promise((resolve, reject) => {
        settle = () => (how === 'answered' ? resolve(null) : reject(new Error('dropped')));
      });
    const leaving = app.sources.accountSignOut([false, 2], p.store, p.storage, native);
    lift.renew = async () => ({ tokens: null });
    await app.renew();
    settle();
    expect(await leaving).toMatchObject({ ok: true, ended: true });
    expect(whoseWait(p)).toEqual(['u2']);
  },
);

const SEEN_LISTS = { 'habits:list': week('Read'), 'notes:list': ['private'], 'money:list': ['rent'] };
async function seesAll(app: Awaited<ReturnType<typeof launch>>) {
  const { api, read } = app.core;
  return {
    'habits:list': read(1, api.habits.list, {}, (v: unknown) => v),
    'notes:list': read(1, api.notes.list, {}, (v: unknown) => v),
    'money:list': read(1, api.money.list, { month: '2026-12' } as never, (v: unknown) => v),
  };
}
const askedAnew = {
  'habits:list': expect.any(Promise),
  'notes:list': expect.any(Promise),
  'money:list': expect.any(Promise),
};

async function signedInAs(p: Phone, user: string) {
  const app = await launch(p);
  lift.renew = async () => ({ tokens: tokensOf(user, 's1') });
  expect(await app.renew()).toMatchObject({ signedIn: true });
  for (const [name, list] of Object.entries(SEEN_LISTS)) lift.live.set(name, list);
  lift.live.set('profile:me', me);
  await app.me();
  expect(await seesAll(app)).toEqual(SEEN_LISTS);
  expect(await app.keep()).toEqual({ saved: true });
  lift.live.clear();
  expect(await seesAll(app)).toEqual(SEEN_LISTS);
  return app;
}

test('a session gone from the phone leaves the next person nothing of the last one but the sets that wait', async () => {
  const p = phone();
  waitingFor(p, 'u1', 'u2');
  const app = await signedInAs(p, 'u1');
  const { sources: workout } = await import('../../mobile/data/workout.ts');
  const sentAs: (string | undefined)[] = [];
  lift.log = async () => void sentAs.push(lift.token);
  p.kept.delete('lift.session');
  expect(await app.renew()).toEqual({ signedIn: false, error: '' });
  expect(lift.token).toBeUndefined();
  expect(new TextDecoder().decode(p.files.get('app:/data/answers.json'))).not.toContain('Read');

  p.kept.set('lift.pairing', 'secret');
  lift.renew = async () => ({ tokens: tokensOf('u2', 's2') });
  expect(await app.sources.accountPairFinish([], p.store, p.storage, native)).toMatchObject({ signedIn: true });
  expect(await seesAll(app)).toEqual(askedAnew);
  lift.live.set('workouts:list', { page: [] }).set('workouts:get', { title: 'Push', status: 'active', exercises: [] });
  for (const user of ['u1', 'u2']) await workout.workoutFlush([user, true], p.store, p.storage, native);
  expect(sentAs).toEqual([tokensOf('u2', 's2').token]);
  expect(whoseWait(p)).toEqual(['u1']);
});

test('a session the phone fails to read once is still there at the next launch', async () => {
  const p = phone();
  const app = await signedInAs(p, 'u1');
  const get = p.store.get;
  p.store.get = () => {
    throw new Error('the secret store is locked');
  };
  expect(await app.renew()).toMatchObject({ signedIn: false });
  expect(await seesAll(app)).toEqual(askedAnew);
  p.store.get = get;

  const next = await launch(p);
  expect(next.stored).toEqual({ has: true });
  expect(await next.renew()).toEqual({ signedIn: true, error: '' });
});

type App = Awaited<ReturnType<typeof launch>>;
const CHANGES_NOTHING = { signedIn: true, error: expect.stringMatching(/./) };
test.each([
  [
    'the browser',
    'pairing:start',
    (app: App, p: Phone) => app.sources.accountPairStart(['Phone'], p.store, p.storage, native),
  ],
  ['Google or Apple', 'signin:nonce', ({ core }: App) => core.mutate(core.api.signin.nonce, {})],
])('a launch that finds the session gone can still start a sign-in with %s', async (_, asks, start) => {
  const p = phone();
  const app = await launch(p);
  p.kept.delete('lift.session');
  expect(await app.renew()).toMatchObject({ signedIn: false });
  void start(app, p);
  await vi.waitFor(() => expect(lift.asked).toContain(asks));
});

test.each(['while the last person’s copy is being erased', 'after it was'])(
  'a sign-in under way when the session is found gone goes through, answered %s',
  async (when) => {
    const p = phone();
    const app = await signedInAs(p, 'u1');
    p.kept.delete('lift.session');
    let answer = () => {};
    lift.renew = () => new Promise((resolve) => (answer = () => resolve({ tokens: tokensOf('u2', 's2') })));
    p.kept.set('lift.pairing', 'secret');
    const asking = lift.asked.length;
    const signingIn = app.sources.accountPairFinish([], p.store, p.storage, native);
    await vi.waitFor(() => expect(lift.asked.slice(asking)).toContain('auth:signIn'));
    const write = p.storage.fs.atomicWriteFile;
    let erase = () => {};
    const erasing = new Promise<void>((resolve) => (erase = resolve));
    p.storage.fs.atomicWriteFile = async (...args) => {
      await erasing;
      return write(...args);
    };
    const resuming = app.renew();
    const during = when.startsWith('while');
    if (during) {
      answer();
      expect(await signingIn).toMatchObject({ signedIn: true });
    }
    erase();
    expect(await resuming).toEqual(during ? CHANGES_NOTHING : { signedIn: false, error: '' });
    answer();
    expect(await signingIn).toMatchObject({ signedIn: true });
    expect(lift.token).toBe(tokensOf('u2', 's2').token);
    expect(p.kept.get('lift.session')).toBe('r|s2');
    expect(await seesAll(app)).toEqual(askedAnew);
  },
);

const signsIn = (app: App, p: Phone, user: string) => {
  p.kept.set('lift.pairing', 'secret');
  lift.renew = async () => ({ tokens: tokensOf(user, 's2') });
  return app.sources.accountPairFinish([], p.store, p.storage, native);
};

test('a sign-in screen reached without asking for the session shows the next person nothing of the last one', async () => {
  const p = phone();
  const app = await signedInAs(p, 'u1');
  p.kept.delete('lift.session');
  expect(await signsIn(app, p, 'u2')).toMatchObject({ signedIn: true });
  expect(await seesAll(app)).toEqual(askedAnew);
});

test('someone who signs in and out again while the last person’s copy is being erased is signed out', async () => {
  const p = phone();
  const app = await signedInAs(p, 'u1');
  p.kept.delete('lift.session');
  const write = p.storage.fs.atomicWriteFile;
  let erase = () => {};
  const erasing = new Promise<void>((resolve) => (erase = resolve));
  p.storage.fs.atomicWriteFile = async (...args) => {
    await erasing;
    return write(...args);
  };
  const resuming = app.renew();
  expect(await signsIn(app, p, 'u2')).toMatchObject({ signedIn: true });
  const leaving = app.sources.accountSignOut([true, 0], p.store, p.storage, native);
  await vi.waitFor(() => expect(p.kept.has('lift.session')).toBe(false));
  erase();
  expect(await leaving).toMatchObject({ ended: true });
  expect(await resuming).toEqual({ signedIn: false, error: '' });
});

test.each([
  ['their session is over', 'lost', null],
  ['their session goes on', 'lost', tokensOf('u1', 's1')],
  ['their session is over', 'signed out', null],
  ['Lift can’t be reached', 'signed out', undefined],
])('a late answer that %s leaves alone who signed in after it was %s', async (_, how, tokens) => {
  const p = phone();
  const app = await signedInAs(p, 'u1');
  let answer = () => {};
  lift.renew = () =>
    new Promise(
      (resolve, reject) => (answer = () => (tokens === undefined ? reject(new Error('gone')) : resolve({ tokens }))),
    );
  const asking = lift.asked.length;
  const resuming = app.renew();
  await vi.waitFor(() => expect(lift.asked.slice(asking)).toContain('auth:signIn'));
  if (how === 'lost') p.kept.delete('lift.session');
  else await app.sources.accountSignOut([true, 0], p.store, p.storage, native);
  expect(await signsIn(app, p, 'u2')).toMatchObject({ signedIn: true });
  answer();
  expect(await resuming).toEqual(CHANGES_NOTHING);
  expect(lift.token).toBe(tokensOf('u2', 's2').token);
  expect(p.kept.get('lift.session')).toBe('r|s2');
});
