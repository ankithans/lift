// Progress's data: the sources screens/progress.contract asks for, each answered from Lift's MCP
// tools (get_training_summary, get_muscle_volume, list_personal_records, list_body_metrics,
// log_body_metric, delete_body_metric, get_exercise). Formatting and the chart are History's.
import type { Result, Sources } from '../app.contract.d.ts';
import { addDays, isBake, LiftError, localDay, midnightOf, MONTHS, parseNumber, refusal, legacyTool, WEEKDAYS, legacyWrite, ymd } from './core.ts';
import { buildChart, fmtNum, fmtSet, fmtVolume, fmtWeight, fromDisplayWeight, relativeDay, showsUnit, toDisplayWeight, unitOf, type Unit } from './history.ts';

/** The local day that starts the week holding `today`, moved by `offset` weeks. */
function weekStart(today: string, weekStartsOn: number, offset: number) {
  const { weekday } = ymd(today);
  return addDays(today, -((weekday - weekStartsOn + 7) % 7) + offset * 7);
}
function rangeLabel(start: string) {
  const a = ymd(start), b = ymd(addDays(start, 6));
  return a.m === b.m ? `${a.d}–${b.d} ${MONTHS[a.m - 1]}` : `${a.d} ${MONTHS[a.m - 1]} – ${b.d} ${MONTHS[b.m - 1]}`;
}
const shortDate = (ms: number) => { const { d, m } = localDay(ms); return `${d} ${MONTHS[m - 1]}`; };

type ExerciseT = {
  name: string; slug: string; tracking: string; primaryGroups?: string[]; equipment?: string[]; thumbnailUrl?: string | null;
  stats?: { bestE1rmKg?: number | null; totalSets?: number } | null;
  sessions: { at: number; workoutId: string; title: string; bestE1rmKg?: number | null; volumeKg?: number | null; sets: { weightKg: number | null; reps: number | null; durationSec: number | null; isPr?: boolean }[] }[];
};
/** The implement that defines an exercise (dumbbell over the bench it's done on). */
function mainEquipment(list: string[]) {
  const main = list.find((e) => /dumbbell|barbell|cable|machine|band|kettlebell|smith|ez|trap bar|plate/i.test(e)) ?? list[0] ?? '';
  return main.charAt(0).toUpperCase() + main.slice(1);
}

