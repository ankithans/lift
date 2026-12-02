import { Link, createFileRoute } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { NotebookPen, Plus, Search, SearchX, X } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { api } from '../../../../convex/_generated/api'
import { AgentChip } from '#/components/activity/AgentChip'
import { Empty } from '#/components/Empty'
import { PageHeader } from '#/components/PageHeader'
import { ListSkeleton } from '#/components/Skeletons'
import { EnergyDots } from '#/components/notes/JournalFields'
import { areaColor } from '#/components/plan/colors'
import { BRAND } from '#/lib/brand'
import { fmtDate, fmtRelativeDay } from '#/lib/format'
import { fromDateKey } from '#/lib/time'
import { useNow } from '#/lib/useNow'

type Kind = 'all' | 'note' | 'journal'
type Row = FunctionReturnType<typeof api.notes.list>[number] & { snippet?: string }

export const Route = createFileRoute('/_app/notes/')({
  head: () => ({ meta: [{ title: `Notes · ${BRAND}` }] }),
  component: NotesPage,
})

function NotesPage() {
  const now = useNow(60_000)
  const [kind, setKind] = useState<Kind>('all')
  const [query, setQuery] = useState('')
  const deferred = useDeferredValue(query)
  const searching = deferred.trim().length > 0
  const filter = kind === 'all' ? {} : { kind }
  const listed = useQuery(api.notes.list, searching ? 'skip' : { ...filter, limit: 100 })
  const found = useQuery(api.notes.search, searching ? { ...filter, query: deferred, limit: 50 } : 'skip')
  const rows: Row[] | undefined = searching ? found : listed

  return (
    <main className="page">
      <PageHeader
        title="Notes"
        compactTitle="Notes"
        subtitle="Your notes and the nightly journal. Sealed at rest; search finds any word."
        action={
          <Link to="/notes/$id" params={{ id: 'new' }} className="btn btn-primary btn-sm" data-testid="notes-new">
            <Plus className="size-4" /> New note
          </Link>
        }
      />

      <label className="relative mb-3 block">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-subtle" />
        <input
          type="search"
          data-testid="notes-search"
          className="field pl-10"
          placeholder="Search notes and journal"
          aria-label="Search notes"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setQuery('')}
            className="absolute right-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full text-muted hover:text-ink"
          >
            <X className="size-4" />
          </button>
        )}
      </label>

      <div role="tablist" aria-label="Kinds" className="mb-5 flex w-fit rounded-full bg-surface p-1">
        {(
          [
            ['all', 'All'],
            ['note', 'Notes'],
            ['journal', 'Journal'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={kind === id}
            data-testid={`notes-tab-${id}`}
            onClick={() => setKind(id)}
            className={`press flex h-9 items-center rounded-full px-4 text-sm font-[580] ${
              kind === id ? 'bg-raised text-ink' : 'text-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {rows === undefined ? (
        <ListSkeleton rows={5} />
      ) : rows.length === 0 ? (
        searching ? (
          <Empty
            icon={SearchX}
            title={`No note has “${deferred.trim()}”`}
            body="Search matches whole words, and the last word as you type it. Try another word."
          />
        ) : (
          <Empty
            icon={NotebookPen}
            title={kind === 'journal' ? 'No journal yet' : 'Your notes live here'}
            body={
              kind === 'journal'
                ? 'Close the day tonight from Today: energy, one win, one thing to change. It takes a minute.'
                : 'Write things down in markdown, link them to a day or an area, and find them again by any word.'
            }
            action={
              <Link to="/notes/$id" params={{ id: 'new' }} className="btn btn-primary">
                <Plus className="size-4" /> Write a note
              </Link>
            }
          />
        )
      ) : (
        <ul className="space-y-2.5" data-testid="notes-list">
          {rows.map((n) => (
            <li key={n._id}>
              <Link
                to="/notes/$id"
                params={{ id: n._id }}
                data-testid="note-row"
                className="press block rounded-2xl border border-line bg-surface p-4 hover:border-line-strong"
              >
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-callout font-[620] text-ink">{n.heading}</span>
                  <AgentChip ids={[n._id]} />
                  <span className="num shrink-0 text-xs text-subtle">{fmtRelativeDay(n.updatedAt, now)}</span>
                </span>
                {(n.snippet ?? n.preview) && (
                  <span className="mt-1 line-clamp-2 block text-sm text-muted">{n.snippet ?? n.preview}</span>
                )}
                <span className="mt-2 flex flex-wrap items-center gap-2 text-xs text-subtle">
                  {n.kind === 'journal' && <span className="font-[600] text-accent">Journal</span>}
                  {n.energy !== null && <EnergyDots value={n.energy} />}
                  {n.date && n.kind !== 'journal' && <span>{fmtDate(fromDateKey(n.date))}</span>}
                  {n.area && (
                    <span className="inline-flex items-center gap-1">
                      <span className="size-2 rounded-full" style={{ background: areaColor(n.area.colorId) }} />
                      {n.area.name}
                    </span>
                  )}
                  {n.words > 0 && (
                    <span className="num">
                      {n.words} {n.words === 1 ? 'word' : 'words'}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
