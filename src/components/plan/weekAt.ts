import { areaMinutes } from '../../../convex/planner/engine'
import type { Block } from '../../../convex/planner/model'

type Week = {
  days: { date: string; blocks: Block[] }[]
  scoreboard: { areaId: string; plannedMin: number; doneMin: number }[]
}

export const weekArgs = (start: string, today: string) => ({ start, today, nowMin: 0 })

export function weekAt<W extends Week>(week: W, today: string, nowMin: number): W {
  const minutes = areaMinutes(week.days, today, nowMin)
  const scoreboard = week.scoreboard.map((r) => {
    const { planned, done } = minutes.get(r.areaId) ?? { planned: 0, done: 0 }
    return { ...r, plannedMin: planned, doneMin: done }
  })
  return { ...week, scoreboard }
}
