import {
  Activity,
  Bike,
  BookOpen,
  Check,
  Coffee,
  Dumbbell,
  Flame,
  Footprints,
  Heart,
  Moon,
  Music2,
  NotebookPen,
  Sparkles,
  Sun,
  Timer,
  Zap,
  type LucideIcon,
} from 'lucide-react'

export const HABIT_ICONS: Record<string, LucideIcon> = {
  check: Check,
  dumbbell: Dumbbell,
  footprints: Footprints,
  bike: Bike,
  'book-open': BookOpen,
  'notebook-pen': NotebookPen,
  moon: Moon,
  sun: Sun,
  coffee: Coffee,
  heart: Heart,
  sparkles: Sparkles,
  flame: Flame,
  timer: Timer,
  zap: Zap,
  'music-2': Music2,
  activity: Activity,
}

export const HABIT_COLORS = ['2', '7', '6', '3', '5', '4', '9', '10', '1', '11', '8']
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]
export const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const C = 32
const PIE_R = 30
const RING_R = 26
const at = (r: number, deg: number) => {
  const rad = ((deg - 90) * Math.PI) / 180
  return `${(C + r * Math.cos(rad)).toFixed(2)} ${(C + r * Math.sin(rad)).toFixed(2)}`
}

export function wedge(i: number, n: number): string {
  if (n <= 1)
    return `M${C} ${C - PIE_R} A${PIE_R} ${PIE_R} 0 1 1 ${C} ${C + PIE_R} A${PIE_R} ${PIE_R} 0 1 1 ${C} ${C - PIE_R} Z`
  const span = 360 / n
  return `M${C} ${C} L${at(PIE_R, i * span)} A${PIE_R} ${PIE_R} 0 ${span > 180 ? 1 : 0} 1 ${at(PIE_R, (i + 1) * span)} Z`
}

export function segment(i: number, n: number): string {
  const span = 360 / n
  const gap = 16
  return `M${at(RING_R, i * span + gap / 2)} A${RING_R} ${RING_R} 0 0 1 ${at(RING_R, (i + 1) * span - gap / 2)}`
}

export function daysText(days: number[]): string {
  const set = new Set(days)
  if (set.size === 7) return 'Every day'
  if (set.size === 5 && [1, 2, 3, 4, 5].every((d) => set.has(d))) return 'Weekdays'
  if (set.size === 2 && set.has(0) && set.has(6)) return 'Weekends'
  return WEEK_ORDER.filter((d) => set.has(d))
    .map((d) => DAY_SHORT[d])
    .join(' ')
}
