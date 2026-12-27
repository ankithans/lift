import { Sparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { useUtcDay } from '#/lib/utcDay'
import { useKeptQuery } from '#/lib/kept'
import { byAgent, marksArgs } from './marks'

export function useAgentMarks() {
  const ask = marksArgs(useUtcDay())
  const earlier = useKeptQuery(api.activity.marks, ask.earlier)
  const today = useKeptQuery(api.activity.marks, ask.today)
  const now = useMemo(() => byAgent(earlier, today), [earlier, today])
  const [kept, keep] = useState(now)
  if (now && now !== kept) keep(now)
  return now ?? kept
}

export function AgentChip({
  ids,
  className = '',
  compact = false,
}: {
  ids: (string | null | undefined)[]
  className?: string
  compact?: boolean
}) {
  const marks = useAgentMarks()
  const by = ids.map((id) => (id ? marks?.get(id) : undefined)).find((x) => x !== undefined)
  if (!by) return null
  if (compact)
    return (
      <span data-testid="agent-chip" title={`by ${by}`} className={`shrink-0 text-accent ${className}`}>
        <Sparkles aria-label={`by ${by}`} className="size-3" strokeWidth={2.2} />
      </span>
    )
  return (
    <span
      data-testid="agent-chip"
      title={`${by} created or changed this. See Settings → What your AI did.`}
      className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-accent-dim px-2 align-middle text-accent t-meta ${className}`}
    >
      <Sparkles aria-hidden className="size-3" strokeWidth={2} />
      by {by}
    </span>
  )
}
