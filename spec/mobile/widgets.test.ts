// The widgets' timelines (mobile/data/widget-timeline.ts) and the snapshot the app writes for them
// (mobile/data/widgets.ts): an entry per block boundary, the right state at each instant, and a
// snapshot that a refresh reads back as the same day.
import fc from 'fast-check';
import { getFunctionName, type FunctionReference } from 'convex/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Storage, Store } from '../../mobile/app.contract.d.ts';
import {
  clockTimeline,
  nowNextTimeline,
  readinessTimeline,
  sessionTimeline,
  SIGNED_OUT,
  weekTimeline,
  type Snapshot,
  type SnapSession,
} from '../../mobile/data/widget-timeline.ts';

const answers = vi.hoisted(() => new Map<string, (args: Record<string, unknown>) => unknown>());

vi.mock('../../mobile/data/core.ts', async (load) => {
  const core = await load<typeof import('../../mobile/data/core.ts')>();
  return {
    ...core,
    read: (
      _rev: number,
      ref: FunctionReference<'query'>,
      args: Record<string, unknown>,
      shape: (v: unknown) => unknown,
    ) => {
      const answer = answers.get(getFunctionName(ref));
      if (!answer) throw new core.LiftError('refused', `no fixture for ${getFunctionName(ref)}`);
      return shape(answer(args));
    },
  };
});

const MIN = 60_000;
const DAY = 1440 * MIN;
const MIDNIGHT = Date.UTC(2026, 10, 30) - 330 * MIN;

const block = (key: string, title: string, start: number, end: number, extra: object = {}) => ({
  key,
  title,
  intent: '',
  start,
  end,
  status: 'planned' as const,
  area: 7,
  todosDone: 0,
  todosTotal: 0,
  ...extra,
});

const session = (i: number, extra: Partial<SnapSession> = {}): SnapSession => ({
  date: `2026-11-${30 + i > 30 ? `0${i}` : '30'}`.replace('2026-11-0', '2026-12-0'),
  midnight: MIDNIGHT + i * DAY,
  weekday: (1 + i) % 7,
  status: i === 0 ? 'today' : 'upcoming',
  rest: false,
  title: `Day ${i}`,
  dayId: `d${i}`,
  at: -1,
  exercises: [{ name: 'Bench press', scheme: '4×8', load: '80 kg' }],
  count: 5,
  minutes: 50,
  done: '',
  prs: 0,
  ...extra,
});

function snapshot(extra: Partial<Snapshot> = {}): Snapshot {
  return {
    v: 1,
    signedIn: true,
    apple: true,
    days: [
      {
        date: '2026-11-30',
        midnight: MIDNIGHT,
        mode: 'normal',
        blocks: [
          block('a', 'Morning routine', 420, 480, { status: 'done' }),
          block('b', 'Deep work', 540, 750, { intent: 'Ship widget timelines', todosDone: 1, todosTotal: 3 }),
          block('c', 'Lunch', 750, 810),
          block('d', 'Gym', 1050, 1140),
        ],
      },
      { date: '2026-12-01', midnight: MIDNIGHT + DAY, mode: 'normal', blocks: [block('e', 'Wake', 420, 450)] },
    ],
    sessions: Array.from({ length: 14 }, (_, i) => session(i, i % 2 ? { rest: true, dayId: '', title: 'Rest' } : {})),
    active: null,
    whoop: {
      connected: true,
      days: [
        { date: '2026-11-29', recovery: 55, hrv: 50, rhr: 52, sleepHours: 6.5, strain: 10 },
        { date: '2026-11-30', recovery: 67, hrv: 54, rhr: 49, sleepHours: 7.2, strain: 8.4 },
      ],
    },
    week: {
      midnight: MIDNIGHT,
      end: MIDNIGHT + 7 * DAY,
      number: 49,
      done: 3,
      planned: 4,
      nextPlanned: 5,
      sets: 71,
      volume: '18.2k kg',
      prs: 2,
      muscles: [{ name: 'Chest', done: 9, target: 12 }],
    },
    ...extra,
  };
}

