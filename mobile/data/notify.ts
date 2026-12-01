import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import { addDays, api, hm, isBake, localDay, localTime, read, restText, ymd } from './core.ts';
import { sources as workout, toDisplay } from './workout.ts';

type View = Result<'workoutActive'>;
type Ex = View['blocks'][number]['items'][number];
type SetV = Ex['sets'][number];
type Live = Result<'notifyWorkout'>;
type LiveState = Live['set'];
type Plan = Result<'notifyPlan'>;
type Item = Plan['items'][number];
type Ended = Result<'notifyEnded'>;
type Week = FunctionReturnType<typeof api.planner.week>;
type Day = Week['days'][number];
type Block = Day['blocks'][number];
type Program = FunctionReturnType<typeof api.programs.active>;
type Whoop = FunctionReturnType<typeof api.whoop.summary>;

const QUIET_FROM = 22 * 60;
const QUIET_UNTIL = 6 * 60 + 30;
const MISSED_AT = 20 * 60 + 30;
const OPEN_AFTER = 45 * 60000;
const PER_DAY = 3;
const MISSED_PER_WEEK = 2;

const quiet = (min: number) => min >= QUIET_FROM || min < QUIET_UNTIL;

function settle<A, B, C, T>(
  a: A | Promise<A>,
  b: B | Promise<B>,
  c: C | Promise<C>,
  f: (a: A, b: B, c: C) => T,
): T | Promise<T> {
  return a instanceof Promise || b instanceof Promise || c instanceof Promise
    ? Promise.all([a, b, c]).then(([x, y, z]) => f(x, y, z))
    : f(a, b, c);
}

function orNull<T>(ask: () => T | Promise<T>): T | null | Promise<T | null> {
  const none = (e: unknown) => {
    if (isBake(e)) throw e;
    return null;
  };
  try {
    const v = ask();
    return v instanceof Promise ? v.catch(none) : v;
  } catch (e) {
    return none(e);
  }
}

function load(x: Ex, s: SetV, unit: string) {
  const w = s.weight,
    r = s.reps || '—';
  if (x.tracking === 'duration') return s.dur ? `${s.dur}s` : '';
  if (x.tracking === 'reps') return s.reps ? `${s.reps} reps` : '';
  if (!s.reps && !w) return x.repsTarget ? `${x.repsTarget} reps` : '';
  if (x.tracking === 'weighted_bodyweight') return w && w !== '0' ? `+${w} ${unit} × ${r}` : `BW × ${r}`;
  return `${w || '—'} ${unit} × ${r}`;
}

function brief(x: Ex, s: SetV) {
  const text =
    x.tracking === 'duration'
      ? s.dur
        ? `${s.dur}s`
        : ''
      : x.tracking === 'reps' || !s.weight || s.weight === '0'
        ? s.reps
          ? `×${s.reps}`
          : ''
        : `${s.weight}×${s.reps || '?'}`;
  return text.length <= 7 ? text : '';
}

function liveOf(v: View): Live {
  const order = v.blocks.flatMap((b) => b.items).flatMap((x) => x.sets.map((s) => ({ x, s })));
  const doneN = order.filter((o) => o.s.done).length;
  const totalN = order.length;
  const done = totalN ? doneN / totalN : 0;
  const last = order.find((o) => o.s.id === v.lastSetId);
  const cur =
    (last && order.find((o) => o.s.id === last.s.nextId && !o.s.done)) ?? order.find((o) => !o.s.done) ?? null;
  const base = {
    text: null,
    chip: null,
    at: null,
    done,
    last: '',
    next: '',
    restEnds: v.restEndsAt,
    restLabel: v.restTotal ? `Rest ${restText(v.restTotal)}` : 'Rest',
    startedAt: v.startedAt,
  };
  let set: LiveState, rest: LiveState, restBody: string;
  if (!cur) {
    const bar = (last?.x.sets ?? []).map(() => true);
    const empty = totalN === 0;
    set = {
      ...base,
      phase: 'set',
      title: empty ? `${v.title} · started` : `${v.title} · every set done`,
      text: empty ? 'Add an exercise to start logging' : 'Finish it when you’re ready',
      chip: empty ? null : 'Done',
      name: v.title,
      big: empty ? v.title : 'All sets done',
      line: `${doneN} of ${totalN} sets`,
      count: `${doneN}/${totalN}`,
      short: empty ? '' : 'Done',
      bar,
    };
    rest = { ...set, phase: 'rest', title: `Rest · ${v.title}`, at: v.restEndsAt || null, chip: null };
    restBody = empty ? v.title : `${v.title} · every set done`;
  } else {
    const { x, s } = cur;
    const k = x.sets.indexOf(s) + 1,
      n = x.sets.length;
    const big = load(x, s, v.unit) || `Set ${k}`;
    const short = brief(x, s);
    const prev = s.prev && s.prev !== '—' ? `last ${s.prev}` : '';
    const bar = x.sets.map((t) => t.done);
    set = {
      ...base,
      phase: 'set',
      title: `${x.name} · set ${k} of ${n}`,
      text: prev ? `${big} · ${prev}` : big,
      chip: short || `${k}/${n}`,
      name: x.name,
      big,
      line: `Set ${k} of ${n}`,
      last: prev,
      count: `${k}/${n}`,
      short: short || `${k}/${n}`,
      bar,
    };
    rest = {
      ...set,
      phase: 'rest',
      title: `Rest · next ${x.name}${short ? ` ${short}` : ''}`,
      text: `Set ${k} of ${n}${v.restTotal ? ` · ${restText(v.restTotal)} rest` : ''}`,
      chip: null,
      at: v.restEndsAt || null,
      next: `Next: set ${k} · ${big}`,
    };
    restBody = `${x.name} · set ${k} of ${n} · ${big}`;
  }
  const openAt = v.lastAt + OPEN_AFTER;
  const lastClock = hm(localDay(v.lastAt).minutes);
  return {
    has: v.has,
    id: v.id,
    title: v.title,
    startedAt: v.startedAt,
    restEndsAt: v.restEndsAt,
    digest: JSON.stringify([set, rest]),
    set,
    rest,
    restBody,
    openAt: quiet(localDay(openAt).minutes) ? 0 : openAt,
    openBody: doneN ? `Last set at ${lastClock}.` : `Started at ${hm(localDay(v.startedAt).minutes)}, no sets yet.`,
  };
}

