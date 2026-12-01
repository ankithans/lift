import type { Result } from '../app.contract.d.ts';
import {
  DAY_MS,
  hoursMinutes,
  midnights,
  pad2,
  timeline,
  WEEKDAY_LETTERS,
  clock,
  type Entry,
  type Snapshot,
  type SnapWhoopDay,
} from './widget-timeline.ts';

export type ReadinessProps = Result<'widgetsReadiness'>[number]['props'];
export type SleepProps = Result<'widgetsSleep'>[number]['props'];
export type WeightProps = Result<'widgetsWeight'>[number]['props'];
type Vital = ReadinessProps['vitals'][number];

export const band = (r: number) => (r < 0 ? 0 : r <= 33 ? 1 : r < 67 ? 2 : 3);
const sleepBand = (p: number) => (p < 0 ? 0 : p >= 85 ? 3 : p >= 70 ? 2 : 1);
export const sleepText = (hours: number) => {
  if (hours < 0) return '—';
  const { h, m } = hoursMinutes(hours * 60);
  return `${h}h ${pad2(m)}m`;
};
const num = (n: number, digits = 0) => (n < 0 ? '—' : n.toFixed(digits));
const WORDS = ['', 'Low', 'Moderate', 'Recovered'];
const AIM = [
  [0, 0],
  [4, 10],
  [10, 14],
  [14, 18],
];
const ADVICE = [
  '',
  'Low recovery: go light or rest, and sleep early.',
  'Train as planned, with a rep or two in reserve.',
  'Recovered: a good day to push your top sets.',
];

function dateAt(s: Snapshot, t: number) {
  const lists: { date: string; midnight: number }[][] = [s.days, s.sessions];
  for (const list of lists) {
    const d = list.find((x, i) => t >= x.midnight && t < (list[i + 1]?.midnight ?? x.midnight + DAY_MS));
    if (d) return d;
  }
  return null;
}

function usual(days: SnapWhoopDay[], k: number, pick: (d: SnapWhoopDay) => number) {
  const values = days
    .slice(Math.max(0, k - 30), k)
    .map(pick)
    .filter((v) => v >= 0);
  return values.length >= 3 ? values.reduce((a, b) => a + b, 0) / values.length : -1;
}

function vital(
  key: string,
  label: string,
  value: number,
  norm: number,
  higherIsBetter: boolean,
  text: (n: number) => string,
  unit: string,
): Vital {
  const diff = value >= 0 && norm >= 0 ? value - norm : 0;
  const flat = norm < 0 || value < 0 || Math.abs(diff) < norm * 0.03;
  return {
    key,
    label,
    value: value < 0 ? '—' : text(value),
    unit: value < 0 ? '' : unit,
    vs: flat ? (norm < 0 || value < 0 ? '' : 'usual') : `${diff > 0 ? '▲' : '▼'} ${text(Math.abs(diff))}`,
    norm: norm < 0 ? '' : `usual ${text(norm)}`,
    good: flat ? 0 : diff > 0 === higherIsBetter ? 1 : -1,
  };
}
const hm = (hours: number) => {
  const { h, m } = hoursMinutes(hours * 60);
  return `${h}:${pad2(m)}`;
};

