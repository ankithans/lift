import { useQuery } from 'convex/react'
import { useMemo } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Zoned } from '#/components/screen/parts'
import { planAt } from '#/components/screen/planAt'

const QUARTER_MS = 15 * 60_000

export function useScreenPlan(token: string | null, t: Zoned, weekStart: string, now: number) {
  const plan = useQuery(api.screenView.plan, token ? { token, date: t.date, weekStart } : 'skip')
  const nowMin = Math.floor(t.minutes / 15) * 15
  const at = Math.floor(now / QUARTER_MS) * QUARTER_MS
  return useMemo(() => plan && planAt(plan, nowMin, at), [plan, nowMin, at])
}
