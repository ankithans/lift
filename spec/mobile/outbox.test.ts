// The set outbox (mobile/data/workout.ts) when saving it on the phone fails, the case
// spec/tla/Outbox_writefail.cfg finds: an edit is acknowledged only once it is on the phone's disk
// or with Lift, so a relaunch never loses one the screen showed as kept, nor replays an older op
// over a newer edit.
import { getFunctionName, type FunctionReference } from 'convex/server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { NativeModule, Storage, Store } from '../../mobile/app.contract.d.ts';

const lift = vi.hoisted(() => ({
  online: true,
  ran: [] as { name: string; args: unknown }[],
  afterRun: () => {},
  answered: null as Promise<void> | null,
  workout: null as unknown,
}));

vi.mock('../../mobile/data/core.ts', async (load) => {
  const core = await load<typeof import('../../mobile/data/core.ts')>();
  return {
    ...core,
    mutate: async (ref: FunctionReference<'mutation'>, args: unknown, allowed = () => {}) => {
      allowed();
      if (!lift.online) throw new core.LiftError('offline', 'Can’t reach Lift.');
      lift.ran.push({ name: getFunctionName(ref), args });
      lift.afterRun();
      await lift.answered;
      return null;
    },
    read: <T>(_rev: number, _ref: unknown, _args: unknown, shape: (v: never) => T) => shape(lift.workout as never),
  };
});

function phone() {
  let file: Uint8Array | null = null;
  const disk = {
    full: false,
    locked: false,
    slow: null as Promise<void> | null,
    nextWrite: null as Promise<void> | null,
  };
  const fs = {
    readFile: async (_path: string) => {
      const bytes = file?.slice().buffer;
      await disk.slow;
      if (disk.locked) throw Object.assign(new Error('not permitted'), { code: 'EPERM' });
      if (!bytes) throw Object.assign(new Error('no such file'), { code: 'ENOENT' });
      return bytes;
    },
    atomicWriteFile: async (_path: string, data: ArrayBuffer | Uint8Array) => {
      const outcome = disk.nextWrite;
      disk.nextWrite = null;
      await outcome;
      if (disk.full) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
      file = new Uint8Array(data);
    },
  };
  const kept = () => (file ? (JSON.parse(new TextDecoder().decode(file)) as { args: { setId: string } }[]) : []);
  return { disk, storage: { fs } as Storage, kept: () => kept().map((op) => op.args.setId) };
}

/** A fresh copy of the data module: the app killed and opened again. */
async function launch(user = 'ann') {
  vi.resetModules();
  const { sources, sendSetsAs } = await import('../../mobile/data/workout.ts');
  sendSetsAs(user);
  return sources;
}
const signIn = async (user: string | null) => (await import('../../mobile/data/workout.ts')).sendSetsAs(user);

const store = {} as Store;
const NOW = Date.UTC(2026, 10, 30, 9);

beforeEach(() => {
  lift.online = true;
  lift.ran = [];
  lift.afterRun = () => {};
  lift.answered = null;
});

test('an edit offline that the phone cannot save is not acknowledged as kept', async () => {
  const { disk, storage } = phone();
  let app = await launch();
  lift.online = false;
  disk.full = true;
  const reply = await app.workoutEditSet(['set1', 'reps', '8', 'weight_reps', 'kg', 'ann', NOW], store, storage);
  expect(reply).toMatchObject({ ok: false, queued: false });
  expect(reply.error).not.toBe('');

  disk.full = false;
  lift.online = true;
  app = await launch();
  await app.workoutFlush(['ann', true], store, storage);
  expect(lift.ran).toEqual([]);
});

test('while the phone cannot save the outbox, a newer edit is refused, so a relaunch never replays an older op over it', async () => {
  const { disk, storage } = phone();
  let app = await launch();
  lift.afterRun = () => {
    disk.full = true;
  };
  const logged = await app.workoutLogSet(
    ['set1', '60', '8', '', '', 'weight_reps', 'kg', 'Bench', 'ann', NOW],
    store,
    storage,
  );
  expect(logged.ok).toBe(true);
  const unlogged = await app.workoutUnlogSet(['set1', 'ann', NOW + 60_000], store, storage);
  expect(unlogged.ok).toBe(false);
  expect(lift.ran.map((r) => r.name)).toEqual(['workouts:completeSet']);

  disk.full = false;
  lift.afterRun = () => {};
  app = await launch();
  await app.workoutFlush(['ann', true], store, storage);
  expect(lift.ran.map((r) => r.name)).not.toContain('workouts:uncompleteSet');
});

