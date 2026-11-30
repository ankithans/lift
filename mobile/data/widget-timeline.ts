import type { Result } from '../app.contract.d.ts';

export type SnapBlock = {
  key: string;
  title: string;
  intent: string;
  start: number;
  end: number;
  status: 'planned' | 'done' | 'skipped';
  area: number;
  todosDone: number;
  todosTotal: number;
};
export type SnapDay = { date: string; midnight: number; mode: string; blocks: SnapBlock[] };
export type SnapExercise = { name: string; scheme: string; load: string };
export type SnapSession = {
  date: string;
  midnight: number;
  weekday: number;
  status: string;
  rest: boolean;
  title: string;
  dayId: string;
  at: number;
  exercises: SnapExercise[];
  count: number;
  minutes: number;
  done: string;
  prs: number;
};
export type SnapWorkout = {
  title: string;
  startedAt: number;
  exercise: string;
  set: number;
  sets: number;
  doneSets: number;
  totalSets: number;
};
export type SnapWhoopDay = {
  date: string;
  recovery: number;
  hrv: number;
  rhr: number;
  sleepHours: number;
  strain: number;
};
export type SnapMuscle = { name: string; done: number; target: number };
export type SnapWeek = {
  midnight: number;
  end: number;
  number: number;
  done: number;
  planned: number;
  nextPlanned: number;
  sets: number;
  volume: string;
  prs: number;
  muscles: SnapMuscle[];
};
export type Snapshot = {
  v: 1;
  signedIn: boolean;
  apple: boolean;
  days: SnapDay[];
  sessions: SnapSession[];
  active: SnapWorkout | null;
  whoop: { connected: boolean; days: SnapWhoopDay[] };
  week: SnapWeek | null;
};

export const SIGNED_OUT: Snapshot = {
  v: 1,
  signedIn: false,
  apple: true,
  days: [],
  sessions: [],
  active: null,
  whoop: { connected: false, days: [] },
  week: null,
};

export type NowNextProps = Result<'widgetsNowNext'>[number]['props'];
export type SessionProps = Result<'widgetsSession'>[number]['props'];
export type ReadinessProps = Result<'widgetsReadiness'>[number]['props'];
export type WeekProps = Result<'widgetsWeek'>[number]['props'];
export type ClockProps = Result<'widgetsClock'>[number]['props'];
type Row = NowNextProps['next'][number];
type Entry<P> = { date: number; props: P };

const DAY_MS = 86400000;
const MAX_ENTRIES = 100;
const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);
export const clock = (min: number) => `${Math.floor(min / 60) % 24}:${pad2(Math.round(min % 60))}`;

function endOf<T extends { midnight: number }>(list: T[], i: number) {
  return list[i + 1]?.midnight ?? list[i].midnight + DAY_MS;
}
function at<T extends { midnight: number }>(list: T[], t: number): number {
  return list.findIndex((d, i) => t >= d.midnight && t < endOf(list, i));
}

function timeline<P>(now: number, instants: number[], props: (t: number) => P): Entry<P>[] {
  const dates = [...new Set(instants.filter((t) => t > now))].sort((a, b) => a - b).slice(0, MAX_ENTRIES - 1);
  return [now, ...dates].map((date) => ({ date, props: props(date) }));
}
function midnights<T extends { midnight: number }>(list: T[]) {
  return list.flatMap((d, i) => [d.midnight, endOf(list, i)]);
}

const blockLink = (b: SnapBlock) => `/today/block/${b.key}`;
const row = (b: SnapBlock, status: string, day: string): Row => ({
  key: `${day}${b.key}`,
  at: clock(b.start),
  title: b.title,
  intent: b.intent,
  area: b.area,
  status,
  day,
  link: day ? '/plan' : blockLink(b),
});
const todos = (b: SnapBlock) => (b.todosTotal ? `${b.todosDone}/${b.todosTotal}` : '');

