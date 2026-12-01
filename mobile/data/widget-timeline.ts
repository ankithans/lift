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
export type SnapDay = { date: string; midnight: number; end: number; mode: string; blocks: SnapBlock[] };
export type SnapShift = { at: number; offset: number };
export type SnapExercise = { name: string; slug: string; scheme: string; last: string; load: string; region: number };
export type SnapSession = {
  date: string;
  midnight: number;
  end: number;
  weekday: number;
  status: string;
  rest: boolean;
  title: string;
  dayId: string;
  workoutId: string;
  at: number;
  exercises: SnapExercise[];
  count: number;
  minutes: number;
  done: string;
  prs: number;
  sets: number;
  split: number[];
};
export type SnapWorkout = {
  title: string;
  startedAt: number;
  exercise: string;
  slug: string;
  set: number;
  sets: number;
  load: string;
  doneSets: number;
  totalSets: number;
  restEndsAt: number;
};
export type SnapWhoopDay = {
  date: string;
  recovery: number;
  hrv: number;
  rhr: number;
  sleepHours: number;
  strain: number;
  sleepPerf: number;
  light: number;
  deep: number;
  rem: number;
  awake: number;
  bed: number;
  wake: number;
};
export type SnapMuscle = { name: string; done: number; target: number; region: number };
export type SnapPr = { name: string; slug: string; set: string; at: number };
export type SnapWeek = {
  midnight: number;
  end: number;
  number: number;
  nextNumber: number;
  done: number;
  planned: number;
  nextPlanned: number;
  sets: number;
  volume: string;
  lastVolume: string;
  prs: number;
  prList: SnapPr[];
  muscles: SnapMuscle[];
};
export type SnapWeight = { at: number; date: string; value: number };
export type Snapshot = {
  v: 3;
  shifts: SnapShift[];
  signedIn: boolean;
  apple: boolean;
  unit: string;
  days: SnapDay[];
  sessions: SnapSession[];
  active: SnapWorkout | null;
  whoop: { connected: boolean; days: SnapWhoopDay[] };
  week: SnapWeek | null;
  weights: SnapWeight[];
};

export const SIGNED_OUT: Snapshot = {
  v: 3,
  shifts: [],
  signedIn: false,
  apple: true,
  unit: 'kg',
  days: [],
  sessions: [],
  active: null,
  whoop: { connected: false, days: [] },
  week: null,
  weights: [],
};

export type NowNextProps = Result<'widgetsNowNext'>[number]['props'];
export type SessionProps = Result<'widgetsSession'>[number]['props'];
export type WeekProps = Result<'widgetsWeek'>[number]['props'];
export type ClockProps = Result<'widgetsClock'>[number]['props'];
type Row = NowNextProps['rows'][number];
type Seg = NowNextProps['strip'][number];
type Mark = SessionProps['week'][number];
export type Entry<P> = { date: number; props: P };

export const DAY_MS = 86400000;
const MAX_ENTRIES = 100;
const ROWS = 12;
const QUARTER = 15;
export const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);
export const hoursMinutes = (min: number) => {
  const whole = Math.round(min);
  return { h: Math.floor(whole / 60), m: whole % 60 };
};
export const clock = (min: number) => {
  const { h, m } = hoursMinutes(min);
  return `${h % 24}:${pad2(m)}`;
};
export const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

const REGIONS: Record<string, number> = {
  chest: 1,
  shoulders: 1,
  triceps: 1,
  back: 2,
  lats: 2,
  biceps: 2,
  forearms: 2,
  traps: 2,
  quads: 3,
  glutes: 3,
  hamstrings: 3,
  calves: 3,
  adductors: 3,
  abductors: 3,
  abs: 4,
  core: 4,
  obliques: 4,
};
export const regionOf = (group: string | undefined) => REGIONS[(group ?? '').toLowerCase()] ?? 0;

type Span = { date: string; midnight: number; end: number };
export function at<T extends Span>(list: T[], t: number): number {
  return list.findIndex((d) => t >= d.midnight && t < d.end);
}

export const wallMidnight = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
export const dayNumber = (date: string) => Math.round(wallMidnight(date) / DAY_MS);
const dateOfWall = (wall: number) => new Date(wall).toISOString().slice(0, 10);
export const dayBefore = (date: string) => dateOfWall(wallMidnight(date) - DAY_MS);

export function offsetIn(shifts: SnapShift[], t: number) {
  let offset = shifts[0]?.offset ?? 0;
  for (const x of shifts) if (x.at <= t) offset = x.offset;
  return offset;
}
export const wallDateAt = (s: Snapshot, t: number) => dateOfWall(t + offsetIn(s.shifts, t) * 60000);
export const minuteOf = (s: Snapshot, date: string, t: number) =>
  (t + offsetIn(s.shifts, t) * 60000 - wallMidnight(date)) / 60000;
