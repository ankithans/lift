import { getFunctionName, type FunctionReference } from 'convex/server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Storage, Store } from '../../mobile/app.contract.d.ts';
import { sources } from '../../mobile/data/notify.ts';

const answers = vi.hoisted(() => new Map<string, unknown>());
const reads = vi.hoisted(() => new Set<string>());
vi.mock('../../mobile/data/core.ts', async (load) => ({
  ...(await load<typeof import('../../mobile/data/core.ts')>()),
  read: (_rev: number, ref: FunctionReference<'query'>, _args: unknown, shape: (v: unknown) => unknown) => {
    const name = getFunctionName(ref);
    reads.add(name);
    return shape(answers.get(name));
  },
}));

const date = '2026-12-07';
const gym = {
  key: 'gym',
  kind: 'workout',
  title: 'Gym · Upper',
  start: 1080,
  end: 1140,
  status: 'planned',
  workout: { rest: false, programDayId: 'upper', status: 'planned' },
};
function plan(blocks: object[], prefs: string[]) {
  answers.set('planner:week', { days: [{ date, mode: 'normal', blocks }] });
  return sources.notifyPlan([date, 'kg', prefs, 1, [], 1], {} as Store, {} as Storage);
}

beforeEach(() => {
  reads.clear();
  answers.set('whoop:summary', { days: [{ date, recovery: 42 }] });
  const first = { exercise: { name: 'Bench press' }, last: { sets: [{ weightKg: 85, reps: 6 }] } };
  answers.set('programs:active', { days: [{ _id: 'upper', exercises: [first] }] });
});

test('choosing no reminder for a gym block leaves only the independent evening check', async () => {
  const p = await plan([gym], ['gym', 'missed']);
  expect(p.tags).toEqual([`missed-${date}`]);
});

test('gym previews keep the lineup without reading recovery or including previous weights', async () => {
  const p = await plan([{ ...gym, remindMin: 0 }], ['gym']);
  expect(p.items).toMatchObject([{ title: 'Gym at 18:00 · Upper', body: 'Bench press', navigate: '/day/upper' }]);
  expect(reads.has('whoop:summary')).toBe(false);
});

test('block previews contain the time range and leave the private note in Lift', async () => {
  const block = {
    key: 'a',
    kind: 'block',
    title: 'Appointment',
    intent: 'Private details',
    start: 540,
    end: 600,
    status: 'planned',
    remindMin: 5,
  };
  const p = await plan([block], ['blocks']);
  expect(p.items).toMatchObject([{ title: 'Appointment at 09:00', body: '09:00–10:00', navigate: '/today/block/a' }]);
  expect(p.digest).not.toContain(block.intent);
  expect([...reads]).toEqual(['planner:week']);
});

test('turning off all planned alerts can clear old tags without waiting for a network request', async () => {
  const p = await plan([gym], ['live', 'open']);
  expect(p.tags).toEqual([]);
  expect(reads.size).toBe(0);
});
