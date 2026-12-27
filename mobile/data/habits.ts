import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources, Write } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import { api, areaTint, dayLabel, explain, isBake, mutate, read, refusal, write } from './core.ts';
import { afterTick } from './shared.gen.ts';

type Week = FunctionReturnType<typeof api.habits.week>;
type WeekHabit = Week['habits'][number];
type Card = Result<'habitsWeek'>;
type Row = Card['todo'][number];

export const HABIT_ICONS = [
  'check',
  'dumbbell',
  'footprints',
  'bike',
  'book-open',
  'notebook-pen',
  'moon',
  'sun',
  'coffee',
  'heart',
  'sparkles',
  'flame',
  'timer',
  'zap',
  'music-2',
  'activity',
];
export const HABIT_COLORS = ['2', '7', '6', '3', '5', '4', '9', '10', '1', '11', '8'];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const isHabitId = (id: string): id is Id<'habits'> => id.length > 0;
const symbol = (icon: string) => `symbol:icon.${HABIT_ICONS.includes(icon) ? icon : 'check'}`;

const C = 32;
const PIE_R = 30;
const RING_R = 26;
const at = (r: number, deg: number) => {
  const rad = ((deg - 90) * Math.PI) / 180;
  return `${(C + r * Math.cos(rad)).toFixed(2)} ${(C + r * Math.sin(rad)).toFixed(2)}`;
};

export function wedge(i: number, n: number): string {
  if (n <= 1)
    return `M${C} ${C - PIE_R} A${PIE_R} ${PIE_R} 0 1 1 ${C} ${C + PIE_R} A${PIE_R} ${PIE_R} 0 1 1 ${C} ${C - PIE_R} Z`;
  const span = 360 / n;
  const a0 = i * span;
  const a1 = a0 + span;
  return `M${C} ${C} L${at(PIE_R, a0)} A${PIE_R} ${PIE_R} 0 ${span > 180 ? 1 : 0} 1 ${at(PIE_R, a1)} Z`;
}

export function segment(i: number, n: number): string {
  const span = 360 / n;
  const gap = 16;
  return `M${at(RING_R, i * span + gap / 2)} A${RING_R} ${RING_R} 0 0 1 ${at(RING_R, (i + 1) * span - gap / 2)}`;
}

export function daysText(days: number[]): string {
  const set = new Set(days);
  if (set.size === 7) return 'Every day';
  if (set.size === 5 && [1, 2, 3, 4, 5].every((d) => set.has(d))) return 'Weekdays';
  if (set.size === 2 && set.has(0) && set.has(6)) return 'Weekends';
  return WEEK_ORDER.filter((d) => set.has(d))
    .map((d) => DAY_SHORT[d])
    .join(' ');
}

function rowOf(h: WeekHabit): Row {
  const note =
    h.by === 'workout'
      ? 'Done by your workout'
      : !h.due
        ? 'Rest day'
        : h.link === 'workout'
          ? 'Checks itself when you log a workout'
          : '';
  return {
    id: h._id,
    name: h.name,
    icon: symbol(h.icon),
    color: areaTint(h.colorId),
    done: h.done,
    workout: h.by === 'workout',
    note,
  };
}

const STATUS_WORDS: Record<string, string> = {
  done: 'all done',
  partial: 'partly done',
  empty: 'not done',
  rest: 'rest day',
  future: 'to come',
};

type Counts = Pick<Card, 'has' | 'max' | 'due' | 'done' | 'allDone' | 'streak'>;

function wordsOf(c: Counts): Pick<Card, 'title' | 'subtitle' | 'summary'> {
  return {
    title: !c.has ? 'Habits' : c.allDone ? 'All done' : c.due === 0 ? 'Rest day' : 'Habits',
    subtitle: !c.has
      ? `Track up to ${c.max} habits`
      : c.allDone
        ? 'See you tomorrow'
        : c.due === 0
          ? 'Nothing due today · your streak is safe'
          : `${c.done} of ${c.due} done`,
    summary: c.allDone
      ? `All done. ${c.streak}-day streak.`
      : `${c.done} of ${c.due} habits done.${c.streak > 0 ? ` ${c.streak}-day streak.` : ''}`,
  };
}

const statusOf = (date: string, status: string, due: number, done: number) => ({
  status,
  frac: due > 0 ? done / due : 0,
  label: `${dayLabel(date)}: ${STATUS_WORDS[status] ?? status}${due > 0 && status !== 'future' ? `, ${done} of ${due}` : ''}`,
});