const set = (id: string, done: boolean, doneAt?: number) => ({
  _id: id,
  done,
  order: id === 'set1' ? 0 : 1,
  kind: 'working',
  ...(doneAt ? { doneAt } : {}),
});
const push = (sets: object[]) => ({
  _id: 'w1',
  title: 'Push',
  startedAt: NOW - 3_600_000,
  exercises: [
    {
      _id: 'we1',
      exerciseId: 'ex1',
      order: 0,
      restSec: 90,
      exercise: { _id: 'ex1', name: 'Bench', tracking: 'weight_reps' },
      sets,
      previous: [],
      best: null,
    },
  ],
});

test('a set completed offline is the workout’s last set, at the time it was logged', async () => {
  lift.workout = push([set('set1', true, NOW - 600_000), set('set2', false)]);
  const { storage } = phone();
  const app = await launch();
  lift.online = false;
  const reply = await app.workoutLogSet(
    ['set2', '60', '8', '', '', 'weight_reps', 'kg', 'Bench', 'ann', NOW],
    store,
    storage,
  );
  expect(reply).toMatchObject({ ok: true, queued: true });
  const view = await app.workoutActive(['kg', 'ann', Math.floor(NOW / 3_600_000), 1], store, storage);
  expect(view).toMatchObject({ lastSetId: 'set2', lastAt: NOW });
});

test('a refusal met while sending from outside the workout is told when the workout next asks', async () => {
  const { storage } = phone();
  const app = await launch();
  const { LiftError } = await import('../../mobile/data/core.ts');
  lift.online = false;
  await app.workoutEditSet(['set1', 'reps', '8', 'weight_reps', 'kg', 'ann', NOW], store, storage);
  lift.online = true;
  lift.afterRun = () => {
    throw new LiftError('refused', 'That set was already removed.');
  };
  expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 0, error: '' });
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({
    error: 'That set was already removed.',
  });
});

const edit = (app: Awaited<ReturnType<typeof launch>>, storage: Storage, set: string, reps = '8', user = 'ann') =>
  app.workoutEditSet([set, 'reps', reps, 'weight_reps', 'kg', user, NOW], store, storage);
const sent = () => lift.ran.map((r) => (r.args as { setId: string }).setId);

async function twoSetsOffline() {
  const { storage, ...rest } = phone();
  lift.online = false;
  const app = await launch();
  await edit(app, storage, 'set1');
  await edit(app, storage, 'set2');
  expect(rest.kept()).toEqual(['set1', 'set2']);
  return { app, storage, ...rest };
}

test('sets the phone cannot read at launch are neither overwritten nor forgotten, and are sent once it can', async () => {
  const { storage, disk, kept } = await twoSetsOffline();
  disk.locked = true;
  lift.online = true;
  const app = await launch();
  const refused = await edit(app, storage, 'set3');
  expect(refused).toMatchObject({ ok: false, queued: false });
  expect(refused.error).not.toBe('');
  expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 1 });
  expect(await app.workoutFinish(['w1', '', 'ann'], store, storage)).toMatchObject({ ok: false });
  expect(kept()).toEqual(['set1', 'set2']);
  expect(lift.ran).toEqual([]);

  disk.locked = false;
  lift.workout = null;
  expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 0 });
  await app.workoutActive(['kg', 'ann', Math.floor(NOW / 3_600_000), 1], store, storage);
  expect(await edit(app, storage, 'set3')).toMatchObject({ ok: true, queued: false });
  expect(sent()).toEqual(['set1', 'set2', 'set3']);
  expect(kept()).toEqual([]);
});

