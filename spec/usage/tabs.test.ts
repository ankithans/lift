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
const whoop = (start: number, end: number) => ({ start, end, timezone: 'Asia/Kolkata', todayAt: MIDNIGHT });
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
    ['whoop:week', whoop(MIDNIGHT - DAY / 2, MIDNIGHT + DAY / 2)],
    ['notes:forDay', { date: '2026-12-02' }],
    ['screen:myLink', {}],
  ],
  plan: PLAN,
  train: [...MARKS, ['programs:week', { boundaries: week, now: MIDNIGHT }], ['whoop:week', whoop(week[0], week[7])]],
  progress: [
    ['progress:muscles', { from: week[0], to: week[7] }],
    ['progress:prs', { limit: 50 }],
    ['progress:summary', { weekEnd: week[7], weeks: 12 }],
  ],
  workout: [],
} as const;
const ASKED_EACH_TIME: Record<string, [string, Record<string, Value>][]> = {
  workout: [
    ['workouts:active', {}],
    ['music:connections', {}],
  ],
};
const SETS = 18;
type Screen = keyof typeof SCREENS;
type Person = {
  go: (screen: Screen) => Promise<void>;
  wait: (ms: number) => Promise<void>;
  start: () => Promise<void>;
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
    if (!next) throw new Error('no set left to log');
    await me.mutation(api.workouts.completeSet, { setId: next._id, weightKg: 60, reps: 10 });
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
  const online = {
    connectionState: () => ({ isWebSocketConnected: true }),
    subscribeToConnectionState: () => () => {},
  };
  const kept = new KeptQueries({ watchQuery, ...online } as unknown as ConstructorParameters<typeof KeptQueries>[0]);
  const wait = async (ms: number) => {
    await Promise.all(busy.splice(0));
    await vi.advanceTimersByTimeAsync(ms);
    await Promise.all(busy.splice(0));
    await meter.settle();
  };
  let leave: (() => void)[] = [];
  let workout = '';
  let visits = 0;
  const go = async (screen: Screen) => {
    leave.forEach((release) => release());
    if (screen === 'workout') kept.forget('progress:muscles');
    const hold = (name: string, args: Record<string, Value>, stays: boolean) => {
      const release = kept.hold(queryKey(makeFunctionReference<'query'>(name), args));
      return () => release(stays);
    };
    const ask = (name: string, args: Record<string, Value>) =>
      watchQuery(makeFunctionReference<'query'>(name), args).onUpdate(() => {});
    leave = SCREENS[screen].map(([name, args]) => hold(name, args, keep));
    if (screen === 'train')
      leave.push(workout ? hold('workouts:active', {}, keep) : hold('programs:day', { dayId: ann.dayIds[2] }, keep));
    if (screen === 'train')
      leave.push(ask('workouts:list', { paginationOpts: { numItems: 1, cursor: null, id: ++visits } }));
    leave.push(...(ASKED_EACH_TIME[screen] ?? []).map(([name, args]) => ask(name, args)));
    await wait(5_000);
  };

  const earlier = await me.mutation(api.workouts.start, { programDayId: monday });
  for (let i = 0; i < SETS; i++) await setLogger(earlier)();
  await me.mutation(api.workouts.finish, { workoutId: earlier });
  await meter.settle();
  await wait(MIN);
  meter.tally.clear();
  const start = async () => {
    workout = await me.mutation(api.workouts.start, { programDayId: ann.dayIds[2] });
    await meter.settle();
  };
  await play({ go, wait, start, logSet: () => setLogger(workout)() });
  return { ...total(meter.tally), sets: meter.tally.get('workouts:completeSet')?.calls ?? 0 };
}

const lookAround = async ({ go }: Person) => {
  for (const tab of ['today', 'plan', 'train', 'progress'] as const) await go(tab);
};
const train = (restMs: number) => async (does: Person) => {
  await lookAround(does);
  await does.start();
  await does.go('workout');
  for (let set = 0; set < SETS; set++) {
    await does.wait(restMs);
    await does.logSet();
  }
  await lookAround(does);
};

test.each<[string, number, number, (does: Person) => Promise<void>]>([
  [
    'going round the four tabs three times',
    0,
    0.35,
    async (does) => {
      for (let round = 0; round < 3; round++) await lookAround(does);
    },
  ],
  ['a workout with a set every two minutes', SETS, 0.95, train(2 * MIN)],
  ['a workout logged in four minutes', SETS, 0.8, train(13_000)],
  [
    'looking at Train after every set',
    SETS,
    0.65,
    async (does) => {
      await lookAround(does);
      await does.start();
      for (let set = 0; set < SETS; set++) {
        await does.go('workout');
        await does.wait(MIN);
        await does.logSet();
        await does.go('train');
      }
    },
  ],
])('%s: kept tabs ask in fewer calls, and read at most a workout’s start more', async (what, sets, calls, play) => {
  const asking = await spent(false, play);
  const keeping = await spent(true, play);
  if (process.env.USAGE_TABLE)
    for (const [how, sum] of Object.entries({ asking, keeping }))
      console.log(`${what}, ${how}: ${(sum.mb * 1000).toFixed(1)} KB, ${sum.calls} calls\n${sum.table}`);
  expect([asking.sets, keeping.sets]).toEqual([sets, sets]);
  expect(keeping.mb - asking.mb, keeping.table).toBeLessThan(0.04);
  expect(keeping.calls, keeping.table).toBeLessThan(asking.calls * calls);
});