function nowNextAt(s: Snapshot, t: number): NowNextProps {
  const base: NowNextProps = {
    state: 'out',
    title: 'Open Lift',
    till: '',
    intent: 'Sign in to see your day',
    todos: '',
    area: 0,
    link: '/',
    next: [],
    rows: [],
    done: 0,
    total: 0,
    segs: [],
    inline: 'Open Lift',
  };
  if (!s.signedIn) return base;
  const i = at(s.days, t);
  if (i < 0) return { ...base, state: 'empty', title: 'Open Lift', intent: 'to load your plan', inline: 'Lift' };
  const day = s.days[i];
  const min = (t - day.midnight) / 60000;
  const blocks = day.blocks;
  const tomorrow = s.days[i + 1]?.blocks.filter((b) => b.status !== 'skipped').slice(0, 1) ?? [];
  const done = blocks.filter((b) => b.status === 'done').length;
  const segs = blocks.slice(0, 12).map((b, k) => ({ k, on: b.status === 'done' }));
  const counts = { done, total: blocks.length, segs };
  const later = tomorrow.map((b) => row(b, 'planned', 'Tomorrow'));
  if (day.mode === 'off') {
    return {
      ...base,
      ...counts,
      state: 'off',
      title: 'Day off',
      intent: tomorrow[0] ? `Tomorrow ${clock(tomorrow[0].start)} · ${tomorrow[0].title}` : 'Nothing planned',
      next: later,
      inline: 'Day off',
    };
  }
  if (!blocks.length) {
    return {
      ...base,
      state: 'empty',
      title: 'Nothing planned',
      intent: 'Plan the day in Lift',
      next: later,
      inline: 'Nothing planned',
    };
  }
  const current = blocks.findIndex((b) => b.start <= min && min < b.end && b.status === 'planned');
  const upcoming = blocks.filter((b) => b.start > min && b.status === 'planned');
  const next = [...upcoming.map((b) => row(b, 'planned', '')), ...later].slice(0, 3);
  const pivot = current >= 0 ? current : blocks.findIndex((b) => b.start > min);
  const from = Math.max(0, (pivot < 0 ? blocks.length : pivot) - 2);
  const rows = blocks.slice(from, from + 8).map((b, k) => {
    const status = from + k === current ? 'now' : b.status === 'planned' && b.end <= min ? 'past' : b.status;
    return row(b, status, '');
  });
  const shared = { ...counts, next, rows };
  if (current >= 0) {
    const b = blocks[current];
    return {
      ...base,
      ...shared,
      state: 'now',
      title: b.title,
      till: `till ${clock(b.end)}`,
      intent: b.intent,
      todos: todos(b),
      area: b.area,
      link: blockLink(b),
      inline: `${b.title} till ${clock(b.end)}`,
    };
  }
  if (upcoming.length) {
    const n = upcoming[0];
    return {
      ...base,
      ...shared,
      state: 'free',
      title: 'Free',
      till: `till ${clock(n.start)}`,
      intent: '',
      link: blockLink(n),
      inline: `${n.title} ${clock(n.start)}`,
    };
  }
  return {
    ...base,
    ...shared,
    state: 'over',
    title: 'Day done',
    till: '',
    intent: `${done} of ${blocks.length} done`,
    link: '/',
    inline: tomorrow[0] ? `Tomorrow ${clock(tomorrow[0].start)} ${tomorrow[0].title}` : 'Day done',
  };
}

export function nowNextTimeline(s: Snapshot, now: number): Entry<NowNextProps>[] {
  const instants = s.days.flatMap((d) => d.blocks.flatMap((b) => [b.start, b.end].map((m) => d.midnight + m * 60000)));
  return timeline(now, [...instants, ...midnights(s.days)], (t) => nowNextAt(s, t));
}

const dot = (x: SnapSession, k: number, today: number, activeToday: boolean) => {
  const mark =
    k === today && activeToday
      ? 'active'
      : x.status === 'done'
        ? 'done'
        : x.rest
          ? 'rest'
          : k === today
            ? 'today'
            : x.status === 'missed'
              ? 'missed'
              : k < today
                ? 'rest'
                : 'plan';
  return { key: x.date, letter: WEEKDAY_LETTERS[x.weekday], mark };
};