test('a tap on values shown while the waiting sets were unread does not replace them', async () => {
  const { storage, disk, kept } = await twoSetsOffline();
  disk.locked = true;
  const app = await launch();
  lift.workout = null;
  const open = (rev: number) => app.workoutActive(['kg', 'ann', Math.floor(NOW / 3_600_000), rev], store, storage);
  expect(await open(1)).toMatchObject({ queued: 1, waiting: true, unread: true });
  disk.locked = false;
  lift.online = true;
  expect(await edit(app, storage, 'set1', '5')).toMatchObject({ ok: false });
  expect(kept()).toEqual(['set1', 'set2']);
  expect(await open(2)).toMatchObject({ queued: 2, unread: false });
  expect(await edit(app, storage, 'set1', '9')).toMatchObject({ ok: true });
  expect(lift.ran.map((r) => (r.args as { reps: number }).reps)).toEqual([8, 8, 9]);
});

test('the workout still opens while the phone cannot read its waiting sets, and shows them once it can', async () => {
  const { storage, disk } = await twoSetsOffline();
  disk.locked = true;
  const app = await launch();
  lift.workout = null;
  const open = (rev: number) => app.workoutActive(['kg', 'ann', Math.floor(NOW / 3_600_000), rev], store, storage);
  expect(await open(1)).toMatchObject({ queued: 1, waiting: true, unread: true });
  disk.locked = false;
  expect(await open(2)).toMatchObject({ queued: 2, unread: false });
});

test('a session that ends while sets are being sent keeps the rest for the next sign-in', async () => {
  const { app, storage, kept } = await twoSetsOffline();
  const { LiftError } = await import('../../mobile/data/core.ts');
  lift.online = true;
  lift.afterRun = () => {
    if (lift.ran.length > 1) throw new LiftError('refused', 'Not signed in');
  };
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 1, error: '' });
  expect(kept()).toEqual(['set2']);
  expect(await edit(app, storage, 'set3')).toMatchObject({ ok: true, queued: true });
  expect(kept()).toEqual(['set2', 'set3']);

  lift.ran = [];
  lift.afterRun = () => {};
  const again = await launch();
  expect(await again.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, error: '' });
  expect(sent()).toEqual(['set2', 'set3']);
  expect(kept()).toEqual([]);
});

const gate = () => {
  let open = () => {};
  const shut = new Promise<void>((resolve) => (open = resolve));
  return { open, shut };
};

test('sets are sent only while their own person is signed in, even when asked for after someone else is', async () => {
  const { storage, disk, kept } = await twoSetsOffline();
  lift.online = true;
  const app = await launch();
  await signIn(null);
  const read = gate();
  disk.slow = read.shut;
  const flushing = app.workoutFlush(['ann', false], store, storage);
  await signIn('bob');
  read.open();
  expect(await flushing).toMatchObject({ queued: 2, waiting: true });
  expect(await edit(app, storage, 'set3')).toMatchObject({ ok: true, queued: true });
  expect(await edit(app, storage, 'set9', '5', 'bob')).toMatchObject({ ok: true, queued: false });
  expect(sent()).toEqual(['set9']);
  expect(kept()).toEqual(['set1', 'set2', 'set3']);

  await signIn('ann');
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, error: '' });
  expect(sent()).toEqual(['set9', 'set1', 'set2', 'set3']);
  expect(kept()).toEqual([]);
});

test('a set Lift answers after someone else signed in is not sent again, and a set logged meanwhile waits', async () => {
  const { app, storage, kept } = await twoSetsOffline();
  const answer = gate();
  lift.online = true;
  lift.answered = answer.shut;
  const flushing = app.workoutFlush(['ann', false], store, storage);
  await vi.waitFor(() => expect(sent()).toEqual(['set1']));
  const late = edit(app, storage, 'set3');
  await signIn('bob');
  const bob = edit(app, storage, 'set9', '5', 'bob');
  await new Promise((resolve) => setTimeout(resolve));
  answer.open();
  await flushing;
  expect(await late).toMatchObject({ ok: true, queued: true });
  expect(await bob).toMatchObject({ ok: true, queued: false });
  expect(sent()).toEqual(['set1', 'set9']);
  expect(kept()).toEqual(['set2', 'set3']);
});

