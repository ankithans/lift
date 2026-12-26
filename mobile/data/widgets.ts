import type { FunctionReturnType } from 'convex/server';
import type { Sources, Storage } from '../app.contract.d.ts';
import { eraseAnswers } from './answers.ts';
import { addDays, api, dayKeyOf, isBake, midnightOf, offsetShifts, read, refusal, write, ymd } from './core.ts';
import { fmtDuration, fmtSet, fmtVolume, fmtWeight, toDisplayWeight, unitOf, type Unit } from './history.ts';
import { startWorkout } from './start.ts';
import { readinessTimeline, sleepTimeline, weightTimeline } from './widget-health.ts';
import {
  clockTimeline,
  nowNextTimeline,
  regionOf,
  sessionTimeline,
  SIGNED_OUT,
  weekTimeline,
  type SnapBlock,
  type SnapDay,
  type SnapMuscle,
  type SnapPr,
  type Snapshot,
  type SnapSession,
  type SnapWeek,
  type SnapWorkout,
} from './widget-timeline.ts';

export const WIDGETS_FILE = 'app:/data/widgets.json';

type PlanDay = FunctionReturnType<typeof api.planner.day>;
type Week = FunctionReturnType<typeof api.programs.week>;
type Program = NonNullable<FunctionReturnType<typeof api.programs.active>>;
type ProgramDay = Program['days'][number];
type Detail = Pick<ProgramDay, '_id' | 'kind' | 'exercises'>;
type Details = Map<string, Detail>;
type Workout = NonNullable<FunctionReturnType<typeof api.workouts.active>>;
type Whoop = FunctionReturnType<typeof api.whoop.summary>;
type Muscles = FunctionReturnType<typeof api.progress.muscles>;
type Prs = FunctionReturnType<typeof api.progress.prs>;
type Weeks = FunctionReturnType<typeof api.progress.weeks>;
type Metrics = FunctionReturnType<typeof api.progress.bodyMetrics>;

const encode = (v: string) => new TextEncoder().encode(v);
let written = '';

function optional<T>(ask: () => T | Promise<T>): Promise<T | null> {
  const none = (e: unknown) => {
    if (isBake(e)) throw e;
    console.log(`widgets: a read failed, kept out of the snapshot: ${String(e)}`);
    return null;
  };
  try {
    return Promise.resolve(ask()).catch(none);
  } catch (e) {
    return Promise.resolve(none(e));
  }
}

const areaOf = (colorId: string | null | undefined) =>
  colorId && /^(?:[1-9]|1[01])$/.test(colorId) ? Number(colorId) : 8;

function planDay(d: PlanDay): SnapDay {
  const blocks: SnapBlock[] = [...d.blocks]
    .sort((a, b) => a.start - b.start)
    .map((b) => ({
      key: b.key,
      title: b.title,
      intent: b.intent ?? '',
      start: b.start,
      end: b.end,
      status: b.status,
      area: areaOf(b.area?.colorId),
      todosDone: (b.todos ?? []).filter((t) => t.done).length,
      todosTotal: (b.todos ?? []).length,
    }));
  return { date: d.date, midnight: midnightOf(d.date), end: midnightOf(addDays(d.date, 1)), mode: d.mode, blocks };
}

const repsText = (lo: number, hi: number) => (lo && hi && lo !== hi ? `${lo}–${hi}` : String(hi || lo || ''));

type Slot = ProgramDay['exercises'][number];
type Done = Slot['last'];

function loadText(tracking: string, sets: NonNullable<Done>['sets'], unit: Unit) {
  if (tracking === 'duration') {
    const sec = Math.max(0, ...sets.map((s) => s.durationSec ?? 0));
    return sec ? `${sec}s` : '';
  }
  if (tracking === 'reps') return '';
  const kg = Math.max(0, ...sets.map((s) => s.weightKg ?? 0));
  if (!kg) return tracking === 'weighted_bodyweight' ? 'BW' : '';
  return `${tracking === 'weighted_bodyweight' ? '+' : ''}${fmtWeight(kg, unit)} ${unit}`;
}

function topSet(tracking: string, last: Done, unit: Unit) {
  const sets = last?.sets ?? [];
  if (!sets.length) return '';
  const top = [...sets].sort((a, b) =>
    tracking === 'duration'
      ? (b.durationSec ?? 0) - (a.durationSec ?? 0)
      : (b.weightKg ?? 0) - (a.weightKg ?? 0) || (b.reps ?? 0) - (a.reps ?? 0),
  )[0];
  return fmtSet(top, tracking, unit);
}

function splitOf(exercises: Slot[]) {
  const split = [0, 0, 0, 0];
  for (const e of exercises) {
    const r = regionOf(e.exercise.primaryGroups[0]);
    if (r) split[r - 1] += e.sets;
  }
  return split;
}

