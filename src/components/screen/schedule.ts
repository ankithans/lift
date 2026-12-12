import type { AgendaBlock } from '#/components/plan/Agenda'
import { wholeSeconds } from '#/lib/time'
import type { ViewData } from './parts'

export const live = (blocks: AgendaBlock[]) =>
  blocks.filter((b) => b.status !== 'skipped').sort((a, b) => a.start - b.start)

// A day can include simultaneous meetings. Give the plan priority over the
// calendar for the headline, and sort all future starts together.
export function nowNext<T extends { start: number; end: number }>(entries: T[], m: number) {
  const active = entries.filter((b) => b.start <= m && b.end > m)
  const upcoming = entries.filter((b) => b.start > m).sort((a, b) => a.start - b.start)
  return { active, upcoming }
}

export function firstTomorrow(data: ViewData) {
  const i = data.week.days.findIndex((d) => d.date === data.day.date)
  const next = i >= 0 ? data.week.days[i + 1] : undefined
  return next && live(next.blocks).find((b) => b.status === 'planned')
}

// Subtract whole seconds so fractional minutes never lose a tick at a boundary.
export function countdown(target: number, minutes: number) {
  const seconds = Math.max(0, wholeSeconds(target) - wholeSeconds(minutes))
  const pad = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(seconds / 3600)
  const m = Math.floor(seconds / 60) % 60
  return `${h ? `${h}:${pad(m)}` : m}:${pad(seconds % 60)}`
}
