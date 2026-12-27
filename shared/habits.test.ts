import { expect, test } from 'vitest';
import { afterTick } from './habits';
import { checkKey, dayOf, walkBack, type HabitRule } from '../convex/habits/engine';

const DAY = '2026-01-07';
const rules = (n: number): HabitRule[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `h${i}`,
    schedule: { days: [0, 1, 2, 3, 4, 5, 6] },
    startDate: '2026-01-06',
  }));

test('one tick moves the count, the status and the streak as the engine does', () => {
  for (let due = 1; due <= 6; due++)
    for (let done = 0; done <= due; done++)
      for (const ticked of [true, false]) {
        const to = done + (ticked ? 1 : -1);
        if (to < 0 || to > due) continue;
        const habits = rules(due);
        const at = (n: number) => {
          const yesterday = habits.map((h) => checkKey(h.id, '2026-01-06'));
          const checked = new Set([...yesterday, ...habits.slice(0, n).map((h) => checkKey(h.id, DAY))]);
          const facts = { checked, workoutDays: new Set<string>() };
          const { status, ...day } = dayOf(habits, DAY, DAY, facts);
          const before = walkBack(habits, '2026-01-06', '2026-01-01', facts).count;
          return { status, due: day.due, done: day.done, streak: before + (status === 'done' ? 1 : 0) };
        };
        const after = at(to);
        expect(afterTick(at(done), ticked)).toEqual({
          done: after.done,
          status: after.status,
          streak: after.streak,
          allDone: after.status === 'done',
        });
      }
});
