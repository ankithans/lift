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
  ended: null as unknown,
  askFails: null as Error | null,
  heard: true,
  asking: async () => {},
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
    askLift: async (_ref: unknown, args: unknown) => {
      if (!lift.online) throw new core.LiftError('offline', 'Can’t reach Lift.');
      await lift.asking();
      if (lift.askFails) throw lift.askFails;
      if (lift.ended) return lift.ended;
      const { workoutId } = args as { workoutId: string };
      const shown = lift.workout as { _id: string } | null;
      if (shown?._id === workoutId) return { ...shown, status: 'active' };
      throw new core.LiftError('refused', 'workouts not found');
    },
    heardFromLift: () => lift.heard,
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
  lift.ended = null;
  lift.askFails = null;
  lift.heard = true;
  lift.asking = async () => {};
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
  await forgetOutbox(storage, 'ann', 9);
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
  const forgetting = module.forgetOutbox(next.storage, 'ann', 9);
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
  await forgetOutbox(storage, 'bob', 9);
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
  await forgetOutbox(storage, 'bob', 9);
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

test('one person’s view does not show what another has waiting, and none of it goes with age', async () => {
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
  expect(kept()).toEqual(['set1', 'set2', 'set2', 'set9']);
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
  const forgetting = forgetOutbox(storage, 'bob', 9);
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
    const forgetting = forgetOutbox(storage, who, 9);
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

test.each(['ann', null])(
  'whoever signs in while the phone is still erasing the sets of %s keeps their own, and their open workout',
  async (who) => {
    const { app, storage, disk, kept } = await twoSetsOffline();
    const { forgetOutbox } = await import('../../mobile/data/workout.ts');
    const write = gate();
    disk.nextWrite = write.shut;
    void edit(app, storage, 'set3');
    await signIn(null);
    const forgetting = forgetOutbox(storage, who, 9);
    await signIn('bob');
    lift.workout = push([set('set4', false)]);
    await app.workoutActive(['kg', 'bob', Math.floor(NOW / 3_600_000), 1], store, storage);
    write.open();
    expect(await forgetting).toBe(true);
    expect(await edit(app, storage, 'set4', '8', 'bob')).toMatchObject({ ok: true });
    expect(kept()).toEqual(['set4']);
    const onDisk = new TextDecoder().decode(await storage.fs.readFile('app:/data/workout-outbox.json'));
    expect(JSON.parse(onDisk)).toMatchObject([{ user: 'bob', workoutId: 'w1' }]);
  },
);

test.each([null, 'bob'])(
  'a set logged after signing in again is kept, though the phone is still erasing the old ones and %s is signed in by then',
  async (next) => {
    const { app, storage, disk, kept } = await twoSetsOffline();
    const { forgetOutbox } = await import('../../mobile/data/workout.ts');
    const write = gate();
    disk.nextWrite = write.shut;
    void edit(app, storage, 'set3');
    await signIn(null);
    const forgetting = forgetOutbox(storage, 'ann', 9);
    await signIn('ann');
    const logging = edit(app, storage, 'set4');
    await vi.waitFor(() => expect(disk.nextWrite).toBe(null));
    await signIn(next);
    write.open();
    expect(await forgetting).toBe(true);
    expect(await logging).toMatchObject({ ok: true });
    expect(kept()).toEqual(['set4']);
    expect(await forgetOutbox(storage, 'ann', 0)).toBe(false);
    expect(await edit(app, storage, 'set5')).toMatchObject({ ok: false });
    expect(kept()).toEqual(['set4']);
  },
);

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

const DAY = 24 * 3_600_000;
async function liftHas(...ids: string[]) {
  const { LiftError } = await import('../../mobile/data/core.ts');
  lift.online = true;
  lift.ran = [];
  lift.afterRun = () => {
    const run = lift.ran.at(-1);
    if (run && !ids.includes((run.args as { setId: string }).setId)) {
      lift.ran.pop();
      throw new LiftError('refused', 'sets not found');
    }
  };
}
async function loggedOffline() {
  const { storage, ...rest } = phone();
  const app = await launch();
  lift.workout = push([set('set1', false), set('set2', false)]);
  await app.workoutActive(['kg', 'ann', Math.floor(NOW / 3_600_000), 1], store, storage);
  lift.online = false;
  await app.workoutLogSet(['set1', '60', '8', '2', '', 'weight_reps', 'kg', 'Bench', 'ann', NOW], store, storage);
  return { storage, ...rest };
}
const openAt = (app: Awaited<ReturnType<typeof launch>>, storage: Storage, at: number, rev = 1) =>
  app.workoutActive(['kg', 'ann', Math.floor(at / 3_600_000), rev], store, storage);
const legs = { ...push([set('set9', false)]), _id: 'w2', title: 'Legs' };

test.each([4, 10])('a set that waited %i days is sent to its workout, still active', async (days) => {
  const { storage, kept } = await loggedOffline();
  const app = await launch();
  await liftHas('set1', 'set2');
  lift.ended = { ...push([set('set1', false)]), status: 'active' };
  lift.workout = null; // the screen has not heard of its workout yet
  await openAt(app, storage, NOW + days * DAY);
  expect(kept()).toEqual(['set1']);
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 0, error: '' });
  expect(sent()).toEqual(['set1']);
  expect(kept()).toEqual([]);
});

