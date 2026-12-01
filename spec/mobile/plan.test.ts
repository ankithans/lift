import { getFunctionName, type FunctionReference } from 'convex/server';
import { expect, test, vi } from 'vitest';
import type { Storage, Store } from '../../mobile/app.contract.d.ts';

const lift = vi.hoisted(() => ({
  online: true,
  ran: [] as { name: string; args: unknown }[],
}));

const DATE = '2026-01-05';
const SNAPSHOT = { blocks: [], mode: 'normal' };

vi.mock('../../mobile/data/core.ts', async (load) => {
  const core = await load<typeof import('../../mobile/data/core.ts')>();
  return {
    ...core,
    mutate: async (ref: FunctionReference<'mutation'>, args: unknown) => {
      if (!lift.online) throw new core.LiftError('offline', 'Can’t reach Lift.');
      lift.ran.push({ name: getFunctionName(ref), args });
      return null;
    },
    read: <T>(_rev: number, _ref: unknown, _args: unknown, shape: (v: never) => T) =>
      shape({
        date: DATE,
        blocks: [],
        busy: [],
        mode: 'normal',
        custom: false,
        closedAt: null,
        note: null,
        snapshot: SNAPSHOT,
      } as never),
  };
});

const store = {} as Store;
const storage = {} as Storage;

test('an Undo that fails keeps its snapshot and its Undo, and a retry restores the day', async () => {
  const plan = (await import('../../mobile/data/plan.ts')).sources;
  plan.planDay([DATE, DATE, 1], store, storage);
  await plan.planStatus([DATE, 'k1', 'done', 'Deep focus'], store, storage);
  const offered = plan.planNotice([1], store, storage) as { id: string; message: string; undo: boolean };
  expect(offered).toMatchObject({ message: 'Deep focus done', undo: true });

  lift.online = false;
  const failed = await plan.planUndo([offered.id], store, storage);
  expect(failed.ok).toBe(false);
  expect(plan.planNotice([1], store, storage)).toEqual(offered);

  lift.online = true;
  const undone = await plan.planUndo([offered.id], store, storage);
  expect(undone.ok).toBe(true);
  expect(lift.ran.at(-1)).toEqual({ name: 'planner:restoreDay', args: { date: DATE, snapshot: SNAPSHOT } });
  expect(plan.planNotice([1], store, storage)).toMatchObject({ message: 'Undone', undo: false });
});
