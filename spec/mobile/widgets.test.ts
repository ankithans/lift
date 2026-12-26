// The widgets' timelines (mobile/data/widget-timeline.ts) and the snapshot the app writes for them
// (mobile/data/widgets.ts): an entry per block boundary, the right state at each instant, and a
// snapshot that a refresh reads back as the same day.
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { getFunctionName, type FunctionReference } from 'convex/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Storage, Store } from '../../mobile/app.contract.d.ts';
import {
  clockTimeline,
  hoursMinutes,
  nowNextTimeline,
  sessionTimeline,
  SIGNED_OUT,
  weekTimeline,
  type Snapshot,
  type SnapSession,
  type SnapWhoopDay,
} from '../../mobile/data/widget-timeline.ts';
import { readinessTimeline, sleepTimeline, weightTimeline } from '../../mobile/data/widget-health.ts';

const answers = vi.hoisted(() => new Map<string, (args: Record<string, unknown>) => unknown>());
const writes = vi.hoisted(() => [] as { path: string; args: Record<string, unknown> }[]);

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
    mutate: async (ref: FunctionReference<'mutation'>, args: Record<string, unknown>) => {
      writes.push({ path: getFunctionName(ref), args });
    },
    write: async (ref: FunctionReference<'mutation'>, args: Record<string, unknown>) => {
      writes.push({ path: getFunctionName(ref), args });
      return core.ok;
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
  end: MIDNIGHT + (i + 1) * DAY,
  weekday: (1 + i) % 7,
  status: i === 0 ? 'today' : 'upcoming',
  rest: false,
  title: `Day ${i}`,
  dayId: `d${i}`,
  at: -1,
  workoutId: '',
  exercises: [{ name: 'Bench press', slug: 'bench-press', scheme: '4×8', last: '80 × 8', load: '80 kg', region: 1 }],
  count: 5,
  minutes: 50,
  done: '',
  prs: 0,
  sets: 0,
  split: [12, 0, 4, 0],
  ...extra,
});

const night = (date: string, extra: Partial<SnapWhoopDay> = {}): SnapWhoopDay => ({
  date,
  recovery: 55,
  hrv: 50,
  rhr: 52,
  sleepHours: 6.5,
  strain: 10,
  sleepPerf: 80,
  light: 3,
  deep: 1.5,
  rem: 1.5,
  awake: 0.5,
  bed: 1410,
  wake: 400,
  ...extra,
});

function snapshot(extra: Partial<Snapshot> = {}): Snapshot {
  return {
    v: 3,
    shifts: [{ at: MIDNIGHT - 30 * DAY, offset: 330 }],
    signedIn: true,
    apple: true,
    unit: 'kg',
    days: [
      {
        date: '2026-11-30',
        midnight: MIDNIGHT,
        end: MIDNIGHT + DAY,
        mode: 'normal',
        blocks: [
          block('a', 'Morning routine', 420, 480, { status: 'done' }),
          block('b', 'Deep work', 540, 750, { intent: 'Ship widget timelines', todosDone: 1, todosTotal: 3 }),
          block('c', 'Lunch', 750, 810),
          block('d', 'Gym', 1050, 1140),
        ],
      },
      {
        date: '2026-12-01',
        midnight: MIDNIGHT + DAY,
        end: MIDNIGHT + 2 * DAY,
        mode: 'normal',
        blocks: [block('e', 'Wake', 420, 450)],
      },
    ],
    sessions: Array.from({ length: 14 }, (_, i) => session(i, i % 2 ? { rest: true, dayId: '', title: 'Rest' } : {})),
    active: null,
    whoop: {
      connected: true,
      days: [
        night('2026-11-27'),
        night('2026-11-28'),
        night('2026-11-29'),
        night('2026-11-30', { recovery: 67, hrv: 54, rhr: 49, sleepHours: 7.2, strain: 8.4, sleepPerf: 91 }),
      ],
    },
    week: {
      midnight: MIDNIGHT,
      end: MIDNIGHT + 7 * DAY,
      number: 49,
      nextNumber: 50,
      done: 3,
      planned: 4,
      nextPlanned: 5,
      sets: 71,
      volume: '18.2k kg',
      lastVolume: '20.1k kg',
      prs: 2,
      prList: [{ name: 'Bench press', slug: 'bench-press', set: '82.5 × 8', at: MIDNIGHT + 60 * MIN }],
      muscles: [{ name: 'Chest', done: 9, target: 12, region: 1 }],
    },
    weights: [
      { at: MIDNIGHT - 20 * DAY, date: '2026-11-10', value: 82.4 },
      { at: MIDNIGHT - 10 * DAY, date: '2026-11-20', value: 81.9 },
      { at: MIDNIGHT + 400 * MIN, date: '2026-11-30', value: 81.2 },
    ],
    ...extra,
  };
}

