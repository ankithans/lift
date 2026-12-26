// The set outbox (mobile/data/workout.ts) when saving it on the phone fails, the case
// spec/tla/Outbox_writefail.cfg finds: an edit is acknowledged only once it is on the phone's disk
// or with Lift, so a relaunch never loses one the screen showed as kept, nor replays an older op
// over a newer edit.
import { getFunctionName, type FunctionReference } from 'convex/server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Storage, Store } from '../../mobile/app.contract.d.ts';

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
    mutate: async (ref: FunctionReference<'mutation'>, args: unknown) => {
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
  const disk = { full: false, locked: false, slow: null as Promise<void> | null };
  const fs = {
    readFile: async (_path: string) => {
      await disk.slow;
      if (disk.locked) throw Object.assign(new Error('not permitted'), { code: 'EPERM' });
      if (!file) throw Object.assign(new Error('no such file'), { code: 'ENOENT' });
      return file.slice().buffer;
    },
    atomicWriteFile: async (_path: string, data: ArrayBuffer | Uint8Array) => {
      if (disk.full) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
      file = new Uint8Array(data);
    },
  };
  const kept = () => (file ? (JSON.parse(new TextDecoder().decode(file)) as { args: { setId: string } }[]) : []);
  return { disk, storage: { fs } as Storage, kept: () => kept().map((op) => op.args.setId) };
}

/** A fresh copy of the data module: the app killed and opened again. */
async function launch() {
  vi.resetModules();
  return (await import('../../mobile/data/workout.ts')).sources;
}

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

test('a set completed offline is the workout’s last set, at the time it was logged', async () => {
  const set = (id: string, done: boolean, doneAt?: number) => ({
    _id: id,
    done,
    order: id === 'set1' ? 0 : 1,
    kind: 'working',
    ...(doneAt ? { doneAt } : {}),
  });
  lift.workout = {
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
        sets: [set('set1', true, NOW - 600_000), set('set2', false)],
        previous: [],
        best: null,
      },
    ],
  };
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
  expect(await app.workoutFlush(['ann', false], store, storage)).toMatchObject({ queued: 1 });

  const refused = await edit(app, storage, 'set3');
  expect(refused).toMatchObject({ ok: false, queued: false });
  expect(refused.error).not.toBe('');
  expect(await app.workoutFinish(['w1', '', 'ann'], store, storage)).toMatchObject({ ok: false });
  expect(kept()).toEqual(['set1', 'set2']);
  expect(lift.ran).toEqual([]);

  disk.locked = false;
  expect(await edit(app, storage, 'set3')).toMatchObject({ ok: true, queued: false });
  expect(sent()).toEqual(['set1', 'set2', 'set3']);
  expect(kept()).toEqual([]);
});

test('the workout still opens while the phone cannot read its waiting sets, and shows them once it can', async () => {
  const { storage, disk } = await twoSetsOffline();
  disk.locked = true;
  const app = await launch();
  lift.workout = null;
  const open = (rev: number) => app.workoutActive(['kg', 'ann', Math.floor(NOW / 3_600_000), rev], store, storage);
  expect(await open(1)).toMatchObject({ queued: 0 });
  disk.locked = false;
  expect(await open(2)).toMatchObject({ queued: 2 });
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

test.each(['before', 'after'])(
  'an answer that arrives %s the next person’s sets are read erases nobody’s, nor mixes them',
  async (when) => {
    const { app, storage, disk, kept } = await twoSetsOffline();
    const gate = () => {
      let open = () => {};
      const shut = new Promise<void>((resolve) => (open = resolve));
      return { open, shut };
    };
    const [answer, read] = [gate(), gate()];
    lift.online = true;
    lift.answered = answer.shut;
    const flushing = app.workoutFlush(['ann', false], store, storage);
    await vi.waitFor(() => expect(sent()).toEqual(['set1']));
    const late = edit(app, storage, 'set3');
    await Promise.resolve();

    disk.slow = read.shut;
    const bob = edit(app, storage, 'set9', '5', 'bob');
    const reads = async () => {
      read.open();
      await new Promise((resolve) => setTimeout(resolve));
    };
    if (when === 'after') await reads();
    answer.open();
    await flushing;
    expect(kept()).toContain('set2');
    await reads();
    expect(await bob).toMatchObject({ ok: true, queued: false });
    expect(await late).toMatchObject({ ok: false });
    expect(sent()).toEqual(['set1', 'set9']);
    expect(kept()).toEqual(when === 'after' ? ['set2'] : ['set1', 'set2']);
  },
);
