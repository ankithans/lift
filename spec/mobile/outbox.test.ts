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
      return null;
    },
    read: <T>(_rev: number, _ref: unknown, _args: unknown, shape: (v: never) => T) => shape(lift.workout as never),
  };
});

function phone() {
  let file: Uint8Array | null = null;
  const disk = { full: false };
  const fs = {
    readFile: async (_path: string) => {
      if (!file) throw Object.assign(new Error('no such file'), { code: 'ENOENT' });
      return file.slice().buffer;
    },
    atomicWriteFile: async (_path: string, data: ArrayBuffer | Uint8Array) => {
      if (disk.full) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
      file = new Uint8Array(data);
    },
  };
  return { disk, storage: { fs } as Storage };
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