describe('Now & Next', () => {
  test('an entry at now, at every block boundary still ahead, and at the midnights', () => {
    const now = MIDNIGHT + 600 * MIN;
    const dates = nowNextTimeline(snapshot(), now).map((e) => (e.date - MIDNIGHT) / MIN);
    expect(dates).toEqual([600, 750, 810, 1050, 1140, 1440, 1440 + 420, 1440 + 450, 2880]);
  });

  test('inside a block: its title, till its end, its todos and its tap; then what comes next', () => {
    const [first] = nowNextTimeline(snapshot(), MIDNIGHT + 600 * MIN);
    expect(first.props).toMatchObject({
      state: 'now',
      title: 'Deep work',
      till: 'till 12:30',
      intent: 'Ship widget timelines',
      todos: '1/3',
      link: '/today/block/b',
      done: 1,
      total: 4,
    });
    expect(first.props.next.map((n) => `${n.at} ${n.title}`)).toEqual(['12:30 Lunch', '17:30 Gym', '7:00 Wake']);
    expect(first.props.next[2].day).toBe('Tomorrow');
  });

  test('between blocks it is free till the next one; after the last, the day is done', () => {
    const free = nowNextTimeline(snapshot(), MIDNIGHT + 900 * MIN)[0].props;
    expect(free).toMatchObject({ state: 'free', title: 'Free', till: 'till 17:30', link: '/today/block/d' });
    const over = nowNextTimeline(snapshot(), MIDNIGHT + 1200 * MIN)[0].props;
    expect(over).toMatchObject({ state: 'over', title: 'Day done', inline: 'Tomorrow 7:00 Wake' });
  });

  test('a block done early frees the rest of its slot', () => {
    const s = snapshot();
    s.days[0].blocks[1].status = 'done';
    expect(nowNextTimeline(s, MIDNIGHT + 600 * MIN)[0].props).toMatchObject({
      state: 'free',
      till: 'till 12:30',
      done: 2,
    });
  });

  test('at midnight tomorrow becomes today; a day off and a signed-out phone say so', () => {
    const entries = nowNextTimeline(snapshot(), MIDNIGHT + 1200 * MIN);
    const midnight = entries.find((e) => e.date === MIDNIGHT + DAY);
    expect(midnight?.props).toMatchObject({ state: 'free', till: 'till 7:00' });
    const off = snapshot();
    off.days[0].mode = 'off';
    expect(nowNextTimeline(off, MIDNIGHT + 600 * MIN)[0].props.state).toBe('off');
    expect(nowNextTimeline(SIGNED_OUT, MIDNIGHT)[0].props.state).toBe('out');
  });

  test('every timeline is one to a hundred entries, dated strictly increasing, from now', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 0, max: 1430 }), fc.integer({ min: 1, max: 300 })), { maxLength: 80 }),
        fc.integer({ min: -DAY, max: 3 * DAY }),
        (spans, offset) => {
          const s = snapshot();
          s.days[0].blocks = spans
            .map(([start, length], i) => block(`k${i}`, `B${i}`, start, Math.min(1440, start + length)))
            .sort((a, b) => a.start - b.start);
          const now = MIDNIGHT + offset;
          for (const t of [
            clockTimeline(s, now),
            nowNextTimeline(s, now),
            sessionTimeline(s, now),
            readinessTimeline(s, now),
            weekTimeline(s, now),
          ]) {
            expect(t.length).toBeGreaterThanOrEqual(1);
            expect(t.length).toBeLessThanOrEqual(100);
            expect(t[0].date).toBe(now);
            t.forEach((e, i) => i && expect(e.date).toBeGreaterThan(t[i - 1].date));
          }
        },
      ),
    );
  });
});