export function weekOf(w: Week): Card {
  const due = w.habits.filter((h) => h.due);
  const ring = due.length > 4;
  const counts = {
    has: w.habits.length > 0,
    max: w.max,
    due: w.due,
    done: w.done,
    allDone: w.allDone,
    streak: w.streak,
  };
  return {
    ...counts,
    ...wordsOf(counts),
    date: w.date,
    count: w.count,
    ring,
    slices: due.map((h, i) => ({
      id: h._id,
      color: areaTint(h.colorId),
      done: h.done,
      d: ring ? segment(i, due.length) : wedge(i, due.length),
    })),
    days: w.days.map((d) => ({
      date: d.date,
      letter: d.letter,
      isToday: d.date === w.today,
      ...statusOf(d.date, d.status, d.due, d.done),
    })),
    todo: due.filter((h) => !h.done).map(rowOf),
    finished: due.filter((h) => h.done).map(rowOf),
    resting: w.habits.filter((h) => !h.due).map(rowOf),
  };
}

export function tickHabit(w: Card, id: string, done: boolean): Card {
  const rows = [...w.todo, ...w.finished, ...w.resting];
  const ticked = rows.find((r) => r.id === id);
  if (!ticked || ticked.workout || ticked.done === done) return w;
  const tick = <T extends { id: string; done: boolean }>(x: T): T => (x.id === id ? { ...x, done } : x);
  if (w.resting.includes(ticked)) return { ...w, resting: w.resting.map(tick) };
  const slices = w.slices.map(tick);
  const due = slices.flatMap((s) => rows.filter((r) => r.id === s.id)).map(tick);
  const { status, ...after } = afterTick(w, done);
  const counts = { ...w, ...after };
  return {
    ...counts,
    ...wordsOf(counts),
    slices,
    days: w.days.map((d) => (d.isToday ? { ...d, ...statusOf(d.date, status, w.due, after.done) } : d)),
    todo: due.filter((r) => !r.done),
    finished: due.filter((r) => r.done),
  };
}

export const overlays = {
  habitsWeek: (_args: unknown, week: Card, writes: readonly Write[]): Card =>
    writes.reduce((w, sent) => {
      if (sent.source !== 'habitsToggle' || sent.answered || sent.reply?.ok === false) return w;
      const [id, date, done] = sent.args;
      return date === w.date ? tickHabit(w, id, done) : w;
    }, week),
};

type Toggle = Result<'habitsToggle'>;

export const sources: Pick<Sources, 'habitsWeek' | 'habitsList' | 'habitsToggle' | 'habitsSave' | 'habitsDelete'> = {
  habitsWeek: ([today, rev]) => read(rev, api.habits.week, today === '' ? {} : { today }, weekOf),

  habitsList: ([rev]) =>
    read(rev, api.habits.list, {}, (list) =>
      list.map((h) => ({
        id: h._id,
        name: h.name,
        icon: symbol(h.icon),
        iconName: h.icon,
        colorId: h.colorId,
        color: areaTint(h.colorId),
        days: WEEK_ORDER.map((d) => (h.days.includes(d) ? '1' : '0')).join(''),
        daysText: daysText(h.days),
        workout: h.link === 'workout',
      })),
    ),

  habitsToggle: async ([id, date, done]): Promise<Toggle> => {
    if (!isHabitId(id)) return { ok: false, error: 'Pick a habit first.', allDone: false, streak: 0 };
    try {
      const r = done
        ? await mutate(api.habits.check, { habitId: id, date })
        : await mutate(api.habits.uncheck, { habitId: id, date });
      return { ok: true, error: '', allDone: r.allDone, streak: r.streak };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: explain(e).message, allDone: false, streak: 0 };
    }
  },

  habitsSave: async ([id, name, iconName, colorId, days, workout, today]) => {
    const picked = WEEK_ORDER.filter((_d, i) => days[i] === '1');
    if (name.trim() === '') return refusal('Give the habit a name.');
    if (picked.length === 0) return refusal('Pick at least one day; the others are rest days.');
    const fields = { name, icon: iconName, colorId, days: picked };
    if (isHabitId(id))
      return await write(api.habits.update, { habitId: id, ...fields, link: workout ? 'workout' : null });
    return await write(api.habits.create, { ...fields, today, ...(workout ? { link: 'workout' as const } : {}) });
  },

  habitsDelete: ([id]) =>
    isHabitId(id) ? write(api.habits.remove, { habitId: id }) : Promise.resolve(refusal('Pick a habit first.')),
};