function readinessAt(s: Snapshot, t: number): ReadinessProps {
  const base: ReadinessProps = {
    state: 'out',
    recovery: -1,
    band: 0,
    value: '—',
    word: '',
    advice: '',
    delta: '',
    hrv: '—',
    rhr: '—',
    sleep: '—',
    vitals: [],
    strain: '—',
    strainFrac: 0,
    aimFrom: 0,
    aimTo: 0,
    aim: '',
    days: [],
    ring: s.apple,
    caption: 'Open Lift',
    link: '/',
    inline: 'Open Lift',
  };
  if (!s.signedIn) return base;
  if (!s.whoop.connected) {
    return {
      ...base,
      state: 'off',
      caption: 'Connect WHOOP in Lift',
      link: '/settings/whoop',
      inline: 'WHOOP not linked',
    };
  }
  const date = dateAt(s, t)?.date ?? '';
  const all = s.whoop.days;
  const k = all.findIndex((d) => d.date === date);
  const w = all[k];
  const week = (k < 0 ? all.length : k + 1) - 7;
  const days = all.slice(Math.max(0, week), k < 0 ? all.length : k + 1).map((d) => ({
    key: d.date,
    letter: WEEKDAY_LETTERS[new Date(`${d.date}T12:00:00Z`).getUTCDay()],
    h: d.recovery < 0 ? 0 : Math.round(Math.max(0.06, d.recovery / 100) * 100) / 100,
    band: band(d.recovery),
    today: d.date === date,
  }));
  const at = k < 0 ? all.length : k;
  const vitals = [
    vital(
      'hrv',
      'HRV',
      w?.hrv ?? -1,
      usual(all, at, (d) => d.hrv),
      true,
      (n) => n.toFixed(0),
      'ms',
    ),
    vital(
      'rhr',
      'Resting HR',
      w?.rhr ?? -1,
      usual(all, at, (d) => d.rhr),
      false,
      (n) => n.toFixed(0),
      'bpm',
    ),
    vital(
      'sleep',
      'Sleep',
      w?.sleepHours ?? -1,
      usual(all, at, (d) => d.sleepHours),
      true,
      hm,
      '',
    ),
  ];
  const strain = w && w.strain >= 0 ? w.strain : -1;
  const shared = {
    hrv: w ? num(w.hrv) : '—',
    rhr: w ? num(w.rhr) : '—',
    sleep: w ? sleepText(w.sleepHours) : '—',
    vitals,
    days,
    strain: num(strain, 1),
    strainFrac: strain < 0 ? 0 : Math.round(Math.min(1, strain / 21) * 100) / 100,
  };
  if (!w || w.recovery < 0) {
    const slept = w && w.sleepHours >= 0 ? `slept ${shared.sleep}` : 'waiting for WHOOP';
    return { ...base, ...shared, state: 'pending', caption: slept, inline: `Recovery pending · ${slept}` };
  }
  const r = Math.round(w.recovery);
  const b = band(r);
  const before = k > 0 ? all[k - 1] : undefined;
  const change = before && before.recovery >= 0 ? r - Math.round(before.recovery) : null;
  const [lo, hi] = AIM[b];
  const reached = strain >= hi;
  return {
    ...base,
    ...shared,
    state: 'scored',
    recovery: r,
    band: b,
    value: `${r}%`,
    word: WORDS[b],
    advice: reached ? `Strain ${strain.toFixed(1)} is past today's ${lo}–${hi}: time to recover.` : ADVICE[b],
    delta: change === null || change === 0 ? '' : change > 0 ? `+${change} vs yesterday` : `−${-change} vs yesterday`,
    aimFrom: Math.round((lo / 21) * 100) / 100,
    aimTo: Math.round((hi / 21) * 100) / 100,
    aim: `aim ${lo}–${hi}`,
    caption: WORDS[b],
    inline: `Recovery ${r}% · HRV ${shared.hrv}`,
  };
}

export function readinessTimeline(s: Snapshot, now: number): Entry<ReadinessProps>[] {
  return timeline(now, [...midnights(s.days), ...midnights(s.sessions)], (t) => readinessAt(s, t));
}

function spread(beds: number[]) {
  if (beds.length < 3) return -1;
  const late = beds.map((m) => (m < 720 ? m + 1440 : m));
  const mean = late.reduce((a, b) => a + b, 0) / late.length;
  return Math.round(Math.sqrt(late.reduce((a, m) => a + (m - mean) ** 2, 0) / late.length));
}

