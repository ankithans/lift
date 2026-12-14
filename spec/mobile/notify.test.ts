import { getFunctionName, type FunctionReference } from 'convex/server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Storage, Store } from '../../mobile/app.contract.d.ts';
import { localTime, setZone } from '../../mobile/data/core.ts';
import { liveOf, picName, sources } from '../../mobile/data/notify.ts';

const answers = vi.hoisted(() => new Map<string, unknown>());

vi.mock('../../mobile/data/core.ts', async (load) => {
  const core = await load<typeof import('../../mobile/data/core.ts')>();
  return {
    ...core,
    read: (_rev: number, ref: FunctionReference<'query'>, _args: unknown, shape: (v: unknown) => unknown) => {
      const name = getFunctionName(ref);
      if (!answers.has(name)) throw new core.LiftError('refused', `no fixture for ${name}`);
      return shape(answers.get(name));
    },
  };
});

const gym = (start: number, remindMin = 15) => ({
  key: 'gym',
  kind: 'workout',
  title: 'Gym · Upper',
  intent: '',
  start,
  end: start + 60,
  status: 'planned',
  remindMin,
  workout: { rest: false, programDayId: '', status: 'planned' },
});
const day = (date: string, blocks: object[]) => ({ date, mode: 'normal', blocks });

function plan(today: string, days: object[], sent: string[] = [], prefs = ['gym', 'missed']) {
  answers.set('planner:week', { start: today, days });
  answers.set('programs:active', null);
  answers.set('whoop:summary', { days: [] });
  const ask = sources.notifyPlan([today, 'kg', prefs, 1, sent, 1], {} as Store, {} as Storage);
  if (ask instanceof Promise) throw new Error('fixtures answer at once');
  return ask;
}

beforeEach(() => {
  answers.clear();
  setZone('America/New_York', Date.UTC(2026, 2, 1));
});

test('a reminder is at the wall-clock minute on the day the clocks spring forward', () => {
  const p = plan('2026-03-08', [day('2026-03-08', [gym(9 * 60)]), day('2026-03-09', [])]);
  const at = (tag: string) => p.items.find((i) => i.tag === tag)?.at;
  expect(at('gym-2026-03-08')).toBe(Date.UTC(2026, 2, 8, 12, 45));
  expect(at('gym-2026-03-08')).toBe(localTime('2026-03-08', 8 * 60 + 45));
  expect(at('missed-2026-03-08')).toBe(Date.UTC(2026, 2, 9, 0, 30));
});

test('a reminder left out by quiet hours or the daily cap is not among the tags kept scheduled', () => {
  const late = plan('2026-03-04', [day('2026-03-04', [gym(22 * 60 + 30)]), day('2026-03-05', [])]);
  expect(late.items).toEqual([]);
  expect(late.tags).toEqual([]);

  const block = (key: string, start: number) => ({
    key,
    kind: 'focus',
    title: key,
    intent: '',
    start,
    end: start + 30,
    status: 'planned',
    remindMin: 0,
  });
  const busy = plan(
    '2026-03-04',
    [day('2026-03-04', [gym(18 * 60), block('a', 9 * 60), block('b', 10 * 60)]), day('2026-03-05', [])],
    [],
    ['gym', 'missed', 'blocks'],
  );
  expect(busy.items.map((i) => i.tag)).toEqual(['block-2026-03-04-a', 'gym-2026-03-04', 'missed-2026-03-04']);
  expect(busy.tags).toEqual(busy.items.map((i) => i.tag));
});

test('missed-workout checks already sent this week use up its two; a new week has two again', () => {
  const days = [day('2026-03-08', [gym(9 * 60)]), day('2026-03-09', [gym(9 * 60)])];
  const sent = ['missed-2026-03-02|1772497800000', 'missed-2026-03-03|1772584200000'];
  const tags = plan('2026-03-08', days, sent).items.map((i) => i.tag);
  expect(tags).toContain('gym-2026-03-08');
  expect(tags).not.toContain('missed-2026-03-08');
  expect(tags).toContain('missed-2026-03-09');
});