test('a tap while the found sets are still being sent does not replace them with what the screen had', async () => {
  const { storage, disk, kept } = await twoSetsOffline();
  disk.locked = true;
  const app = await launch();
  lift.workout = null;
  const open = (rev: number) => app.workoutActive(['kg', 'ann', Math.floor(NOW / 3_600_000), rev], store, storage);
  await open(1);
  const answer = gate();
  disk.locked = false;
  lift.online = true;
  lift.answered = answer.shut;
  const flushing = app.workoutFlush(['ann', true], store, storage);
  await vi.waitFor(() => expect(sent()).toEqual(['set1']));
  expect(await edit(app, storage, 'set1', '5')).toMatchObject({ ok: false });
  await open(2);
  const newer = edit(app, storage, 'set1', '9');
  answer.open();
  await flushing;
  expect(await newer).toMatchObject({ ok: true });
  expect(lift.ran.map((r) => (r.args as { reps: number }).reps)).toEqual([8, 8, 9]);
  expect(kept()).toEqual([]);
});

test('a notification that reads the found sets does not count as the screen showing them', async () => {
  const { storage, disk, kept } = await twoSetsOffline();
  disk.locked = true;
  const app = await launch();
  const { sources: notices } = await import('../../mobile/data/notify.ts');
  lift.workout = push([{ ...set('set1', false), reps: 5, weightKg: 60 }, set('set2', false)]);
  const hour = Math.floor(NOW / 3_600_000);
  const stale = await app.workoutActive(['kg', 'ann', hour, 1], store, storage);
  expect(stale.blocks[0].items[0].sets[0].reps).toBe('5');
  disk.locked = false;
  await notices.notifyWorkout(['kg', 'ann', hour, 1], store, storage, {} as NativeModule);
  expect(await edit(app, storage, 'set1', '5')).toMatchObject({ ok: false });
  expect(kept()).toEqual(['set1', 'set2']);
  const shown = await app.workoutActive(['kg', 'ann', hour, 2], store, storage);
  expect(shown).toMatchObject({ queued: 2, unread: false });
  expect(shown.blocks[0].items[0].sets[0].reps).toBe('8');
  expect(await edit(app, storage, 'set1', '9')).toMatchObject({ ok: true, queued: true });
});

test('why a set was refused is told to the person who logged it, not to the next one', async () => {
  const { app, storage } = await twoSetsOffline();
  const { LiftError } = await import('../../mobile/data/core.ts');
  const answer = gate();
  lift.online = true;
  lift.answered = answer.shut.then(() => {
    throw new LiftError('refused', 'That set was already removed.');
  });
  const flushing = app.workoutFlush(['ann', false], store, storage);
  await vi.waitFor(() => expect(sent()).toEqual(['set1']));
  await signIn('bob');
  const bob = app.workoutFlush(['bob', true], store, storage);
  await new Promise((resolve) => setTimeout(resolve));
  answer.open();
  await flushing;
  expect(await bob).toMatchObject({ queued: 0, error: '' });
  lift.answered = null;
  await signIn('ann');
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({
    queued: 0,
    error: 'That set was already removed.',
  });
});

test('a send that ends after the person changed does not take the next one’s refusal', async () => {
  const { app, storage } = await twoSetsOffline();
  const { LiftError } = await import('../../mobile/data/core.ts');
  lift.online = true;
  lift.afterRun = () => {
    throw new LiftError('refused', 'That set was already removed.');
  };
  await app.workoutFlush(['ann', false], store, storage);
  lift.afterRun = () => {};
  const answer = gate();
  lift.answered = answer.shut;
  await signIn('bob');
  const bobs = [
    edit(app, storage, 'set9', '5', 'bob'),
    app.workoutFlush(['bob', true], store, storage),
    app.workoutFinish(['w9', '', 'bob'], store, storage),
  ];
  await vi.waitFor(() => expect(sent()).toContain('set9'));
  await signIn('ann');
  const ann = app.workoutFlush(['ann', true], store, storage);
  answer.open();
  for (const reply of await Promise.all(bobs)) expect(reply.error).not.toContain('already removed');
  expect(await ann).toMatchObject({ error: 'That set was already removed.' });
});

