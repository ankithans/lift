import type { FunctionReturnType } from 'convex/server'
import type { api } from '../../convex/_generated/api'
import { fmtReps } from '#/lib/format'

type Plan = NonNullable<FunctionReturnType<typeof api.programs.day>>

export function WorkoutPreview({ plan }: { plan: Plan }) {
  return (
    <ol className="divide-y divide-line">
      {plan.exercises.slice(0, 3).map((e, i) => {
        const reps = fmtReps(e.repLow, e.repHigh)
        return (
          <li key={e._id} className="flex min-h-11 items-center gap-3">
            <span className="num text-xs font-semibold text-accent">0{i + 1}</span>
            <span className="min-w-0 flex-1 truncate text-callout font-[550] tracking-tight">{e.exercise.name}</span>
            <span className="num shrink-0 text-caption text-muted">
              {e.sets}
              {reps ? ` × ${reps}` : ' sets'}
            </span>
          </li>
        )
      })}
      {plan.exercises.length > 3 && <li className="py-2 text-caption text-muted">+{plan.exercises.length - 3} more</li>}
    </ol>
  )
}