test.each([
  [4, 'ended'],
  [10, 'ended'],
  [4, 'was deleted'],
  [0.3, 'was closed by a second workout'],
  [10, 'was closed by a second workout'],
])('a set that waited %f days is kept and shown as not sent when its workout %s', async (days, how) => {
  const { storage, kept } = await loggedOffline();
  await liftHas('set2', 'set9');
  lift.ended = how === 'was deleted' ? null : { ...push([set('set2', true, NOW)]), status: 'completed' };
  lift.workout = how.endsWith('second workout') ? legs : null;
  let app = await launch();
  const at = NOW + days * DAY;
  await openAt(app, storage, at);
  const flushed = await app.workoutFlush(['ann', true], store, storage);
  expect(flushed).toMatchObject({ queued: 0, waiting: false, unsent: 1, error: expect.stringContaining('not sent') });
  app = await launch();
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ unsent: 1, error: '' });
  expect(await openAt(app, storage, at + 30 * DAY, 2)).toMatchObject({
    queued: 0,
    unsent: [{ id: '1', name: 'Bench', text: '60 kg × 8' }],
  });
  expect(sent()).toEqual([]);
  expect(kept()).toEqual(['set1']);
  if (lift.workout) {
    await app.workoutLogSet(['set9', '90', '5', '', '', 'weight_reps', 'kg', 'Squat', 'ann', at], store, storage);
    expect(sent()).toEqual(['set9']);
  }
  await app.workoutDropUnsent(['1', 'bob'], store, storage);
  expect(kept()).toEqual(['set1']);
  await app.workoutDropUnsent(['1', 'ann'], store, storage);
  expect(kept()).toEqual([]);
});

const V1_FILE =
  '[{"name":"completeSet","args":{"setId":"set1","weightKg":60,"reps":8,"rir":2},"id":1,"user":"ann","workoutId":"w1","at":1796029200000},{"name":"updateSet","args":{"setId":"set1","reps":9},"id":2,"user":"ann","workoutId":"w1","at":1796029260000}]';

test.each(['active', 'ended'])('a file app 1.0.0 wrote 4 days ago is read, its workout %s', async (how) => {
  const { storage, kept } = phone();
  await storage.fs.atomicWriteFile('', new TextEncoder().encode(V1_FILE));
  const app = await launch();
  const active = how === 'active';
  await liftHas(...(active ? ['set1', 'set2'] : []));
  lift.workout = push([set('set1', false), set('set2', false)]);
  if (!active) await openAt(app, storage, NOW + 4 * DAY); // what the phone last heard, still with the set
  lift.workout = null;
  await openAt(app, storage, NOW + 4 * DAY, 2);
  lift.ended = active ? { ...push([set('set1', false)]), status: 'active' } : null;
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: active ? 0 : 1 });
  expect(sent()).toEqual(active ? ['set1', 'set1'] : []);
  expect(kept()).toEqual(active ? [] : ['set1', 'set1']);
  if (!active)
    expect((await openAt(app, storage, NOW + 4 * DAY, 3)).unsent).toMatchObject([{ name: 'Bench', text: '60 kg × 9' }]);
});

test.each([
  ['corrected since', 10, 1],
  ['the same already', 8, 0],
])('a waiting set never overwrites a newer one in an ended workout: %s', async (_how, reps, cards) => {
  const { storage, kept } = await loggedOffline();
  const app = await launch();
  await liftHas('set1');
  lift.workout = null;
  lift.ended = {
    ...push([{ ...set('set1', true, NOW), weightKg: 60, reps, rir: 2 }]),
    status: 'completed',
  };
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: cards });
  expect(sent()).toEqual([]);
  expect(kept()).toHaveLength(cards);
});

test('changes to one set are sent together to an ended workout that still has it untouched', async () => {
  const { storage, kept } = phone();
  await storage.fs.atomicWriteFile('', new TextEncoder().encode(V1_FILE));
  const app = await launch();
  await liftHas('set1');
  lift.ended = { ...push([set('set1', false)]), status: 'completed' };
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 0 });
  expect(sent()).toEqual(['set1', 'set1']);
  expect(kept()).toEqual([]);
});

test('a set kept as not sent is not shown as logged if its workout comes back', async () => {
  const { storage } = await loggedOffline();
  const app = await launch();
  await liftHas('set2');
  await app.workoutFlush(['ann', true], store, storage);
  lift.workout = push([set('set1', false), set('set2', false)]);
  const view = await openAt(app, storage, NOW);
  expect(view.blocks[0].items[0].sets.map((s) => s.done)).toEqual([false, false]);
  expect(view.unsent).toHaveLength(1);
});

test('an un-ticked set of an ended workout is not un-ticked later, over what Lift has', async () => {
  const { storage, kept } = phone();
  const app = await launch();
  lift.workout = push([set('set1', true, NOW)]);
  await openAt(app, storage, NOW);
  lift.online = false;
  await app.workoutUnlogSet(['set1', 'ann', NOW], store, storage);
  await liftHas('set1');
  lift.workout = null;
  lift.ended = { ...push([set('set1', true, NOW)]), status: 'completed' };
  const again = await launch();
  expect(await again.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 1 });
  expect(sent()).toEqual([]);
  expect(kept()).toEqual(['set1']);
});

