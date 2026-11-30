import type { FunctionReturnType } from 'convex/server';
import type { Sources, Storage } from '../app.contract.d.ts';
import { addDays, api, isBake, midnightOf, read, ymd } from './core.ts';
import { fmtDuration, fmtVolume, fmtWeight, unitOf, type Unit } from './history.ts';
import {
  clockTimeline,
  nowNextTimeline,
  readinessTimeline,
  sessionTimeline,
  SIGNED_OUT,
  weekTimeline,
  type SnapBlock,
  type SnapDay,
  type SnapMuscle,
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
type Workout = NonNullable<FunctionReturnType<typeof api.workouts.active>>;
type Whoop = FunctionReturnType<typeof api.whoop.summary>;
type Muscles = FunctionReturnType<typeof api.progress.muscles>;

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
  return { date: d.date, midnight: midnightOf(d.date), mode: d.mode, blocks };
}

const repsText = (lo: number, hi: number) => (lo && hi && lo !== hi ? `${lo}–${hi}` : String(hi || lo || ''));

function loadText(e: ProgramDay['exercises'][number], unit: Unit) {
  const sets = e.last?.sets ?? [];
  if (e.exercise.tracking === 'duration') {
    const sec = Math.max(0, ...sets.map((s) => s.durationSec ?? 0));
    return sec ? `${sec}s` : '';
  }
  if (e.exercise.tracking === 'reps') return '';
  const kg = Math.max(0, ...sets.map((s) => s.weightKg ?? 0));
  if (!kg) return e.exercise.tracking === 'weighted_bodyweight' ? 'BW' : '';
  return `${e.exercise.tracking === 'weighted_bodyweight' ? '+' : ''}${fmtWeight(kg, unit)} ${unit}`;
}

function sessionsOf(weeks: Week[], program: Program | null, plans: PlanDay[], unit: Unit): SnapSession[] {
  return weeks.flatMap((w) =>
    w.days.map((d) => {
      const planned = d.planned;
      const rest = !planned || planned.kind === 'rest';
      const full = program?.days.find((x) => x._id === planned?._id);
      const gym = plans.find((p) => p.date === d.date);
      const stats = d.workout?.stats;
      return {
        date: d.date,
        midnight: d.start,
        weekday: d.weekday,
        status: d.status === 'missed' && program && d.start + 86400000 <= program._creationTime ? 'before' : d.status,
        rest,
        title: d.workout?.title ?? (rest ? 'Rest' : planned.title),
        dayId: rest ? '' : planned._id,
        at: gym?.blocks.find((b) => b.kind === 'workout' && b.status !== 'skipped')?.start ?? -1,
        exercises: (full?.exercises ?? []).slice(0, 6).map((e) => ({
          name: e.exercise.name,
          scheme: e.repLow || e.repHigh ? `${e.sets}×${repsText(e.repLow, e.repHigh)}` : `${e.sets} sets`,
          load: loadText(e, unit),
        })),
        count: rest ? 0 : planned.exerciseCount,
        minutes: rest ? 0 : planned.estimatedMinutes,
        done: stats
          ? `${fmtDuration(stats.durationSec)} · ${stats.sets} ${stats.sets === 1 ? 'set' : 'sets'} · ${fmtVolume(stats.volumeKg, unit)} ${unit}`
          : '',
        prs: stats?.prs ?? 0,
      };
    }),
  );
}

