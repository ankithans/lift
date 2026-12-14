import { wholeSeconds } from '#/lib/time'
import type { ViewData, Zoned } from './parts'
import { countdown, firstTomorrow, live, nowNext } from './schedule'

export type FlightPlan = ReturnType<typeof flightPlan>

export function flightPlan(data: ViewData, t: Zoned) {
  const blocks = live(data.day.blocks)
  const { active, upcoming } = nowNext(
    blocks.filter((b) => b.status === 'planned'),
    t.minutes,
  )
  const current = active.at(0) ?? null
  const next = upcoming.at(0) ?? null
  const target = current?.end ?? next?.start ?? null
  const phase = current ? 'active' : next ? 'ready' : blocks.length ? 'finished' : 'empty'

  let plannedMin = 0
  let elapsedMin = 0
  let doneCount = 0
  let lastEnd = 0
  for (const block of blocks) {
    const duration = block.end - block.start
    plannedMin += duration
    if (block.status === 'done') {
      elapsedMin += duration
      doneCount++
    } else {
      elapsedMin += Math.max(0, Math.min(duration, t.minutes - block.start))
    }
    if (block.end <= t.minutes) lastEnd = Math.max(lastEnd, block.end)
  }

  const start = current?.start ?? lastEnd
  const progress = target === null ? (blocks.length ? 1 : 0) : (t.minutes - start) / (target - start)
  return {
    phase,
    current,
    next,
    upcoming,
    blocks,
    tomorrow: firstTomorrow(data) ?? null,
    countdown: target === null ? null : countdown(target, t.minutes),
    remainingSec: target === null ? null : wholeSeconds(target) - wholeSeconds(t.minutes),
    progress,
    dayProgress: plannedMin ? elapsedMin / plannedMin : 0,
    elapsedMin,
    plannedMin,
    doneCount,
    step: current?.todos?.find((step) => !step.done)?.text ?? null,
  } as const
}
