import { Link } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { ChevronRight, Inbox, Plus, Sparkles } from 'lucide-react'
import { api } from '../../../convex/_generated/api'

export function TodayInbox({ onCapture }: { onCapture?: () => void }) {
  const summary = useQuery(api.inbox.summary, {})
  if (summary === undefined) return null
  const count = summary.waiting > 0 ? `${summary.waiting}${summary.more ? '+' : ''}` : ''

  return (
    <div
      data-testid="today-inbox"
      className="mb-4 flex items-stretch gap-2 rounded-2xl border border-line bg-surface p-3.5"
    >
      <Link to="/inbox" className="press flex min-w-0 flex-1 items-center gap-3 text-left">
        <span
          className={`grid size-10 shrink-0 place-items-center rounded-xl ${
            summary.waiting > 0 ? 'bg-accent-dim text-accent' : 'bg-raised text-muted'
          }`}
        >
          {summary.waiting > 0 ? <Inbox className="size-5" /> : <Sparkles className="size-5 text-accent" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="text-callout font-[620] text-ink">{summary.waiting > 0 ? 'Inbox' : 'Inbox clear'}</span>
            {count && (
              <span
                data-testid="today-inbox-count"
                className="num inline-flex h-5 items-center rounded-full bg-accent-dim px-2 text-xs font-[650] text-accent"
              >
                {count} waiting
              </span>
            )}
            {summary.dueToday > 0 && (
              <span className="num inline-flex h-5 items-center rounded-full bg-raised px-2 text-xs font-[600] text-warning">
                {summary.dueToday} due today
              </span>
            )}
          </span>
          <span className="mt-0.5 block truncate text-caption text-muted">
            {summary.newest.length > 0
              ? summary.newest.map((n) => n.title).join(' · ')
              : summary.kept > 0
                ? `${summary.kept} kept for later`
                : 'Capture a note, task or reminder from anywhere.'}
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-subtle" />
      </Link>
      {onCapture && (
        <button
          type="button"
          onClick={onCapture}
          aria-label="Quick capture"
          data-testid="today-inbox-capture"
          className="press grid size-10 shrink-0 self-center place-items-center rounded-xl bg-raised text-ink hover:bg-pressed"
        >
          <Plus className="size-4" />
        </button>
      )}
    </div>
  )
}