test('a check sent today counts once, for the day after as well as for today', () => {
  const days = [day('2026-03-05', [gym(9 * 60)]), day('2026-03-06', [gym(9 * 60)])];
  const sent = ['missed-2026-03-02|1', 'missed-2026-03-05|2'];
  const tags = plan('2026-03-05', days, sent).items.map((i) => i.tag);
  expect(tags).toContain('missed-2026-03-05');
  expect(tags).not.toContain('missed-2026-03-06');
});

test('a missed-workout check quiet hours leave out does not use up the week', () => {
  const days = [day('2026-03-05', [gym(19 * 60 + 30)]), day('2026-03-06', [gym(9 * 60)])];
  const tags = plan('2026-03-05', days, ['missed-2026-03-02|1']).items.map((i) => i.tag);
  expect(tags).not.toContain('missed-2026-03-05');
  expect(tags).toContain('missed-2026-03-06');
});

const liveView = (restEndsAt = 0) =>
  ({
    has: true,
    id: 'w1',
    title: 'Upper',
    unit: 'kg',
    startedAt: Date.UTC(2026, 2, 4, 17, 0),
    lastAt: Date.UTC(2026, 2, 4, 17, 20),
    restEndsAt,
    restTotal: 120,
    lastSetId: 's1',
    blocks: [
      {
        items: [
          {
            name: 'Bench Press',
            tracking: 'weight_reps',
            repsTarget: 8,
            thumb: 'https://app-static.builtwithscience.com/public/bench.jpg',
            sets: [
              { id: 's1', done: true, nextId: 's2', weight: '80', reps: '8', dur: '', prev: '' },
              { id: 's2', done: false, nextId: '', weight: '80', reps: '8', dur: '', prev: '77.5 × 8' },
            ],
          },
        ],
      },
    ],
  }) as never;

test('during a set, Android’s lock screen counts up from the workout’s start', () => {
  const live = liveOf(liveView());
  expect(live.set.at).toBe(Date.UTC(2026, 2, 4, 17, 0));
  expect(live.rest.at).toBe(null);
  expect(liveOf(liveView(Date.UTC(2026, 2, 4, 17, 22))).rest.at).toBe(Date.UTC(2026, 2, 4, 17, 22));
});

test('the activity names the exercise’s photo once it is kept on the phone, during the set and the rest', () => {
  const url = 'https://app-static.builtwithscience.com/public/bench.jpg';
  expect(liveOf(liveView(), () => '').set.pic).toBe('');
  const live = liveOf(liveView(), (u) => (u === url ? picName(u) : ''));
  expect(live.set.pic).toBe(picName(url));
  expect(live.rest.pic).toBe(picName(url));
  expect(picName(url)).toMatch(/^[0-9a-z]+\.jpg$/);
  expect(picName('https://d1galkkj45ewjs.cloudfront.net/x.png')).toMatch(/\.png$/);
});

test('in a superset, Resume names the exercise the workout moves to, not the first one with sets left', async () => {
  const { currentExercise } = await import('../../mobile/data/workout');
  const set = (id: string, done: boolean, doneAt?: number) => ({ _id: id, done, order: 0, kind: 'working', doneAt });
  const ex = (id: string, name: string, sets: ReturnType<typeof set>[]) => ({
    _id: id,
    exerciseId: id,
    order: 0,
    group: 'A',
    restSec: 90,
    exercise: { _id: id, name, tracking: 'weight_reps' as const },
    sets,
    previous: [],
    best: null,
  });
  const w = {
    _id: 'w',
    title: 'Upper',
    startedAt: 1,
    exercises: [
      ex('a', 'Bench press', [set('a1', true, 10), set('a2', false)]),
      ex('b', 'Chest-supported row', [set('b1', false), set('b2', false)]),
    ],
  };
  expect(currentExercise(w)?.exercise.name).toBe('Chest-supported row');
  w.exercises[1].sets[0] = set('b1', true, 20);
  expect(currentExercise(w)?.exercise.name).toBe('Bench press');
});