test.each(['the workout answer', 'the send'])(
  'sets waiting nine days are sent, whichever comes first: %s',
  async (first) => {
    const { storage, kept } = await twoSetsOffline();
    const app = await launch();
    lift.online = true;
    lift.workout = null;
    if (first === 'the workout answer') await openAt(app, storage, NOW + 9 * DAY);
    await app.workoutFlush(['ann', false], store, storage);
    expect(sent()).toEqual(['set1', 'set2']);
    expect(kept()).toEqual([]);
  },
);

test('corrections to sets Lift no longer has are kept, with the exercise named as unknown', async () => {
  const { storage, kept } = await twoSetsOffline();
  const app = await launch();
  await liftHas();
  lift.workout = null;
  expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 0, unsent: 2 });
  expect(kept()).toEqual(['set1', 'set2']);
  expect((await openAt(app, storage, NOW)).unsent[0]).toMatchObject({ name: 'Exercise unknown', text: '8 reps' });
});

test('a set app 1.0.0 kept, which something newer in Lift holds back, is named by Lift’s own copy of the workout', async () => {
  const { storage } = phone();
  await storage.fs.atomicWriteFile('', new TextEncoder().encode(V1_FILE));
  const app = await launch();
  await liftHas('set1');
  lift.workout = null;
  lift.ended = { ...push([{ ...set('set1', true, NOW), weightKg: 60, reps: 12 }]), status: 'completed' };
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 1 });
  expect((await openAt(app, storage, NOW)).unsent).toMatchObject([{ name: 'Bench', text: '60 kg × 9' }]);
  const again = await launch();
  expect((await openAt(again, storage, NOW)).unsent).toMatchObject([{ name: 'Bench' }]);
});

test('the name Lift gave a kept set outlives another set being saved at that moment', async () => {
  const { disk, storage } = phone();
  await storage.fs.atomicWriteFile('', new TextEncoder().encode(V1_FILE));
  const app = await launch();
  await liftHas('set1');
  lift.workout = null;
  lift.ended = { ...push([{ ...set('set1', true, NOW), weightKg: 60, reps: 12 }]), status: 'completed' };
  const [asked, saving] = [gate(), gate()];
  const asking = vi.fn(() => asked.shut);
  lift.asking = asking;
  const flushing = app.workoutFlush(['ann', true], store, storage);
  await vi.waitFor(() => expect(asking).toHaveBeenCalled());
  disk.nextWrite = saving.shut;
  const editing = edit(app, storage, 'set2');
  await vi.waitFor(() => expect(disk.nextWrite).toBeNull());
  asked.open();
  await new Promise((resolve) => setTimeout(resolve));
  saving.open();
  await Promise.all([flushing, editing]);
  const { unsent } = await openAt(app, storage, NOW);
  expect(unsent.find((s) => s.text === '60 kg × 9')).toMatchObject({ name: 'Bench' });
});

const oneTick = JSON.stringify(JSON.parse(V1_FILE).slice(0, 1));
test.each([
  ['Lift never got it', []],
  ['Lift has it', [{ ...set('set1', true, NOW), weightKg: 60, reps: 8, rir: 2 }]],
])('one tick from a finished workout, nine days old, with the session ended: %s', async (_how, theirs) => {
  const { storage, kept } = phone();
  await storage.fs.atomicWriteFile('', new TextEncoder().encode(oneTick));
  const app = await launch();
  await signIn(null);
  const { sources: notices } = await import('../../mobile/data/notify.ts');
  const at = NOW + 9 * DAY;
  await liftHas(...theirs.map((s) => s._id));
  lift.workout = null;
  lift.ended = { ...push([...theirs, set('set2', true, NOW)]), status: 'completed' };
  await notices.notifyWorkout(['kg', 'ann', Math.floor(at / 3_600_000), 1], store, storage, {} as NativeModule);
  await openAt(app, storage, at);
  expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 1, unsent: 0 });
  expect(sent()).toEqual([]);
  expect(kept()).toEqual(['set1']);

  await signIn('ann');
  await openAt(app, storage, at, 2);
  const gone = theirs.length === 0;
  expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 0, unsent: gone ? 1 : 0 });
  expect(kept()).toEqual(gone ? ['set1'] : []);
  const { unsent } = await openAt(app, storage, at, 3);
  if (gone)
    expect(unsent).toMatchObject([
      { name: 'Exercise unknown', text: '60 kg × 8', when: expect.stringMatching(/^30 Nov, \d\d:\d\d · Push$/) },
    ]);
  else expect(unsent).toEqual([]);
});

test('a waiting set waits if Lift can’t say what it has, and is not sent over a newer one in an active workout', async () => {
  const { storage, kept } = await loggedOffline();
  const app = await launch();
  const { LiftError } = await import('../../mobile/data/core.ts');
  await liftHas('set1');
  lift.askFails = new LiftError('refused', 'Not signed in');
  expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 1, unsent: 0 });
  lift.askFails = new LiftError('refused', 'Something else');
  expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 1, unsent: 0 });
  expect(kept()).toEqual(['set1']);
  lift.askFails = null;
  lift.ended = { ...push([{ ...set('set1', true, NOW), weightKg: 60, reps: 10 }]), status: 'active' };
  expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 0, unsent: 1 });
  expect(sent()).toEqual([]);
  expect((await openAt(app, storage, NOW)).unsent).toMatchObject([{ name: 'Bench', text: '60 kg × 8' }]);
});

