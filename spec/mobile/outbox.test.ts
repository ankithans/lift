// The set outbox (mobile/data/workout.ts) when saving it on the phone fails, the case
// spec/tla/Outbox_writefail.cfg finds: saveOutbox swallows the error, so an edit the screen shows as
// kept lives only in memory, and an op Lift already ran stays on disk to be sent again later.
// Both are pinned with test.fails until the outbox stops ignoring a failed save.
import { getFunctionName, type FunctionReference } from 'convex/server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Storage, Store } from '../../mobile/app.contract.d.ts';

const lift = vi.hoisted(() => ({
  online: true,
  ran: [] as { name: string; args: unknown }[],
  afterRun: () => {},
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

test.fails('an edit the screen kept offline reaches Lift after a relaunch, though saving it failed', async () => {
  const { disk, storage } = phone();
  let app = await launch();
  lift.online = false;
  disk.full = true;
  const reply = await app.workoutEditSet(['set1', 'reps', '8', 'weight_reps', 'kg', 'ann', NOW], store, storage);
  expect(reply).toMatchObject({ ok: true, queued: true });

  disk.full = false;
  lift.online = true;
  app = await launch();
  await app.workoutFlush(['ann'], store, storage);
  expect(lift.ran).toEqual([{ name: 'workouts:updateSet', args: { setId: 'set1', reps: 8 } }]);
});

test.fails('after a relaunch, an op Lift already ran is not sent again over a newer edit', async () => {
  const { disk, storage } = phone();
  let app = await launch();
  lift.afterRun = () => {
    disk.full = true;
  };
  await app.workoutLogSet(['set1', '60', '8', '', '', 'weight_reps', 'kg', 'Bench', 'ann', NOW], store, storage);
  await app.workoutUnlogSet(['set1', 'ann', NOW + 60_000], store, storage);
  expect(lift.ran.map((r) => r.name)).toEqual(['workouts:completeSet', 'workouts:uncompleteSet']);

  disk.full = false;
  lift.afterRun = () => {};
  app = await launch();
  await app.workoutFlush(['ann'], store, storage);
  expect(lift.ran.at(-1)?.name).toBe('workouts:uncompleteSet');
});
