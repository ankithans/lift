import { ConvexError } from 'convex/values'
import { formatInr } from '../../convex/money/amount'
import { nextMonth, prevMonth } from '../../convex/money/dates'
import { areaColor } from '#/components/plan/colors'

export { formatInr, nextMonth, prevMonth }

export function inr(paise: number, sign: '' | '+' | '−' = ''): string {
  return `${sign}${formatInr(Math.abs(Math.trunc(paise)), { short: true })}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function parsePaise(text: string): number | null {
  const m = /^(\d{0,9})(?:\.(\d{0,2}))?$/.exec(text.replace(/[,\s₹]/g, ''))
  if (!m || (m[1] === '' && !m[2])) return null
  const paise = Number(m[1] || '0') * 100 + Number(((m[2] ?? '') + '00').slice(0, 2))
  return paise > 0 ? paise : null
}

export function paiseToInput(paise: number): string {
  const abs = Math.abs(Math.trunc(paise))
  const p = abs % 100
  return p === 0 ? String(Math.floor(abs / 100)) : `${Math.floor(abs / 100)}.${String(p).padStart(2, '0')}`
}

export function tintColor(tint: string): string {
  if (tint.startsWith('area.c')) return areaColor(tint.slice(6))
  if (tint === 'accent') return 'var(--color-accent)'
  if (tint === 'success') return 'var(--color-success)'
  if (tint === 'warning') return 'var(--color-warning)'
  if (tint === 'danger') return 'var(--color-danger)'
  return 'var(--color-muted)'
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${MONTHS_LONG[m - 1] ?? ''} ${y}`
}

export function dayLabel(date: string, today: string): string {
  if (date === today) return 'Today'
  const t = Date.parse(`${today}T00:00:00Z`)
  const d = Date.parse(`${date}T00:00:00Z`)
  if (t - d === 86400000) return 'Yesterday'
  const day = new Date(d)
  const label = `${WEEKDAYS[day.getUTCDay()]}, ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`
  return day.getUTCFullYear() === new Date(t).getUTCFullYear() ? label : `${label} ${day.getUTCFullYear()}`
}

export function shortDay(date: string): string {
  if (!date) return ''
  const d = new Date(`${date}T00:00:00Z`)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

export function deltaLabel(now: number, prev: number): { text: string; tone: string } {
  if (prev <= 0) return { text: '', tone: 'text-muted' }
  const diff = now - prev
  if (diff === 0) return { text: 'Same as last mo', tone: 'text-muted' }
  const pct = Math.round((Math.abs(diff) / prev) * 100)
  return diff > 0
    ? { text: `↑ ${pct}% vs last mo`, tone: 'text-warning' }
    : { text: `↓ ${pct}% vs last mo`, tone: 'text-success' }
}

export function accountLabel(name: string, last4: string): string {
  if (!name) return ''
  return last4 ? `${name} ••${last4}` : name
}

export function initialOf(name: string): string {
  return (name.trim().match(/[A-Za-z0-9]/)?.[0] ?? '₹').toUpperCase()
}

export function formatError(e: unknown): string {
  if (e instanceof ConvexError) {
    const data = e.data
    if (typeof data === 'string') return data
    if (data && typeof data === 'object' && 'message' in data && typeof data.message === 'string') return data.message
  }
  return e instanceof Error ? e.message : 'Something went wrong.'
}
