import type { FunctionReturnType } from 'convex/server'
import type { ReactNode } from 'react'
import type { api } from '../../../convex/_generated/api'

export type ViewData = NonNullable<FunctionReturnType<typeof api.screenView.view>>
export type HealthData = NonNullable<FunctionReturnType<typeof api.screenView.health>>
export type HealthDay = HealthData['days'][number]
export type TrainingData = NonNullable<FunctionReturnType<typeof api.screenView.training>>
export type Box = { w: number; h: number; land: boolean }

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

export function Ring({
  size,
  stroke,
  value,
  color,
  children,
  mark,
}: {
  size: number
  stroke: number
  value: number
  color: string
  children?: ReactNode
  mark?: number
}) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const f = Math.max(0, Math.min(1, value))
  const markAt = mark === undefined ? null : mark * 2 * Math.PI - Math.PI / 2
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--scr-rule)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeDasharray={`${c * f} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
        {markAt !== null && (
          <line
            x1={size / 2 + Math.cos(markAt) * (r - stroke / 2 - 6)}
            y1={size / 2 + Math.sin(markAt) * (r - stroke / 2 - 6)}
            x2={size / 2 + Math.cos(markAt) * (r + stroke / 2 + 6)}
            y2={size / 2 + Math.sin(markAt) * (r + stroke / 2 + 6)}
            stroke="var(--scr-ink)"
            strokeWidth={4}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>
    </div>
  )
}

export function Big({ value, unit, size = 'display' }: { value: string; unit?: string; size?: 'display' | 'title' }) {
  return (
    <span className="num inline-flex items-baseline font-[600] tracking-[-0.03em]">
      <span className={size === 'display' ? 'text-scr-display' : 'text-scr-title'}>{value}</span>
      {unit && (
        <span className={`ml-2 font-[500] text-scr-ink-2 ${size === 'display' ? 'text-scr-body' : 'text-scr-label'}`}>
          {unit}
        </span>
      )}
    </span>
  )
}

export const mean = (xs: (number | null | undefined)[]) => {
  const v = xs.filter((x): x is number => typeof x === 'number')
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
}

/** Today against the prior days' mean: ▲/▼ coloured by whether that's good, · when it's within the usual range. */
export function Delta({
  now,
  prior,
  better,
}: {
  now: number | null
  prior: number | null
  better: 'up' | 'down' | null
}) {
  if (now === null || prior === null || prior === 0) return <span className="text-scr-ink-3">·</span>
  const d = (now - prior) / Math.abs(prior)
  if (Math.abs(d) < 0.05) return <span className="text-scr-ink-3">·</span>
  const up = d > 0
  const good = better === null ? null : (better === 'up') === up
  return (
    <span style={{ color: good === null ? 'var(--scr-ink-2)' : good ? 'var(--scr-better)' : 'var(--scr-worse)' }}>
      {up ? '▲' : '▼'}
    </span>
  )
}

export function Spark({
  values,
  w,
  h,
  kind,
  color,
}: {
  values: (number | null)[]
  w: number
  h: number
  kind: 'line' | 'bars'
  color: string | ((v: number) => string)
}) {
  const v = values.filter((x): x is number => x !== null)
  if (!v.length) return <div style={{ width: w, height: h }} />
  const lo = kind === 'bars' ? 0 : Math.min(...v)
  const hi = Math.max(...v)
  const range = hi - lo || 1
  const step = w / values.length
  const y = (x: number) => h - 8 - ((x - lo) / range) * (h - 16)
  const tint = (x: number) => (typeof color === 'function' ? color(x) : color)
  if (kind === 'bars') {
    const bw = Math.max(4, step * 0.62)
    return (
      <svg width={w} height={h} className="block">
        {values.map((x, i) =>
          x === null ? null : (
            <rect
              key={i}
              x={i * step + (step - bw) / 2}
              y={y(x)}
              width={bw}
              height={h - y(x)}
              fill={tint(x)}
              opacity={i === values.length - 1 ? 1 : 0.45}
            />
          ),
        )}
      </svg>
    )
  }
  const pts = values.flatMap((x, i) => (x === null ? [] : [`${i * step + step / 2},${y(x)}`])).join(' ')
  const lastI = values.length - 1 - [...values].reverse().findIndex((x) => x !== null)
  const last = values[lastI]
  return (
    <svg width={w} height={h} className="block">
      <polyline points={pts} fill="none" stroke={tint(hi)} strokeWidth={4} strokeLinejoin="round" />
      {last !== null && last !== undefined && (
        <circle cx={lastI * step + step / 2} cy={y(last)} r={10} fill={tint(last)} />
      )}
    </svg>
  )
}

export function Attribution() {
  return <div className="text-scr-fine text-scr-ink-3">Data by WHOOP</div>
}