function sessionsOf(
  weeks: Week[],
  program: Program | null,
  details: Details,
  plans: PlanDay[],
  unit: Unit,
): SnapSession[] {
  return weeks.flatMap((w) =>
    w.days.map((d) => {
      const planned = d.planned;
      const rest = !planned || planned.kind === 'rest';
      const full = planned?._id ? details.get(planned._id) : undefined;
      const gym = plans.find((p) => p.date === d.date);
      const stats = d.workout?.stats;
      const workouts = [...(d.workout ? [d.workout] : []), ...d.extras];
      return {
        date: d.date,
        midnight: d.start,
        end: midnightOf(addDays(d.date, 1)),
        weekday: d.weekday,
        status: d.status === 'missed' && program && d.date < dayKeyOf(program._creationTime) ? 'before' : d.status,
        rest,
        title: d.workout?.title ?? (rest ? 'Rest' : planned.title),
        dayId: rest ? '' : planned._id,
        workoutId: d.workout && d.workout.status === 'completed' ? d.workout._id : '',
        at: gym?.blocks.find((b) => b.kind === 'workout' && b.status !== 'skipped')?.start ?? -1,
        exercises: (full?.exercises ?? []).slice(0, 8).map((e) => ({
          name: e.exercise.name,
          slug: e.exercise.slug,
          scheme: e.repLow || e.repHigh ? `${e.sets}×${repsText(e.repLow, e.repHigh)}` : `${e.sets} sets`,
          last: topSet(e.exercise.tracking, e.last, unit),
          load: loadText(e.exercise.tracking, e.last?.sets ?? [], unit),
          region: regionOf(e.exercise.primaryGroups[0]),
        })),
        count: rest ? 0 : planned.exerciseCount,
        minutes: rest ? 0 : planned.estimatedMinutes,
        done: stats
          ? `${fmtDuration(stats.durationSec)} · ${stats.sets} ${stats.sets === 1 ? 'set' : 'sets'} · ${fmtVolume(stats.volumeKg, unit)} ${unit}`
          : '',
        prs: stats?.prs ?? 0,
        sets: workouts.reduce((n, x) => n + (x.stats?.sets ?? 0), 0),
        split: splitOf(full?.exercises ?? []),
      };
    }),
  );
}

function workoutOf(w: Workout, unit: Unit): SnapWorkout {
  const sets = w.exercises.flatMap((x) => x.sets);
  const current = w.exercises.find((x) => x.sets.some((s) => !s.done));
  const next = current?.sets.find((s) => !s.done);
  return {
    title: w.title,
    startedAt: w.startedAt,
    exercise: current?.exercise.name ?? '',
    slug: current?.exercise.slug ?? '',
    set: current ? current.sets.filter((s) => s.done).length + 1 : 0,
    sets: current?.sets.length ?? 0,
    load:
      current && next && (next.weightKg || next.reps || next.durationSec)
        ? fmtSet(next, current.exercise.tracking, unit)
        : '',
    doneSets: sets.filter((s) => s.done).length,
    totalSets: sets.length,
    restEndsAt: w.restEndsAt ?? 0,
  };
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function isoWeek(date: string) {
  const { y, m, d } = ymd(date);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() + 3 - ((t.getUTCDay() + 6) % 7));
  const jan4 = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((t.getTime() - jan4.getTime()) / 86400000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
}

type Extra = { muscles: Muscles | null; prs: Prs | null; weeksBefore: Weeks | null };

function weekOf(start: string, week: Week, next: Week | null, details: Details, extra: Extra, unit: Unit): SnapWeek {
  const workouts = week.days.flatMap((d) => [...(d.workout ? [d.workout] : []), ...d.extras]);
  const stat = (k: 'sets' | 'volumeKg' | 'prs') => workouts.reduce((n, w) => n + (w.stats?.[k] ?? 0), 0);
  const targets = new Map<string, number>();
  for (const d of week.days) {
    const full = d.planned?._id ? details.get(d.planned._id) : undefined;
    if (full?.kind !== 'workout') continue;
    for (const e of full.exercises) {
      for (const g of e.exercise.primaryGroups) targets.set(g, (targets.get(g) ?? 0) + e.sets);
      for (const g of e.exercise.secondaryGroups) targets.set(g, (targets.get(g) ?? 0) + e.sets / 2);
    }
  }
  const done = new Map((extra.muscles?.groups ?? []).map((g) => [g.group, g.sets]));
  const named = [...new Set([...targets.keys(), ...done.keys()])].map((g): SnapMuscle => ({
    name: capital(g),
    done: done.get(g) ?? 0,
    target: targets.get(g) || 10,
    region: regionOf(g),
  }));
  const planned = (w: Week) => w.days.filter((d) => d.planned && d.planned.kind !== 'rest').length;
  const from = midnightOf(start);
  const before = extra.weeksBefore?.find((w) => w.start < from && w.start >= from - 8 * 86400000);
  const prList: SnapPr[] = (extra.prs ?? [])
    .filter((p) => p.at >= from)
    .slice(0, 5)
    .map((p) => ({ name: p.name, slug: p.slug, set: fmtSet(p, p.tracking, unit), at: p.at }));
  return {
    midnight: from,
    end: midnightOf(addDays(start, 7)),
    number: isoWeek(addDays(start, 3)),
    nextNumber: isoWeek(addDays(start, 10)),
    done: week.days.filter((d) => d.status === 'done').length,
    planned: planned(week),
    nextPlanned: next ? planned(next) : planned(week),
    sets: stat('sets'),
    volume: stat('volumeKg') ? `${fmtVolume(stat('volumeKg'), unit)} ${unit}` : '',
    lastVolume: before && before.volumeKg ? `${fmtVolume(before.volumeKg, unit)} ${unit}` : '',
    prs: stat('prs'),
    prList,
    muscles: named.sort((a, b) => b.target - a.target || b.done - a.done).slice(0, 8),
  };
}

const minutesOf = (hhmm: string | null) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
};