test('a set whose exercise or set the person deleted on this phone needs no card', async () => {
  for (const by of ['exercise', 'set']) {
    const { storage, kept } = phone();
    const app = await launch();
    const { LiftError } = await import('../../mobile/data/core.ts');
    lift.afterRun = () => {};
    lift.workout = push([set('set1', false)]);
    await openAt(app, storage, NOW);
    lift.online = false;
    await app.workoutLogSet(['set1', '60', '8', '', '', 'weight_reps', 'kg', 'Bench', 'ann', NOW], store, storage);
    expect(kept()).toEqual(['set1']);
    lift.online = true;
    lift.afterRun = () => {
      if (lift.ran.at(-1)?.name === 'workouts:completeSet') throw new LiftError('server', 'Lift had a problem.');
    };
    const removed =
      by === 'set'
        ? await app.workoutRemoveSet(['set1', 'ann'], store, storage)
        : await app.workoutEdit(['removeExercise', '{"workoutExerciseId":"we1"}', ''], store, storage);
    expect(removed).toMatchObject({ ok: true });
    expect(kept()).toEqual([]);
    expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 0, unsent: 0 });
  }
});

test('a set that can’t be sent does not hold back the ones behind it', async () => {
  const { storage, kept } = await twoSetsOffline();
  const app = await launch();
  await liftHas('set2');
  expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 0, unsent: 1 });
  expect(sent()).toEqual(['set2']);
  expect(kept()).toEqual(['set1']);
});

test('a tick taken back before Lift got either says so on its card', async () => {
  const { storage } = await loggedOffline();
  let app = await launch();
  await app.workoutUnlogSet(['set1', 'ann', NOW], store, storage);
  await liftHas();
  app = await launch();
  await app.workoutFlush(['ann', false], store, storage);
  lift.workout = null;
  expect((await openAt(app, storage, NOW)).unsent).toMatchObject([{ id: '1', text: 'Not done' }]);
});

test.each([
  ['the same', 9, 0],
  ['different', 10, 1],
])('a waiting tick and its correction are one set, and what Lift has is %s', async (_how, reps, cards) => {
  const { storage, kept } = await loggedOffline();
  let app = await launch();
  await edit(app, storage, 'set1', '9');
  expect(kept()).toEqual(['set1', 'set1']);
  await liftHas('set1');
  lift.workout = null;
  lift.ended = { ...push([{ ...set('set1', true, NOW), weightKg: 60, reps, rir: 2 }]), status: 'completed' };
  app = await launch();
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: cards });
  expect(sent()).toEqual([]);
  expect((await openAt(app, storage, NOW)).unsent.map((c) => c.text)).toEqual(cards ? ['60 kg × 9'] : []);
  expect(kept()).toHaveLength(2 * cards);
});

const squats = (sets: object[]) => {
  const w = push(sets);
  const exercise = { _id: 'ex2', name: 'Squat', tracking: 'weight_reps' };
  return { ...w, exercises: [{ ...w.exercises[0], exerciseId: 'ex2', exercise }] };
};

test.each(['active', 'completed'])(
  'a set waiting for an exercise swapped for another elsewhere is not logged under that one: %s',
  async (status) => {
    const { storage, kept } = await loggedOffline();
    let app = await launch();
    await openAt(app, storage, NOW);
    await edit(app, storage, 'set1', '9');
    await liftHas('set1');
    const swapped = squats([set('set1', false), set('set2', false)]);
    lift.workout = status === 'active' ? swapped : null;
    lift.ended = { ...swapped, status };
    const before = await openAt(app, storage, NOW, 2);
    if (status === 'active') expect(before.blocks[0].items[0].sets.map((s) => s.done)).toEqual([false, false]);
    expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 1 });
    expect(sent()).toEqual([]);
    app = await launch();
    const [card, ...others] = (await openAt(app, storage, NOW, 3)).unsent;
    expect(card).toMatchObject({ name: 'Bench', text: '60 kg × 9' });
    expect(others).toEqual([]);
    if (status === 'active') {
      await app.workoutLogSet(['set1', '90', '5', '', '', 'weight_reps', 'kg', 'Squat', 'ann', NOW], store, storage);
      expect(sent()).toEqual(['set1']);
      await app.workoutRemoveSet(['set1', 'ann'], store, storage);
      expect((await openAt(app, storage, NOW, 4)).unsent).toMatchObject([{ name: 'Bench', text: '60 kg × 9' }]);
    }
    await app.workoutDropUnsent([card.id, 'ann'], store, storage);
    expect(kept()).toEqual([]);
  },
);

