// History's data: the sources screens/history.contract asks for, each answered from Lift's MCP
// tools (list_workouts, get_workout, get_whoop, get_whoop_for_workout and the workout edits).
// The formatting is the web's (src/lib/format.ts, src/lib/workout.ts); the line chart's geometry
// (src/components/LineChart.tsx) lives here too, for Progress as well.
import type { Result, Sources } from '../app.contract.d.ts';
import { addDays, dayKeyOf, isBake, localDay, LiftError, midnightOf, MONTHS, MONTHS_LONG, ok, pad2, parseNumber, refusal, thousands, legacyTool, WEEKDAYS, WEEKDAYS_LONG, legacyWrite, ymd,  } from './core.ts';

// --- Formatting, as the web's src/lib/format.ts ----------------------------------------------

const LB_PER_KG = 2.20462262185;
export type Unit = 'kg' | 'lb';
export const unitOf = (u: string): Unit => (u === 'lb' ? 'lb' : 'kg');
export function toDisplayWeight(kg: number | null | undefined, unit: Unit) {
  if (kg === null || kg === undefined) return null;
  if (unit === 'lb') return Math.round(kg * LB_PER_KG * 2) / 2;
  return Math.round(kg * 100) / 100;
}
export const fromDisplayWeight = (value: number, unit: Unit) => (unit === 'lb' ? Math.round((value / LB_PER_KG) * 1000) / 1000 : value);
export function fmtNum(n: number | null | undefined) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}
export const fmtWeight = (kg: number | null | undefined, unit: Unit) => { const v = toDisplayWeight(kg, unit); return v === null ? '—' : fmtNum(v); };
export function fmtVolume(kg: number, unit: Unit) {
  const v = toDisplayWeight(kg, unit) ?? 0;
  if (v >= 10000) return `${(v / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return thousands(v);
}
export function fmtDuration(sec: number) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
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
export const showsUnit = (set: SetValues, tracking: string) => tracking !== 'duration' && tracking !== 'reps' && !!set.weightKg && !(set.durationSec && !set.reps);

/** "Today", "Yesterday", "Monday", "5 Oct" or "5 Oct 2025", against the view's `today`. */
export function relativeDay(ms: number, today: string) {
  const key = dayKeyOf(ms);
  if (key === today) return 'Today';
  if (key === addDays(today, -1)) return 'Yesterday';
  for (let i = 2; i < 7; i++) if (key === addDays(today, -i)) return WEEKDAYS_LONG[ymd(key).weekday];
  const { y, m, d } = ymd(key);
  return `${d} ${MONTHS[m - 1]}${today && ymd(today).y !== y ? ` ${y}` : ''}`;
}
export const dayMonth = (ms: number) => { const { d, m } = localDay(ms); return `${d} ${MONTHS[m - 1]}`; };
export const clockOf = (ms: number) => { const { minutes } = localDay(ms); return `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`; };

// --- The line chart (the web's LineChart): real points, a light grid, tap to inspect ---------

export type ChartPoint = { x: number; y: number };
export type HistoryChart = {
  has: boolean; w: number; h: number; line: string; area: string; grid: number[];
  dots: { i: number; x: number; y: number; value: string; date: string }[];
  hits: { i: number; width: number; label: string }[];
  showDots: boolean; first: string; last: string; latest: string; latestDate: string; summary: string;
};
const W = 340, H = 150, PAD = { t: 14, r: 8, b: 10, l: 8 };
/** The chart for `points` (oldest first); `value` words a y, with its unit. */
export function buildChart(points: ChartPoint[], value: (y: number) => string, withYear = true): HistoryChart {
  const dateText = (x: number) => { const { d, m, y } = localDay(x); return withYear ? `${d} ${MONTHS[m - 1]} ${y}` : `${d} ${MONTHS[m - 1]}`; };
  const empty: HistoryChart = { has: false, w: W, h: H, line: '', area: '', grid: [], dots: [], hits: [], showDots: false, first: '', last: '', latest: '', latestDate: '', summary: '' };
  if (points.length === 0) return empty;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  let minY = Math.min(...ys), maxY = Math.max(...ys);
  if (minY === maxY) { minY -= 1; maxY += 1; }
  const span = maxY - minY;
  minY -= span * 0.15; maxY += span * 0.15;
  const sx = (x: number) => PAD.l + (maxX === minX ? (W - PAD.l - PAD.r) / 2 : ((x - minX) / (maxX - minX)) * (W - PAD.l - PAD.r));
  const sy = (y: number) => PAD.t + (1 - (y - minY) / (maxY - minY)) * (H - PAD.t - PAD.b);
  const pts = points.map((p) => ({ ...p, px: sx(p.x), py: sy(p.y) }));
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p.px.toFixed(1)},${p.py.toFixed(1)}`).join(' ');
  const area = `${line} L${pts[pts.length - 1].px.toFixed(1)},${H - PAD.b} L${pts[0].px.toFixed(1)},${H - PAD.b} Z`;
  // Each point owns the strip of width between the midpoints to its neighbours.
  const edges = pts.map((p, i) => (i === 0 ? 0 : (pts[i - 1].px + p.px) / 2)).concat([W]);
  const last = points[points.length - 1];
  const short = (x: number) => { const { d, m } = localDay(x); return `${d} ${MONTHS[m - 1]}`; };
  return {
    has: points.length >= 2, w: W, h: H, line, area,
    grid: [0.25, 0.5, 0.75].map((f) => Math.round((PAD.t + f * (H - PAD.t - PAD.b)) * 10) / 10),
    dots: pts.map((p, i) => ({ i, x: Math.round(p.px * 10) / 10, y: Math.round(p.py * 10) / 10, value: value(p.y), date: dateText(p.x) })),
    hits: pts.map((p, i) => ({ i, width: Math.round(((edges[i + 1] - edges[i]) / W) * 10000) / 100, label: `${value(p.y)}, ${dateText(p.x)}` })),
    showDots: pts.length <= 40,
    first: short(minX), last: short(maxX) === short(minX) ? '' : short(maxX),
    latest: value(last.y), latestDate: dateText(last.x),
    summary: `Line chart, ${points.length} points from ${short(minX)} to ${short(maxX)}. Latest ${value(last.y)}, highest ${value(Math.max(...ys))}.`,
  };
}

