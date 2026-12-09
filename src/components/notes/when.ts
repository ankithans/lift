import { fmtDate, fmtRelativeDay } from '#/lib/format'
import { fromDateKey, startOfDay } from '#/lib/time'

const DAY = 86_400_000

export function fmtAgo(ms: number, now: number) {
  const mins = Math.floor((now - ms) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  if (mins < 24 * 60 && startOfDay(ms) === startOfDay(now)) return `${Math.floor(mins / 60)} h ago`
  return fmtRelativeDay(ms, now).toLowerCase() === 'yesterday' ? 'yesterday' : fmtRelativeDay(ms, now)
}

export function fmtRowTime(ms: number, now: number) {
  if (startOfDay(ms) === startOfDay(now)) return fmtDate(ms, { hour: 'numeric', minute: '2-digit' })
  return fmtRelativeDay(ms, now)
}

export const GROUPS = ['Pinned', 'Today', 'Yesterday', 'This week', 'Earlier'] as const
export type Group = (typeof GROUPS)[number]

export function groupOf(
  n: { pinned: boolean; kind: string; date: string | null; updatedAt: number },
  now: number,
): Group {
  if (n.pinned) return 'Pinned'
  const at = n.kind === 'journal' && n.date ? fromDateKey(n.date) : n.updatedAt
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return 'This week'
  return 'Earlier'
}

export function grouped<T extends Parameters<typeof groupOf>[0]>(rows: T[], now: number) {
  return GROUPS.map((name) => ({ name, rows: rows.filter((r) => groupOf(r, now) === name) })).filter(
    (g) => g.rows.length > 0,
  )
}

export function marked(text: string, query: string): { text: string; hit: boolean }[] {
  const words = (query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 2)
  if (words.length === 0) return [{ text, hit: false }]
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const parts = text.split(new RegExp(`(${escaped.join('|')})`, 'giu'))
  return parts.filter(Boolean).map((p) => ({ text: p, hit: words.includes(p.toLowerCase()) }))
}
