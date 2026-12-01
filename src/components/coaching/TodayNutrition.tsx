import { Link } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { ChevronRight, Flame } from 'lucide-react'
import { api } from '../../../convex/_generated/api'

export function TodayNutrition({ date }: { date: string }) {
  const day = useQuery(api.nutrition.day, { date })
  if (day === undefined) return null
  const t = day.targets
  const tot = day.totals
  const parts: string[] = []
  if (tot.proteinG > 0 || (t?.proteinG ?? 0) > 0) {
    parts.push(t?.proteinG ? `${tot.proteinG}/${t.proteinG} g protein` : `${tot.proteinG} g protein`)
  }
  if (tot.caffeineMg > 0) parts.push(`${tot.caffeineMg} mg caffeine`)
  if (tot.supplementCount > 0) parts.push(`${tot.supplementCount} ${tot.supplementCount === 1 ? 'supp' : 'supps'}`)
  const subtitle =
    parts.length > 0
      ? parts.join(' · ')
      : t?.calories
        ? `Target ${t.calories} kcal${t.proteinG ? ` · ${t.proteinG} g protein` : ''}`
        : 'Log meals, macros, supplements & caffeine.'

  return (
    <Link
      to="/nutrition"
      data-testid="today-nutrition"
      className="press mb-4 flex items-center gap-3 rounded-2xl border border-line bg-surface p-3.5 text-left"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-dim text-accent">
        <Flame className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="text-callout font-[620] text-ink">Nutrition</span>
          {tot.calories > 0 && (
            <span className="num inline-flex h-5 items-center rounded-full bg-accent-dim px-2 text-xs font-[650] text-accent">
              {tot.calories}
              {t?.calories ? ` / ${t.calories}` : ''} kcal
            </span>
          )}
        </span>
        <span className="mt-0.5 block truncate text-caption text-muted">{subtitle}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-subtle" />
    </Link>
  )
}
