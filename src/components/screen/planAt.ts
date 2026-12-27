import type { FunctionReturnType } from 'convex/server'
import type { api } from '../../../convex/_generated/api'
import { nowAndNext } from '../../../convex/planner/engine'
import { weekAt } from '../plan/weekAt'
import type { ViewData } from './parts'

type Plan = NonNullable<FunctionReturnType<typeof api.screenView.plan>>

export const SCREEN_BEAT_MS = 150_000

const RECOVERY_FRESH_MS = 30 * 3600_000

export function planAt({ day, week, recoveries }: Plan, nowMin: number, at: number): ViewData {
  const { now, next } = nowAndNext(day.blocks, nowMin)
  return {
    day: { ...day, nowKey: now?.key ?? null, nextKey: next?.key ?? null },
    week: weekAt(week, day.date, nowMin),
    recovery: recoveries.find((r) => r.startAt >= at - RECOVERY_FRESH_MS)?.recovery ?? null,
  }
}