// --- The workouts, as the MCP tools answer them ----------------------------------------------

type SetT = { _id: string; order: number; kind: string; done: boolean; isPr?: boolean; weightKg?: number | null; reps?: number | null; rir?: number | null; durationSec?: number | null };
type WorkoutExT = {
  _id: string; order: number; group?: string | null; notes?: string | null; repLow?: number; exerciseId: string;
  exercise: { _id: string; name: string; slug: string; tracking: string; thumbnailUrl?: string | null } | null; sets: SetT[];
};
type WorkoutT = {
  _id: string; title: string; notes?: string | null; status: string; source?: string; startedAt: number; finishedAt?: number | null;
  stats?: { durationSec: number; sets: number; reps: number; volumeKg: number; prs: number } | null; exercises: WorkoutExT[];
};
type ListedT = Omit<WorkoutT, 'exercises'> & { exercises: { name: string; thumbnailUrl?: string | null }[] };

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
  return [fmtDuration(s.durationSec), `${s.sets} ${s.sets === 1 ? 'set' : 'sets'}`, ...(s.volumeKg > 0 ? [`${fmtVolume(s.volumeKg, unit)} ${unit}`] : [])].join(' · ');
}

const sportTitle = (s?: string | null) => { const t = (s ?? 'activity').replace(/[_-]/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
const sportIcon = (s?: string | null) =>
  /cycl|bik/i.test(s ?? '') ? 'symbol:icon.bike' : /run|walk|hik/i.test(s ?? '') ? 'symbol:icon.footprints' : /strength|weightlift/i.test(s ?? '') ? 'symbol:icon.dumbbell' : 'symbol:icon.activity';
type ActivityT = { avgHr?: number; maxHr?: number; kilojoule?: number; liftWorkoutId?: string | null; minutes?: number; sport?: string; start?: string; strain?: number; zonesMin?: number[] };
type WhoopDayT = { date: string; recovery?: number; activities: ActivityT[] };

/** The text typed into a time field ("7:05", "19:08", "1908") as minutes from midnight, or null. */
function minutesOf(text: string): number | null {
  const m = text.trim().match(/^(\d{1,2})[:.h]?(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

async function workoutOf(store: unknown, id: string): Promise<WorkoutT | null> {
  try {
    return await legacyTool<WorkoutT>(store, 'get_workout', { workoutId: id });
  } catch (e) {
    if (isBake(e)) throw e;
    // A deleted (or someone else's) workout is refused: the screen says it is gone.
    if ((e as LiftError).code === 'refused') return null;
    throw e;
  }
}

/** WHOOP's days from `from` to `to` (YYYY-MM-DD), in windows of at most 31 days, newest first. */
async function whoopDays(store: unknown, from: string, to: string, windows = 6): Promise<WhoopDayT[]> {
  const spans: [string, string][] = [];
  let end = to;
  while (spans.length < windows && end >= from) {
    const start = addDays(end, -30) < from ? from : addDays(end, -30);
    spans.push([start, end]);
    end = addDays(start, -1);
  }
  const answers = await Promise.all(spans.map(([a, b]) =>
    legacyTool<{ days?: WhoopDayT[]; status?: string }>(store, 'get_whoop', { from: a, to: b }).catch((e) => { if (isBake(e)) throw e; return { days: [] as WhoopDayT[] }; })));
  return answers.flatMap((r) => r.days ?? []);
}

function activityOf(a: ActivityT, i: number): Result<'historyWhoop'>[number] {
  const zones = a.zonesMin ?? [];
  const total = Math.max(1, zones.reduce((n, z) => n + z, 0));
  const kcal = a.kilojoule === undefined ? '' : ` · ${thousands(a.kilojoule / 4.184)} kcal`;
  return {
    key: `${a.start ?? ''}-${i}`,
    icon: sportIcon(a.sport),
    title: sportTitle(a.sport),
    detail: [a.minutes !== undefined ? `${a.minutes} min` : '', a.strain !== undefined ? `${a.strain.toFixed(1)} strain` : ''].filter(Boolean).join(' · '),
    avgHr: a.avgHr !== undefined ? `${a.avgHr} bpm` : '—',
    maxHr: a.maxHr !== undefined ? `${a.maxHr} bpm` : '—',
    energy: a.kilojoule !== undefined ? `${thousands(a.kilojoule)} kJ${kcal}` : '—',
    zones: zones.some((z) => z > 0) ? zones.map((z, j) => ({ key: `z${j}`, label: `Zone ${j}`, frac: z / total, minutes: `${Math.round(z)} min` })) : [],
  };
}

export const sources: Pick<Sources,
  'historyList' | 'historyMarks' | 'historySession' | 'historyWhoop' | 'historySetValue' | 'historySetKind' | 'historyRemoveSet' |
  'historyAddSet' | 'historyAddExercise' | 'historyRemoveExercise' | 'historyRename' | 'historyRetime' | 'historyDelete'> = {
  // The newest `count` finished workouts (the web pages 20, then 30 more), in month groups.
  historyList: async ([count, unitName], store) => {
    const unit = unitOf(unitName);
    const items: ListedT[] = [];
    let cursor: string | null = null;
    let done = false;
    while (items.length < count && !done) {
      const page: { page: ListedT[]; isDone: boolean; continueCursor: string } = await legacyTool(store, 'list_workouts', {
        paginationOpts: { numItems: Math.min(50, count - items.length), cursor },
      });
      items.push(...page.page);
      done = page.isDone;
      cursor = page.continueCursor;
    }
    const months: Result<'historyList'>['months'] = [];
    for (const w of items) {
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
    return {
      months,
      shown: items.length,
      more: !done,
      from: items.length ? dayKeyOf(items[items.length - 1].startedAt) : '',
      to: items.length ? dayKeyOf(items[0].startedAt) : '',
    };
  },

  // WHOOP's strain for each listed session it matched, and that day's recovery.
  historyMarks: async ([from, to], store) => {
    if (!from || !to) return [];
    const days = await whoopDays(store, from, to);
    const out: Result<'historyMarks'> = [];
    for (const day of days) {
      for (const a of day.activities ?? []) {
        if (a.liftWorkoutId && a.strain !== undefined) out.push({ id: a.liftWorkoutId, strain: a.strain.toFixed(1), recovery: day.recovery === undefined || day.recovery === null ? -1 : Math.round(day.recovery) });
      }
    }
    return out;
  },

  historySession: async ([id, unitName], store) => {
    const unit = unitOf(unitName);
    const w = await workoutOf(store, id);
    if (!w) return { found: false, id, title: '', notes: '', eyebrow: '', when: '', date: '', start: '', end: '', stats: [], prs: [], blocks: [] };
    const s = w.stats;
    const exercises = [...w.exercises].sort((a, b) => a.order - b.order).map((x) => ({ ...x, sets: [...x.sets].sort((a, b) => a.order - b.order) }));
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
      prs: exercises.flatMap((x) => x.sets.filter((t) => t.isPr).map((t) => ({
        key: t._id,
        name: x.exercise?.name ?? 'Exercise',
        text: `${fmtSet(t, x.exercise?.tracking ?? 'weight_reps', unit)}${showsUnit(t, x.exercise?.tracking ?? '') ? ` ${unit}` : ''}`,
      }))),
      blocks: toBlocks(exercises).map((b) => ({
        key: b.items[0].we._id,
        grouped: b.group !== null,
        items: b.items.map(({ we, letter }) => {
          const tracking = we.exercise?.tracking ?? 'weight_reps';
          return {
            id: we._id,
            slug: we.exercise?.slug ?? '',
            name: we.exercise?.name ?? 'Exercise',
            thumb: we.exercise?.thumbnailUrl ?? '',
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
              rir: t.rir === null || t.rir === undefined ? '' : `${t.rir} RIR`,
              weight: t.weightKg === null || t.weightKg === undefined ? '' : fmtNum(toDisplayWeight(t.weightKg, unit)),
              reps: t.reps === null || t.reps === undefined ? '' : `${t.reps}`,
              dur: t.durationSec === null || t.durationSec === undefined ? '' : `${t.durationSec}`,
              rirValue: t.rir === null || t.rir === undefined ? '' : `${t.rir}`,
            })),
          };
        }),
      })),
    };
  },

  historyWhoop: async ([id], store) => {
    try {
      const list = await legacyTool<ActivityT[] | null>(store, 'get_whoop_for_workout', { workoutId: id });
      return (list ?? []).map(activityOf);
    } catch (e) {
      if (isBake(e)) throw e;
      if ((e as LiftError).code === 'refused') return [];
      throw e;
    }
  },

  // One field of a set, as typed: weight (in the person's unit), reps, seconds or RIR; empty clears it.
  historySetValue: async ([setId, field, text, unitName], store) => {
    const n = parseNumber(text);
    if (n === 'bad') return refusal('Enter a number, like 60 or 62.5.');
    if (field === 'rir' && n !== null && n > 10) return refusal('Reps in reserve is 0 to 10.');
    const whole = n === null ? null : Math.round(n);
    const args: Record<string, unknown> = { setId };
    if (field === 'weight') args.weightKg = n === null ? null : fromDisplayWeight(n, unitOf(unitName));
    else if (field === 'reps') args.reps = whole;
    else if (field === 'dur') args.durationSec = whole;
    else if (field === 'rir') args.rir = whole;
    else return refusal('That field can’t be changed.');
    return legacyWrite(store, 'update_set', args);
  },
  historySetKind: async ([setId, kind], store) => legacyWrite(store, 'update_set', { setId, kind }),
  historyRemoveSet: async ([setId], store) => legacyWrite(store, 'remove_set', { setId }),

  // A new set copies the one before it (or the rep target), done, as the web's Add set does.
  historyAddSet: async ([workoutId, weId], store) => {
    try {
      const w = await workoutOf(store, workoutId);
      const we = w?.exercises.find((x) => x._id === weId);
      if (!we) return refusal('That exercise is no longer in this workout.');
      const last = [...we.sets].sort((a, b) => a.order - b.order).pop();
      const timed = we.exercise?.tracking === 'duration';
      const id = await legacyTool<string>(store, 'add_set', { workoutExerciseId: weId });
      await legacyTool(store, 'complete_set', {
        setId: id,
        weightKg: last?.weightKg ?? null,
        reps: last?.reps ?? (timed ? null : we.repLow || 8),
        durationSec: last?.durationSec ?? (timed ? 30 : null),
        rir: last?.rir ?? null,
      });
      return ok;
    } catch (e) {
      if (isBake(e)) throw e;
      return refusal((e as Error).message || 'That didn’t save. Try again.');
    }
  },

  // An exercise added to a finished workout gets one done set to fill in.
  historyAddExercise: async ([workoutId, exerciseId], store) => {
    try {
      const weId = await legacyTool<string>(store, 'add_workout_exercise', { workoutId, exerciseId, sets: 1 });
      const w = await workoutOf(store, workoutId);
      const we = w?.exercises.find((x) => x._id === weId);
      const timed = we?.exercise?.tracking === 'duration';
      for (const t of we?.sets ?? []) {
        await legacyTool(store, 'complete_set', { setId: t._id, reps: timed ? null : we?.repLow || 8, durationSec: timed ? 30 : null });
      }
      return ok;
    } catch (e) {
      if (isBake(e)) throw e;
      return refusal((e as Error).message || 'That didn’t save. Try again.');
    }
  },
  historyRemoveExercise: async ([weId], store) => legacyWrite(store, 'remove_workout_exercise', { workoutExerciseId: weId }),
  historyRename: async ([workoutId, title, notes], store) => legacyWrite(store, 'update_workout', { workoutId, title, notes }),

  // New start and finish clock times on the workout's own day; a finish before the start is the next day.
  historyRetime: async ([workoutId, date, start, end], store) => {
    const a = minutesOf(start);
    const b = end.trim() === '' ? null : minutesOf(end);
    if (a === null || (end.trim() !== '' && b === null)) return refusal('Times are 24-hour, like 07:30 or 18:45.');
    const midnight = midnightOf(date);
    const startedAt = midnight + a * 60000;
    const args: Record<string, unknown> = { workoutId, startedAt };
    if (b !== null) args.finishedAt = midnight + b * 60000 + (b <= a ? 86400000 : 0);
    return legacyWrite(store, 'update_workout', args);
  },
  historyDelete: async ([workoutId], store) => legacyWrite(store, 'delete_workout', { workoutId }),
};
