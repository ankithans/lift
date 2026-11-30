import { APP_COLORS, GCAL_COLORS, COLOR_IDS } from '../../../convex/planner/colors'

export { COLOR_IDS, GCAL_COLORS }

/** Accent for an area colour on Lift's black background. */
export const areaColor = (colorId: string | undefined | null) => APP_COLORS[colorId ?? '8'] ?? APP_COLORS['8']

/** `#rrggbb` + alpha (0..1) → `#rrggbbaa`. */
export function alpha(hex: string, a: number) {
  return `${hex}${Math.round(Math.max(0, Math.min(1, a)) * 255)
    .toString(16)
    .padStart(2, '0')}`
}

export const hhmm = (m: number) =>
  `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`

/** 7:30, 10:00, 17:30 → "7:30", "10", "5:30pm"-style compact label (24h kept for clarity). */
export function clock(m: number) {
  const h = Math.floor(m / 60) % 24
  const min = Math.round(m % 60)
  return min ? `${h}:${String(min).padStart(2, '0')}` : `${h}:00`
}

export function span(start: number, end: number) {
  return `${clock(start)}–${clock(end)}`
}

export function duration(min: number) {
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  if (!h) return `${m}m`
  return m ? `${h}h ${m}m` : `${h}h`
}

export const fromHHMM = (s: string) => {
  const [h, m] = s.split(':').map(Number)
  return h * 60 + m
}