const NO_WORKOUT: Live = {
  has: false,
  id: '',
  title: '',
  startedAt: 0,
  restEndsAt: 0,
  digest: '',
  set: {
    phase: 'set',
    title: '',
    text: null,
    chip: null,
    at: null,
    done: null,
    name: '',
    big: '',
    line: '',
    last: '',
    next: '',
    count: '',
    short: '',
    restEnds: 0,
    restLabel: '',
    startedAt: 0,
    bar: [],
  },
  rest: {
    phase: 'rest',
    title: '',
    text: null,
    chip: null,
    at: null,
    done: null,
    name: '',
    big: '',
    line: '',
    last: '',
    next: '',
    count: '',
    short: '',
    restEnds: 0,
    restLabel: '',
    startedAt: 0,
    bar: [],
  },
  restBody: '',
  openAt: 0,
  openBody: '',
};

const isWorkoutId = (id: string): id is Id<'workouts'> => id.length > 0;
const tonnes = (kg: number) =>
  kg >= 1000 ? `${(kg / 1000).toFixed(1).replace(/\.0$/, '')} t` : `${Math.round(kg)} kg`;

function endedOf(w: FunctionReturnType<typeof api.workouts.get> | null): Ended {
  if (!w || w.status !== 'completed') return { finished: false, title: '', summary: '', minutes: 0 };
  const sets = w.exercises.flatMap((x) => x.sets).filter((s) => s.done && s.kind !== 'warmup');
  const minutes = Math.max(1, Math.round(((w.finishedAt ?? w.startedAt) - w.startedAt) / 60000));
  const setsN = w.stats?.sets ?? sets.length;
  const volume = w.stats?.volumeKg ?? sets.reduce((t, s) => t + (s.weightKg ?? 0) * (s.reps ?? 0), 0);
  const prs = w.stats?.prs ?? sets.filter((s) => s.isPr).length;
  const parts = [`${minutes} min`, `${setsN} ${setsN === 1 ? 'set' : 'sets'}`];
  if (volume > 0) parts.push(tonnes(volume));
  if (prs > 0) parts.push(`${prs} ${prs === 1 ? 'PR' : 'PRs'}`);
  return { finished: true, title: w.title, summary: parts.join(' · '), minutes };
}

const gymOf = (d: Day) => d.blocks.find((b) => b.kind === 'workout' && b.workout && !b.workout.rest) ?? null;
const trained = (b: Block) => b.status === 'done' || b.workout?.status === 'completed';
const planned = (b: Block) => b.status !== 'skipped' && !trained(b) && b.workout?.status !== 'active';
const sessionOf = (b: Block) => b.title.split(' · ').slice(1).join(' · ');

function lineup(p: Program | null, dayId: string, unit: string) {
  const day = p?.days.find((d) => d._id === dayId);
  if (!day || !day.exercises.length) return '';
  const first = [...day.exercises].sort((a, b) => a.order - b.order)[0];
  const top = (first.last?.sets ?? []).reduce<{ weightKg?: number; reps?: number } | null>(
    (best, s) => (!best || (s.weightKg ?? 0) > (best.weightKg ?? 0) ? s : best),
    null,
  );
  const load = top?.weightKg && top.reps ? ` ${toDisplay(top.weightKg, unit)}×${top.reps}` : '';
  const more = day.exercises.length - 1;
  return `${first.exercise.name}${load}${more > 0 ? ` +${more} more` : ''}`;
}