describe('Now & Next', () => {
  test('an entry at now, at every block boundary still ahead, and at the midnights', () => {
    const now = MIDNIGHT + 600 * MIN;
    const dates = nowNextTimeline(snapshot(), now).map((e) => (e.date - MIDNIGHT) / MIN);
    expect(dates[0]).toBe(600);
    expect(dates).toEqual(expect.arrayContaining([750, 810, 1050, 1140, 1440, 1440 + 420, 1440 + 450, 2880]));
    expect(dates.filter((m) => m < 1440 && m % 15 === 0 && m > 600 && m < 1140)).toHaveLength((1140 - 600) / 15 - 1);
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

  test('on a long day the rows start no later than the running block and keep every block after it', () => {
    const s = snapshot();
    s.days[0].blocks = Array.from({ length: 20 }, (_, i) => block(`k${i}`, `B${i}`, 360 + i * 30, 390 + i * 30));
    const late = nowNextTimeline(s, MIDNIGHT + (360 + 16 * 30 + 5) * MIN)[0].props;
    expect(late.state).toBe('now');
    expect(late.rows.map((r) => r.key)).toEqual(Array.from({ length: 12 }, (_, i) => `k${i + 8}`));
    expect(late.rows.find((r) => r.status === 'now')?.key).toBe('k16');
    const early = nowNextTimeline(s, MIDNIGHT + 300 * MIN)[0].props;
    expect(early.rows).toHaveLength(20);
    const done = nowNextTimeline(s, MIDNIGHT + 1300 * MIN)[0].props;
    expect(done.rows.map((r) => r.key).slice(-1)).toEqual(['k19']);
    expect(done.rows).toHaveLength(12);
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

  test('the hand moves every minute, so it is never a minute behind, and an entry lands on every boundary', () => {
    const now = MIDNIGHT + 700.5 * MIN;
    const entries = clockTimeline(snapshot(), now);
    const at = minutes(entries.map((e) => e.date));
    expect(at.slice(0, 4)).toEqual([700.5, 701, 702, 703]);
    expect(entries).toHaveLength(100);
    expect(at).toContain(750);
    at.forEach((m, i) => i && expect(m - at[i - 1]).toBeLessThanOrEqual(1));
    expect(entries.map((e) => e.props.n)).toEqual(at);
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

  test('the session carries its full exercise count, so the widget can count every row it hides', () => {
    const s = snapshot();
    s.sessions[0].count = 9;
    expect(sessionTimeline(s, MIDNIGHT + 60 * MIN)[0].props).toMatchObject({
      count: 9,
      exercises: [{ name: 'Bench press' }],
    });
  });

  test('a workout in progress is shown above all, with its sets and a tap back into it', () => {
    const s = snapshot({
      active: {
        title: 'Push A',
        startedAt: 5,
        exercise: 'Bench press',
        slug: 'bench-press',
        set: 3,
        sets: 5,
        load: '80 × 8',
        doneSets: 7,
        totalSets: 18,
        restEndsAt: MIDNIGHT + 90_000,
      },
    });
    const [now, rested] = sessionTimeline(s, MIDNIGHT);
    expect(now.props).toMatchObject({
      state: 'active',
      summary: 'Bench press · set 3 of 5',
      setLabel: 'Set 3 of 5',
      currentLoad: '80 × 8',
      startedAt: 5,
      restEndsAt: MIDNIGHT + 90_000,
      link: '/workout',
    });
    expect(rested.date).toBe(MIDNIGHT + 90_000);
    expect(rested.props.restEndsAt).toBe(0);
  });

  test('a change in recovery is against the day before only: after a day with no record there is none', () => {
    const s = snapshot();
    s.whoop.days = s.whoop.days.filter((d) => d.date !== '2026-11-29');
    expect(readinessTimeline(s, MIDNIGHT + 600 * MIN)[0].props).toMatchObject({ value: '67%', delta: '' });
  });

  test('a workout still planned at midnight is missed the next day, not rest, until Lift says otherwise', () => {
    const s = snapshot();
    const next = sessionTimeline(s, MIDNIGHT + DAY + 60 * MIN)[0].props;
    expect(next.week[0]).toMatchObject({ key: '2026-11-30', mark: 'missed' });
    s.sessions[0].status = 'before';
    expect(sessionTimeline(s, MIDNIGHT + DAY + 60 * MIN)[0].props.week[0].mark).toBe('rest');
  });

  test('recovery with its band and change since yesterday; pending after midnight, never blank', () => {
    const [today, tomorrow] = readinessTimeline(snapshot(), MIDNIGHT + 600 * MIN);
    expect(today.props).toMatchObject({
      state: 'scored',
      value: '67%',
      band: 3,
      delta: '+12 vs yesterday',
      word: 'Recovered',
      hrv: '54',
      sleep: '7h 12m',
    });
    expect(today.props.vitals.map((v) => [v.label, v.vs, v.good])).toEqual([
      ['HRV', '▲ 4', 1],
      ['Resting HR', '▼ 3', 1],
      ['Sleep', '▲ 0:42', 1],
    ]);
    expect(today.props.days.map((d) => d.band)).toEqual([2, 2, 2, 3]);
    expect(tomorrow.props).toMatchObject({ state: 'pending', value: '—' });
    expect(readinessTimeline(snapshot({ whoop: { connected: false, days: [] } }), MIDNIGHT)[0].props.state).toBe('off');
  });

  test('the week counts sessions and sets, and starts again on its last midnight', () => {
    const entries = weekTimeline(snapshot(), MIDNIGHT + 600 * MIN);
    const [now] = entries;
    const monday = entries.find((e) => e.date === MIDNIGHT + 7 * DAY)!;
    expect(now.props).toMatchObject({ sessions: '3/4', sets: '71 sets', prs: 2, label: 'Week 49' });
    expect(now.props.muscles[0]).toMatchObject({ name: 'Chest', count: '9/12', frac: 0.75, region: 1 });
    expect(now.props.prList).toEqual([
      { key: `bench-press${MIDNIGHT + 60 * MIN}`, name: 'Bench press', set: '82.5 × 8', link: '/library/bench-press' },
    ]);
    expect(monday.props).toMatchObject({ sessions: '0/5', prs: 0, label: 'Week 50', muscles: [] });
  });
});

describe('the day as a strip, sleep and body weight', () => {
  test('the strip spans the first block to the last, gaps between, now as a share of it', () => {
    const props = nowNextTimeline(snapshot(), MIDNIGHT + 600 * MIN)[0].props;
    expect(props.strip.map((g) => [g.w, g.mark])).toEqual([
      [60, 'done'],
      [60, 'gap'],
      [210, 'now'],
      [60, 'plan'],
      [240, 'gap'],
      [90, 'plan'],
    ]);
    expect(props).toMatchObject({ from: '7:00', to: '19:00', nowAt: 25, elapsed: 0.29, label: 'Mon 30 Nov' });
  });

  test('last night: its length, its stages in order, and against the usual', () => {
    const [entry] = sleepTimeline(snapshot(), MIDNIGHT + 600 * MIN);
    expect(entry.props).toMatchObject({
      state: 'scored',
      hours: '7h 12m',
      perf: '91%',
      perfBand: 3,
      window: '23:30 – 6:40',
    });
    expect(entry.props.stages.map((x) => [x.stage, x.w])).toEqual([
      ['awake', 30],
      ['light', 180],
      ['deep', 90],
      ['rem', 90],
    ]);
    expect(entry.props.nights.map((n) => n.today)).toEqual([false, false, false, true]);
    expect(sleepTimeline(snapshot({ whoop: { connected: false, days: [] } }), MIDNIGHT)[0].props.state).toBe('off');
  });

  test('a night just short of an hour reads that hour: 7h 59m 45s is 8h 00m, a usual of 7.997 h is 8:00', () => {
    const nights = [
      ...Array.from({ length: 28 }, (_, i) => night(`2026-10-${String(i + 3).padStart(2, '0')}`, { sleepHours: 8 })),
      night('2026-10-31', { sleepHours: 7.9 }),
      night('2026-11-30', { sleepHours: 7 + 59 / 60 + 45 / 3600 }),
    ];
    const s = snapshot({ whoop: { connected: true, days: nights } });
    const [entry] = sleepTimeline(s, MIDNIGHT + 600 * MIN);
    expect(entry.props).toMatchObject({ hours: '8h 00m', usual: 'usual 8:00' });
    fc.assert(
      fc.property(fc.double({ min: 0, max: 5000, noNaN: true }), (min) => {
        const { h, m } = hoursMinutes(min);
        expect(h * 60 + m).toBe(Math.round(min));
        expect(m >= 0 && m < 60).toBe(true);
      }),
    );
  });

  test("the latest weigh-in, the month's change, and a tap that weighs in", () => {
    const [entry] = weightTimeline(snapshot(), MIDNIGHT + 600 * MIN);
    expect(entry.props).toMatchObject({
      state: 'weighed',
      value: '81.2',
      ago: 'Today',
      change: '−1.2 kg',
      link: '/weigh-in',
    });
    expect(entry.props.bars.map((b) => b.latest)).toEqual([false, false, true]);
    expect(weightTimeline(snapshot({ weights: [] }), MIDNIGHT)[0].props.state).toBe('empty');
  });
});

describe("the widget gallery's previews (mobile/app.json)", () => {
  const manifest = JSON.parse(readFileSync(new URL('../../mobile/app.json', import.meta.url), 'utf8'));
  const refreshes: Record<string, (s: Snapshot, t: number) => { props: object }[]> = {
    widgetsNowNext: nowNextTimeline,
    widgetsSession: sessionTimeline,
    widgetsReadiness: readinessTimeline,
    widgetsWeek: weekTimeline,
    widgetsSleep: sleepTimeline,
    widgetsWeight: weightTimeline,
    widgetsClock: clockTimeline,
  };
  type Widget = { kind: string; refresh: string; preview: { state: string; link: string; dayLink?: string } };
  const widgets: Widget[] = manifest.widgets;
  test.each(widgets.map((w) => ({ kind: w.kind, w })))(
    '$kind: a tap on its preview goes where the live widget in that state goes',
    ({ w }) => {
      const live = [60, 600]
        .flatMap((m) => refreshes[w.refresh](snapshot(), MIDNIGHT + m * MIN))
        .map((e) => e.props as { state: string; link: string; dayLink?: string })
        .find((p) => p.state === w.preview.state);
      expect(live).toBeDefined();
      expect({ link: w.preview.link, dayLink: w.preview.dayLink }).toEqual({
        link: live!.link,
        dayLink: live!.dayLink,
      });
    },
  );
});

describe('the snapshot the app writes (mobile/data/widgets.ts)', () => {
  let file: Uint8Array | null = null;
  const fs = {
    readFile: async (path: string) => {
      if (!file || path.endsWith('answers.json')) throw Object.assign(new Error('no such file'), { code: 'ENOENT' });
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
    const { openWidgets, sources } = await import('../../mobile/data/widgets.ts');
    openWidgets();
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

  const signedIn = () => JSON.parse(new TextDecoder().decode(file!)).signedIn;
  const sync = async (rev: number) => {
    const { sources } = await import('../../mobile/data/widgets.ts');
    return sources.widgetsSync([rev, '2026-11-30', 'kg', 1, 'android'], store, storage);
  };

  test('a sync whose reads answer after sign-out writes nothing: the signed-out snapshot stays', async () => {
    const { forgetWidgets, openWidgets } = await import('../../mobile/data/widgets.ts');
    openWidgets();
    let answer: ((v: unknown) => void) | null = null;
    answers.set('whoop:summary', () => new Promise((resolve) => (answer = resolve)));
    const late = sync(10);
    await vi.waitFor(() => expect(answer).not.toBe(null));
    await forgetWidgets(storage);
    expect(signedIn()).toBe(false);
    answer!({ status: 'disconnected', days: [] });
    expect(await late).toEqual({ saved: false });
    expect(signedIn()).toBe(false);
    answers.set('whoop:summary', () => ({ status: 'disconnected', days: [] }));
    expect(await sync(11)).toEqual({ saved: false });
    expect(signedIn()).toBe(false);
  });

  test('sign-out waits for a write already under way, and writes last', async () => {
    const { forgetWidgets, openWidgets } = await import('../../mobile/data/widgets.ts');
    openWidgets();
    const order: boolean[] = [];
    let land: () => void = () => {};
    const write = fs.atomicWriteFile;
    fs.atomicWriteFile = async (path, data) => {
      order.push(JSON.parse(new TextDecoder().decode(data)).signedIn);
      if (order.length === 1) await new Promise<void>((resolve) => (land = resolve));
      return write(path, data);
    };
    try {
      const first = sync(20);
      await vi.waitFor(() => expect(order).toEqual([true]));
      let cleared = false;
      const clearing = forgetWidgets(storage).then(() => (cleared = true));
      await Promise.resolve();
      expect(cleared).toBe(false);
      land();
      await Promise.all([first, clearing]);
      expect(order).toEqual([true, false]);
      expect(signedIn()).toBe(false);
    } finally {
      fs.atomicWriteFile = write;
    }
  });

  test('a clear that fails is reported, and the signed-out app writes it again until it is on disk', async () => {
    const { forgetWidgets, openWidgets, sources } = await import('../../mobile/data/widgets.ts');
    openWidgets();
    expect(await sync(30)).toEqual({ saved: true });
    const write = fs.atomicWriteFile;
    fs.atomicWriteFile = async () => {
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    };
    try {
      await expect(forgetWidgets(storage)).rejects.toThrow('disk full');
      expect(signedIn()).toBe(true);
      await expect(sources.widgetsClear([1, 0], store, storage)).rejects.toThrow('disk full');
    } finally {
      fs.atomicWriteFile = write;
    }
    expect(await sources.widgetsClear([1, 1], store, storage)).toEqual({ saved: true });
    expect(signedIn()).toBe(false);
    expect(await sources.widgetsClear([1, 2], store, storage)).toEqual({ saved: false });
  });

  const move = (name: string, tracking: string, groups: string[], last: object[]) => ({
    sets: 3,
    repLow: 0,
    repHigh: 0,
    exercise: { name, slug: name.toLowerCase(), tracking, primaryGroups: groups, secondaryGroups: [] },
    last: { sets: last, at: 1 },
  });
  function program(today: { _id: string; kind: string }, oneOff: object | null = null) {
    answers.set('programs:active', () => ({
      _creationTime: 0,
      days: [
        {
          _id: 'core',
          kind: 'workout',
          exercises: [move('Plank', 'duration', ['abs'], [{ durationSec: 30 }, { durationSec: 60 }])],
        },
      ],
    }));
    answers.set('programs:day', (args) => {
      if (args.dayId !== 'oneoff' || !oneOff) throw new Error('no such day');
      return oneOff;
    });
    answers.set('programs:week', (args) => ({
      program: null,
      days: (args.boundaries as number[]).slice(0, 7).map((start, i) => ({
        start,
        date: new Date(start + 12 * 3600_000).toISOString().slice(0, 10),
        weekday: (1 + i) % 7,
        status: 'upcoming',
        planned:
          i === 0 && start === MIDNIGHT ? { ...today, title: 'Today', exerciseCount: 1, estimatedMinutes: 10 } : null,
        workout: null,
        extras: [],
      })),
    }));
  }
  const written = () => JSON.parse(new TextDecoder().decode(file!));

  test("a timed exercise's last top set is its longest hold", async () => {
    const { openWidgets } = await import('../../mobile/data/widgets.ts');
    openWidgets();
    program({ _id: 'core', kind: 'workout' });
    await sync(40);
    expect(written().sessions[0].exercises[0]).toMatchObject({ name: 'Plank', last: '60s', load: '60s' });
  });

  test("a day planned for one date only shows its own exercises and counts its muscles in the week's targets", async () => {
    const { openWidgets } = await import('../../mobile/data/widgets.ts');
    openWidgets();
    program(
      { _id: 'oneoff', kind: 'workout' },
      {
        _id: 'oneoff',
        kind: 'workout',
        exercises: [move('Squat', 'weighted', ['quads'], [{ weightKg: 100, reps: 5 }])],
      },
    );
    await sync(41);
    const snap = written();
    expect(snap.sessions[0].exercises.map((e: { name: string }) => e.name)).toEqual(['Squat']);
    expect(snap.sessions[0].split).toEqual([0, 0, 3, 0]);
    expect(snap.week.muscles.map((m: { name: string; target: number }) => [m.name, m.target])).toEqual([['Quads', 3]]);
  });

  describe('in New York, across the changes of offset in March and November', () => {
    const H = 3600_000;
    beforeEach(async () => {
      const { setZone } = await import('../../mobile/data/core.ts');
      setZone('America/New_York', Date.UTC(2026, 2, 8));
    });
    afterEach(async () => {
      const { setZone } = await import('../../mobile/data/core.ts');
      setZone('Asia/Calcutta', 0);
    });
    const day = (date: string, blocks: object[]) => ({
      date,
      mode: 'normal',
      note: null,
      custom: false,
      blocks,
      energy: null,
      closedAt: null,
      busy: [],
    });
    const standup = { key: 's', title: 'Standup', start: 540, end: 600, status: 'planned', kind: 'block', area: null };

    test('on the 23-hour day a 09:00 block runs at 09:00 on the clocks, and the Clock reads 9:00', async () => {
      const { openWidgets, sources } = await import('../../mobile/data/widgets.ts');
      openWidgets();
      answers.set('planner:day', (args) => day(String(args.date), args.date === '2026-03-08' ? [standup] : []));
      await sources.widgetsSync([50, '2026-03-08', 'kg', 1, 'ios'], store, storage);
      const nine = Date.UTC(2026, 2, 8, 13);
      const [now] = await sources.widgetsNowNext([nine], store, storage);
      expect(now.props).toMatchObject({ state: 'now', title: 'Standup', till: 'till 10:00' });
      const before = await sources.widgetsNowNext([nine - 30 * MIN], store, storage);
      expect(before.map((e) => e.date)).toEqual(expect.arrayContaining([nine, nine + H]));
      expect(before[0].props).toMatchObject({ state: 'free', till: 'till 9:00' });
      const [clock] = await sources.widgetsClock([nine], store, storage);
      expect(clock.props).toMatchObject({ state: 'now', n: 540, midnight: nine - 540 * MIN });
      const ticks = await sources.widgetsClock([Date.UTC(2026, 2, 8, 6, 30)], store, storage);
      expect(ticks.find((e) => e.date === Date.UTC(2026, 2, 8, 7))?.props.n).toBe(180);
    });

    test("past the short day's real midnight, a missing tomorrow does not keep yesterday's recovery", async () => {
      const { openWidgets, sources } = await import('../../mobile/data/widgets.ts');
      openWidgets();
      answers.set('planner:day', (args) => {
        if (args.date !== '2026-03-08') throw new Error('offline');
        return day('2026-03-08', [standup]);
      });
      const record = (date: string, recovery: number) => ({ date, recovery, hrvMs: 50, restingHr: 50, sleepHours: 7 });
      answers.set('whoop:summary', () => ({
        status: 'connected',
        days: [record('2026-03-07', 60), record('2026-03-08', 40), record('2026-03-09', 80)],
      }));
      await sources.widgetsSync([51, '2026-03-08', 'kg', 1, 'ios'], store, storage);
      const [after] = await sources.widgetsReadiness([Date.UTC(2026, 2, 9, 4, 30)], store, storage);
      expect(after.props).toMatchObject({ value: '80%', delta: '+40 vs yesterday' });
    });

    test('a weigh-in from 00:15 the day before the 25-hour night is yesterday at the next midnight', async () => {
      const { openWidgets, sources } = await import('../../mobile/data/widgets.ts');
      openWidgets();
      answers.set('planner:day', (args) => day(String(args.date), []));
      answers.set('progress:bodyMetrics', () => [
        { measuredAt: Date.UTC(2026, 10, 1, 4, 15), value: 80, kind: 'weight' },
      ]);
      await sources.widgetsSync([52, '2026-11-02', 'kg', 1, 'ios'], store, storage);
      const [entry] = await sources.widgetsWeight([Date.UTC(2026, 10, 2, 5)], store, storage);
      expect(entry.props).toMatchObject({ value: '80.0', ago: 'Yesterday' });
    });
  });

  test('the week after Christmas 2026 is week 53, not week 1', async () => {
    const { openWidgets, sources } = await import('../../mobile/data/widgets.ts');
    openWidgets();
    program({ _id: 'core', kind: 'workout' });
    await sync(42);
    const week = written().week;
    await sources.widgetsSync([43, '2026-12-23', 'kg', 1, 'ios'], store, storage);
    const christmas = written().week;
    expect([week.number, christmas.number, christmas.nextNumber]).toEqual([49, 52, 53]);
    const [, ...later] = await sources.widgetsWeek([christmas.end - MIN], store, storage);
    expect(later.find((e) => e.date === christmas.end)?.props.label).toBe('Week 53');
  });

  test('a phone with no snapshot yet asks to open Lift', async () => {
    const { sources } = await import('../../mobile/data/widgets.ts');
    const [entry] = await sources.widgetsReadiness([MIDNIGHT], store, storage);
    expect(entry.props.state).toBe('out');
  });
});

describe('the controls (Quick Settings and Control Center)', () => {
  const store = {} as Store;
  const storage = {} as Storage;
  beforeEach(() => {
    answers.clear();
    writes.length = 0;
  });

  test("Start workout starts today's planned day, or an empty workout on a rest day", async () => {
    const { sources } = await import('../../mobile/data/widgets.ts');
    const week = (today: object | null) => () => {
      return {
        program: null,
        days: [
          { date: '2026-11-29', planned: { _id: 'sun', kind: 'workout' } },
          { date: '2026-11-30', planned: { _id: 'mon', kind: 'workout' } },
          { date: '2026-12-01', planned: today },
        ],
      };
    };
    answers.set('programs:week', week({ _id: 'd1', kind: 'workout' }));
    expect(await sources.widgetsStartToday([1, '2026-12-01'], store, storage)).toEqual({ ok: true, error: '' });
    answers.set('programs:week', week({ _id: 'd2', kind: 'rest' }));
    await sources.widgetsStartToday([1, '2026-12-01'], store, storage);
    expect(writes).toEqual([
      { path: 'workouts:start', args: { programDayId: 'd1' } },
      { path: 'workouts:start', args: {} },
    ]);
  });

  test('Block done marks the block running now, and says so when none is', async () => {
    const { sources } = await import('../../mobile/data/widgets.ts');
    answers.set('planner:day', () => ({
      blocks: [
        { key: 'a', start: 540, end: 600, status: 'done' },
        { key: 'b', start: 600, end: 720, status: 'planned' },
      ],
    }));
    expect(await sources.widgetsBlockDone([1, '2026-11-30', 650], store, storage)).toEqual({ ok: true, error: '' });
    expect(writes).toEqual([{ path: 'planner:updateBlock', args: { date: '2026-11-30', key: 'b', status: 'done' } }]);
    expect(await sources.widgetsBlockDone([1, '2026-11-30', 800], store, storage)).toMatchObject({ ok: false });
  });
});
