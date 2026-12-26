/// <reference types="vite/client" />
// What the phone's widgets read of Lift: `widgetsSync` (mobile/data/widgets.ts) asks the real backend
// (convex/, in memory) through the usage meter. The snapshot is right and the cost is that of a week,
// however many workouts came before.
import { convexTest } from 'convex-test';
import { makeFunctionReference, getFunctionName, type FunctionReference } from 'convex/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Storage, Store } from '../../mobile/app.contract.d.ts';
import type { Id } from '../../convex/_generated/dataModel';
import schema from '../../convex/schema';
import { Meter } from '../usage/meter';

type Ask = (name: string, args: Record<string, unknown>) => Promise<unknown>;
const lift = vi.hoisted(() => ({ ask: null as Ask | null }));

vi.mock('../../mobile/data/core.ts', async (load) => ({
  ...(await load<typeof import('../../mobile/data/core.ts')>()),
  read: async (
    _rev: number,
    ref: FunctionReference<'query'>,
    args: Record<string, unknown>,
    shape: (v: unknown) => unknown,
  ) => shape(await lift.ask!(getFunctionName(ref), args)),
}));

const modules = import.meta.glob('../../convex/**/*.ts');
const DAY = 86_400_000;
const TODAY = '2026-12-02';
const MONDAY = Date.parse('2026-11-30T00:00:00+05:30');

type Status = 'active' | 'completed' | 'discarded';
type Session = { at: number; status?: Status; volumeKg?: number };

async function person(sessions: Session[]) {
  const meter = new Meter();
  const t = convexTest(schema, meter.modules(modules));
  const { userId, workouts } = await t.run(async (ctx) => {
    const me = await ctx.db.insert('users', { email: 'ann@example.com' });
    await ctx.db.insert('profiles', {
      userId: me,
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 120,
      onboardedAt: 1,
      timezone: 'Asia/Kolkata',
    });
    const ids: Id<'workouts'>[] = [];
    for (const { at, status = 'completed', volumeKg = 9000 } of sessions)
      ids.push(
        await ctx.db.insert('workouts', {
          userId: me,
          title: 'Push',
          status,
          startedAt: at,
          ...(status === 'active' ? {} : { finishedAt: at + 3_600_000 }),
          source: 'user',
          stats: { durationSec: 3600, sets: 18, reps: 180, volumeKg, prs: 0 },
        }),
      );
    return { userId: me, workouts: ids };
  });
  return { meter, workouts, me: t.withIdentity({ subject: `${userId}|session` }) };
}

async function sync(sessions: Session[], unknown = '') {
  const { meter, me } = await person(sessions);
  lift.ask = async (name, args) => {
    if (name === unknown) throw new Error(`Could not find public function for '${name}'`);
    return await me.query(makeFunctionReference<'query'>(name), args);
  };
  let file = '';
  const storage = {
    fs: {
      atomicWriteFile: async (_path: string, data: Uint8Array) => {
        file = new TextDecoder().decode(data);
      },
    },
  } as unknown as Storage;
  vi.resetModules();
  const { openWidgets, sources } = await import('../../mobile/data/widgets.ts');
  openWidgets();
  expect(await sources.widgetsSync([1, TODAY, 'kg', 1, 'ios'], {} as Store, storage)).toEqual({ saved: true });
  const read = Object.fromEntries([...meter.tally].map(([name, x]) => [name, x.read]));
  return { snapshot: JSON.parse(file), week: JSON.parse(file).week, read };
}

const thisWeek: Session[] = [{ at: MONDAY + DAY / 2, volumeKg: 4000 }];
const lastWeek: Session[] = [
  { at: MONDAY - 7 * DAY, volumeKg: 5000 },
  { at: MONDAY - 1, volumeKg: 1200 },
];
const older = (n: number): Session[] =>
  Array.from({ length: n }, (_, i) => ({ at: MONDAY - 7 * DAY - 1 - i * 2 * DAY, volumeKg: 7777 }));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe("the widgets' sync", () => {
  test('reads the same bytes after three weeks of workouts and after three years', { timeout: 60_000 }, async () => {
    const few = await sync([...older(10), ...lastWeek, ...thisWeek]);
    const many = await sync([...older(600), ...lastWeek, ...thisWeek]);
    expect(many.snapshot).toEqual(few.snapshot);
    expect(many.read).toEqual(few.read);
    expect(Object.keys(few.read)).toEqual(expect.arrayContaining(['programs:week', 'progress:muscles']));
  });

  test("last week's totals are asked for again when last week changes, not when another week does", async () => {
    const { meter, me, workouts } = await person([...older(1), ...lastWeek, ...thisWeek]);
    const [before, last, , now] = workouts;
    const args = { weekEnd: MONDAY, weeks: 1 };
    const weeks = makeFunctionReference<'query'>('progress:weeks');
    await meter.subscribe('progress:weeks', args, 'ann', () => me.query(weeks, args));
    const asked = async (workoutId: Id<'workouts'>) => {
      const calls = () => meter.tally.get('progress:weeks')?.calls ?? 0;
      const were = calls();
      await me.mutation(makeFunctionReference<'mutation'>('workouts:remove'), { workoutId });
      await meter.settle();
      return calls() - were;
    };
    expect(await asked(before)).toBe(0);
    expect(await asked(now)).toBe(0);
    expect(await asked(last)).toBeGreaterThan(0);
  });

  test("counts last week from its first midnight to this week's, and only what was finished", async () => {
    const { week } = await sync([
      ...older(5),
      ...lastWeek,
      { at: MONDAY - 3 * DAY, status: 'discarded', volumeKg: 300 },
      { at: MONDAY - 2 * DAY, status: 'active', volumeKg: 300 },
      ...thisWeek,
    ]);
    expect(week).toMatchObject({ midnight: MONDAY, lastVolume: '6,200 kg', volume: '4,000 kg', sets: 18 });
  });

  test('says nothing of a last week with no workouts, whatever came before it', async () => {
    const { week } = await sync([...older(5), ...thisWeek]);
    expect(week).toMatchObject({ midnight: MONDAY, lastVolume: '', volume: '4,000 kg', sets: 18 });
  });

  test("against a Lift that does not know progress:weeks yet, only last week's volume is missing", async () => {
    const known = await sync([...lastWeek, ...thisWeek]);
    const older = await sync([...lastWeek, ...thisWeek], 'progress:weeks');
    expect(known.week.lastVolume).toBe('6,200 kg');
    expect(older.snapshot).toEqual({ ...known.snapshot, week: { ...known.week, lastVolume: '' } });
  });

  test('keeps every answer it asks for on the phone, so a dropped connection does not blank a widget', async () => {
    const { answerKey } = await import('../../mobile/data/answers.ts');
    const { read } = await sync(thisWeek);
    expect(Object.keys(read).filter((name) => !answerKey(name, {}))).toEqual([]);
  });
});
