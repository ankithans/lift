import { useQuery } from 'convex/react'
import { useMemo } from 'react'
import { api } from '../../../convex/_generated/api'
import { weekArgs, weekAt } from './weekAt'

export function useWeek(start: string, today: string, nowMin: number) {
  const week = useQuery(api.planner.week, weekArgs(start, today))
  const halfHour = Math.floor(nowMin / 30) * 30
  return useMemo(() => week && weekAt(week, today, halfHour), [week, today, halfHour])
}
