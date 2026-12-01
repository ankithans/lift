// History's data: the sources screens/history.contract asks for, each a live query of Lift's
// Convex functions (workouts.list, workouts.get, whoop.summary, whoop.workoutSummary) or
// one of the workout edits. The formatting is the web's (src/lib/format.ts, src/lib/workout.ts);
// the line chart's geometry (src/components/LineChart.tsx) lives here too, for Progress as well.
import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import {
  addDays,
  api,
  dayKeyOf,
  isBake,
  localDay,
  LiftError,
  localTime,
  mutate,
  MONTHS,
  MONTHS_LONG,
  pad2,
  parseNumber,
  read,
  refusal,
  replyOf,
  thousands,
  WEEKDAYS,
  WEEKDAYS_LONG,
  write,
  ymd,
} from './core.ts';

// --- Formatting, as the web's src/lib/format.ts ----------------------------------------------

const LB_PER_KG = 2.20462262185;
export type Unit = 'kg' | 'lb';
export const unitOf = (u: string): Unit => (u === 'lb' ? 'lb' : 'kg');
export function toDisplayWeight(kg: number | null | undefined, unit: Unit) {
  if (kg === null || kg === undefined) return null;
  if (unit === 'lb') return Math.round(kg * LB_PER_KG * 2) / 2;
  return Math.round(kg * 100) / 100;
}
export const fromDisplayWeight = (value: number, unit: Unit) =>
  unit === 'lb' ? Math.round((value / LB_PER_KG) * 1000) / 1000 : value;
export function fmtNum(n: number | null | undefined) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}
export const fmtWeight = (kg: number | null | undefined, unit: Unit) => {
  const v = toDisplayWeight(kg, unit);
  return v === null ? '—' : fmtNum(v);
};
export function fmtVolume(kg: number, unit: Unit) {
  const v = toDisplayWeight(kg, unit) ?? 0;
  if (v >= 10000) return `${(v / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return thousands(v);
}
export function fmtDuration(sec: number) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m === 0) return '<1 min';
  return `${m} min`;
}
type SetValues = { weightKg?: number | null; reps?: number | null; durationSec?: number | null };
/** "+10 × 8" for added load on bodyweight moves, "BW × 8" without load, "60 × 8" otherwise. */
export function fmtSet(set: SetValues, tracking: string, unit: Unit, sep = ' × ') {
  if (tracking === 'duration' || (set.durationSec && !set.reps)) return `${fmtNum(set.durationSec ?? null)}s`;
  const reps = set.reps ?? '—';
  if (tracking === 'reps') return `${reps} reps`;
  if (!set.weightKg) return `BW${sep}${reps}`;
  return `${tracking === 'weighted_bodyweight' ? '+' : ''}${fmtWeight(set.weightKg, unit)}${sep}${reps}`;
}
/** Whether a set's text above carries a weight, so the unit follows it. */
export const showsUnit = (set: SetValues, tracking: string) =>
  tracking !== 'duration' && tracking !== 'reps' && !!set.weightKg && !(set.durationSec && !set.reps);

/** "Today", "Yesterday", "Monday", "5 Oct" or "5 Oct 2025", against the view's `today`. */
export function relativeDay(ms: number, today: string) {
  const key = dayKeyOf(ms);
  if (key === today) return 'Today';
  if (key === addDays(today, -1)) return 'Yesterday';
  for (let i = 2; i < 7; i++) if (key === addDays(today, -i)) return WEEKDAYS_LONG[ymd(key).weekday];
  const { y, m, d } = ymd(key);
  return `${d} ${MONTHS[m - 1]}${today && ymd(today).y !== y ? ` ${y}` : ''}`;
}
export const dayMonth = (ms: number) => {
  const { d, m } = localDay(ms);
  return `${d} ${MONTHS[m - 1]}`;
};
export const clockOf = (ms: number) => {
  const { minutes } = localDay(ms);
  return `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
};

// --- The line chart (the web's LineChart): real points, a light grid, tap to inspect ---------

export type ChartPoint = { x: number; y: number };
export type HistoryChart = {
  has: boolean;
  w: number;
  h: number;
  line: string;
  area: string;
  grid: number[];
  dots: { i: number; x: number; y: number; value: string; date: string }[];
  hits: { i: number; width: number; label: string }[];
  showDots: boolean;
  first: string;
  last: string;
  latest: string;
  latestDate: string;
  summary: string;
};
const W = 340,
  H = 150,
  PAD = { t: 14, r: 8, b: 10, l: 8 };