function sessionAt(s: Snapshot, t: number): SessionProps {
  const base: SessionProps = {
    state: 'out',
    title: 'Open Lift',
    label: '',
    summary: 'Sign in to see your training',
    exercises: [],
    more: '',
    week: [],
    startedAt: 0,
    current: '',
    doneSets: 0,
    totalSets: 0,
    prs: 0,
    link: '/train',
    inline: 'Open Lift',
  };
  if (!s.signedIn) return base;
  const i = at(s.sessions, t);
  const first = i < 0 ? -1 : i - (i % 7);
  const week = first < 0 ? [] : s.sessions.slice(first, first + 7);
  const today = i - first;
  const strip = week.map((x, k) => dot(x, k, today, !!s.active));
  if (s.active) {
    const a = s.active;
    return {
      ...base,
      state: 'active',
      title: a.title,
      label: 'In progress',
      summary: a.exercise ? `${a.exercise} · set ${a.set} of ${a.sets}` : `${a.doneSets} of ${a.totalSets} sets`,
      current: a.exercise,
      week: strip,
      startedAt: a.startedAt,
      doneSets: a.doneSets,
      totalSets: a.totalSets,
      link: '/workout',
      inline: `${a.title} · ${a.doneSets}/${a.totalSets} sets`,
    };
  }
  if (i < 0) return { ...base, state: 'empty', summary: 'to load your program', inline: 'Lift' };
  const day = s.sessions[i];
  const list = (x: SnapSession) => ({
    exercises: x.exercises.slice(0, 4).map((e, k) => ({ key: `${x.date}-${k}`, ...e })),
    more: x.count > 4 ? `+${x.count - 4} more` : '',
  });
  const plan = (x: SnapSession) =>
    `${x.count} ${x.count === 1 ? 'exercise' : 'exercises'}${x.minutes ? ` · ${x.minutes} min` : ''}`;
  if (day.status === 'done') {
    return {
      ...base,
      state: 'done',
      title: day.title,
      label: 'Done today',
      summary: day.done,
      week: strip,
      prs: day.prs,
      link: '/history',
      inline: `${day.title} done`,
    };
  }
  if (!day.rest && day.dayId) {
    const when = `Today${day.at >= 0 ? ` ${clock(day.at)}` : ''}`;
    return {
      ...base,
      ...list(day),
      state: 'today',
      title: day.title,
      label: when,
      summary: plan(day),
      week: strip,
      link: `/day/${day.dayId}`,
      inline: `${day.title} ${when.toLowerCase()}`,
    };
  }
  const next = s.sessions.slice(i + 1).find((x) => !x.rest && x.dayId && x.status !== 'done');
  if (!next) {
    return {
      ...base,
      state: 'rest',
      title: 'Rest day',
      label: '',
      summary: 'Recovery is training too',
      week: strip,
      inline: 'Rest day',
    };
  }
  const label = next.date === s.sessions[i + 1]?.date ? 'Tomorrow' : WEEKDAY_NAMES[next.weekday];
  return {
    ...base,
    ...list(next),
    state: 'rest',
    title: 'Rest day',
    label: `${next.title} · ${label}`,
    summary: `Next: ${next.title} ${label === 'Tomorrow' ? 'tomorrow' : `on ${label}`}`,
    week: strip,
    link: `/day/${next.dayId}`,
    inline: `Rest · ${next.title} ${label}`,
  };
}

export function sessionTimeline(s: Snapshot, now: number): Entry<SessionProps>[] {
  return timeline(now, midnights(s.sessions), (t) => sessionAt(s, t));
}

const band = (r: number) => (r < 0 ? 0 : r <= 33 ? 1 : r < 67 ? 2 : 3);
const sleepText = (h: number) => (h < 0 ? '—' : `${Math.floor(h)}h ${pad2(Math.round((h % 1) * 60))}m`);
const num = (n: number, digits = 0) => (n < 0 ? '—' : n.toFixed(digits));