export const sources: Pick<Sources,
  'progressSummary' | 'progressWeek' | 'progressRecords' | 'progressWeights' | 'progressLogWeight' | 'progressDeleteWeight' | 'progressExercise'> = {
  // Twelve weeks ending with this one: sessions per week, the streak, the volume lifted.
  progressSummary: async ([today, weekStartsOn, unitName], store) => {
    const unit = unitOf(unitName);
    const weekEnd = midnightOf(weekStart(today, weekStartsOn, 1));
    type S = { totalWorkouts: number; streakWeeks: number; weeks: { start: number; workouts: number; volumeKg: number; sets: number }[] };
    const s = await legacyTool<S>(store, 'get_training_summary', { weekEnd, weeks: 12 });
    const weeks = [...s.weeks].sort((a, b) => a.start - b.start);
    const most = Math.max(1, ...weeks.map((w) => w.workouts));
    const recent = weeks.slice(-4);
    const avg = recent.reduce((n, w) => n + w.workouts, 0) / 4;
    const volume = weeks.reduce((n, w) => n + w.volumeKg, 0);
    return {
      total: s.totalWorkouts,
      streak: s.streakWeeks,
      perWeek: fmtNum(Math.round(avg * 10) / 10),
      weeks: weeks.map((w, i) => ({
        key: `${w.start}`,
        frac: Math.max(w.workouts ? 0.08 : 0.03, w.workouts / most),
        current: i === weeks.length - 1,
        has: w.workouts > 0,
        label: `Week of ${shortDate(w.start)}: ${w.workouts} ${w.workouts === 1 ? 'workout' : 'workouts'}`,
      })),
      first: weeks.length ? shortDate(weeks[0].start) : '',
      volume: `${fmtVolume(volume, unit)} ${unit} lifted in 12 weeks`,
    };
  },

  // One week's sessions, working sets and sets per muscle (a primary muscle counts 1, a secondary ½).
  progressWeek: async ([today, weekStartsOn, offset], store) => {
    const start = weekStart(today, weekStartsOn, offset);
    type M = { groups: { group: string; sets: number }[]; sets: number; workouts: number };
    const m = await legacyTool<M>(store, 'get_muscle_volume', { from: midnightOf(start), to: midnightOf(addDays(start, 7)) });
    const groups = m.groups.filter((g) => g.sets > 0).sort((a, b) => b.sets - a.sets);
    // One scale for every bar, past the 10–20 set band many lifters aim for.
    const scale = Math.max(22, ...groups.map((g) => g.sets));
    return {
      title: offset === 0 ? 'This week' : offset === -1 ? 'Last week' : `${-offset} weeks ago`,
      range: rangeLabel(start),
      workouts: m.workouts,
      sets: fmtNum(m.sets),
      groups: groups.map((g) => ({ group: g.group, sets: fmtNum(g.sets), frac: g.sets / scale, inBand: g.sets >= 10 && g.sets <= 20 })),
      bandFrom: 10 / scale,
      bandTo: 20 / scale,
    };
  },

  // Personal records: the best estimated 1RM per exercise, newest first.
  progressRecords: async ([unitName, today], store) => {
    const unit = unitOf(unitName);
    type P = { at: number; bestE1rmKg?: number | null; exerciseId: string; name: string; slug: string; thumbnailUrl?: string | null; tracking: string; weightKg?: number | null; reps?: number | null; durationSec?: number | null };
    const prs = await legacyTool<P[]>(store, 'list_personal_records', { limit: 50 });
    return prs.map((p) => ({
      id: p.exerciseId,
      slug: p.slug,
      name: p.name,
      thumb: p.thumbnailUrl ?? '',
      set: `${fmtSet(p, p.tracking, unit)}${showsUnit(p, p.tracking) ? ` ${unit}` : ''}`,
      when: relativeDay(p.at, today),
      e1rm: p.bestE1rmKg && p.tracking !== 'reps' && p.tracking !== 'duration' && p.weightKg ? fmtWeight(p.bestE1rmKg, unit) : '',
    }));
  },

  // Weigh-ins, newest first, and their trend oldest first.
  progressWeights: async ([unitName, today], store) => {
    const unit = unitOf(unitName);
    type B = { _id: string; value: number; measuredAt: number };
    const rows = await legacyTool<B[]>(store, 'list_body_metrics', { kind: 'weight', limit: 200 });
    const latest = rows[0];
    const points = [...rows].reverse().map((r) => ({ x: r.measuredAt, y: toDisplayWeight(r.value, unit) ?? 0 }));
    return {
      has: rows.length > 0,
      latest: latest ? fmtWeight(latest.value, unit) : '',
      latestWhen: latest ? relativeDay(latest.measuredAt, today) : '',
      chart: buildChart(points, (y) => `${fmtNum(Math.round(y * 10) / 10)} ${unit}`),
      rows: rows.map((r) => {
        const { d, m, weekday } = localDay(r.measuredAt);
        return { id: r._id, date: `${WEEKDAYS[weekday]} ${d} ${MONTHS[m - 1]}`, value: `${fmtWeight(r.value, unit)} ${unit}`, when: relativeDay(r.measuredAt, today) };
      }),
    };
  },

  // A weigh-in at midday on `date` (local), never in the future.
  progressLogWeight: async ([text, today, dayOffset, unitName, now], store) => {
    const date = addDays(today, Math.min(0, Math.round(dayOffset)));
    const n = parseNumber(text);
    if (n === null || n === 'bad' || n <= 0) return refusal('Enter your weight, like 72.5.');
    const measuredAt = Math.min(midnightOf(date) + 12 * 3600000, now);
    return legacyWrite(store, 'log_body_metric', { kind: 'weight', value: fromDisplayWeight(n, unitOf(unitName)), measuredAt });
  },
  progressDeleteWeight: async ([id], store) => legacyWrite(store, 'delete_body_metric', { metricId: id }),

  // One exercise's trend: the heaviest set (or most reps, or longest hold) per session,
  // its estimated 1RM or its volume, the best, and each session's sets.
  progressExercise: async ([slug, unitName, metric], store) => {
    const unit: Unit = unitOf(unitName);
    let x: ExerciseT | null;
    try {
      x = await legacyTool<ExerciseT | null>(store, 'get_exercise', { slug, historyLimit: 60 });
    } catch (e) {
      if (isBake(e)) throw e;
      if ((e as LiftError).code !== 'refused') throw e;
      x = null;
    }
    const none: Result<'progressExercise'> = {
      found: false, name: '', eyebrow: '', loaded: false, metric: 'top', metricName: '', metricUnit: '', best: '', bestUnit: '', bestWhen: '', bestNote: '',
      chart: buildChart([], (y) => `${y}`), sessions: [], count: '',
    };
    if (!x) return none;
    const t = x.tracking;
    const anyLoad = x.sessions.some((s) => s.sets.some((v) => (v.weightKg ?? 0) > 0));
    const loaded = t === 'weight_reps' || (t === 'weighted_bodyweight' && anyLoad);
    const m = loaded && (metric === 'e1rm' || metric === 'volume') ? metric : 'top';
    type V = ExerciseT['sessions'][number]['sets'][number];
    const rank = (v: V) => (t === 'duration' ? (v.durationSec ?? 0) : loaded ? (v.weightKg ?? 0) * 1000 + (v.reps ?? 0) : (v.reps ?? 0));
    const valueOf = (v: V | null) => (!v ? 0 : t === 'duration' ? (v.durationSec ?? 0) : loaded ? (toDisplayWeight(v.weightKg, unit) ?? 0) : (v.reps ?? 0));
    const oldest = [...x.sessions].sort((a, b) => a.at - b.at);
    const perSession = oldest.map((s) => ({ s, top: s.sets.reduce<V | null>((best, v) => (!best || rank(v) > rank(best) ? v : best), null) }));
    const topUnit = t === 'duration' ? 's' : loaded ? unit : 'reps';
    let points: { x: number; y: number }[];
    let metricName: string, metricUnit: string;
    if (m === 'e1rm') {
      points = oldest.filter((s) => s.bestE1rmKg).map((s) => ({ x: s.at, y: toDisplayWeight(s.bestE1rmKg, unit) ?? 0 }));
      metricName = 'Estimated 1RM'; metricUnit = unit;
    } else if (m === 'volume') {
      points = oldest.filter((s) => s.volumeKg).map((s) => ({ x: s.at, y: toDisplayWeight(s.volumeKg, unit) ?? 0 }));
      metricName = 'Volume per session'; metricUnit = unit;
    } else {
      points = perSession.filter((p) => p.top).map((p) => ({ x: p.s.at, y: valueOf(p.top) }));
      metricName = t === 'duration' ? 'Longest hold' : loaded ? 'Heaviest set' : 'Most reps'; metricUnit = topUnit;
    }
    const best = perSession.reduce<(typeof perSession)[number] | null>((b, p) => (p.top && (!b || valueOf(p.top) > valueOf(b.top)) ? p : b), null);
    const e1 = x.stats?.bestE1rmKg;
    const round1 = (y: number) => fmtNum(Math.round(y * 10) / 10);
    const groups = x.primaryGroups ?? [];
    return {
      found: true,
      name: x.name,
      eyebrow: [groups[0] ?? '', mainEquipment(x.equipment ?? [])].filter(Boolean).join(' — '),
      loaded,
      metric: m,
      metricName,
      metricUnit,
      best: best?.top ? fmtSet(best.top, t, unit) : '',
      bestUnit: best?.top && showsUnit(best.top, t) ? unit : '',
      bestWhen: best ? shortDate(best.s.at) : '',
      bestNote: loaded && e1 ? `≈ ${fmtWeight(e1, unit)} ${unit} est. 1RM` : '',
      chart: buildChart(points, (y) => `${round1(y)}`),
      sessions: [...x.sessions].sort((a, b) => b.at - a.at).map((s) => ({
        workoutId: s.workoutId,
        date: shortDate(s.at),
        title: s.title,
        sets: s.sets.map((v, i) => ({ key: `${i}`, text: fmtSet(v, t, unit, '×'), pr: v.isPr ?? false })),
      })),
      count: `${x.sessions.length} ${x.sessions.length === 1 ? 'session' : 'sessions'}`,
    };
  },
};