test('a set ticked before Lift is heard from on a new connection is checked first', async () => {
  const { storage } = phone();
  const app = await launch();
  lift.workout = push([set('set1', false)]);
  await openAt(app, storage, NOW);
  lift.ended = { ...squats([set('set1', false)]), status: 'active' };
  lift.heard = false;
  const tick = () =>
    app.workoutLogSet(['set1', '60', '8', '', '', 'weight_reps', 'kg', 'Bench', 'ann', NOW], store, storage);
  expect(await tick()).toMatchObject({ ok: false, error: expect.stringContaining('not sent') });
  expect(sent()).toEqual([]);
  lift.heard = true;
  lift.askFails = new Error('not asked for a tap on what Lift just said');
  expect(await tick()).toMatchObject({ ok: true, queued: false });
});

test('a set waiting while its exercise is swapped on this phone is logged under the new one', async () => {
  const { storage, kept } = await loggedOffline();
  const app = await launch();
  await openAt(app, storage, NOW);
  await liftHas('set1');
  lift.afterRun = () => {
    if (lift.ran.at(-1)?.name === 'workouts:swapExercise') lift.workout = squats([set('set1', false)]);
  };
  const swap = app.workoutEdit(['swapExercise', '{"workoutExerciseId":"we1","exerciseId":"ex2"}', ''], store, storage);
  const flushed = app.workoutFlush(['ann', true], store, storage);
  expect(await swap).toMatchObject({ ok: true });
  expect(await flushed).toMatchObject({ queued: 0, unsent: 0 });
  expect(lift.ran.map((r) => r.name)).toEqual(['workouts:swapExercise', 'workouts:completeSet']);
  expect(kept()).toEqual([]);
});

test('a set is not judged by what Lift tells the next person to sign in', async () => {
  const { storage, kept } = await loggedOffline();
  const app = await launch();
  await liftHas('set1');
  lift.workout = null;
  lift.asking = () => signIn('bob');
  expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 1, unsent: 0 });
  expect(sent()).toEqual([]);
  expect(kept()).toEqual(['set1']);
});

const lifted = (weightKg: number, reps: number) => ({ ...set('set1', true, NOW), weightKg, reps });
test.each([
  ['as the phone last saw it', lifted(60, 8), ['set1', 'set1'], 0],
  ['with the first of the two, whose answer was lost', lifted(60, 9), ['set1'], 0],
  ['with both already', lifted(62.5, 9), [], 0],
  ['corrected elsewhere since', lifted(60, 12), [], 1],
])('corrections made offline to a done set of an active workout, which Lift has %s', async (_how, is, sends, cards) => {
  const { storage, kept } = phone();
  let app = await launch();
  lift.workout = push([lifted(60, 8)]);
  await openAt(app, storage, NOW);
  lift.online = false;
  await edit(app, storage, 'set1', '9');
  await app.workoutEditSet(['set1', 'weight', '62.5001', 'weight_reps', 'kg', 'ann', NOW], store, storage);
  await liftHas('set1');
  lift.workout = push([is]);
  lift.afterRun = () => {
    if (lift.ran.length === 1) lift.workout = push([lifted(60, 9)]);
  };
  app = await launch();
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: cards });
  expect(sent()).toEqual(sends);
  expect(kept()).toHaveLength(2 * cards);
});

test('an exercise swapped elsewhere while the phone is sending takes no more of its waiting sets', async () => {
  const { storage } = await loggedOffline();
  const app = await launch();
  await openAt(app, storage, NOW);
  await app.workoutLogSet(['set2', '60', '7', '', '', 'weight_reps', 'kg', 'Bench', 'ann', NOW], store, storage);
  lift.online = true;
  lift.afterRun = () => {
    lift.workout = squats([lifted(60, 8), set('set2', false)]);
  };
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 1 });
  expect(sent()).toEqual(['set1']);
  expect((await openAt(app, storage, NOW, 2)).unsent).toMatchObject([{ name: 'Bench', text: '60 kg × 7' }]);
});

test('a set ticked while others are being sent is checked too, and one ticked alone is not held up', async () => {
  const { storage } = await loggedOffline();
  const app = await launch();
  await openAt(app, storage, NOW);
  lift.online = true;
  const first = gate();
  lift.answered = first.shut;
  const flushing = app.workoutFlush(['ann', true], store, storage);
  await vi.waitFor(() => expect(sent()).toEqual(['set1']));
  const tick = app.workoutLogSet(['set2', '60', '7', '', '', 'weight_reps', 'kg', 'Bench', 'ann', NOW], store, storage);
  await vi.waitFor(async () => expect((await openAt(app, storage, NOW, 2)).queued).toBe(2));
  lift.workout = squats([lifted(60, 8), set('set2', false)]);
  first.open();
  await flushing;
  expect(await tick).toMatchObject({ ok: false, error: expect.stringContaining('not sent') });
  expect(sent()).toEqual(['set1']);
});

test('a correction to a set just sent is sent too, though the screen has not read the set again', async () => {
  const { storage, kept } = phone();
  let app = await launch();
  lift.workout = push([set('set1', false)]);
  await openAt(app, storage, NOW);
  await app.workoutLogSet(['set1', '60', '8', '', '', 'weight_reps', 'kg', 'Bench', 'ann', NOW], store, storage);
  lift.online = false;
  await edit(app, storage, 'set1', '9');
  await liftHas('set1');
  lift.workout = push([lifted(60, 8)]);
  app = await launch();
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 0 });
  expect(sent()).toEqual(['set1']);
  expect(kept()).toEqual([]);
});