function readinessAt(s: Snapshot, t: number): ReadinessProps {
  const base: ReadinessProps = {
    state: 'out',
    recovery: -1,
    band: 0,
    value: '—',
    delta: '',
    hrv: '—',
    rhr: '—',
    sleep: '—',
    strain: '—',
    segs: [],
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
  const day = s.days.find((d, i) => t >= d.midnight && t < endOf(s.days, i));
  const sessions = s.sessions.find((d, i) => t >= d.midnight && t < endOf(s.sessions, i));
  const date = day?.date ?? sessions?.date ?? '';
  const k = s.whoop.days.findIndex((d) => d.date === date);
  const w = s.whoop.days[k];
  const sleep = w ? sleepText(w.sleepHours) : '—';
  const vitals = { hrv: w ? num(w.hrv) : '—', rhr: w ? num(w.rhr) : '—', sleep, strain: w ? num(w.strain, 1) : '—' };
  if (!w || w.recovery < 0) {
    const slept = w && w.sleepHours >= 0 ? `slept ${sleep}` : 'waiting for WHOOP';
    return {
      ...base,
      ...vitals,
      state: 'pending',
      caption: slept,
      segs: Array.from({ length: 10 }, (_, k) => ({ k, on: false })),
      inline: `Recovery pending · ${slept}`,
    };
  }
  const r = Math.round(w.recovery);
  const before = k > 0 ? s.whoop.days[k - 1] : undefined;
  const change = before && before.recovery >= 0 ? r - Math.round(before.recovery) : null;
  const delta = change === null || change === 0 ? '' : change > 0 ? `+${change}` : `−${-change}`;
  const words = ['', 'Low', 'Moderate', 'Ready'];
  return {
    ...base,
    ...vitals,
    state: 'scored',
    recovery: r,
    band: band(r),
    value: `${r}%`,
    delta,
    segs: Array.from({ length: 10 }, (_, k) => ({ k, on: k < Math.round(r / 10) })),
    caption: words[band(r)],
    inline: `Rec ${r}% · HRV ${vitals.hrv} · ${sleep.replace(' ', '')}`,
  };
}

export function readinessTimeline(s: Snapshot, now: number): Entry<ReadinessProps>[] {
  return timeline(now, midnights(s.days), (t) => readinessAt(s, t));
}

function weekAt(s: Snapshot, t: number): WeekProps {
  const base: WeekProps = {
    state: 'out',
    label: 'This week',
    done: 0,
    planned: 0,
    sessions: '—',
    dots: [],
    sets: '',
    volume: '',
    prs: 0,
    muscles: [],
    link: '/progress',
  };
  const w = s.week;
  if (!s.signedIn || !w) return base;
  const fresh = t >= w.end;
  const done = fresh ? 0 : w.done;
  const planned = fresh ? w.nextPlanned : w.planned;
  const muscles = fresh
    ? []
    : w.muscles.slice(0, 3).map((m) => ({
        key: m.name,
        name: m.name,
        count: `${Math.round(m.done)}/${Math.round(m.target)}`,
        frac: m.target > 0 ? Math.min(1, m.done / m.target) : 0,
      }));
  const total = Math.max(planned, done);
  return {
    ...base,
    state: total ? 'week' : 'empty',
    label: `Week ${fresh ? (w.number % 52) + 1 : w.number}`,
    done,
    planned,
    sessions: total ? `${done}/${total}` : '0',
    dots: Array.from({ length: Math.min(total, 7) }, (_, k) => ({ k, on: k < done })),
    sets: `${fresh ? 0 : w.sets} sets`,
    volume: fresh ? '' : w.volume,
    prs: fresh ? 0 : w.prs,
    muscles,
  };
}

export function weekTimeline(s: Snapshot, now: number): Entry<WeekProps>[] {
  return timeline(now, s.week ? [s.week.end] : [], (t) => weekAt(s, t));
}

const CLOCK_NEAR = 5 * 60000;
const CLOCK_FAR = 15 * 60000;
const CLOCK_NEAR_SPAN = 3 * 3600000;
const dur = (min: number) =>
  min < 60
    ? `${Math.round(min)}m`
    : Math.round(min % 60) === 0
      ? `${Math.floor(min / 60)}h`
      : `${Math.floor(min / 60)}h ${Math.round(min % 60)}m`;

function clockAt(s: Snapshot, t: number): ClockProps {
  const i = at(s.days, t);
  const first = s.days[0];
  const midnight =
    i >= 0
      ? s.days[i].midnight
      : first
        ? first.midnight + Math.floor((t - first.midnight) / DAY_MS) * DAY_MS
        : t - (t % DAY_MS);
  const base: ClockProps = {
    state: 'out',
    n: (t - midnight) / 60000,
    midnight,
    blocks: [],
    title: 'Open Lift',
    area: 0,
    left: '',
    next: '',
    nextArea: 0,
    after: '',
    link: '/',
  };
  if (!s.signedIn) return base;
  if (i < 0) return { ...base, state: 'empty' };
  const day = s.days[i];
  const n = base.n;
  const live = day.blocks.filter((b) => b.status !== 'skipped');
  const blocks = live.map((b) => ({ key: b.key, start: b.start, end: b.end, area: b.area }));
  const cur = live.find((b) => b.start <= n && b.end > n);
  const upcoming = live.filter((b) => b.start > n);
  const after = s.days[i + 1]?.blocks.find((b) => b.status !== 'skipped');
  const shared = { ...base, blocks };
  if (cur) {
    return {
      ...shared,
      state: 'now',
      title: cur.title,
      area: cur.area,
      left: `${dur(Math.ceil(cur.end - n))} left`,
      next: upcoming[0] ? `${clock(upcoming[0].start)} ${upcoming[0].title}` : '',
      nextArea: upcoming[0]?.area ?? 0,
    };
  }
  if (upcoming[0]) {
    return {
      ...shared,
      state: 'free',
      title: 'Free',
      left: `Free · next in ${dur(Math.ceil(upcoming[0].start - n))}`,
      next: upcoming[0].title,
      nextArea: upcoming[0].area,
    };
  }
  return {
    ...shared,
    state: 'over',
    title: day.mode === 'off' ? 'Day off' : live.length ? 'Day done' : 'Nothing planned',
    after: after ? `Tomorrow ${clock(after.start)} · ${after.title}` : '',
  };
}

export function clockTimeline(s: Snapshot, now: number): Entry<ClockProps>[] {
  const boundaries = s.days.flatMap((d) =>
    d.blocks.flatMap((b) => [b.start, b.end].map((m) => d.midnight + m * 60000)),
  );
  const steps: number[] = [];
  for (let t = Math.floor(now / CLOCK_NEAR) * CLOCK_NEAR + CLOCK_NEAR; t < now + DAY_MS;) {
    steps.push(t);
    t += t < now + CLOCK_NEAR_SPAN ? CLOCK_NEAR : CLOCK_FAR;
    if (t >= now + CLOCK_NEAR_SPAN) t = Math.ceil(t / CLOCK_FAR) * CLOCK_FAR;
  }
  return timeline(now, [...boundaries, ...midnights(s.days), ...steps], (t) => clockAt(s, t));
}
