import {
  Activity,
  CalendarDays,
  Clock3,
  Dumbbell,
  Flame,
  HeartPulse,
  LayoutList,
  Moon,
  Timer,
  TrendingUp,
} from 'lucide-react'
import type { Doc } from '../../../convex/_generated/dataModel'

export type ScreenMode = NonNullable<Doc<'screenLinks'>['mode']>
export type ScreenTheme = NonNullable<Doc<'screenLinks'>['theme']>

export const SCREEN_MODES: { id: ScreenMode; label: string; group: 'plan' | 'body'; icon: typeof Clock3 }[] = [
  { id: 'clock', label: 'Clock', group: 'plan', icon: Clock3 },
  { id: 'day', label: 'Day', group: 'plan', icon: LayoutList },
  { id: 'week', label: 'Week', group: 'plan', icon: CalendarDays },
  { id: 'focus', label: 'Focus', group: 'plan', icon: Timer },
  { id: 'health', label: 'Health', group: 'body', icon: Activity },
  { id: 'recovery', label: 'Recovery', group: 'body', icon: HeartPulse },
  { id: 'sleep', label: 'Sleep', group: 'body', icon: Moon },
  { id: 'strain', label: 'Strain', group: 'body', icon: Flame },
  { id: 'trends', label: 'Trends', group: 'body', icon: TrendingUp },
  { id: 'training', label: 'Training', group: 'body', icon: Dumbbell },
]

export const isScreenMode = (m: unknown): m is ScreenMode => SCREEN_MODES.some((x) => x.id === m)

export const SCREEN_THEMES: { id: ScreenTheme; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
]

export const HOST_FRESH_MS = 10 * 60_000

type Dimming = { brightness: number | null; hostSeenAt: number | null }

export function screenShade(onHostMonitor: boolean, control: Dimming | null | undefined, now: number) {
  const backlit = onHostMonitor && control?.hostSeenAt != null && now - control.hostSeenAt < HOST_FRESH_MS
  return !backlit && control?.brightness != null ? (1 - control.brightness / 100) * 0.9 : 0
}