test('numbers typed offline for an open set do not change it once it was logged elsewhere', async () => {
  const { storage } = phone();
  const app = await launch();
  lift.workout = push([{ ...lifted(60, 8), done: false }]);
  await openAt(app, storage, NOW);
  lift.online = false;
  await edit(app, storage, 'set1', '9');
  await liftHas('set1');
  lift.workout = push([lifted(60, 8)]);
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 1 });
  expect(sent()).toEqual([]);
});

const names = () => lift.ran.map((r) => r.name.replace('workouts:', ''));

test('a tick whose answer was lost is not sent again before its correction', async () => {
  const { storage, kept } = await loggedOffline();
  const app = await launch();
  await openAt(app, storage, NOW);
  await edit(app, storage, 'set1', '9');
  await liftHas('set1');
  lift.workout = push([{ ...lifted(60, 8), rir: 2 }]);
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 0 });
  expect(names()).toEqual(['updateSet']);
  expect(kept()).toEqual([]);
});

const open = (values: object) => ({ ...set('set1', false), ...values });
test.each([
  ['swapped for another exercise', () => squats([open({})]), 1],
  ['given other numbers', () => push([open({ weightKg: 60, reps: 12 })]), 1],
  ['left alone', () => push([open({ weightKg: 60, reps: 8 })]), 0],
])('a set typed and then ticked offline, and between the two writes %s', async (_how, then, cards) => {
  const { storage } = phone();
  const app = await launch();
  lift.workout = push([open({ weightKg: 60 })]);
  await openAt(app, storage, NOW);
  lift.online = false;
  await edit(app, storage, 'set1', '8');
  await app.workoutLogSet(['set1', '60', '8', '', '', 'weight_reps', 'kg', 'Bench', 'ann', NOW], store, storage);
  lift.online = true;
  lift.afterRun = () => {
    if (lift.ran.length === 1) lift.workout = then();
  };
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: cards });
  expect(names()).toEqual(cards ? ['updateSet'] : ['updateSet', 'completeSet']);
});

test.each([
  ['logged with other numbers and un-ticked', { weightKg: 65, reps: 10 }, 1],
  ['given the same numbers', { weightKg: 60 }, 0],
  ['left alone', {}, 0],
])('a set ticked offline, which elsewhere was %s', async (_how, values, cards) => {
  const { storage, kept } = await loggedOffline();
  const app = await launch();
  await liftHas('set1');
  lift.workout = push([open(values)]);
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: cards });
  expect(sent()).toEqual(cards ? [] : ['set1']);
  expect(kept()).toHaveLength(cards);
});

test('numbers Lift rounds are not taken for newer ones', async () => {
  const { storage } = phone();
  const app = await launch();
  lift.workout = push([lifted(60, 8)]);
  await openAt(app, storage, NOW);
  lift.online = false;
  await edit(app, storage, 'set1', '8.6');
  await app.workoutEditSet(['set1', 'weight', '62.5', 'weight_reps', 'kg', 'ann', NOW], store, storage);
  await liftHas('set1');
  lift.workout = push([lifted(60, 9)]);
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 0 });
  expect(lift.ran.map((r) => r.args)).toEqual([{ setId: 'set1', weightKg: 62.5 }]);
});

test.each([
  ['app 1.0.0', 'active'],
  ['app 1.0.0', 'completed'],
  ['this app', 'completed'],
])('a tick and its correction from %s both go to an open set, once Lift shows the first: %s', async (by, status) => {
  const { storage, kept } = by === 'this app' ? await loggedOffline() : phone();
  let app = await launch();
  if (by === 'this app') {
    await openAt(app, storage, NOW);
    await edit(app, storage, 'set1', '9');
  } else await storage.fs.atomicWriteFile('', new TextEncoder().encode(V1_FILE));
  app = await launch();
  lift.online = true;
  lift.workout = null;
  lift.ended = { ...push([open({})]), status };
  lift.afterRun = () => {
    lift.ended = { ...push([{ ...lifted(60, 8), rir: 2 }]), status };
  };
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 0 });
  expect(names()).toEqual(['completeSet', 'updateSet']);
  expect(kept()).toEqual([]);
});

test('a tick taken back offline does not un-tick the same set logged elsewhere since', async () => {
  const { storage, kept } = await loggedOffline();
  const app = await launch();
  await openAt(app, storage, NOW);
  await app.workoutUnlogSet(['set1', 'ann', NOW], store, storage);
  await liftHas('set1');
  lift.workout = push([{ ...lifted(60, 8), rir: 2 }]);
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 1 });
  expect(sent()).toEqual([]);
  expect((await openAt(app, storage, NOW, 2)).unsent).toMatchObject([{ name: 'Bench', text: 'Not done' }]);
  expect(kept()).toEqual(['set1', 'set1']);
});

test.each([
  ['as it was', NOW, 0],
  ['un-ticked and logged again with the same numbers', NOW + 60_000, 1],
])('a set un-ticked offline, which Lift has %s', async (_how, doneAt, cards) => {
  const { storage, kept } = phone();
  const app = await launch();
  lift.workout = push([lifted(60, 8)]);
  await openAt(app, storage, NOW);
  lift.online = false;
  await app.workoutUnlogSet(['set1', 'ann', NOW], store, storage);
  await liftHas('set1');
  lift.workout = push([{ ...lifted(60, 8), doneAt }]);
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: cards });
  expect(names()).toEqual(cards ? [] : ['uncompleteSet']);
  expect(kept()).toHaveLength(cards);
});

