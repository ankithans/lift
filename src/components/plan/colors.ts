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

export function hoursMinutes(min: number) {
  const whole = Math.round(min)
  return { h: Math.floor(whole / 60), m: whole % 60 }
}

export const hhmm = (min: number) => {
  const { h, m } = hoursMinutes(min)
  return `${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** 7:30, 10:00, 17:30 → "7:30", "10", "5:30pm"-style compact label (24h kept for clarity). */
export function clock(min: number) {
  const { h, m } = hoursMinutes(min)
  return `${h % 24}:${String(m).padStart(2, '0')}`
}

export function span(start: number, end: number) {
  return `${clock(start)}–${clock(end)}`
}

export function duration(min: number) {
  const { h, m } = hoursMinutes(min)
  if (!h) return `${m}m`
  return m ? `${h}h ${m}m` : `${h}h`
}

export const fromHHMM = (s: string) => {
  const [h, m] = s.split(':').map(Number)
  return h * 60 + m
}
