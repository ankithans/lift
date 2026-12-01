import { useQuery } from 'convex/react'
import { Sparkles } from 'lucide-react'
import { useMemo } from 'react'
import { api } from '../../../convex/_generated/api'

export function useAgentMarks() {
  const marks = useQuery(api.activity.marks, {})
  return useMemo(() => new Map((marks ?? []).map((m) => [m.id, m.by])), [marks])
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
  const by = ids.map((id) => (id ? marks.get(id) : undefined)).find((x) => x !== undefined)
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