test('signing out keeps nothing that was still being logged or read', async () => {
  const { app, storage, kept } = await twoSetsOffline();
  const { forgetOutbox } = await import('../../mobile/data/workout.ts');
  const answer = gate();
  lift.online = true;
  lift.answered = answer.shut;
  const flushing = app.workoutFlush(['ann', false], store, storage);
  await vi.waitFor(() => expect(sent()).toEqual(['set1']));
  const late = edit(app, storage, 'set3');
  await signIn(null);
  await forgetOutbox(storage, 'ann');
  answer.open();
  await flushing;
  expect(await late).toMatchObject({ ok: false });
  expect(kept()).toEqual([]);

  const next = await twoSetsOffline();
  const again = await launch();
  const module = await import('../../mobile/data/workout.ts');
  const read = gate();
  next.disk.slow = read.shut;
  const reading = again.workoutFlush(['ann', false], store, next.storage);
  const forgetting = module.forgetOutbox(next.storage, 'ann');
  read.open();
  await forgetting;
  expect(await reading).toMatchObject({ queued: 0 });
  expect(await again.workoutFlush(['ann', false], store, next.storage)).toMatchObject({ queued: 0 });
  expect(next.kept()).toEqual([]);
});

test('one person signing out keeps what another has waiting, and what they were still logging', async () => {
  const { app, storage, kept } = await twoSetsOffline();
  const { forgetOutbox } = await import('../../mobile/data/workout.ts');
  const answer = gate();
  lift.online = true;
  lift.answered = answer.shut;
  const flushing = app.workoutFlush(['ann', false], store, storage);
  await vi.waitFor(() => expect(sent()).toEqual(['set1']));
  const late = edit(app, storage, 'set3');
  const bobs = edit(app, storage, 'set9', '5', 'bob');
  await signIn(null);
  await forgetOutbox(storage, 'bob');
  answer.open();
  await flushing;
  expect(await late).toMatchObject({ ok: true, queued: true });
  expect(await bobs).toMatchObject({ ok: false });
  expect(kept()).toEqual(['set2', 'set3']);
});

test('signing out does not overwrite waiting sets the phone cannot read', async () => {
  const { storage, disk, kept } = await twoSetsOffline();
  disk.locked = true;
  await launch('bob');
  const { forgetOutbox } = await import('../../mobile/data/workout.ts');
  await forgetOutbox(storage, 'bob');
  expect(kept()).toEqual(['set1', 'set2']);
});

test('a workout is not finished over a waiting set, nor in another session, when the person changes meanwhile', async () => {
  const { storage } = phone();
  const app = await launch();
  const hour = Math.floor(NOW / 3_600_000);
  lift.workout = push([set('set1', false), set('set2', false)]);
  await app.workoutActive(['kg', 'ann', hour, 1], store, storage);
  lift.online = false;
  await edit(app, storage, 'set1');
  await edit(app, storage, 'set2');
  lift.online = true;
  const answer = gate();
  lift.answered = answer.shut;
  const finishing = app.workoutFinish(['w1', '', 'ann'], store, storage);
  await vi.waitFor(() => expect(sent()).toEqual(['set1']));
  await signIn('bob');
  await app.workoutActive(['kg', 'bob', hour, 2], store, storage);
  answer.open();
  expect(await finishing).toMatchObject({ ok: false });

  lift.answered = null;
  await signIn('ann');
  const { sendSetsAs } = await import('../../mobile/data/workout.ts');
  lift.afterRun = () => sendSetsAs('bob');
  expect(await app.workoutFinish(['w1', '', 'ann'], store, storage)).toMatchObject({ ok: false });
  expect(sent()).toEqual(['set1', 'set2']);
  expect(lift.ran.map((r) => r.name)).not.toContain('workouts:finish');
});

