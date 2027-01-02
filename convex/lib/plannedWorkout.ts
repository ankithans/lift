import type { Doc } from '../_generated/dataModel';

type PlannedDay = Pick<Doc<'programDays'>, '_id' | 'title' | 'kind' | 'date' | 'sourceDayId'>;
type LoggedWorkout = Pick<Doc<'workouts'>, '_id' | 'programDayId' | 'startedAt'>;

const sameTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function plannedDayMatcher(weeklyDays: PlannedDay[]) {
  const weeklyById = new Map<string, PlannedDay>(weeklyDays.map((d) => [d._id, d]));
  return (planned: PlannedDay, workout: LoggedWorkout) => {
    if (!workout.programDayId) return false;
    if (workout.programDayId === planned._id) return true;
    if (planned.date === undefined || planned.kind !== 'workout') return false;
    if (planned.sourceDayId) return workout.programDayId === planned.sourceDayId;
    const startedFrom = weeklyById.get(workout.programDayId);
    return startedFrom?.kind === 'workout' && sameTitle(startedFrom.title, planned.title);
  };
}

type Matcher = ReturnType<typeof plannedDayMatcher>;

export function workoutForPlannedDay<W extends LoggedWorkout>(planned: PlannedDay, workouts: W[], satisfies: Matcher) {
  return workouts.find((w) => w.programDayId === planned._id) ?? workouts.find((w) => satisfies(planned, w));
}

export function assignWorkoutsToDays<W extends LoggedWorkout>(
  slots: { start: number; end: number; planned: PlannedDay | null }[],
  workouts: W[],
  weeklyDays: PlannedDay[],
) {
  const satisfies = plannedDayMatcher(weeklyDays);
  const startedFromItsDay: Matcher = (planned, w) => w.programDayId === planned._id;
  const taken = new Set<string>();
  const assigned: (W | undefined)[] = slots.map(() => undefined);
  const assign = (matches: Matcher, sameDateOnly: boolean) => {
    for (const [i, { start, end, planned }] of slots.entries()) {
      if (!planned || assigned[i]) continue;
      const match = workouts.find(
        (w) =>
          !taken.has(w._id) && (!sameDateOnly || (w.startedAt >= start && w.startedAt < end)) && matches(planned, w),
      );
      if (!match) continue;
      taken.add(match._id);
      assigned[i] = match;
    }
  };
  assign(startedFromItsDay, true);
  assign(satisfies, true);
  assign(startedFromItsDay, false);
  assign(satisfies, false);
  return assigned;
}