function sleepAt(s: Snapshot, t: number): SleepProps {
  const base: SleepProps = {
    state: 'out',
    hours: '—',
    perf: '',
    perfBand: 0,
    window: '',
    stages: [],
    usual: '',
    vs: '',
    good: 0,
    nights: [],
    consistency: '',
    link: '/',
    inline: 'Open Lift',
  };
  if (!s.signedIn) return base;
  if (!s.whoop.connected) {
    return { ...base, state: 'off', hours: 'Connect WHOOP', link: '/settings/whoop', inline: 'WHOOP not linked' };
  }
  const date = dateAt(s, t)?.date ?? '';
  const all = s.whoop.days;
  const k = all.findIndex((d) => d.date === date);
  const end = k < 0 ? all.length : k + 1;
  const last7 = all.slice(Math.max(0, end - 7), end);
  const top = Math.max(9, ...last7.map((d) => d.sleepHours));
  const nights = last7.map((d) => ({
    key: d.date,
    letter: WEEKDAY_LETTERS[new Date(`${d.date}T12:00:00Z`).getUTCDay()],
    h: d.sleepHours < 0 ? 0 : Math.round(Math.max(0.06, d.sleepHours / top) * 100) / 100,
    band: sleepBand(d.sleepPerf),
    today: d.date === date,
  }));
  const sd = spread(last7.map((d) => d.bed).filter((m) => m >= 0));
  const consistency = sd < 0 ? '' : `Bedtime ±${sd} min`;
  const w = all[k];
  if (!w || w.sleepHours < 0) {
    return { ...base, state: 'pending', hours: 'Pending', nights, consistency, inline: 'Sleep pending' };
  }
  const norm = usual(all, k, (d) => d.sleepHours);
  const v = vital('sleep', 'Sleep', w.sleepHours, norm, true, hm, '');
  const stages = (
    [
      ['awake', w.awake],
      ['light', w.light],
      ['deep', w.deep],
      ['rem', w.rem],
    ] as const
  )
    .filter(([, h]) => h > 0)
    .map(([stage, h], i) => ({ k: i, stage, w: Math.round(h * 60), text: sleepText(h) }));
  return {
    ...base,
    state: 'scored',
    hours: sleepText(w.sleepHours),
    perf: w.sleepPerf >= 0 ? `${Math.round(w.sleepPerf)}%` : '',
    perfBand: sleepBand(w.sleepPerf),
    window: w.bed >= 0 && w.wake >= 0 ? `${clock(w.bed)} – ${clock(w.wake)}` : '',
    stages,
    usual: v.norm,
    vs: v.vs,
    good: v.good,
    nights,
    consistency,
    inline: `Slept ${sleepText(w.sleepHours)}${w.sleepPerf >= 0 ? ` · ${Math.round(w.sleepPerf)}%` : ''}`,
  };
}

export function sleepTimeline(s: Snapshot, now: number): Entry<SleepProps>[] {
  return timeline(now, [...midnights(s.days), ...midnights(s.sessions)], (t) => sleepAt(s, t));
}

const weightText = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

function weightAt(s: Snapshot, t: number): WeightProps {
  const base: WeightProps = {
    state: 'out',
    value: '—',
    unit: s.unit,
    ago: '',
    change: '',
    period: '',
    bars: [],
    low: '',
    high: '',
    link: '/weigh-in',
    inline: 'Open Lift',
  };
  if (!s.signedIn) return base;
  const readings = s.weights.filter((r) => r.at <= t);
  const latest = readings[readings.length - 1];
  if (!latest) return { ...base, state: 'empty', value: 'Log weight', inline: 'No weigh-in yet' };
  const midnight = dateAt(s, t)?.midnight ?? t - (t % DAY_MS);
  const age = latest.at >= midnight ? 0 : Math.ceil((midnight - latest.at) / DAY_MS);
  const ago = age === 0 ? 'Today' : age === 1 ? 'Yesterday' : `${age} days ago`;
  const month = readings.filter((r) => r.at >= latest.at - 30 * DAY_MS);
  const first = month[0];
  const days = Math.max(1, Math.round((latest.at - first.at) / DAY_MS));
  const diff = Math.round((latest.value - first.value) * 10) / 10;
  const shown = readings.slice(-14);
  const values = shown.map((r) => r.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return {
    ...base,
    state: 'weighed',
    value: weightText(latest.value),
    ago,
    change: month.length < 2 ? '' : `${diff > 0 ? '+' : diff < 0 ? '−' : '±'}${weightText(Math.abs(diff))} ${s.unit}`,
    period: month.length < 2 ? '' : `in ${days} ${days === 1 ? 'day' : 'days'}`,
    bars: shown.map((r, k) => ({
      k,
      h: hi > lo ? Math.round((0.2 + (0.8 * (r.value - lo)) / (hi - lo)) * 100) / 100 : 0.6,
      latest: k === shown.length - 1,
    })),
    low: weightText(lo),
    high: weightText(hi),
    inline: `${weightText(latest.value)} ${s.unit}${month.length < 2 ? '' : ` · ${diff > 0 ? '+' : diff < 0 ? '−' : '±'}${weightText(Math.abs(diff))}`}`,
  };
}

export function weightTimeline(s: Snapshot, now: number): Entry<WeightProps>[] {
  return timeline(now, [...midnights(s.days), ...midnights(s.sessions)], (t) => weightAt(s, t));
}
