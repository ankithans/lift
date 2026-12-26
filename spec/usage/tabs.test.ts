/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { getFunctionName, makeFunctionReference, type FunctionReference } from 'convex/server';
import type { Value } from 'convex/values';
import { afterEach, expect, test, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import schema from '../../convex/schema';
import { marksArgs } from '../../src/components/activity/marks';
import { weekArgs } from '../../src/components/plan/weekAt';
import { KeptQueries, queryKey } from '../../src/lib/kept';
import { exercise, person, total } from './day';
import { Meter } from './meter';

const modules = import.meta.glob('../../convex/**/*.ts');
afterEach(() => vi.useRealTimers());

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const MIDNIGHT = Date.parse('2026-12-02T00:00:00+05:30');
const EVENING = MIDNIGHT + 18 * 60 * MIN;
const week = Array.from({ length: 8 }, (_, i) => MIDNIGHT + (i - 2) * DAY);
const marks = marksArgs(Math.floor(EVENING / DAY));
const MARKS = [
  ['activity:marks', marks.earlier],
  ['activity:marks', marks.today],
] as const;
const PLAN = [
  ...MARKS,
  ['planner:rhythm', {}],
  ['planner:day', { date: '2026-12-02' }],
  ['planner:day', { date: '2026-12-03' }],
  ['planner:week', weekArgs('2026-11-30', '2026-12-02')],
  ['calendar:status', {}],
] as const;
const SCREENS = {
  today: [
    ...PLAN,
    ['habits:week', { today: '2026-12-02' }],
    ['notes:forDay', { date: '2026-12-02' }],
    ['screen:myLink', {}],
  ],
  plan: PLAN,
  train: [
    ...MARKS,
    ['programs:week', { boundaries: week, now: MIDNIGHT }],
    ['whoop:week', { start: week[0], end: week[7], timezone: 'Asia/Kolkata', todayAt: MIDNIGHT }],
  ],
  progress: [
    ['progress:muscles', { from: week[0], to: week[7] }],
    ['progress:prs', { limit: 50 }],
    ['progress:summary', { weekEnd: week[7], weeks: 12 }],
  ],
  workout: [],
} as const;
type Screen = keyof typeof SCREENS;
type Person = {
  go: (screen: Screen) => Promise<void>;
  wait: (ms: number) => Promise<void>;
  logSet: () => Promise<void>;
};

async function spent(keep: boolean, play: (does: Person) => Promise<void>) {
  vi.useFakeTimers({ now: EVENING });
  const meter = new Meter();
  const t = convexTest(schema, meter.modules(modules));
  const { ann, monday } = await t.run(async (ctx) => {
    const exercises = [];
    for (let i = 0; i < 30; i++) exercises.push(await exercise(ctx, i));
    const ann = await person(ctx, 'ann@example.com', 1, exercises);
    return { ann, monday: ann.dayIds[0] };
  });
  const me = t.withIdentity({ subject: `${ann.userId}|session` });
  const setLogger = (workoutId: string) => async () => {
    const sets = await t.run((ctx) => ctx.db.query('sets').collect());
    const next = sets.find((s) => s.workoutId === workoutId && !s.done);
    if (next) await me.mutation(api.workouts.completeSet, { setId: next._id, weightKg: 60, reps: 10 });
    await meter.settle();
  };

  const busy: Promise<unknown>[] = [];
  const live = new Map<string, { users: number; stop: Promise<() => void> }>();
  const watchQuery = (query: FunctionReference<'query'>, args: Record<string, Value>) => ({
    localQueryResult: () => undefined,
    onUpdate: (changed: () => void) => {
      const key = queryKey(query, args);
      const run = async () => {
        await me.query(query, args);
        if (live.has(key)) changed();
      };
      const sub = live.get(key) ?? { users: 0, stop: meter.subscribe(getFunctionName(query), args, 'me', run) };
      live.set(key, sub);
      busy.push(sub.stop);
      sub.users++;
      return () => {
        if (--sub.users > 0) return;
        live.delete(key);
        busy.push(sub.stop.then((stop) => stop()));
      };
    },
  });
  const kept = new KeptQueries({ watchQuery } as unknown as ConstructorParameters<typeof KeptQueries>[0]);
  const wait = async (ms: number) => {
    await Promise.all(busy.splice(0));
    await vi.advanceTimersByTimeAsync(ms);
    await Promise.all(busy.splice(0));
    await meter.settle();
  };
  let leave: (() => void)[] = [];
  const go = async (screen: Screen) => {
    leave.forEach((release) => release());
    if (screen === 'workout') kept.forget('progress:muscles');
    leave = SCREENS[screen].map(([name, args]) => {
      const release = kept.hold(queryKey(makeFunctionReference<'query'>(name), args));
      return () => release(keep);
    });
    await wait(5_000);
  };

  const earlier = setLogger(await me.mutation(api.workouts.start, { programDayId: monday }));
  for (let i = 0; i < 18; i++) await earlier();
  const logSet = setLogger(await me.mutation(api.workouts.start, { programDayId: ann.dayIds[2] }));
  await wait(MIN);
  meter.tally.clear();
  await play({ go, wait, logSet });
  return total(meter.tally);
}

const lookAround = async ({ go }: Person) => {
  for (const tab of ['today', 'plan', 'train', 'progress'] as const) await go(tab);
};
const train = (restMs: number) => async (does: Person) => {
  await lookAround(does);
  await does.go('workout');
  for (let set = 0; set < 18; set++) {
    await does.wait(restMs);
    await does.logSet();
  }
  await lookAround(does);
};

test.each<[string, number, (does: Person) => Promise<void>]>([
  [
    'going round the four tabs three times',
    0.3,
    async (does) => {
      for (let round = 0; round < 3; round++) await lookAround(does);
    },
  ],
  ['a workout with a set every two minutes', 0.9, train(2 * MIN)],
  ['a workout logged in four minutes', 0.7, train(13_000)],
  [
    'looking at Train after every set',
    0.5,
    async (does) => {
      await lookAround(does);
      for (let set = 0; set < 18; set++) {
        await does.go('workout');
        await does.wait(MIN);
        await does.logSet();
        await does.go('train');
      }
    },
  ],
])('%s: kept tabs read the same as tabs that ask again, in fewer calls', async (what, calls, play) => {
  const asking = await spent(false, play);
  const keeping = await spent(true, play);
  if (process.env.USAGE_TABLE)
    for (const [how, sum] of Object.entries({ asking, keeping }))
      console.log(`${what}, ${how}: ${(sum.mb * 1000).toFixed(1)} KB, ${sum.calls} calls\n${sum.table}`);
  expect(keeping.mb, keeping.table).toBeLessThan(asking.mb * 1.01);
  expect(keeping.calls, keeping.table).toBeLessThan(asking.calls * calls);
});
