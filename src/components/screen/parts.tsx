import type { FunctionReturnType } from 'convex/server'
import type { api } from '../../../convex/_generated/api'

export type ViewData = NonNullable<FunctionReturnType<typeof api.screenView.view>>
export type HealthData = NonNullable<FunctionReturnType<typeof api.screenView.health>>
export type HealthDay = HealthData['days'][number]
export type TrainingData = NonNullable<FunctionReturnType<typeof api.screenView.training>>

const formatters = new Map<string, Intl.DateTimeFormat>()
export function zoned(at: number, timeZone: string) {
  let f = formatters.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    formatters.set(timeZone, f)
  }
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]))
  const h = Number(p.hour) % 24
  const m = Number(p.minute)
  const s = Number(p.second)
  return { at, date: `${p.year}-${p.month}-${p.day}`, h, m, minutes: h * 60 + m + s / 60 }
}
export type Zoned = ReturnType<typeof zoned>

export const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10)
export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()
export const fmtDate = (date: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'UTC' }).format(Date.parse(`${date}T12:00:00Z`))
export const hm = (min: number) => `${Math.floor(min / 60) % 24}:${String(Math.floor(min % 60)).padStart(2, '0')}`
export function span(min: number) {
  const m = Math.max(0, Math.round(min))
  if (m < 60) return `${m} min`
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`
}
export const hours = (h: number) => span(h * 60)

export type Band = 'high' | 'mid' | 'low'
export const bandOf = (recovery: number): Band => (recovery >= 67 ? 'high' : recovery >= 34 ? 'mid' : 'low')
export const BAND_COLOR: Record<Band, string> = {
  high: 'var(--scr-high)',
  mid: 'var(--scr-mid)',
  low: 'var(--scr-low)',
}
export const BAND_WORD: Record<Band, string> = { high: 'Recovered', mid: 'Moderate', low: 'Low' }
export const strainWord = (s: number) => (s >= 18 ? 'All out' : s >= 14 ? 'High' : s >= 10 ? 'Moderate' : 'Light')

export const mean = (xs: (number | null | undefined)[]) => {
  const v = xs.filter((x): x is number => typeof x === 'number')
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
}