function whoopOf(w: Whoop | null): Snapshot['whoop'] {
  if (!w || w.status === 'disconnected') return { connected: false, days: [] };
  const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : -1);
  return {
    connected: true,
    days: [...w.days]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({
        date: d.date,
        recovery: n(d.recovery),
        hrv: n(d.hrvMs),
        rhr: n(d.restingHr),
        sleepHours: n(d.sleepHours),
        strain: n(d.strain),
        sleepPerf: n(d.sleepPerformance),
        light: n(d.sleepStagesHours?.light),
        deep: n(d.sleepStagesHours?.deep),
        rem: n(d.sleepStagesHours?.rem),
        awake: n(d.sleepStagesHours?.awake),
        bed: minutesOf(d.bedtime),
        wake: minutesOf(d.wakeTime),
      })),
  };
}

function weightsOf(list: Metrics | null, unit: Unit) {
  return [...(list ?? [])]
    .sort((a, b) => a.measuredAt - b.measuredAt)
    .map((m) => ({ at: m.measuredAt, date: dayKeyOf(m.measuredAt), value: toDisplayWeight(m.value, unit) ?? 0 }));
}

let generation = 0;
let open = false;
let queue: Promise<unknown> = Promise.resolve();
const settled = () => 'settled';

function serially<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.then(settled, settled);
  return next;
}

export function openWidgets() {
  generation++;
  open = true;
}

export function closeWidgets() {
  generation++;
  open = false;
}

function publish(storage: Storage, snapshot: Snapshot, asked: number) {
  return serially(async () => {
    if (!open || asked !== generation) return false;
    const json = JSON.stringify(snapshot);
    if (json === written) return false;
    await storage.fs.atomicWriteFile(WIDGETS_FILE, encode(json));
    written = json;
    return true;
  });
}

export function forgetWidgets(storage: Storage): Promise<void> {
  closeWidgets();
  written = '';
  return serially(async () => {
    const json = JSON.stringify(SIGNED_OUT);
    await storage.fs.atomicWriteFile(WIDGETS_FILE, encode(json));
    written = json;
  });
}

const isSnapshot = (x: unknown): x is Snapshot => typeof x === 'object' && x !== null && 'v' in x && x.v === 3;

async function load(storage: Storage): Promise<Snapshot> {
  let bytes: ArrayBuffer;
  try {
    bytes = await storage.fs.readFile(WIDGETS_FILE);
  } catch (e) {
    if (typeof e === 'object' && e !== null && 'code' in e && e.code === 'ENOENT') return SIGNED_OUT;
    throw e;
  }
  const parsed: unknown = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)));
  return isSnapshot(parsed) ? parsed : SIGNED_OUT;
}

function weekStart(today: string, weekStartsOn: number) {
  return addDays(today, -((ymd(today).weekday - weekStartsOn + 7) % 7));
}

export const sources: Pick<
  Sources,
  | 'widgetsSync'
  | 'widgetsClear'
  | 'widgetsNowNext'
  | 'widgetsSession'
  | 'widgetsReadiness'
  | 'widgetsWeek'
  | 'widgetsSleep'
  | 'widgetsWeight'
  | 'widgetsStartToday'
  | 'widgetsBlockDone'
  | 'widgetsClock'