test('a workout is not finished while one of its sets still waits', async () => {
  const { app, storage } = await twoSetsOffline();
  lift.workout = push([set('set1', false)]);
  await app.workoutActive(['kg', 'ann', Math.floor(NOW / 3_600_000), 1], store, storage);
  await edit(app, storage, 'set3');
  lift.online = true;
  lift.afterRun = () => {
    if (sent().at(-1) === 'set3') throw new Error('Lift had a problem');
  };
  expect(await app.workoutFinish(['w1', '', 'ann'], store, storage)).toMatchObject({ ok: false });
  expect(lift.ran.map((r) => r.name)).not.toContain('workouts:finish');
  lift.afterRun = () => {};
  expect(await app.workoutFinish(['w1', '', 'ann'], store, storage)).toMatchObject({ ok: true });
  expect(lift.ran.map((r) => r.name).at(-1)).toBe('workouts:finish');
});

test('one person’s view neither shows nor ages out what another has waiting', async () => {
  const { app, storage, kept } = await twoSetsOffline();
  const later = Math.floor(NOW / 3_600_000) + 4 * 24;
  const reps = (view: Awaited<ReturnType<typeof app.workoutActive>>) => view.blocks[0].items[0].sets.map((s) => s.reps);
  const of = (id: string) => push([{ ...set(id, false), reps: 5, weightKg: 60 }]);
  lift.workout = of('set1');
  expect(reps(await app.workoutActive(['kg', 'ann', later, 1], store, storage))).toEqual(['8']);
  await edit(app, storage, 'set2');
  await signIn('bob');
  lift.workout = of('set9');
  const bobs = await app.workoutActive(['kg', 'bob', later, 2], store, storage);
  expect(bobs).toMatchObject({ queued: 0 });
  expect(reps(bobs)).toEqual(['5']);
  await app.workoutActive(['kg', 'ann', later, 3], store, storage);
  await edit(app, storage, 'set9', '6', 'bob');
  expect(kept()).toEqual(['set1', 'set2', 'set9']);
});

test('discarding a workout drops its own waiting sets, and none another person logged as they were leaving', async () => {
  const { storage, kept } = phone();
  const app = await launch();
  const { sendSetsAs } = await import('../../mobile/data/workout.ts');
  const hour = Math.floor(NOW / 3_600_000);
  lift.online = false;
  lift.workout = push([set('set1', false)]);
  await app.workoutActive(['kg', 'ann', hour, 1], store, storage);
  const anns = edit(app, storage, 'set1');
  sendSetsAs('bob');
  lift.workout = { ...push([set('set9', false)]), _id: 'w9' };
  await app.workoutActive(['kg', 'bob', hour, 2], store, storage);
  expect(await anns).toMatchObject({ ok: true, queued: true });
  await edit(app, storage, 'set9', '5', 'bob');
  await edit(app, storage, 'set8');
  expect(kept()).toEqual(['set1', 'set9', 'set8']);
  lift.online = true;
  expect(await app.workoutDiscard(['w9', 'bob'], store, storage)).toMatchObject({ ok: true });
  expect(kept()).toEqual(['set1', 'set8']);
});

test('a set logged as the workout on screen changes belongs to the one it was logged in', async () => {
  const { storage, kept } = phone();
  const app = await launch();
  const hour = Math.floor(NOW / 3_600_000);
  lift.online = false;
  lift.workout = push([set('set1', false)]);
  await app.workoutActive(['kg', 'ann', hour, 1], store, storage);
  const logging = edit(app, storage, 'set1');
  lift.workout = { ...push([set('set9', false)]), _id: 'w9' };
  void app.workoutActive(['kg', 'ann', hour, 2], store, storage);
  await logging;
  lift.online = true;
  await app.workoutDiscard(['w9', 'ann'], store, storage);
  expect(kept()).toEqual(['set1']);
});