describe('Clock', () => {
  const minutes = (dates: number[]) => dates.map((d) => (d - MIDNIGHT) / MIN);

  test('the hand moves every five minutes for three hours, then every quarter hour, and at every boundary', () => {
    const now = MIDNIGHT + 602 * MIN;
    const entries = clockTimeline(snapshot(), now);
    const at = minutes(entries.map((e) => e.date));
    expect(at.slice(0, 5)).toEqual([602, 605, 610, 615, 620]);
    expect(at).toContain(750);
    expect(at).toContain(810);
    expect(at).toContain(1050);
    expect(at).toContain(1140);
    const later = at.filter((m) => m > 602 + 180 && ![810, 1050, 1140, 1440].includes(m));
    expect(later.every((m) => m % 15 === 0)).toBe(true);
    at.forEach((m, i) => i && expect(m - at[i - 1]).toBeLessThanOrEqual(15));
    expect(entries.map((e) => e.props.n)).toEqual(at.map((m) => m % 1440));
  });

  test('in a block: its title in its area, the minutes left, and the next; the arcs are the live blocks', () => {
    const s = snapshot();
    s.days[0].blocks[2].status = 'skipped';
    const [first] = clockTimeline(s, MIDNIGHT + 600 * MIN);
    expect(first.props).toMatchObject({
      state: 'now',
      n: 600,
      midnight: MIDNIGHT,
      title: 'Deep work',
      area: 7,
      left: '2h 30m left',
      next: '17:30 Gym',
      link: '/',
    });
    expect(first.props.blocks.map((b) => b.key)).toEqual(['a', 'b', 'd']);
  });

  test('between blocks it is free with the next one named; after the last, the day is done', () => {
    const free = clockTimeline(snapshot(), MIDNIGHT + 1000 * MIN)[0].props;
    expect(free).toMatchObject({ state: 'free', left: 'Free · next in 50m', next: 'Gym', nextArea: 7 });
    const over = clockTimeline(snapshot(), MIDNIGHT + 1200 * MIN)[0].props;
    expect(over).toMatchObject({ state: 'over', title: 'Day done', after: 'Tomorrow 7:00 · Wake' });
  });

  test('at midnight the dial turns to the next day and the time counts from its midnight', () => {
    const entries = clockTimeline(snapshot(), MIDNIGHT + 1430 * MIN);
    const midnight = entries.find((e) => e.date === MIDNIGHT + DAY);
    expect(midnight?.props).toMatchObject({ n: 0, midnight: MIDNIGHT + DAY, state: 'free', next: 'Wake' });
    expect(midnight?.props.blocks.map((b) => b.key)).toEqual(['e']);
    const before = entries.find((e) => e.date === MIDNIGHT + 1435 * MIN);
    expect(before?.props).toMatchObject({ n: 1435, midnight: MIDNIGHT });
  });

  test('past the snapshot the hand still tells the time; signed out asks to open Lift', () => {
    const beyond = clockTimeline(snapshot(), MIDNIGHT + 3 * DAY + 90 * MIN)[0].props;
    expect(beyond).toMatchObject({ state: 'empty', n: 90, midnight: MIDNIGHT + 3 * DAY, blocks: [] });
    expect(clockTimeline(SIGNED_OUT, MIDNIGHT)[0].props.state).toBe('out');
  });
});