test.each([
  ['un-ticked and logged again since', { doneAt: NOW + 60_000 }, [], 1],
  ['left alone', {}, ['uncompleteSet'], 0],
])(
  'a done set corrected there and back and un-ticked offline, which elsewhere was %s',
  async (_how, is, ran, cards) => {
    const { storage } = phone();
    const app = await launch();
    lift.workout = push([lifted(60, 8)]);
    await openAt(app, storage, NOW);
    lift.online = false;
    await edit(app, storage, 'set1', '9');
    await edit(app, storage, 'set1', '8');
    await app.workoutUnlogSet(['set1', 'ann', NOW], store, storage);
    await liftHas('set1');
    lift.workout = push([{ ...lifted(60, 8), ...is }]);
    expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: cards });
    expect(names()).toEqual(ran);
  },
);

test('a tick made and taken back offline leaves the set open in Lift', async () => {
  const { storage, kept } = await loggedOffline();
  const app = await launch();
  await openAt(app, storage, NOW);
  await app.workoutUnlogSet(['set1', 'ann', NOW], store, storage);
  await liftHas('set1');
  lift.afterRun = () => {
    if (lift.ran.length === 1) lift.workout = push([{ ...lifted(60, 8), rir: 2, doneAt: NOW + 60_000 }]);
  };
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 0 });
  expect(names()).toEqual(['completeSet', 'uncompleteSet']);
  expect(kept()).toEqual([]);
});

test('an undo is not sent to a set logged elsewhere between the numbers and the tick', async () => {
  const { storage } = phone();
  const app = await launch();
  lift.workout = push([open({ weightKg: 60 })]);
  await openAt(app, storage, NOW);
  lift.online = false;
  await edit(app, storage, 'set1', '8');
  await app.workoutLogSet(['set1', '60', '8', '', '', 'weight_reps', 'kg', 'Bench', 'ann', NOW], store, storage);
  await app.workoutUnlogSet(['set1', 'ann', NOW], store, storage);
  lift.online = true;
  lift.afterRun = () => {
    lift.workout = push([lifted(60, 8)]);
  };
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 1 });
  expect(names()).toEqual(['updateSet']);
});

/** Lift keeps each write to its one set, stamping a tick with its own time; `then` runs after each answer. */
function liftKeeps(first: object, then = (_runs: number) => {}) {
  let is: Record<string, unknown> = { ...set('set1', false), ...first };
  lift.workout = push([is]);
  lift.afterRun = () => {
    const { args } = lift.ran[lift.ran.length - 1];
    const name = names().at(-1);
    is = { ...is, ...(args as object) };
    if (name === 'completeSet') is = { ...is, done: true, doneAt: is.doneAt ?? NOW + 3_600_000 + lift.ran.length };
    if (name === 'uncompleteSet') is = { ...is, done: false, doneAt: undefined };
    lift.workout = push([is]);
    then(lift.ran.length);
  };
  return { done: () => is.done };
}
/** Taps on the one set, a minute apart unless the view's clock stood still: a tick, an un-tick, or new reps. */
async function taps(app: Awaited<ReturnType<typeof launch>>, storage: Storage, all: string[], apart = 60_000) {
  for (const [i, tap] of all.entries()) {
    const at = NOW + i * apart;
    if (tap === 'tick')
      await app.workoutLogSet(['set1', '60', '8', '', '', 'weight_reps', 'kg', 'Bench', 'ann', at], store, storage);
    else if (tap === 'un-tick') await app.workoutUnlogSet(['set1', 'ann', at], store, storage);
    else await app.workoutEditSet(['set1', 'reps', tap, 'weight_reps', 'kg', 'ann', at], store, storage);
  }
}

test('a tick taken back before its answer is back is taken back in Lift too', async () => {
  const { storage, kept } = phone();
  const app = await launch();
  const there = liftKeeps({});
  await openAt(app, storage, NOW);
  const answer = gate();
  lift.answered = answer.shut;
  const tick = taps(app, storage, ['tick']);
  await vi.waitFor(() => expect(names()).toEqual(['completeSet']));
  const back = app.workoutUnlogSet(['set1', 'ann', NOW + 5000], store, storage);
  await vi.waitFor(() => expect(kept()).toEqual(['set1', 'set1']));
  answer.open();
  await tick;
  expect(await back).toMatchObject({ ok: true, error: '', queued: false });
  expect(there.done()).toBe(false);
  expect((await openAt(app, storage, NOW, 2)).unsent).toEqual([]);
});