test('a set logged while an earlier one is stuck sending is on the phone at once, and sent once each', async () => {
  const { storage, kept } = phone();
  let app = await launch();
  const stuck = gate();
  lift.answered = stuck.shut;
  const first = edit(app, storage, 'set1');
  await vi.waitFor(() => expect(sent()).toEqual(['set1']));
  const second = edit(app, storage, 'set2');
  await vi.waitFor(() => expect(kept()).toEqual(['set1', 'set2']));
  const third = edit(app, storage, 'set3');
  await vi.waitFor(() => expect(kept()).toEqual(['set1', 'set2', 'set3']));
  expect(sent()).toEqual(['set1']);
  stuck.open();
  for (const reply of await Promise.all([first, second, third]))
    expect(reply).toMatchObject({ ok: true, queued: false });
  expect(sent()).toEqual(['set1', 'set2', 'set3']);
  expect(kept()).toEqual([]);

  lift.ran = [];
  const killed = gate();
  lift.answered = killed.shut;
  void edit(app, storage, 'set4');
  void edit(app, storage, 'set5');
  await vi.waitFor(() => expect(kept()).toEqual(['set4', 'set5']));
  app = await launch();
  lift.answered = null;
  await app.workoutFlush(['ann', true], store, storage);
  expect(sent()).toEqual(['set4', 'set4', 'set5']);
});

test('why Lift refused a set logged while an earlier one was sending is told where it was logged', async () => {
  const { storage } = phone();
  const app = await launch();
  const { LiftError } = await import('../../mobile/data/core.ts');
  const stuck = gate();
  lift.answered = stuck.shut;
  const first = edit(app, storage, 'set1');
  await vi.waitFor(() => expect(sent()).toEqual(['set1']));
  const second = edit(app, storage, 'set2');
  await new Promise((resolve) => setTimeout(resolve));
  lift.afterRun = () => {
    throw new LiftError('refused', 'No such weight.');
  };
  stuck.open();
  expect(await first).toMatchObject({ ok: true });
  expect(await second).toMatchObject({ ok: false, error: 'No such weight.' });
});

test('a sent set the phone could not take off its list counts as waiting until it has, and is not sent again', async () => {
  const { app, storage, disk, kept } = await twoSetsOffline();
  lift.online = true;
  disk.full = true;
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 1, waiting: true });
  lift.workout = null;
  const open = (rev: number) => app.workoutActive(['kg', 'ann', Math.floor(NOW / 3_600_000), rev], store, storage);
  expect(await open(1)).toMatchObject({ queued: 1, waiting: true });
  expect(sent()).toEqual(['set1', 'set2']);
  expect(kept()).toEqual(['set1', 'set2']);
  disk.full = false;
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, waiting: false });
  expect(await open(2)).toMatchObject({ queued: 0 });
  const again = await launch();
  await again.workoutFlush(['ann', true], store, storage);
  expect(sent()).toEqual(['set1', 'set2']);
});

test('a set belongs to the workout on screen, whatever a notification has read since', async () => {
  const { storage, kept } = phone();
  const app = await launch();
  const { sources: notices } = await import('../../mobile/data/notify.ts');
  const hour = Math.floor(NOW / 3_600_000);
  lift.workout = push([set('set1', false)]);
  await app.workoutActive(['kg', 'ann', hour, 1], store, storage);
  lift.workout = { ...push([set('set9', false)]), _id: 'w9' };
  await notices.notifyWorkout(['kg', 'ann', hour, 1], store, storage, {} as NativeModule);
  lift.online = false;
  await edit(app, storage, 'set1');
  lift.online = true;
  await app.workoutDiscard(['w9', 'ann'], store, storage);
  expect(kept()).toEqual(['set1']);
});

test('a set the phone could not save is not written later by someone else signing out', async () => {
  const { storage, disk, kept } = phone();
  const app = await launch();
  const { forgetOutbox } = await import('../../mobile/data/workout.ts');
  lift.online = false;
  const write = gate();
  disk.nextWrite = write.shut.then(() => {
    throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
  });
  const logging = edit(app, storage, 'set1');
  await vi.waitFor(() => expect(disk.nextWrite).toBeNull());
  const forgetting = forgetOutbox(storage, 'bob');
  await new Promise((resolve) => setTimeout(resolve));
  write.open();
  expect(await logging).toMatchObject({ ok: false });
  await forgetting;
  expect(kept()).toEqual([]);
});

