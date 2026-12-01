/**
 * Pure helpers for calendar sync: local-time math, how long to block, finding a
 * free slot, and the text of each event. No database access, so they are unit-tested directly.
 */
import { tzOffsetMs } from '../lib/time';

const MIN = 60_000;
const DAY = 86_400_000;

/** Epoch ms of a local wall-clock time (date YYYY-MM-DD, time HH:MM) in `timeZone`. */
export function localToEpoch(date: string, time: string, timeZone: string) {
  const naive = Date.parse(`${date}T${time}:00Z`);
  // Two passes settle the offset across DST changes.
  let at = naive - tzOffsetMs(naive, timeZone);
  at = naive - tzOffsetMs(at, timeZone);
  return at;
}

/** Local date and HH:MM of an instant. */
export function epochToLocal(at: number, timeZone: string) {
  const iso = new Date(at + tzOffsetMs(at, timeZone)).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

export function addDays(date: string, n: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
}

export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Round minutes up to a multiple of 5. */
export const ceil5 = (m: number) => Math.ceil(m / 5) * 5;

export function median(xs: number[]) {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Seconds per working set from recent completed sessions (the whole session,
 * warm-up and chat included). Null until there are 3 believable sessions.
 */
export function paceFromHistory(workouts: { durationSec: number; sets: number }[]) {
  const samples = workouts
    .filter((w) => w.sets >= 5 && w.durationSec >= 15 * 60 && w.durationSec <= 3 * 3600)
    .slice(0, 12)
    .map((w) => w.durationSec / w.sets);
  return samples.length >= 3 ? median(samples) : null;
}

/**
 * How long a planned session takes, in minutes: your own pace × planned sets when
 * there is history, otherwise the plan's rest-based estimate padded for warm-up
 * (that estimate counts only work and rest, so it runs short).
 */
export function trainingMinutes(plannedSets: number, planEstimateMin: number, paceSec: number | null) {
  const raw = paceSec ? (paceSec * plannedSets) / 60 : Math.max(planEstimateMin * 1.3 + 10, plannedSets * 3.3);
  return Math.max(20, Math.min(180, ceil5(raw)));
}

/** Median local start time (HH:MM, rounded to 15 min) of recent sessions, or null. */
export function usualStartTime(startedAt: number[], timeZone: string) {
  const mins = startedAt.slice(0, 12).map((at) => {
    const { time } = epochToLocal(at, timeZone);
    return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  });
  if (mins.length < 3) return null;
  const m = Math.round(median(mins)! / 15) * 15;
  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export type Busy = { start: number; end: number; title: string };

/**
 * Nearest start (15-min steps, up to ±3h, later preferred) whose block is free,
 * between `earliest` and `latest` start. Null when the day has no gap.
 */
export function findFreeStart(start: number, duration: number, busy: Busy[], earliest: number, latest: number) {
  const free = (s: number) => !busy.some((b) => b.start < s + duration && b.end > s);
  for (let step = 0; step <= 12; step++) {
    for (const s of step === 0 ? [start] : [start + step * 15 * MIN, start - step * 15 * MIN]) {
      if (s >= earliest && s <= latest && free(s)) return s;
    }
  }
  return null;
}

export function overlapping(start: number, end: number, busy: Busy[]) {
  return busy.find((b) => b.start < end && b.end > start) ?? null;
}

/** 64-bit FNV-1a, hex. Only used to notice that an event's content changed. */
export function hashText(text: string) {
  let h1 = 0x811c9dc5,
    h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c ^ (h1 >>> 7), 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------
// Event text

const LB_PER_KG = 2.20462262185;

export function fmtLoad(kg: number | undefined, unit: 'kg' | 'lb') {
  if (!kg) return null;
  const v = unit === 'lb' ? Math.round(kg * LB_PER_KG * 2) / 2 : Math.round(kg * 100) / 100;
  return `${v} ${unit}`;
}

type SetLike = { weightKg?: number; reps?: number; durationSec?: number };

export function fmtSet(s: SetLike, tracking: string, unit: 'kg' | 'lb') {
  if (tracking === 'duration' || (s.durationSec && !s.reps)) return `${s.durationSec ?? 0}s`;
  const load = fmtLoad(s.weightKg, unit);
  if (!load) return `${s.reps ?? 0} reps`;
  return `${tracking === 'weighted_bodyweight' ? '+' : ''}${load} × ${s.reps ?? 0}`;
}

export function fmtRest(sec: number) {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

export function fmtMinutes(min: number) {
  const whole = Math.round(min);
  const h = Math.floor(whole / 60),
    m = whole % 60;
  return h ? `${h}h${m ? ` ${String(m).padStart(2, '0')}m` : ''}` : `${m} min`;
}

export type PlannedSlot = {
  name: string;
  sets: number;
  repLow: number;
  repHigh: number;
  restSec: number;
  targetRir?: number;
  notes?: string;
  group?: string;
  tracking: string;
  last?: SetLike | null;
};

function reps(low: number, high: number) {
  return low && high && low !== high ? `${low}–${high}` : String(high || low);
}

/** Best set of a list (heaviest, then most reps). */
export function topSet<T extends SetLike>(sets: T[]) {
  return (
    [...sets].sort(
      (a, b) =>
        (b.weightKg ?? 0) - (a.weightKg ?? 0) ||
        (b.reps ?? 0) - (a.reps ?? 0) ||
        (b.durationSec ?? 0) - (a.durationSec ?? 0),
    )[0] ?? null
  );
}

export function plannedDescription(p: {
  title: string;
  slots: PlannedSlot[];
  trainingMin: number;
  bufferMin: number;
  paceSec: number | null;
  unit: 'kg' | 'lb';
  notes?: string;
  recovery?: number | null;
  link: string;
  extra?: string[];
}) {
  const sets = p.slots.reduce((n, s) => n + s.sets, 0);
  const lines = [`${p.title} · ${p.slots.length} exercises · ${sets} sets`];
  lines.push(
    `Blocked ${fmtMinutes(p.trainingMin + p.bufferMin)}: about ${fmtMinutes(p.trainingMin)} of training` +
      (p.paceSec ? ` at your usual ${Math.round((p.paceSec / 60) * 10) / 10} min per set` : '') +
      (p.bufferMin ? ` + ${p.bufferMin} min extra` : '') +
      '.',
  );
  if (p.recovery !== undefined && p.recovery !== null) {
    lines.push(
      `WHOOP recovery ${Math.round(p.recovery)}%` +
        (p.recovery < 34
          ? ' (red): consider dropping a set per exercise or leaving 3 reps in reserve.'
          : p.recovery >= 67
            ? ' (green): a good day to push.'
            : '.'),
    );
  }
  for (const x of p.extra ?? []) lines.push(x);
  if (p.notes) lines.push('', p.notes);
  lines.push('');
  p.slots.forEach((s, i) => {
    const target =
      s.tracking === 'duration' ? `${s.sets} × ${s.repHigh || s.repLow}s` : `${s.sets} × ${reps(s.repLow, s.repHigh)}`;
    const bits = [target, `rest ${fmtRest(s.restSec)}`];
    if (s.targetRir !== undefined) bits.push(`RIR ${s.targetRir}`);
    if (s.last) bits.push(`last ${fmtSet(s.last, s.tracking, p.unit)}`);
    const superset = s.group && p.slots[i + 1]?.group === s.group ? ' ⤵ superset' : '';
    lines.push(`${i + 1}. ${s.name}: ${bits.join(' · ')}${superset}`);
    if (s.notes) lines.push(`    ${s.notes}`);
  });
  lines.push(
    '',
    `Open in Lift: ${p.link}`,
    'Synced by Lift. Change the time in Lift (Train → today), or in Settings → Google Calendar.',
  );
  return lines.join('\n');
}

export type DoneExercise = { name: string; tracking: string; sets: (SetLike & { isPr?: boolean })[] };

export function doneDescription(p: {
  durationSec: number;
  sets: number;
  volumeKg: number;
  prs: number;
  unit: 'kg' | 'lb';
  exercises: DoneExercise[];
  notes?: string;
  link: string;
}) {
  const volume = fmtLoad(Math.round(p.volumeKg), p.unit);
  const lines = [
    `Done in ${fmtMinutes(p.durationSec / 60)} · ${p.sets} sets${volume && p.volumeKg > 0 ? ` · ${volume} lifted` : ''}${p.prs ? ` · ${p.prs} PR${p.prs > 1 ? 's' : ''} 🎉` : ''}`,
    '',
  ];
  for (const e of p.exercises) {
    if (!e.sets.length) continue;
    const pr = e.sets.some((s) => s.isPr) ? ' 🏆' : '';
    lines.push(`${e.name}: ${e.sets.map((s) => fmtSet(s, e.tracking, p.unit)).join(', ')}${pr}`);
  }
  if (p.notes) lines.push('', `Notes: ${p.notes}`);
  lines.push('', `View in Lift: ${p.link}`);
  return lines.join('\n');
}

/** An in-progress session that wasn't planned (no program day): just what's in it. */
export function liveDescription(p: { title: string; startedLocal: string; exercises: string[]; link: string }) {
  const lines = [`${p.title}: in progress since ${p.startedLocal}. Lift fills in the result when you finish.`, ''];
  p.exercises.forEach((name, i) => lines.push(`${i + 1}. ${name}`));
  lines.push('', `Open in Lift: ${p.link}`);
  return lines.join('\n');
}
