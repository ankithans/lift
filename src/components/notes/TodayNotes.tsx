import { Link } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { ChevronRight, NotebookPen, Plus, Search } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import { AgentChip } from '#/components/activity/AgentChip'
import { EnergyDots } from './JournalFields'

export function TodayNotes({ date }: { date: string }) {
  const day = useQuery(api.notes.forDay, { date })
  if (day === undefined) return null
  const { journal, notes, lastNight } = day

  if (journal)
    return (
      <Link
        to="/notes/$id"
        params={{ id: journal._id }}
        data-testid="today-journal"
        className="press mb-4 block rounded-2xl border border-line bg-surface p-4"
      >
        <span className="flex items-center gap-2">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-dim text-accent">
            <NotebookPen className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="text-callout font-[620] text-ink">Today's journal</span>
              <AgentChip ids={[journal._id]} />
            </span>
            {journal.energy !== null ? (
              <span className="mt-1 flex items-center gap-2 text-caption text-muted">
                <EnergyDots value={journal.energy} /> Energy {journal.energy} of 5
              </span>
            ) : (
              <span className="mt-0.5 block text-caption text-muted">
                Close the day to add energy, a win and a change.
              </span>
            )}
          </span>
          <ChevronRight className="size-4 shrink-0 text-subtle" />
        </span>
        {(journal.win || journal.change || journal.body) && (
          <span className="mt-3 block space-y-1.5 pl-12 text-sm">
            {journal.win && (
              <span className="block text-ink">
                <span className="font-[620] text-accent">Win · </span>
                {journal.win}
              </span>
            )}
            {journal.change && (
              <span className="block text-ink">
                <span className="font-[620] text-warning">Change · </span>
                {journal.change}
              </span>
            )}
            {journal.body && <span className="line-clamp-2 block whitespace-pre-line text-muted">{journal.body}</span>}
          </span>
        )}
      </Link>
    )

  return (
    <div data-testid="today-notes" className="mb-4 rounded-2xl border border-line bg-surface p-3.5">
      <div className="flex items-center gap-3">
        <Link to="/notes" className="press flex min-w-0 flex-1 items-center gap-3 text-left">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-raised text-muted">
            <NotebookPen className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-callout font-[620] text-ink">Notes</span>
            <span className="mt-0.5 block truncate text-caption text-muted">
              {notes.length > 0
                ? notes.map((n) => n.heading).join(' · ')
                : 'Jot something down; tonight, close the day in a minute.'}
            </span>
          </span>
        </Link>
        <Link
          to="/notes"
          aria-label="Search notes"
          className="press grid size-10 shrink-0 place-items-center rounded-xl bg-raised text-ink hover:bg-pressed"
        >
          <Search className="size-4" />
        </Link>
        <Link
          to="/notes/$id"
          params={{ id: 'new' }}
          search={{ date }}
          aria-label="New note"
          data-testid="today-notes-new"
          className="press grid size-10 shrink-0 place-items-center rounded-xl bg-raised text-ink hover:bg-pressed"
        >
          <Plus className="size-4" />
        </Link>
      </div>
      {lastNight?.change && (
        <p data-testid="today-last-night" className="mt-3 rounded-xl bg-raised px-3 py-2 text-sm text-ink">
          <span className="font-[620] text-warning">From last night · </span>
          {lastNight.change}
        </p>
      )}
    </div>
  )
}