test.each(['ann', null])(
  'nothing is logged for a person signing out (%s) while the file is still opening',
  async (who) => {
    const { storage, disk, kept } = await twoSetsOffline();
    const app = await launch();
    const { forgetOutbox } = await import('../../mobile/data/workout.ts');
    const read = gate();
    disk.slow = read.shut;
    const forgetting = forgetOutbox(storage, who);
    const late = edit(app, storage, 'set3');
    read.open();
    await forgetting;
    expect(await late).toMatchObject({ ok: false });
    expect(kept()).toEqual([]);
    await signIn('ann');
    expect(await edit(app, storage, 'set4')).toMatchObject({ ok: true });
  },
);

test.each(['removeExercise', 'swapExercise'])('%s waits until the screen shows the waiting sets', async (name) => {
  const { storage, disk } = await twoSetsOffline();
  disk.locked = true;
  const app = await launch();
  lift.workout = null;
  lift.online = true;
  const open = (rev: number) => app.workoutActive(['kg', 'ann', Math.floor(NOW / 3_600_000), rev], store, storage);
  const change = () => app.workoutEdit([name, '{"workoutExerciseId":"we1"}', ''], store, storage);
  await open(1);
  const refused = await change();
  expect(refused).toMatchObject({ ok: false });
  expect(refused.error).not.toBe('');
  disk.locked = false;
  await app.workoutFlush(['ann', false], store, storage);
  expect(await change()).toMatchObject({ ok: false });
  expect(lift.ran.map((r) => r.name)).not.toContain(`workouts:${name}`);
  await open(2);
  expect(await change()).toMatchObject({ ok: true });
});

test.each(['kept', 'refused'])('finishing waits for a set still being saved on the phone, then %s', async (then) => {
  const { storage, disk } = phone();
  const app = await launch();
  lift.workout = push([set('set1', false)]);
  await app.workoutActive(['kg', 'ann', Math.floor(NOW / 3_600_000), 1], store, storage);
  const write = gate();
  disk.nextWrite = write.shut.then(() => {
    if (then === 'refused') throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
  });
  const logging = edit(app, storage, 'set1');
  await vi.waitFor(() => expect(disk.nextWrite).toBeNull());
  const finish = () => app.workoutFinish(['w1', '', 'ann'], store, storage);
  const finishing = finish();
  await new Promise((resolve) => setTimeout(resolve));
  expect(lift.ran).toEqual([]);
  write.open();
  const kept = then === 'kept';
  expect(await logging).toMatchObject({ ok: kept });
  const finished = await finishing;
  expect(finished).toMatchObject({ ok: kept });
  expect(finished.error === '').toBe(kept);
  const names = () => lift.ran.map((r) => r.name);
  expect(names()).toEqual(kept ? ['workouts:updateSet', 'workouts:finish'] : []);
  if (!kept) expect(await finish()).toMatchObject({ ok: true });
});

test.each(['answered', 'refused'])(
  'a set ticked while the workout is being finished is not taken: %s',
  async (then) => {
    const { storage, kept } = phone();
    const app = await launch();
    const { LiftError } = await import('../../mobile/data/core.ts');
    lift.workout = push([set('set1', true, NOW), set('set2', false)]);
    await app.workoutActive(['kg', 'ann', Math.floor(NOW / 3_600_000), 1], store, storage);
    const log = () =>
      app.workoutLogSet(['set2', '60', '8', '', '', 'weight_reps', 'kg', 'Bench', 'ann', NOW], store, storage);
    const finishAnswer = gate();
    lift.answered = finishAnswer.shut.then(() => {
      if (then === 'refused') throw new LiftError('server', 'Lift had a problem.');
    });
    const finishing = app.workoutFinish(['w1', '', 'ann'], store, storage);
    const early = log();
    await vi.waitFor(() => expect(lift.ran.map((r) => r.name)).toEqual(['workouts:finish']));
    const late = log();
    await new Promise((resolve) => setTimeout(resolve));
    expect(lift.ran.map((r) => r.name)).toEqual(['workouts:finish']);
    finishAnswer.open();
    for (const reply of await Promise.all([early, late]))
      expect(reply).toMatchObject({ ok: false, error: expect.stringContaining('being finished') });
    expect(kept()).toEqual([]);
    expect(await finishing).toMatchObject({ ok: then === 'answered' });
    lift.answered = null;
    expect(await log()).toMatchObject({ ok: true });
  },
);