const TAPS = [
  ['tick, un-tick', {}, ['tick', 'un-tick']],
  ['tick, un-tick, tick, un-tick', {}, ['tick', 'un-tick', 'tick', 'un-tick']],
  ['tick, reps 9, reps 8, un-tick', {}, ['tick', '9', '8', 'un-tick']],
  ['un-tick, tick, un-tick', lifted(60, 8), ['un-tick', 'tick', 'un-tick']],
] as const;
test.each(
  TAPS.flatMap(([title, first, all]) =>
    ['holds', 'drops after each answer', 'drops, and the app is killed, after each answer'].map(
      (how) => [title, how, first, all] as const,
    ),
  ).flatMap((tapped) => [[...tapped, 60_000] as const, [...tapped, 0] as const]),
)(
  'taps offline on one set (%s) leave it open in Lift, when the connection %s',
  async (_title, how, first, all, apart) => {
    const { storage, kept } = phone();
    let app = await launch();
    const there = liftKeeps(first, () => {
      lift.online = how === 'holds';
    });
    await openAt(app, storage, NOW);
    lift.online = false;
    await taps(app, storage, [...all], apart);
    let flushed;
    for (let i = 0; i < 5; i++) {
      if (how.includes('killed')) app = await launch();
      lift.online = true;
      flushed = await app.workoutFlush(['ann', true], store, storage);
    }
    expect(flushed).toMatchObject({ queued: 0, unsent: 0 });
    expect(there.done()).toBe(false);
    expect(names().at(-1)).toBe('uncompleteSet');
    expect(kept()).toEqual([]);
  },
);

test('a tick from elsewhere, un-ticked offline after corrections there and back, is not undone once logged again', async () => {
  const { storage } = phone();
  const app = await launch();
  liftKeeps(lifted(60, 8));
  await openAt(app, storage, NOW);
  lift.online = false;
  await taps(app, storage, ['9', '8', 'un-tick']);
  lift.online = true;
  lift.asking = async () => {
    lift.online = false;
  };
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 1, unsent: 0 });
  lift.asking = async () => {};
  lift.online = true;
  lift.workout = push([{ ...lifted(60, 8), doneAt: NOW + 600_000 }]);
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 1 });
  expect(names()).toEqual([]);
});

test('a tick this phone sent, logged elsewhere since with other numbers, is not taken back', async () => {
  const { storage } = phone();
  const app = await launch();
  liftKeeps({}, () => {
    lift.online = false;
  });
  await openAt(app, storage, NOW);
  lift.online = false;
  await taps(app, storage, ['tick', 'un-tick']);
  lift.online = true;
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 1, unsent: 0 });
  lift.online = true;
  lift.workout = push([lifted(60, 10)]);
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 1 });
  expect(names()).toEqual(['completeSet']);
});

test('a tick Lift has from elsewhere is not taken for this phone’s, though it had the same numbers', async () => {
  const { storage } = phone();
  const app = await launch();
  liftKeeps({});
  await openAt(app, storage, NOW);
  lift.online = false;
  await taps(app, storage, ['tick', '9']);
  lift.online = true;
  lift.workout = push([{ ...lifted(60, 8), doneAt: NOW + 30_000 }]);
  let looks = 0;
  lift.asking = async () => {
    if (++looks === 1) lift.online = false;
  };
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 1, unsent: 0 });
  await app.workoutUnlogSet(['set1', 'ann', NOW + 120_000], store, storage);
  lift.online = true;
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 1 });
  expect(names()).toEqual([]);
});

test.each([
  ['sent', {}, ['tick']],
  ['already in Lift', lifted(60, 8), ['un-tick', 'tick']],
])('a tick %s is taken back offline before the screen has read it again', async (_how, first, before) => {
  const { storage } = phone();
  const app = await launch();
  const there = liftKeeps(first);
  await openAt(app, storage, NOW);
  lift.online = false;
  await taps(app, storage, before);
  lift.online = true;
  await app.workoutFlush(['ann', true], store, storage);
  expect(there.done()).toBe(true);
  lift.online = false;
  await taps(app, storage, ['un-tick']);
  lift.online = true;
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ queued: 0, unsent: 0 });
  expect(there.done()).toBe(false);
});

test('a good tick says nothing of another set that was kept as not sent before it', async () => {
  const { storage } = await loggedOffline();
  const app = await launch();
  await liftHas('set2', 'set9');
  lift.workout = legs;
  lift.ended = { ...push([set('set2', true, NOW)]), status: 'completed' };
  await openAt(app, storage, NOW);
  expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 0, unsent: 1 });
  const tick = await app.workoutLogSet(
    ['set9', '90', '5', '', '', 'weight_reps', 'kg', 'Squat', 'ann', NOW],
    store,
    storage,
  );
  expect(tick).toMatchObject({ ok: true, error: '' });
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({ unsent: 1, error: '' });
});

test('a good tick says nothing of a set refused before it; the next send of what waited does', async () => {
  const { app, storage } = await twoSetsOffline();
  const { LiftError } = await import('../../mobile/data/core.ts');
  lift.online = true;
  lift.workout = null;
  lift.afterRun = () => {
    if (sent().at(-1) !== 'set9') throw new LiftError('refused', 'That set was already removed.');
  };
  await app.workoutFlush(['ann', false], store, storage);
  expect(await edit(app, storage, 'set9')).toMatchObject({ ok: true, error: '' });
  lift.workout = legs;
  expect(await openAt(app, storage, NOW)).toMatchObject({ queued: 0, untold: true });
  expect(await app.workoutFlush(['ann', true], store, storage)).toMatchObject({
    error: 'That set was already removed.',
  });
  expect(await openAt(app, storage, NOW, 2)).toMatchObject({ untold: false });
});
