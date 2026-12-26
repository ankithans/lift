import { useMutation } from 'convex/react'
import type { OptimisticLocalStore } from 'convex/browser'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'
import { afterTick } from '../../shared/habits'

type HabitWeek = FunctionReturnType<typeof api.habits.week>
type BlockEdit = Pick<FunctionArgs<typeof api.planner.updateBlock>, 'key' | 'status'>
type Tickable = { key: string; status: 'planned' | 'done' | 'skipped' }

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

const withBlockTick = <B extends Tickable>(blocks: B[], { key, status }: BlockEdit): B[] =>
  blocks.map((b) => (b.key === key && status ? { ...b, status } : b))

export function tickBlock(store: OptimisticLocalStore, args: FunctionArgs<typeof api.planner.updateBlock>) {
  const day = store.getQuery(api.planner.day, { date: args.date })
  if (day)
    store.setQuery(
      api.planner.day,
      { date: args.date },
      {
        ...day,
        blocks: withBlockTick(day.blocks, args),
        snapshot: { ...day.snapshot, blocks: withBlockTick(day.snapshot.blocks, args) },
      },
    )
  for (const { args: asked, value: week } of store.getAllQueries(api.planner.week))
    if (week?.days.some((d) => d.date === args.date))
      store.setQuery(api.planner.week, asked, {
        ...week,
        days: week.days.map((d) => (d.date === args.date ? { ...d, blocks: withBlockTick(d.blocks, args) } : d)),
      })
}

export const useUpdateBlock = () => useMutation(api.planner.updateBlock).withOptimisticUpdate(tickBlock)
