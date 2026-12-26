import { areaMinutes } from '../../../convex/planner/engine'
import type { Block } from '../../../convex/planner/model'

type Week = {
  days: { date: string; blocks: Block[] }[]
  scoreboard: { areaId: string; doneMin: number }[]
}

export const weekArgs = (start: string, today: string) => ({ start, today, nowMin: 0 })

export function weekAt<W extends Week>(week: W, today: string, nowMin: number): W {
  const minutes = areaMinutes(week.days, today, nowMin)
  return { ...week, scoreboard: week.scoreboard.map((r) => ({ ...r, doneMin: minutes.get(r.areaId)?.done ?? 0 })) }
}