/** The chart for `points` (oldest first); `value` words a y, with its unit. */
export function buildChart(points: ChartPoint[], value: (y: number) => string, withYear = true): HistoryChart {
  const dateText = (x: number) => {
    const { d, m, y } = localDay(x);
    return withYear ? `${d} ${MONTHS[m - 1]} ${y}` : `${d} ${MONTHS[m - 1]}`;
  };
  const empty: HistoryChart = {
    has: false,
    w: W,
    h: H,
    line: '',
    area: '',
    grid: [],
    dots: [],
    hits: [],
    showDots: false,
    first: '',
    last: '',
    latest: '',
    latestDate: '',
    summary: '',
  };
  if (points.length === 0) return empty;
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs);
  let minY = Math.min(...ys),
    maxY = Math.max(...ys);
  if (minY === maxY) {
    minY -= 1;
    maxY += 1;
  }
  const span = maxY - minY;
  minY -= span * 0.15;
  maxY += span * 0.15;
  const sx = (x: number) =>
    PAD.l + (maxX === minX ? (W - PAD.l - PAD.r) / 2 : ((x - minX) / (maxX - minX)) * (W - PAD.l - PAD.r));
  const sy = (y: number) => PAD.t + (1 - (y - minY) / (maxY - minY)) * (H - PAD.t - PAD.b);
  const pts = points.map((p) => ({ ...p, px: sx(p.x), py: sy(p.y) }));
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p.px.toFixed(1)},${p.py.toFixed(1)}`).join(' ');
  const area = `${line} L${pts[pts.length - 1].px.toFixed(1)},${H - PAD.b} L${pts[0].px.toFixed(1)},${H - PAD.b} Z`;
  // Each point owns the strip of width between the midpoints to its neighbours.
  const edges = pts.map((p, i) => (i === 0 ? 0 : (pts[i - 1].px + p.px) / 2)).concat([W]);
  const last = points[points.length - 1];
  const short = (x: number) => {
    const { d, m } = localDay(x);
    return `${d} ${MONTHS[m - 1]}`;
  };
  return {
    has: points.length >= 2,
    w: W,
    h: H,
    line,
    area,
    grid: [0.25, 0.5, 0.75].map((f) => Math.round((PAD.t + f * (H - PAD.t - PAD.b)) * 10) / 10),
    dots: pts.map((p, i) => ({
      i,
      x: Math.round(p.px * 10) / 10,
      y: Math.round(p.py * 10) / 10,
      value: value(p.y),
      date: dateText(p.x),
    })),
    hits: pts.map((p, i) => ({
      i,
      width: Math.round(((edges[i + 1] - edges[i]) / W) * 10000) / 100,
      label: `${value(p.y)}, ${dateText(p.x)}`,
    })),
    showDots: pts.length <= 40,
    first: short(minX),
    last: short(maxX) === short(minX) ? '' : short(maxX),
    latest: value(last.y),
    latestDate: dateText(last.x),
    summary: `Line chart, ${points.length} points from ${short(minX)} to ${short(maxX)}. Latest ${value(last.y)}, highest ${value(Math.max(...ys))}.`,
  };
}

// --- The workouts, as Convex answers them ----------------------------------------------------

type WorkoutT = FunctionReturnType<typeof api.workouts.get>;
type WorkoutExT = WorkoutT['exercises'][number];
type PageT = FunctionReturnType<typeof api.workouts.list>;
type ActivityT = FunctionReturnType<typeof api.whoop.workoutSummary>[number];
type WhoopT = FunctionReturnType<typeof api.whoop.summary>;

const setLabel = (kind: string, index: number, letter: string) =>
  kind === 'warmup' ? 'W' : kind === 'drop' ? 'D' : kind === 'failure' ? 'F' : `${index + 1}${letter}`;

/** Consecutive exercises sharing a group form one superset block, lettered A, B, … */
function toBlocks(exercises: WorkoutExT[]) {
  const blocks: { group: string | null; items: { we: WorkoutExT; letter: string }[] }[] = [];
  for (const we of exercises) {
    const last = blocks[blocks.length - 1];
    if (we.group && last && last.group === we.group) last.items.push({ we, letter: '' });
    else blocks.push({ group: we.group ?? null, items: [{ we, letter: '' }] });
  }
  for (const b of blocks) {
    if (b.items.length > 1) b.items.forEach((it, i) => (it.letter = String.fromCharCode(65 + i)));
    else b.group = null;
  }
  return blocks;
}

function statsLine(s: WorkoutT['stats'], unit: Unit) {
  if (!s) return '';
  return [
    fmtDuration(s.durationSec),
    `${s.sets} ${s.sets === 1 ? 'set' : 'sets'}`,
    ...(s.volumeKg > 0 ? [`${fmtVolume(s.volumeKg, unit)} ${unit}`] : []),
  ].join(' · ');
}

const sportTitle = (s?: string | null) => {
  const t = (s ?? 'activity').replace(/[_-]/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const sportIcon = (s?: string | null) =>
  /cycl|bik/i.test(s ?? '')
    ? 'symbol:icon.bike'
    : /run|walk|hik/i.test(s ?? '')
      ? 'symbol:icon.footprints'
      : /strength|weightlift/i.test(s ?? '')
        ? 'symbol:icon.dumbbell'
        : 'symbol:icon.activity';

/** The text typed into a time field ("7:05", "19:08", "1908") as minutes from midnight, or null. */
function minutesOf(text: string): number | null {
  const m = text.trim().match(/^(\d{1,2})[:.h]?(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]),
    min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

/** `answer`'s value, or `gone` when Convex refuses it: a deleted (or someone else's) workout, an
 *  exercise no longer in the library. Synchronous when the answer already is. */
export function unlessGone<T>(answer: () => T | Promise<T>, gone: T): T | Promise<T> {
  const refused = (e: unknown): T => {
    if (!isBake(e) && e instanceof LiftError && e.code === 'refused') return gone;
    throw e;
  };
  try {
    const a = answer();
    return a instanceof Promise ? a.catch(refused) : a;
  } catch (e) {
    return refused(e);
  }
}

/** Each value, synchronously when every one already is (answers the socket has delivered). */
function all<T>(values: (T | Promise<T>)[]): T[] | Promise<T[]> {
  return values.some((v) => v instanceof Promise) ? Promise.all(values) : (values as T[]);
}

// The list's pages: 20 sessions, then 30 a page. Each page starts at the one before's end, so the
// pages shown stay the same live queries as more load, and Convex keeps each page's range as it
// changes (a session finished now grows the first page; nothing shifts between pages).
const pageArgs = (index: number, cursor: string | null) => ({
  paginationOpts: { numItems: index === 0 ? 20 : 30, cursor },
});

/** The first `wanted` pages, or fewer when the sessions end sooner. */
function pagesOf(rev: number, wanted: number): PageT[] | Promise<PageT[]> {
  const got: PageT[] = [];
  let cursor: string | null = null;
  while (got.length < wanted) {
    const page: PageT | Promise<PageT> = read(rev, api.workouts.list, pageArgs(got.length, cursor), (p) => p);
    if (page instanceof Promise) return pagesAfter(rev, wanted, got, page);
    got.push(page);
    if (page.isDone) break;
    cursor = page.continueCursor;
  }
  return got;
}
async function pagesAfter(rev: number, wanted: number, got: PageT[], first: Promise<PageT>): Promise<PageT[]> {
  let page = await first;
  for (;;) {
    got.push(page);
    if (page.isDone || got.length >= wanted) return got;
    page = await read(rev, api.workouts.list, pageArgs(got.length, page.continueCursor), (p) => p);
  }
}

function listOf(pages: PageT[], unit: Unit): Result<'historyList'> {
  const months: Result<'historyList'>['months'] = [];
  const seen = new Set<string>();
  let shown = 0;
  for (const w of pages.flatMap((p) => p.page)) {
    if (seen.has(w._id)) continue;
    seen.add(w._id);
    shown++;
    const { y, m, d, weekday } = localDay(w.startedAt);
    const key = `${y}-${pad2(m)}`;
    let g = months[months.length - 1];
    if (!g || g.key !== key) months.push((g = { key, label: `${MONTHS_LONG[m - 1]} ${y}`, count: 0, rows: [] }));
    g.count++;
    const pics = w.exercises.filter((x) => x.thumbnailUrl);
    g.rows.push({
      id: w._id,
      title: w.title,
      weekday: WEEKDAYS[weekday].toUpperCase(),
      day: `${d}`,
      detail: statsLine(w.stats, unit),
      prs: w.stats?.prs ?? 0,
      thumbs: pics.slice(0, 5).map((x, i) => ({ key: `${i}`, src: x.thumbnailUrl ?? '', name: x.name })),
      extra: Math.max(0, pics.length - 5),
    });
  }
  const last = pages[pages.length - 1];
  return { months, shown, pages: pages.length, more: !!last && !last.isDone };
}

/** WHOOP's windows for a month ("2026-10"): the whole month, or two halves for a 31-day one, since
 *  WHOOP's query takes at most 31 days and a month that ends daylight saving is an hour longer. */
function monthWindows(key: string): [string, string][] {
  const [y, m] = key.split('-').map(Number);
  if (!y || !m) return [];
  const first = `${y}-${pad2(m)}-01`;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = addDays(first, days - 1);
  return days < 31
    ? [[first, last]]
    : [
        [first, addDays(first, 15)],
        [addDays(first, 16), last],
      ];
}

function activityOf(a: ActivityT, i: number): Result<'historyWhoop'>[number] {
  const zones = a.zonesMin ?? [];
  const total = Math.max(
    1,
    zones.reduce((n, z) => n + z, 0),
  );
  const kcal = a.kilojoule === null ? '' : ` · ${thousands(a.kilojoule / 4.184)} kcal`;
  return {
    key: `${a.start}-${i}`,
    icon: sportIcon(a.sport),
    title: sportTitle(a.sport),
    detail: [a.minutes !== null ? `${a.minutes} min` : '', a.strain !== null ? `${a.strain.toFixed(1)} strain` : '']
      .filter(Boolean)
      .join(' · '),
    avgHr: a.avgHr !== null ? `${a.avgHr} bpm` : '—',
    maxHr: a.maxHr !== null ? `${a.maxHr} bpm` : '—',
    energy: a.kilojoule !== null ? `${thousands(a.kilojoule)} kJ${kcal}` : '—',
    zones: zones.some((z) => z > 0)
      ? zones.map((z, j) => ({ key: `z${j}`, label: `Zone ${j}`, frac: z / total, minutes: `${Math.round(z)} min` }))
      : [],
  };
}

function marksOf(answers: WhoopT[]): Result<'historyMarks'> {
  const out: Result<'historyMarks'> = [];
  for (const day of answers.flatMap((r) => r.days)) {
    for (const a of day.activities) {
      if (a.liftWorkoutId && a.strain !== null)
        out.push({
          id: a.liftWorkoutId,
          strain: a.strain.toFixed(1),
          recovery: day.recovery === null ? -1 : Math.round(day.recovery),
        });
    }
  }
  return out;
}

const noSession: Result<'historySession'> = {
  found: false,
  id: '',
  title: '',
  notes: '',
  eyebrow: '',
  when: '',
  date: '',
  start: '',
  end: '',
  stats: [],
  prs: [],
  blocks: [],
};

function sessionOf(w: WorkoutT, unit: Unit): Result<'historySession'> {
  const s = w.stats;
  const exercises = [...w.exercises]
    .sort((a, b) => a.order - b.order)
    .map((x) => ({ ...x, sets: [...x.sets].sort((a, b) => a.order - b.order) }));
  const { y, m, d, weekday } = localDay(w.startedAt);
  const finished = w.finishedAt ?? null;
  const source = w.source === 'import' ? ' · imported' : w.source === 'agent' ? ' · logged by an agent' : '';
  return {
    found: true,
    id: w._id,
    title: w.title,
    notes: (w.notes ?? '').trim(),
    eyebrow: `${WEEKDAYS_LONG[weekday]}, ${d} ${MONTHS_LONG[m - 1]} ${y}`,
    when: `${clockOf(w.startedAt)}${finished ? ` – ${clockOf(finished)}` : ''}${source}`,
    date: dayKeyOf(w.startedAt),
    start: clockOf(w.startedAt),
    end: finished ? clockOf(finished) : '',
    stats: s
      ? [
          { key: 'duration', value: fmtDuration(s.durationSec), label: 'Duration' },
          { key: 'sets', value: `${s.sets}`, label: 'Sets' },
          ...(s.volumeKg > 0 ? [{ key: 'volume', value: fmtVolume(s.volumeKg, unit), label: `Volume, ${unit}` }] : []),
        ]
      : [],
    prs: exercises.flatMap((x) =>
      x.sets
        .filter((t) => t.isPr)
        .map((t) => ({
          key: t._id,
          name: x.exercise.name,
          text: `${fmtSet(t, x.exercise.tracking, unit)}${showsUnit(t, x.exercise.tracking) ? ` ${unit}` : ''}`,
        })),
    ),
    blocks: toBlocks(exercises).map((b) => ({
      key: b.items[0].we._id,
      grouped: b.group !== null,
      items: b.items.map(({ we, letter }) => {
        const tracking = we.exercise.tracking;
        return {
          id: we._id,
          slug: we.exercise.slug,
          name: we.exercise.name,
          thumb: we.exercise.thumbnailUrl ?? '',
          letter,
          notes: (we.notes ?? '').trim(),
          weighted: tracking !== 'reps' && tracking !== 'duration',
          timed: tracking === 'duration',
          sets: we.sets.map((t, i) => ({
            id: t._id,
            label: setLabel(t.kind, we.sets.filter((o, j) => j < i && o.kind !== 'warmup').length, letter),
            kind: t.kind,
            done: t.done,
            pr: t.isPr ?? false,
            main: fmtSet(t, tracking, unit),
            suffix: showsUnit(t, tracking) ? unit : '',
            rir: t.rir === undefined ? '' : `${t.rir} RIR`,
            weight: t.weightKg === undefined ? '' : fmtNum(toDisplayWeight(t.weightKg, unit)),
            reps: t.reps === undefined ? '' : `${t.reps}`,
            dur: t.durationSec === undefined ? '' : `${t.durationSec}`,
            rirValue: t.rir === undefined ? '' : `${t.rir}`,
          })),
        };
      }),
    })),
  };
}

const unfinishedSets = new Map<string, string>();
const unfinishedExercises = new Map<string, string>();

const workoutOf = (rev: number, id: string) =>
  read(rev, api.workouts.get, { workoutId: id as Id<'workouts'> }, (w) => w);
const SET_KINDS = ['working', 'warmup', 'drop', 'failure'] as const;
type SetKind = (typeof SET_KINDS)[number];
const isSetKind = (k: string): k is SetKind => (SET_KINDS as readonly string[]).includes(k);

export const sources: Pick<
  Sources,
  | 'historyList'
  | 'historyMarks'
  | 'historySession'
  | 'historyWhoop'
  | 'historySetValue'
  | 'historySetKind'
  | 'historyRemoveSet'
  | 'historyAddSet'
  | 'historyAddExercise'
  | 'historyRemoveExercise'
  | 'historyRename'
  | 'historyRetime'
  | 'historyDelete'
> = {
  // The newest finished workouts, `pages` pages of them (the request's `with`), in month groups.
  historyList: ([unitName, rev, pages]) => {
    const unit = unitOf(unitName);
    const got = pagesOf(rev, Math.max(1, pages));
    return got instanceof Promise ? got.then((p) => listOf(p, unit)) : listOf(got, unit);
  },

  // WHOOP's strain for each listed session it matched, and that day's recovery: a live query for
  // each month the list shows, so a month already shown is not asked again as more pages load.
  historyMarks: ([months, rev]) => {
    const windows = months.split(' ').filter(Boolean).flatMap(monthWindows);
    const answers = all(windows.map(([from, to]) => read(rev, api.whoop.summary, { from, to }, (r) => r)));
    return answers instanceof Promise ? answers.then(marksOf) : marksOf(answers);
  },

  historySession: ([id, unitName, rev]) =>
    unlessGone(
      () => read(rev, api.workouts.get, { workoutId: id as Id<'workouts'> }, (w) => sessionOf(w, unitOf(unitName))),
      { ...noSession, id },
    ),

  historyWhoop: ([id, rev]) =>
    unlessGone(
      () => read(rev, api.whoop.workoutSummary, { workoutId: id as Id<'workouts'> }, (list) => list.map(activityOf)),
      [],
    ),

  // One field of a set, as typed: weight (in the person's unit), reps, seconds or RIR; empty clears it.
  historySetValue: async ([setId, field, text, unitName]) => {
    const n = parseNumber(text);
    if (n === 'bad') return refusal('Enter a number, like 60 or 62.5.');
    if (field === 'rir' && n !== null && n > 10) return refusal('Reps in reserve is 0 to 10.');
    const whole = n === null ? null : Math.round(n);
    const id = setId as Id<'sets'>;
    if (field === 'weight')
      return write(api.workouts.updateSet, {
        setId: id,
        weightKg: n === null ? null : fromDisplayWeight(n, unitOf(unitName)),
      });
    if (field === 'reps') return write(api.workouts.updateSet, { setId: id, reps: whole });
    if (field === 'dur') return write(api.workouts.updateSet, { setId: id, durationSec: whole });
    if (field === 'rir') return write(api.workouts.updateSet, { setId: id, rir: whole });
    return refusal('That field can’t be changed.');
  },
  historySetKind: async ([setId, kind]) =>
    isSetKind(kind)
      ? write(api.workouts.updateSet, { setId: setId as Id<'sets'>, kind })
      : refusal('That isn’t a kind of set.'),
  historyRemoveSet: async ([setId]) => write(api.workouts.removeSet, { setId: setId as Id<'sets'> }),

  // A new set copies the one before it (or the rep target), done, as the web's Add set does. The
  // workout is the screen's own live query, so reading it asks Lift nothing.
  historyAddSet: async ([workoutId, weId, rev]) =>
    replyOf(
      (async () => {
        const w = await workoutOf(rev, workoutId);
        const we = w.exercises.find((x) => x._id === weId);
        if (!we) throw new LiftError('refused', 'That exercise is no longer in this workout.');
        const left = we.sets.find((t) => t._id === unfinishedSets.get(we._id) && !t.done);
        const last = [...we.sets]
          .filter((t) => t !== left)
          .sort((a, b) => a.order - b.order)
          .pop();
        const timed = we.exercise.tracking === 'duration';
        const setId = left?._id ?? (await mutate(api.workouts.addSet, { workoutExerciseId: we._id }));
        unfinishedSets.set(we._id, setId);
        await mutate(api.workouts.completeSet, {
          setId,
          weightKg: last?.weightKg ?? null,
          reps: last?.reps ?? (timed ? null : we.repLow || 8),
          durationSec: last?.durationSec ?? (timed ? 30 : null),
          rir: last?.rir ?? null,
        });
        unfinishedSets.delete(we._id);
      })(),
    ),

  // An exercise added to a finished workout gets one done set to fill in. A mutation's reply comes
  // once the queries show its write, so the workout read after it holds the new exercise.
  historyAddExercise: async ([workoutId, exerciseId, rev]) =>
    replyOf(
      (async () => {
        const key = `${workoutId}/${exerciseId}`;
        const before = await workoutOf(rev, workoutId);
        const left = before.exercises.find((x) => x._id === unfinishedExercises.get(key));
        const weId =
          left?._id ??
          (await mutate(api.workouts.addExercise, {
            workoutId: workoutId as Id<'workouts'>,
            exerciseId: exerciseId as Id<'exercises'>,
            sets: 1,
          }));
        unfinishedExercises.set(key, weId);
        const w = left ? before : await workoutOf(rev, workoutId);
        const we = w.exercises.find((x) => x._id === weId);
        const timed = we?.exercise.tracking === 'duration';
        for (const t of (we?.sets ?? []).filter((x) => !x.done)) {
          await mutate(api.workouts.completeSet, {
            setId: t._id,
            reps: timed ? null : we?.repLow || 8,
            durationSec: timed ? 30 : null,
          });
        }
        unfinishedExercises.delete(key);
      })(),
    ),
  historyRemoveExercise: async ([weId]) =>
    write(api.workouts.removeExercise, { workoutExerciseId: weId as Id<'workoutExercises'> }),
  historyRename: async ([workoutId, field, value]) =>
    field === 'title' || field === 'notes'
      ? write(api.workouts.update, {
          workoutId: workoutId as Id<'workouts'>,
          ...(field === 'title' ? { title: value } : { notes: value }),
        })
      : refusal('That field can’t be changed.'),

  // New start and finish clock times on the workout's own day; a finish before the start is the next day.
  historyRetime: async ([workoutId, date, start, end]) => {
    const a = minutesOf(start);
    const b = end.trim() === '' ? null : minutesOf(end);
    if (a === null || (end.trim() !== '' && b === null)) return refusal('Times are 24-hour, like 07:30 or 18:45.');
    const startedAt = localTime(date, a);
    const finish = b === null ? {} : { finishedAt: b <= a ? localTime(addDays(date, 1), b) : localTime(date, b) };
    return write(api.workouts.update, { workoutId: workoutId as Id<'workouts'>, startedAt, ...finish });
  },
  historyDelete: async ([workoutId]) => write(api.workouts.remove, { workoutId: workoutId as Id<'workouts'> }),
};
