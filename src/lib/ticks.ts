import { useMutation } from 'convex/react'
import type { OptimisticLocalStore } from 'convex/browser'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'
import { withoutCopies } from '../../shared/busy'
import { afterTick } from '../../shared/habits'

type HabitWeek = FunctionReturnType<typeof api.habits.week>
type Status = NonNullable<FunctionArgs<typeof api.planner.updateBlock>['status']>
type Slot = { start: number; end: number }
type Block = Slot & { key: string; status: Status; workout: { status: string | null } | null }
type Day = { custom: boolean; blocks: Block[]; busy: Slot[] }

export function withHabitTick(week: HabitWeek, habitId: Id<'habits'>, ticked: boolean): HabitWeek {
  const habit = week.habits.find((h) => h._id === habitId)
  if (!habit || habit.by === 'workout' || habit.done === ticked) return week
  const habits = week.habits.map((h) =>
    h === habit ? { ...h, done: ticked, by: ticked ? ('check' as const) : null } : h,
  )
  if (!habit.due) return { ...week, habits }
  const { done, allDone, status, streak } = afterTick(week, ticked)
  const days = week.days.map((d) => (d.date === week.date ? { ...d, done, status } : d))
  return { ...week, habits, days, done, allDone, streak }
}

export const tickHabit =
  (today: string, ticked: boolean) => (store: OptimisticLocalStore, args: { habitId: Id<'habits'>; date?: string }) => {
    const week = store.getQuery(api.habits.week, { today })
    if (week && week.date === args.date)
      store.setQuery(api.habits.week, { today }, withHabitTick(week, args.habitId, ticked))
  }

function withStatus<D extends Day>(day: D, key: string, status: Status): D {
  const trained = (b: Block) => b.workout?.status === 'completed'
  const blocks = day.blocks.map((b) => (b.key === key && !trained(b) ? { ...b, status } : b))
  return { ...day, custom: true, blocks, busy: withoutCopies(day.busy, blocks) }
}

export function tickBlock(
  store: OptimisticLocalStore,
  { date, key, status }: FunctionArgs<typeof api.planner.updateBlock>,
) {
  if (!status) return
  const day = store.getQuery(api.planner.day, { date })
  if (day) store.setQuery(api.planner.day, { date }, withStatus(day, key, status))
  for (const { args, value: week } of store.getAllQueries(api.planner.week))
    if (week?.days.some((d) => d.date === date))
      store.setQuery(api.planner.week, args, {
        ...week,
        days: week.days.map((d) => (d.date === date ? withStatus(d, key, status) : d)),
      })
}

export const useUpdateBlock = () => useMutation(api.planner.updateBlock).withOptimisticUpdate(tickBlock)
