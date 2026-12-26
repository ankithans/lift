import { bearing } from '#/components/plan/sector'
import type { FlightPlan } from '../flightPlan'

const smooth = (n: number) => {
  const x = Math.min(1, Math.max(0, n))
  return x * x * x * (10 + x * (6 * x - 15))
}

export function approach(minutes: number, plan: FlightPlan) {
  const mark = Math.round(minutes)
  const handoff =
    mark === 0 ||
    mark === 1440 ||
    plan.blocks.some((b) => b.status === 'planned' && (b.start === mark || b.end === mark))
  return handoff ? 1 : plan.current ? 0.85 : 0.35
}

export function cameraPose(minutes: number, still: boolean, strength: number) {
  const angle = (bearing(minutes) * Math.PI) / 180
  const phase = (minutes * 60 + 7) % 60
  const close = still ? 0 : smooth(phase / 6.6) * (1 - smooth((phase - 10) / 7)) * strength
  const sway = Math.sin(minutes * Math.PI * 2)
  const direction = angle + 0.17 * sway
  const side = Math.abs(Math.sin(angle))
  const tilt = still ? 0 : 0.105 + 0.048 * sway + (0.731 - 0.185 * side * side) * close
  const focus = close * (1.06 - 0.28 * side)
  return { angle, close, tilt, direction, focus, width: 12 - close * (4.84 - 0.36 * side) }
}

export function liftAt(minutes: number, start: number, end: number, still: boolean) {
  const distance = Math.min(minutes - start, end - minutes) * 60
  return still ? 1 : smooth(distance / 0.86)
}