> = {
  widgetsSync: async ([rev, today, unitName, weekStartsOn, platform], _store, storage) => {
    const asked = generation;
    const unit = unitOf(unitName);
    const first = weekStart(today, weekStartsOn);
    const second = addDays(first, 7);
    const bounds = (start: string) => Array.from({ length: 8 }, (_, i) => midnightOf(addDays(start, i)));
    const [a, b, week, next, program, workout, whoop, muscles, prs, weeksBefore, weights] = await Promise.all([
      optional(() => read(rev, api.planner.day, { date: today }, (d) => d)),
      optional(() => read(rev, api.planner.day, { date: addDays(today, 1) }, (d) => d)),
      optional(() => read(rev, api.programs.week, { boundaries: bounds(first), now: midnightOf(today) }, (w) => w)),
      optional(() => read(rev, api.programs.week, { boundaries: bounds(second), now: midnightOf(today) }, (w) => w)),
      optional(() => read(rev, api.programs.active, {}, (p) => p)),
      optional(() => read(rev, api.workouts.active, {}, (w) => w)),
      optional(() => read(rev, api.whoop.summary, { from: addDays(today, -29), to: addDays(today, 1) }, (w) => w)),
      optional(() => read(rev, api.progress.muscles, { from: midnightOf(first), to: midnightOf(second) }, (m) => m)),
      optional(() => read(rev, api.progress.prs, { limit: 12 }, (p) => p)),
      optional(() => read(rev, api.progress.weeks, { weekEnd: midnightOf(first), weeks: 1 }, (x) => x)),
      optional(() => read(rev, api.progress.bodyMetrics, { kind: 'weight', limit: 60 }, (m) => m)),
    ]);
    const plans = [a, b].filter((d): d is PlanDay => d !== null);
    const details: Details = new Map((program?.days ?? []).map((d) => [d._id, d]));
    const oneOffs = new Set(
      [week, next]
        .flatMap((w) => w?.days ?? [])
        .flatMap(({ planned: p }) => (p?._id && p.kind === 'workout' && !details.has(p._id) ? [p._id] : [])),
    );
    for (const day of await Promise.all(
      [...oneOffs].map((dayId) => optional(() => read(rev, api.programs.day, { dayId }, (d) => d))),
    ))
      if (day) details.set(day._id, day);
    const days = plans.map(planDay);
    const sessions = week && next ? sessionsOf([week, next], program, details, plans, unit) : [];
    const spans = [...days, ...sessions];
    const from = Math.min(midnightOf(today), ...spans.map((d) => d.midnight));
    const to = Math.max(midnightOf(addDays(today, 2)), ...spans.map((d) => d.end));
    const snapshot: Snapshot = {
      v: 3,
      shifts: offsetShifts(from, to),
      signedIn: true,
      apple: platform === 'ios' || platform === 'macos',
      unit,
      days,
      sessions,
      active: workout ? workoutOf(workout, unit) : null,
      whoop: whoopOf(whoop),
      week: week ? weekOf(first, week, next, details, { muscles, prs, weeksBefore }, unit) : null,
      weights: weightsOf(weights, unit),
    };
    try {
      return { saved: await publish(storage, snapshot, asked) };
    } catch (e) {
      if (isBake(e)) throw e;
      console.log(`widgets: the snapshot was not saved: ${String(e)}`);
      return { saved: false };
    }
  },
  widgetsClear: async (_args, _store, storage) => {
    if (open) return { saved: false };
    await eraseAnswers(storage);
    if (open || !(await load(storage)).signedIn) return { saved: false };
    await forgetWidgets(storage);
    return { saved: true };
  },
  widgetsNowNext: async ([date], _store, storage) => nowNextTimeline(await load(storage), date),
  widgetsSession: async ([date], _store, storage) => sessionTimeline(await load(storage), date),
  widgetsReadiness: async ([date], _store, storage) => readinessTimeline(await load(storage), date),
  widgetsWeek: async ([date], _store, storage) => weekTimeline(await load(storage), date),
  widgetsSleep: async ([date], _store, storage) => sleepTimeline(await load(storage), date),
  widgetsWeight: async ([date], _store, storage) => weightTimeline(await load(storage), date),

  widgetsStartToday: async ([rev, today]) => {
    const week = await read(rev, api.programs.week, { now: midnightOf(today) }, (w) => w);
    const planned = week.days.find((d) => d.date === today)?.planned;
    return startWorkout(planned && planned.kind === 'workout' ? { programDayId: planned._id } : {});
  },
  widgetsBlockDone: async ([rev, today, nowMin]) => {
    const day = await read(rev, api.planner.day, { date: today }, (d) => d);
    const block = day.blocks.find((b) => b.start <= nowMin && nowMin < b.end && b.status === 'planned');
    if (!block) return refusal('No block is running now.');
    return write(api.planner.updateBlock, { date: today, key: block.key, status: 'done' });
  },
  widgetsClock: async ([date], _store, storage) => clockTimeline(await load(storage), date),
};