describe('Next Session, Readiness, Training Week', () => {
  test('a training day lists its exercises and taps through to the day; a rest day names the next', () => {
    const s = snapshot();
    expect(sessionTimeline(s, MIDNIGHT + 60 * MIN)[0].props).toMatchObject({
      state: 'today',
      title: 'Day 0',
      label: 'Today',
      link: '/day/d0',
    });
    s.sessions[0].status = 'missed';
    const rest = sessionTimeline(s, MIDNIGHT + DAY + 60 * MIN)[0].props;
    expect(rest).toMatchObject({ state: 'rest', title: 'Rest day', label: 'Day 2 · Tomorrow', link: '/day/d2' });
    expect(rest.week.map((d) => d.mark)).toEqual(['missed', 'rest', 'plan', 'rest', 'plan', 'rest', 'plan']);
  });

  test('a workout in progress is shown above all, with its sets and a tap back into it', () => {
    const s = snapshot({
      active: { title: 'Push A', startedAt: 5, exercise: 'Bench press', set: 3, sets: 5, doneSets: 7, totalSets: 18 },
    });
    expect(sessionTimeline(s, MIDNIGHT)[0].props).toMatchObject({
      state: 'active',
      summary: 'Bench press · set 3 of 5',
      startedAt: 5,
      link: '/workout',
    });
  });

  test('recovery with its band and change since yesterday; pending after midnight, never blank', () => {
    const [today, tomorrow] = readinessTimeline(snapshot(), MIDNIGHT + 600 * MIN);
    expect(today.props).toMatchObject({
      state: 'scored',
      value: '67%',
      band: 3,
      delta: '+12',
      hrv: '54',
      sleep: '7h 12m',
    });
    expect(tomorrow.props).toMatchObject({ state: 'pending', value: '—' });
    expect(readinessTimeline(snapshot({ whoop: { connected: false, days: [] } }), MIDNIGHT)[0].props.state).toBe('off');
  });

  test('the week counts sessions and sets, and starts again on its last midnight', () => {
    const [now, monday] = weekTimeline(snapshot(), MIDNIGHT + 600 * MIN);
    expect(now.props).toMatchObject({ sessions: '3/4', sets: '71 sets', prs: 2, label: 'Week 49' });
    expect(now.props.muscles[0]).toMatchObject({ name: 'Chest', count: '9/12', frac: 0.75 });
    expect(monday.date).toBe(MIDNIGHT + 7 * DAY);
    expect(monday.props).toMatchObject({ sessions: '0/5', prs: 0, label: 'Week 50', muscles: [] });
  });
});

describe('the snapshot the app writes (mobile/data/widgets.ts)', () => {
  let file: Uint8Array | null = null;
  const fs = {
    readFile: async (_path: string) => {
      if (!file) throw Object.assign(new Error('no such file'), { code: 'ENOENT' });
      return file.slice().buffer;
    },
    atomicWriteFile: async (_path: string, data: Uint8Array) => {
      file = new Uint8Array(data);
    },
  };
  const storage = { fs } as Storage;
  const store = {} as Store;

  beforeEach(() => {
    file = null;
    answers.clear();
    const planBlock = (key: string, start: number, end: number, kind = 'block') => ({
      key,
      title: key,
      start,
      end,
      status: 'planned',
      kind,
      fixed: false,
      areaId: 'a',
      workout: null,
      area: { name: 'Work', colorId: '7', _id: 'a' },
    });
    answers.set('planner:day', (args) => ({
      date: args.date,
      mode: 'normal',
      note: null,
      custom: false,
      blocks: [planBlock('Gym', 1050, 1140, 'workout'), planBlock('Focus', 540, 720)],
      energy: null,
      closedAt: null,
      busy: [],
    }));
    answers.set('workouts:active', () => null);
    answers.set('whoop:summary', () => ({ status: 'disconnected', days: [] }));
  });

  test('written after a sync and read back by every refresh; a failed read leaves the rest', async () => {
    const { sources } = await import('../../mobile/data/widgets.ts');
    const saved = await sources.widgetsSync([1, '2026-11-30', 'kg', 1, 'android'], store, storage);
    expect(saved).toEqual({ saved: true });
    const day = JSON.parse(new TextDecoder().decode(file!));
    expect(day.days[0].blocks.map((b: { key: string }) => b.key)).toEqual(['Focus', 'Gym']);
    expect(day.apple).toBe(false);
    expect(day.sessions).toEqual([]);
    const midnight = day.days[0].midnight;
    const [entry] = await sources.widgetsNowNext([midnight + 600 * MIN], store, storage);
    expect(entry.props).toMatchObject({ state: 'now', title: 'Focus', till: 'till 12:00' });
    const again = await sources.widgetsSync([2, '2026-11-30', 'kg', 1, 'android'], store, storage);
    expect(again).toEqual({ saved: false });
  });

  test('a phone with no snapshot yet asks to open Lift', async () => {
    const { sources } = await import('../../mobile/data/widgets.ts');
    const [entry] = await sources.widgetsReadiness([MIDNIGHT], store, storage);
    expect(entry.props.state).toBe('out');
  });
});