function workoutOf(w: Workout): SnapWorkout {
  const sets = w.exercises.flatMap((x) => x.sets);
  const current = w.exercises.find((x) => x.sets.some((s) => !s.done));
  return {
    title: w.title,
    startedAt: w.startedAt,
    exercise: current?.exercise.name ?? '',
    set: current ? current.sets.filter((s) => s.done).length + 1 : 0,
    sets: current?.sets.length ?? 0,
    doneSets: sets.filter((s) => s.done).length,
    totalSets: sets.length,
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

function weekOf(
  start: string,
  week: Week,
  next: Week | null,
  program: Program | null,
  muscles: Muscles | null,
  unit: Unit,
): SnapWeek {
  const workouts = week.days.flatMap((d) => [...(d.workout ? [d.workout] : []), ...d.extras]);
  const stat = (k: 'sets' | 'volumeKg' | 'prs') => workouts.reduce((n, w) => n + (w.stats?.[k] ?? 0), 0);
  const targets = new Map<string, number>();
  for (const d of week.days) {
    const full = program?.days.find((x) => x._id === d.planned?._id && x.kind === 'workout');
    for (const e of full?.exercises ?? []) {
      for (const g of e.exercise.primaryGroups) targets.set(g, (targets.get(g) ?? 0) + e.sets);
      for (const g of e.exercise.secondaryGroups) targets.set(g, (targets.get(g) ?? 0) + e.sets / 2);
    }
  }
  const done = new Map((muscles?.groups ?? []).map((g) => [g.group, g.sets]));
  const named = [...new Set([...targets.keys(), ...done.keys()])].map((g): SnapMuscle => ({
    name: capital(g),
    done: done.get(g) ?? 0,
    target: targets.get(g) || 10,
  }));
  const planned = (w: Week) => w.days.filter((d) => d.planned && d.planned.kind !== 'rest').length;
  return {
    midnight: midnightOf(start),
    end: midnightOf(addDays(start, 7)),
    number: isoWeek(addDays(start, 3)),
    done: week.days.filter((d) => d.status === 'done').length,
    planned: planned(week),
    nextPlanned: next ? planned(next) : planned(week),
    sets: stat('sets'),
    volume: stat('volumeKg') ? `${fmtVolume(stat('volumeKg'), unit)} ${unit}` : '',
    prs: stat('prs'),
    muscles: named.sort((a, b) => b.target - b.done - (a.target - a.done) || b.target - a.target).slice(0, 3),
  };
}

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
      })),
  };
}

function save(storage: Storage, snapshot: Snapshot) {
  const json = JSON.stringify(snapshot);
  if (json === written) return false;
  written = json;
  storage.fs.atomicWriteFile(WIDGETS_FILE, encode(json)).catch((e: unknown) => {
    written = '';
    console.log(`widgets: the snapshot was not saved: ${String(e)}`);
  });
  return true;
}

export function forgetWidgets(storage: Storage) {
  return save(storage, SIGNED_OUT);
}

const isSnapshot = (x: unknown): x is Snapshot => typeof x === 'object' && x !== null && 'v' in x && x.v === 1;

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
  'widgetsSync' | 'widgetsNowNext' | 'widgetsSession' | 'widgetsReadiness' | 'widgetsWeek' | 'widgetsClock'
> = {
  widgetsSync: async ([rev, today, unitName, weekStartsOn, platform], _store, storage) => {
    const unit = unitOf(unitName);
    const first = weekStart(today, weekStartsOn);
    const second = addDays(first, 7);
    const bounds = (start: string) => Array.from({ length: 8 }, (_, i) => midnightOf(addDays(start, i)));
    const [a, b, week, next, program, workout, whoop, muscles] = await Promise.all([
      optional(() => read(rev, api.planner.day, { date: today }, (d) => d)),
      optional(() => read(rev, api.planner.day, { date: addDays(today, 1) }, (d) => d)),
      optional(() => read(rev, api.programs.week, { boundaries: bounds(first), now: midnightOf(today) }, (w) => w)),
      optional(() => read(rev, api.programs.week, { boundaries: bounds(second), now: midnightOf(today) }, (w) => w)),
      optional(() => read(rev, api.programs.active, {}, (p) => p)),
      optional(() => read(rev, api.workouts.active, {}, (w) => w)),
      optional(() => read(rev, api.whoop.summary, { from: addDays(today, -1), to: addDays(today, 1) }, (w) => w)),
      optional(() => read(rev, api.progress.muscles, { from: midnightOf(first), to: midnightOf(second) }, (m) => m)),
    ]);
    const plans = [a, b].filter((d): d is PlanDay => d !== null);
    const days = plans.map(planDay);
    const snapshot: Snapshot = {
      v: 1,
      signedIn: true,
      apple: platform === 'ios' || platform === 'macos',
      days,
      sessions: week && next ? sessionsOf([week, next], program, plans, unit) : [],
      active: workout ? workoutOf(workout) : null,
      whoop: whoopOf(whoop),
      week: week ? weekOf(first, week, next, program, muscles, unit) : null,
    };
    return { saved: save(storage, snapshot) };
  },
  widgetsNowNext: async ([date], _store, storage) => nowNextTimeline(await load(storage), date),
  widgetsSession: async ([date], _store, storage) => sessionTimeline(await load(storage), date),
  widgetsReadiness: async ([date], _store, storage) => readinessTimeline(await load(storage), date),
  widgetsWeek: async ([date], _store, storage) => weekTimeline(await load(storage), date),
  widgetsClock: async ([date], _store, storage) => clockTimeline(await load(storage), date),
};