export function instantOf(s: Snapshot, date: string, minutes: number) {
  const wall = wallMidnight(date) + minutes * 60000;
  const first = wall - offsetIn(s.shifts, wall) * 60000;
  const second = wall - offsetIn(s.shifts, first) * 60000;
  if (second === first) return first;
  const third = wall - offsetIn(s.shifts, second) * 60000;
  return third === second ? second : Math.max(first, second);
}

export const shiftsOf = (s: Snapshot) => s.shifts.slice(1).map((x) => x.at);

export function timeline<P>(now: number, instants: number[], props: (t: number) => P): Entry<P>[] {
  const dates = [...new Set(instants.filter((t) => t > now))].sort((a, b) => a - b).slice(0, MAX_ENTRIES - 1);
  return [now, ...dates].map((date) => ({ date, props: props(date) }));
}
export function midnights<T extends Span>(list: T[]) {
  return list.flatMap((d) => [d.midnight, d.end]);
}
function dateLabel(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return `${WEEKDAY_SHORT[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
}

const blockLink = (b: SnapBlock) => `/today/block/${b.key}`;
const todos = (b: SnapBlock) => (b.todosTotal ? `${b.todosDone}/${b.todosTotal}` : '');
const row = (b: SnapBlock, status: string, day: string): Row => ({
  key: `${day}${b.key}`,
  at: clock(b.start),
  end: clock(b.end),
  title: b.title,
  intent: b.intent,
  area: b.area,
  status,
  day,
  todos: todos(b),
  link: day ? '/plan' : blockLink(b),
});

function span(blocks: SnapBlock[]) {
  if (!blocks.length) return { from: 0, to: 0 };
  return {
    from: Math.floor(Math.min(...blocks.map((b) => b.start)) / 60) * 60,
    to: Math.min(1440, Math.ceil(Math.max(...blocks.map((b) => b.end)) / 60) * 60),
  };
}

const markOf = (b: SnapBlock, current: boolean, min: number) =>
  current ? 'now' : b.status === 'done' ? 'done' : b.status === 'skipped' ? 'skipped' : b.end <= min ? 'past' : 'plan';

function strip(blocks: SnapBlock[], current: number, min: number): Seg[] {
  const { from, to } = span(blocks);
  const segs: Seg[] = [];
  let cursor = from;
  blocks.forEach((b, i) => {
    const start = Math.max(b.start, cursor);
    const end = Math.min(b.end, to);
    if (end <= start) return;
    if (start > cursor) segs.push({ k: segs.length, w: start - cursor, area: 0, mark: 'gap' });
    segs.push({ k: segs.length, w: end - start, area: b.area, mark: markOf(b, i === current, min) });
    cursor = end;
  });
  if (cursor < to) segs.push({ k: segs.length, w: to - cursor, area: 0, mark: 'gap' });
  return segs.slice(0, 40);
}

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
    strip: [],
    nowAt: -1,
    from: '',
    to: '',
    label: '',
    elapsed: 0,
    inline: 'Open Lift',
  };
  if (!s.signedIn) return base;
  const i = at(s.days, t);
  if (i < 0) return { ...base, state: 'empty', title: 'Open Lift', intent: 'to load your plan', inline: 'Lift' };
  const day = s.days[i];
  const min = minuteOf(s, day.date, t);
  const blocks = day.blocks;
  const tomorrow = s.days[i + 1]?.blocks.filter((b) => b.status !== 'skipped').slice(0, 1) ?? [];
  const done = blocks.filter((b) => b.status === 'done').length;
  const later = tomorrow.map((b) => row(b, 'planned', 'Tomorrow'));
  const current = blocks.findIndex((b) => b.start <= min && min < b.end && b.status === 'planned');
  const anchor = current >= 0 ? current : blocks.findIndex((b) => b.end > min);
  const kept = Math.min(anchor < 0 ? blocks.length : anchor, Math.max(0, blocks.length - ROWS));
  const { from, to } = span(blocks);
  const dayParts = {
    done,
    total: blocks.length,
    strip: strip(blocks, current, min),
    nowAt: to > from && min >= from && min <= to ? Math.round(((min - from) / (to - from)) * 1000) / 10 : -1,
    from: blocks.length ? clock(from) : '',
    to: blocks.length ? clock(to) : '',
    label: dateLabel(day.date),
    rows: blocks.slice(kept).map((b, k) => row(b, markOf(b, kept + k === current, min), '')),
  };
  if (day.mode === 'off') {
    return {
      ...base,
      ...dayParts,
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
      ...dayParts,
      state: 'empty',
      title: 'Nothing planned',
      intent: 'Plan the day in Lift',
      next: later,
      inline: 'Nothing planned',
    };
  }
  const upcoming = blocks.filter((b) => b.start > min && b.status === 'planned');
  const next = [...upcoming.map((b) => row(b, 'plan', '')), ...later].slice(0, 3);
  const shared = { ...dayParts, next };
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
      elapsed: Math.round(((min - b.start) / (b.end - b.start)) * 100) / 100,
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
  const instants = s.days.flatMap((d) => {
    const { from, to } = span(d.blocks);
    const quarters = Array.from({ length: Math.max(0, (to - from) / QUARTER) }, (_, k) => from + k * QUARTER);
    return [...d.blocks.flatMap((b) => [b.start, b.end]), ...quarters].map((m) => instantOf(s, d.date, m));
  });
  return timeline(now, [...instants, ...midnights(s.days), ...shiftsOf(s)], (t) => nowNextAt(s, t));
}

const sessionLink = (x: SnapSession) =>
  x.workoutId ? `/history/${x.workoutId}` : x.dayId ? `/day/${x.dayId}` : '/train';

function markOfDay(x: SnapSession, k: number, today: number, activeToday: boolean) {
  return k === today && activeToday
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
              ? x.status === 'before'
                ? 'rest'
                : 'missed'
              : 'plan';
}

function weekMarks(s: Snapshot, i: number): Mark[] {
  const first = i < 0 ? -1 : i - (i % 7);
  if (first < 0) return [];
  const week = s.sessions.slice(first, first + 7);
  const top = Math.max(12, ...week.map((x) => x.sets));
  return week.map((x, k) => ({
    key: x.date,
    letter: WEEKDAY_LETTERS[x.weekday],
    mark: markOfDay(x, k, i - first, !!s.active),
    sets: x.sets,
    h: Math.round((x.sets / top) * 100) / 100,
    title: x.rest ? 'Rest' : x.title,
    link: sessionLink(x),
  }));
}

function splitOf(split: number[]) {
  return split
    .map((w, r) => ({ k: r, region: r + 1, w }))
    .filter((x) => x.w > 0)
    .sort((a, b) => b.w - a.w);
}

function sessionAt(s: Snapshot, t: number): SessionProps {
  const base: SessionProps = {
    state: 'out',
    title: 'Open Lift',
    label: '',
    summary: 'Sign in to see your training',
    exercises: [],
    more: '',
    week: [],
    split: [],
    startedAt: 0,
    restEndsAt: 0,
    current: '',
    currentLoad: '',
    setLabel: '',
    doneSets: 0,
    totalSets: 0,
    prs: 0,
    link: '/train',
    dayLink: '/train',
    inline: 'Open Lift',
  };
  if (!s.signedIn) return base;
  const i = at(s.sessions, t);
  const week = weekMarks(s, i);
  if (s.active) {
    const a = s.active;
    return {
      ...base,
      state: 'active',
      title: a.title,
      label: 'In progress',
      summary: a.exercise ? `${a.exercise} · set ${a.set} of ${a.sets}` : `${a.doneSets} of ${a.totalSets} sets`,
      current: a.exercise,
      currentLoad: a.load,
      setLabel: a.exercise ? `Set ${a.set} of ${a.sets}` : '',
      week,
      startedAt: a.startedAt,
      restEndsAt: a.restEndsAt > t ? a.restEndsAt : 0,
      doneSets: a.doneSets,
      totalSets: a.totalSets,
      link: '/workout',
      dayLink: '/workout',
      inline: `${a.title} · ${a.doneSets}/${a.totalSets} sets`,
    };
  }
  if (i < 0) return { ...base, state: 'empty', summary: 'to load your program', inline: 'Lift' };
  const day = s.sessions[i];
  const list = (x: SnapSession) => ({
    exercises: x.exercises.map((e, k) => ({
      key: `${x.date}-${k}`,
      name: e.name,
      scheme: e.scheme,
      last: e.last,
      load: e.load,
      region: e.region,
      link: e.slug ? `/library/${e.slug}` : `/day/${x.dayId}`,
    })),
    more: x.count > x.exercises.length ? `+${x.count - x.exercises.length} more` : '',
    split: splitOf(x.split),
  });
  const plan = (x: SnapSession) =>
    `${plural(x.count, 'exercise', 'exercises')}${x.minutes ? ` · ${x.minutes} min` : ''}`;
  if (day.status === 'done') {
    return {
      ...base,
      state: 'done',
      title: day.title,
      label: 'Done today',
      summary: day.done,
      week,
      split: splitOf(day.split),
      prs: day.prs,
      link: sessionLink(day),
      dayLink: sessionLink(day),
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
      week,
      link: `/day/${day.dayId}`,
      dayLink: `/day/${day.dayId}`,
      inline: `${day.title} ${when.toLowerCase()}`,
    };
  }
  const next = s.sessions.slice(i + 1).find((x) => !x.rest && x.dayId && x.status !== 'done');
  if (!next) {
    return {
      ...base,
      state: 'rest',
      title: 'Rest day',
      summary: 'Recovery is training too',
      week,
      inline: 'Rest day',
    };
  }
  const when = next.date === s.sessions[i + 1]?.date ? 'Tomorrow' : WEEKDAY_NAMES[next.weekday];
  return {
    ...base,
    ...list(next),
    state: 'rest',
    title: 'Rest day',
    label: `${next.title} · ${when}`,
    summary: `Next: ${next.title} ${when === 'Tomorrow' ? 'tomorrow' : `on ${when}`} · ${plan(next)}`,
    week,
    link: `/day/${next.dayId}`,
    dayLink: `/day/${next.dayId}`,
    inline: `Rest · ${next.title} ${when}`,
  };
}

export function sessionTimeline(s: Snapshot, now: number): Entry<SessionProps>[] {
  const rest = s.active && s.active.restEndsAt > now ? [s.active.restEndsAt] : [];
  return timeline(now, [...midnights(s.sessions), ...rest], (t) => sessionAt(s, t));
}

function weekAt(s: Snapshot, t: number): WeekProps {
  const base: WeekProps = {
    state: 'out',
    label: 'This week',
    done: 0,
    planned: 0,
    sessions: '—',
    days: [],
    sets: '',
    volume: '',
    last: '',
    prs: 0,
    prList: [],
    muscles: [],
    split: [],
    link: '/progress',
  };
  const w = s.week;
  if (!s.signedIn || !w) return base;
  const fresh = t >= w.end;
  const done = fresh ? 0 : w.done;
  const planned = fresh ? w.nextPlanned : w.planned;
  const i = at(s.sessions, t);
  const days = weekMarks(s, i);
  const muscles = fresh
    ? []
    : w.muscles.slice(0, 6).map((m) => ({
        key: m.name,
        name: m.name,
        count: `${Math.round(m.done)}/${Math.round(m.target)}`,
        frac: m.target > 0 ? Math.round(Math.min(1, m.done / m.target) * 100) / 100 : 0,
        region: m.region,
        link: '/progress',
      }));
  const regions = [1, 2, 3, 4].map((r) => w.muscles.filter((m) => m.region === r).reduce((n, m) => n + m.done, 0));
  const total = Math.max(planned, done);
  return {
    ...base,
    state: total ? 'week' : 'empty',
    label: `Week ${fresh ? w.nextNumber : w.number}`,
    done,
    planned,
    sessions: total ? `${done}/${total}` : '0',
    days,
    sets: `${fresh ? 0 : w.sets} sets`,
    volume: fresh ? '' : w.volume,
    last: fresh ? w.volume : w.lastVolume,
    prs: fresh ? 0 : w.prs,
    prList: fresh
      ? []
      : w.prList
          .slice(0, 3)
          .map((p) => ({ key: `${p.slug}${p.at}`, name: p.name, set: p.set, link: `/library/${p.slug}` })),
    muscles,
    split: fresh ? [] : splitOf(regions),
  };
}

export function weekTimeline(s: Snapshot, now: number): Entry<WeekProps>[] {
  return timeline(now, [...(s.week ? [s.week.end] : []), ...midnights(s.sessions)], (t) => weekAt(s, t));
}

const CLOCK_STEP = 60000;
const dur = (min: number) => {
  const { h, m } = hoursMinutes(min);
  return !h ? `${m}m` : m ? `${h}h ${m}m` : `${h}h`;
};

function clockAt(s: Snapshot, t: number): ClockProps {
  const i = at(s.days, t);
  const n = minuteOf(s, i >= 0 ? s.days[i].date : wallDateAt(s, t), t);
  const base: ClockProps = {
    state: 'out',
    n,
    midnight: t - n * 60000,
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
  const steps = Array.from({ length: MAX_ENTRIES }, (_, k) => (Math.floor(now / CLOCK_STEP) + k + 1) * CLOCK_STEP);
  const until = steps[steps.length - 1];
  const boundaries = s.days.flatMap((d) =>
    d.blocks.flatMap((b) => [b.start, b.end].map((m) => instantOf(s, d.date, m))),
  );
  const marks = [...boundaries, ...midnights(s.days), ...shiftsOf(s)].filter((t) => t > now && t < until);
  return timeline(now, [...marks, ...steps], (t) => clockAt(s, t));
}