const MISSED_TAG = /^missed-(\d{4}-\d{2}-\d{2})$/;
const weekOf = (date: string, weekStartsOn: number) => addDays(date, -((ymd(date).weekday - weekStartsOn + 7) % 7));

const missedDatesSent = (sent: string[]) => sent.flatMap((entry) => MISSED_TAG.exec(entry.split('|')[0])?.[1] ?? []);

function planOf(
  week: Week,
  program: Program | null,
  whoop: Whoop | null,
  today: string,
  unit: string,
  prefs: string[],
  weekStartsOn: number,
  missedSent: string[],
) {
  const on = (k: string) => prefs.includes(k);
  const tomorrow = addDays(today, 1);
  const missedDates = new Set(missedSent);
  const missedBefore = (date: string) =>
    [...missedDates].filter((x) => x < date && weekOf(x, weekStartsOn) === weekOf(date, weekStartsOn)).length;
  const items: Item[] = [];
  for (const d of week.days.filter((x) => x.date === today || x.date === tomorrow)) {
    if (d.mode === 'off') continue;
    const mine: (Item & { rank: number })[] = [];
    const add = (rank: number, min: number, item: Omit<Item, 'at'>) => {
      if (min >= 0 && !quiet(min)) mine.push({ ...item, at: localTime(d.date, min), rank });
    };
    const g = gymOf(d);
    if (g && planned(g)) {
      const session = sessionOf(g);
      const dayId = g.workout?.programDayId ?? '';
      if (on('gym')) {
        const recovery = d.date === today ? (whoop?.days.find((x) => x.date === today)?.recovery ?? null) : null;
        const parts = [
          lineup(program, dayId, unit),
          typeof recovery === 'number' ? `Recovery ${Math.round(recovery)}%` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        add(0, g.start - (g.remindMin ?? 15), {
          tag: `gym-${d.date}`,
          kind: 'gym',
          title: `Gym at ${hm(g.start)}${session ? ` · ${session}` : ''}`,
          body: parts || 'Your training block is coming up.',
          navigate: dayId ? `/day/${dayId}` : '/train',
          data: dayId,
        });
      }
      const missedAt = Math.max(MISSED_AT, g.end + 120);
      if (on('missed') && missedBefore(d.date) < MISSED_PER_WEEK && !quiet(missedAt)) {
        missedDates.add(d.date);
        add(1, missedAt, {
          tag: `missed-${d.date}`,
          kind: 'missed',
          title: 'No workout logged',
          body: `${session || 'Your workout'} was planned for ${hm(g.start)}.`,
          navigate: '/train',
          data: '',
        });
      }
    }
    if (on('blocks')) {
      for (const b of d.blocks) {
        if (b.kind === 'workout' || b.status !== 'planned' || b.remindMin === undefined) continue;
        add(2, b.start - b.remindMin, {
          tag: `block-${d.date}-${b.key}`,
          kind: 'block',
          title: b.remindMin === 0 ? `${b.title} till ${hm(b.end)}` : `${b.title} at ${hm(b.start)}`,
          body: b.intent || `${hm(b.start)}–${hm(b.end)}`,
          navigate: d.date === today ? `/today/block/${b.key}` : `/plan/${d.date}/${b.key}`,
          data: '',
        });
      }
    }
    mine
      .sort((a, b) => a.rank - b.rank || a.at - b.at)
      .slice(0, PER_DAY)
      .sort((a, b) => a.at - b.at)
      .forEach(({ rank: _rank, ...item }) => items.push(item));
  }
  return { items, tags: items.map((item) => item.tag), digest: JSON.stringify(items) };
}

export const sources: Pick<Sources, 'notifyWorkout' | 'notifyEnded' | 'notifyPlan'> = {
  notifyWorkout: (args, store, storage, native) => {
    const v = workout.workoutActive(args, store, storage, native);
    const shape = (w: View) => (w.has ? liveOf(w) : NO_WORKOUT);
    return v instanceof Promise ? v.then(shape) : shape(v);
  },

  notifyEnded: ([id, rev]) => {
    if (!isWorkoutId(id)) return endedOf(null);
    const w = orNull(() => read(rev, api.workouts.get, { workoutId: id }, (x) => x));
    return w instanceof Promise ? w.then(endedOf) : endedOf(w);
  },

  notifyPlan: ([today, unit, prefs, weekStartsOn, sent, rev]) =>
    settle(
      read(rev, api.planner.week, { start: today }, (w) => w),
      orNull(() => read(rev, api.programs.active, {}, (p) => p)),
      prefs.includes('gym') ? orNull(() => read(rev, api.whoop.summary, { from: today, to: today }, (w) => w)) : null,
      (week, program, whoop) => planOf(week, program, whoop, today, unit, prefs, weekStartsOn, missedDatesSent(sent)),
    ),
};
