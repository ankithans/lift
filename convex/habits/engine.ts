import { addDays, weekdayOf } from '../calendar/render';

export type HabitRule = {
  id: string;
  schedule: { days: number[] };
  startDate: string;
  endDate?: string;
  link?: 'workout';
};

export type Done = { checked: ReadonlySet<string>; workoutDays: ReadonlySet<string> };

export type DayStatus = 'done' | 'partial' | 'empty' | 'rest' | 'future';

export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6] as const;
export const WEEK_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;

export const checkKey = (habitId: string, date: string) => `${habitId}|${date}`;

export const mondayOf = (date: string) => addDays(date, -((weekdayOf(date) + 6) % 7));

export const activeOn = (h: HabitRule, date: string) =>
  h.startDate <= date && (h.endDate === undefined || date < h.endDate);

export const dueOn = (h: HabitRule, date: string) => activeOn(h, date) && h.schedule.days.includes(weekdayOf(date));

export type DoneBy = 'check' | 'workout' | null;

export function doneBy(h: HabitRule, date: string, done: Done): DoneBy {
  if (h.link === 'workout' && done.workoutDays.has(date)) return 'workout';
  return done.checked.has(checkKey(h.id, date)) ? 'check' : null;
}

export function dayOf(habits: readonly HabitRule[], date: string, today: string, done: Done) {
  const due = habits.filter((h) => dueOn(h, date));
  const count = due.filter((h) => doneBy(h, date, done) !== null).length;
  const status: DayStatus =
    date > today
      ? 'future'
      : due.length === 0
        ? 'rest'
        : count === due.length
          ? 'done'
          : count > 0
            ? 'partial'
            : 'empty';
  return { date, due: due.length, done: count, status };
}

export function walkBack(habits: readonly HabitRule[], from: string, to: string, done: Done) {
  let count = 0;
  for (let d = from; d >= to; d = addDays(d, -1)) {
    const day = dayOf(habits, d, d, done);
    if (day.status === 'rest') continue;
    if (day.status !== 'done') return { count, broke: true };
    count++;
  }
  return { count, broke: false };
}

export const earliestStart = (habits: readonly HabitRule[]) =>
  habits.reduce<string | null>((min, h) => (min === null || h.startDate < min ? h.startDate : min), null);

export function streakOf(habits: readonly HabitRule[], today: string, done: Done, since: string) {
  const first = earliestStart(habits);
  if (first === null) return 0;
  const todayDone = dayOf(habits, today, today, done).status === 'done' ? 1 : 0;
  const stop = first > since ? first : since;
  return todayDone + walkBack(habits, addDays(today, -1), stop, done).count;
}
