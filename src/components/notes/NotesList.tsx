import { Link, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import {
  ArrowLeft,
  Ellipsis,
  LayoutGrid,
  ListChecks,
  NotebookPen,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Rows3,
  Search,
  SearchX,
  Trash2,
  X,
} from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { AgentChip } from '#/components/activity/AgentChip'
import { Empty } from '#/components/Empty'
import { ListSkeleton } from '#/components/Skeletons'
import { areaColor } from '#/components/plan/colors'
import { useModKey } from '#/lib/hooks/autosave'
import { useHotkey } from '#/lib/hooks/keyboard'
import { useNotesList } from '#/lib/hooks/notesList'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'
import { EnergyDots } from './JournalFields'
import { Menu, type MenuItem } from './Menu'
import { fmtRowTime, grouped, marked } from './when'

type Tab = 'note' | 'journal'
type Row = FunctionReturnType<typeof api.notes.list>[number] & { snippet?: string }

const LAYOUT = 'lift.notes.layout'
const savedLayout = () => {
  try {
    return localStorage.getItem(LAYOUT) === 'grid' ? 'grid' : 'list'
  } catch {
    return 'list'
  }
}

function Marked({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <>{text}</>
  return (
    <>
      {marked(text, query).map((p, i) =>
        p.hit ? (
          <mark key={i} className="note-mark">
            {p.text}
          </mark>
        ) : (
          p.text
        ),
      )}
    </>
  )
}

export function NotesList({ selected, hidden }: { selected: string | null; hidden: boolean }) {
  const navigate = useNavigate()
  const now = useNow(60_000)
  const [tab, setTab] = useState<Tab>('note')
  const [trash, setTrash] = useState(false)
  const [layout, setLayout] = useState<'list' | 'grid'>(savedLayout)
  const [query, setQuery] = useState('')
  const deferred = useDeferredValue(query)
  const searching = deferred.trim().length > 0
  const listed = useNotesList(tab, !searching && !trash)
  const deleted = useQuery(api.notes.list, trash && !searching ? { deleted: true, limit: 100 } : 'skip')
  const found = useQuery(api.notes.search, searching ? { kind: tab, query: deferred, limit: 50 } : 'skip')
  const rows: Row[] | undefined = searching ? found : trash ? deleted : listed
  const pin = useMutation(api.notes.pin)
  const remove = useMutation(api.notes.remove)
  const restore = useMutation(api.notes.restore)
  const fresh = () => void navigate({ to: '/notes/$id', params: { id: 'new' } })
  useModKey('n', fresh)
  useHotkey('n', true, fresh)

  const menuFor = (n: Row): MenuItem[] =>
    n.deletedAt
      ? [
          { label: 'Restore', icon: RotateCcw, run: () => void restore({ id: n._id }).then(() => toast('Restored')) },
          { label: 'Delete forever', icon: Trash2, danger: true, run: () => void remove({ id: n._id, forever: true }) },
        ]
      : [
          ...(n.kind === 'note'
            ? [
                {
                  label: n.pinned ? 'Unpin' : 'Pin to top',
                  icon: n.pinned ? PinOff : Pin,
                  run: () => void pin({ id: n._id, pinned: !n.pinned }),
                  testid: 'row-pin',
                },
              ]
            : []),
          {
            label: 'Delete',
            icon: Trash2,
            danger: true,
            testid: 'row-delete',
            run: () => {
              void remove({ id: n._id }).then(() =>
                toast('Moved to Recently deleted', {
                  action: { label: 'Undo', run: () => void restore({ id: n._id }) },
                }),
              )
              if (selected === n._id) void navigate({ to: '/notes' })
            },
          },
        ]

  const groups = rows
    ? searching || trash
      ? [{ name: searching ? `${rows.length} found` : 'Recently deleted', rows }]
      : grouped(rows, now)
    : []
  const grid = layout === 'grid' && !searching

  return (
    <aside
      data-testid="notes-pane"
      className={`relative min-h-dvh w-full shrink-0 flex-col border-line bg-black lg:flex lg:h-dvh lg:min-h-0 lg:w-80 lg:border-r ${
        hidden ? 'hidden' : 'flex'
      }`}
    >
      <div className="sticky top-0 z-10 bg-black px-4 pb-2 pt-[calc(var(--safe-top)+14px)] lg:static">
        <div className="flex h-10 items-center gap-1">
          {trash ? (
            <button type="button" className="icon-btn -ml-2" aria-label="Back to notes" onClick={() => setTrash(false)}>
              <ArrowLeft className="size-5" />
            </button>
          ) : (
            <Link to="/" aria-label="Today" className="icon-btn -ml-2 lg:hidden">
              <ArrowLeft className="size-5" />
            </Link>
          )}
          <h1 className="flex-1 text-2xl font-[720] tracking-[-0.03em]">{trash ? 'Recently deleted' : 'Notes'}</h1>
          {!trash && (
            <>
              <button
                type="button"
                className="icon-btn"
                aria-label={layout === 'grid' ? 'Show as a list' : 'Show as a grid'}
                data-testid="notes-layout"
                onClick={() => {
                  const next = layout === 'grid' ? 'list' : 'grid'
                  setLayout(next)
                  try {
                    localStorage.setItem(LAYOUT, next)
                  } catch (e) {
                    console.warn('The list layout was not remembered', e)
                  }
                }}
              >
                {layout === 'grid' ? <Rows3 className="size-5" /> : <LayoutGrid className="size-5" />}
              </button>
              <Menu
                label="More"
                testid="notes-more"
                items={[{ label: 'Recently deleted', icon: Trash2, run: () => setTrash(true), testid: 'notes-trash' }]}
              >
                <Ellipsis className="size-5" />
              </Menu>
            </>
          )}
        </div>

        {!trash && (
          <>
            <div role="tablist" aria-label="Kinds" className="mt-3 flex rounded-full bg-surface p-1">
              {(
                [
                  ['note', 'Notes'],
                  ['journal', 'Journal'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  data-testid={`notes-tab-${key}`}
                  onClick={() => setTab(key)}
                  className={`press h-8 flex-1 rounded-full text-sm font-[600] ${
                    tab === key ? 'bg-raised text-ink' : 'text-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="notes-search">
              <Search className="size-4 shrink-0 text-subtle" />
              <input
                type="search"
                data-testid="notes-search"
                aria-label="Search notes"
                placeholder={tab === 'journal' ? 'Search journal' : 'Search notes'}
                className="h-full min-w-0 flex-1 bg-transparent text-callout text-ink outline-none placeholder:text-subtle"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  className="text-muted hover:text-ink"
                  onClick={() => setQuery('')}
                >
                  <X className="size-4" />
                </button>
              )}
            </label>
          </>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-52 lg:pb-24" data-testid="notes-list">
        {rows === undefined ? (
          <div className="px-2 pt-2">
            <ListSkeleton rows={5} />
          </div>
        ) : rows.length === 0 ? (
          searching ? (
            <Empty
              icon={SearchX}
              title={`No ${tab === 'journal' ? 'entry' : 'note'} has “${deferred.trim()}”`}
              body="Search matches whole words, and the last word as you type it."
            />
          ) : trash ? (
            <Empty icon={Trash2} title="Nothing here" body="Deleted notes wait here for 30 days, then go for good." />
          ) : (
            <Empty
              icon={NotebookPen}
              title={tab === 'journal' ? 'No journal yet' : 'A blank page'}
              body={
                tab === 'journal'
                  ? 'Close the day tonight from Today: energy, one win, one thing to change. It takes a minute.'
                  : 'Write anything down. It saves as you type, and search finds any word.'
              }
            />
          )
        ) : (
          groups.map((g) => (
            <section key={g.name} aria-label={g.name}>
              <h2 className="px-3 pb-1.5 pt-4 text-xs font-[650] uppercase tracking-[0.08em] text-subtle">{g.name}</h2>
              <ul className={grid ? 'grid grid-cols-2 gap-2 px-2' : ''}>
                {g.rows.map((n) => (
                  <li key={n._id} className={`group relative ${grid ? '' : 'note-row'}`}>
                    <Link
                      to="/notes/$id"
                      params={{ id: n._id }}
                      data-testid="note-row"
                      aria-current={selected === n._id ? 'page' : undefined}
                      className={
                        grid
                          ? `flex h-44 flex-col rounded-2xl border p-3.5 ${
                              selected === n._id
                                ? 'border-line-strong bg-raised'
                                : 'border-line bg-surface hover:border-line-strong'
                            }`
                          : `flex gap-3 rounded-xl py-3 pl-3 pr-11 lg:pr-3 ${selected === n._id ? 'bg-raised' : 'hover:bg-surface'}`
                      }
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex items-baseline gap-2">
                          <span
                            className="min-w-0 flex-1 truncate text-callout font-[660] text-ink"
                            data-testid="note-row-title"
                          >
                            <Marked text={n.heading} query={deferred} />
                          </span>
                          {!grid && (
                            <span className="num shrink-0 text-xs text-subtle group-hover:invisible">
                              {fmtRowTime(n.deletedAt ?? n.updatedAt, now)}
                            </span>
                          )}
                        </span>
                        {(n.snippet ?? n.preview) && (
                          <span
                            className={`mt-0.5 text-sm leading-5 text-muted ${grid ? 'line-clamp-4' : 'line-clamp-2'}`}
                            data-testid="note-row-snippet"
                          >
                            <Marked text={n.snippet ?? n.preview} query={deferred} />
                          </span>
                        )}
                        <span
                          className={`flex items-center gap-2.5 text-xs text-subtle ${grid ? 'mt-auto pt-2' : 'mt-1.5'}`}
                        >
                          {grid && <span className="num">{fmtRowTime(n.updatedAt, now)}</span>}
                          {n.pinned && <Pin className="size-3 text-accent" aria-label="Pinned" />}
                          {n.tasksTotal > 0 && (
                            <span className="num inline-flex items-center gap-1" data-testid="note-row-tasks">
                              <ListChecks className="size-3.5" />
                              {n.tasksDone}/{n.tasksTotal}
                            </span>
                          )}
                          {n.energy !== null && <EnergyDots value={n.energy} />}
                          {n.area && (
                            <span className="inline-flex min-w-0 items-center gap-1">
                              <span
                                className="size-1.5 shrink-0 rounded-full"
                                style={{ background: areaColor(n.area.colorId) }}
                              />
                              <span className="truncate">{n.area.name}</span>
                            </span>
                          )}
                          <AgentChip ids={[n._id]} compact />
                        </span>
                      </span>
                      {n.image && !grid && (
                        <img
                          src={n.image}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="size-14 shrink-0 self-center rounded-lg bg-surface object-cover"
                        />
                      )}
                    </Link>
                    <span className="absolute right-1.5 top-1.5 opacity-100 lg:opacity-0 lg:focus-within:opacity-100 lg:group-hover:opacity-100">
                      <Menu
                        label={`Options for ${n.heading}`}
                        items={menuFor(n)}
                        testid="note-row-menu"
                        className="grid size-8 place-items-center rounded-full text-muted hover:text-ink lg:bg-black/70"
                      >
                        <Ellipsis className="size-4" />
                      </Menu>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>

      {!trash && (
        <Link
          to="/notes/$id"
          params={{ id: 'new' }}
          data-testid="notes-new"
          aria-keyshortcuts="N"
          className="notes-new press"
        >
          <Plus className="size-4" strokeWidth={2.4} /> New note
        </Link>
      )}
    </aside>
  )
}
