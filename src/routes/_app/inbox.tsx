import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ConvexError } from 'convex/values'
import {
  Archive,
  Bookmark,
  CalendarClock,
  Check,
  CheckSquare,
  Clock,
  ExternalLink,
  Inbox as InboxIcon,
  Link2,
  NotebookPen,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { Empty } from '#/components/Empty'
import { PageHeader } from '#/components/PageHeader'
import { Sheet } from '#/components/Sheet'
import { ListSkeleton } from '#/components/Skeletons'
import { AgentChip } from '#/components/activity/AgentChip'
import { CaptureSheet, type CaptureInitial } from '#/components/inbox/CaptureSheet'
import { areaColor, clock as fmtClock } from '#/components/plan/colors'
import { shiftDate } from '#/components/plan/parts'
import { BRAND } from '#/lib/brand'
import { fmtDate, fmtRelativeDay } from '#/lib/format'
import { tap } from '#/lib/haptics'
import { dateKey } from '#/lib/time'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'

type View = 'inbox' | 'kept' | 'done'
type InboxItem = FunctionReturnType<typeof api.inbox.list>[number]

type InboxSearch = {
  capture?: string
  source?: string
  title?: string
  text?: string
  url?: string
}

export const Route = createFileRoute('/_app/inbox')({
  validateSearch: (s: Record<string, unknown>): InboxSearch => ({
    capture: typeof s.capture === 'string' ? s.capture : undefined,
    source: typeof s.source === 'string' ? s.source : undefined,
    title: typeof s.title === 'string' ? s.title : undefined,
    text: typeof s.text === 'string' ? s.text : undefined,
    url: typeof s.url === 'string' ? s.url : undefined,
  }),
  head: () => ({ meta: [{ title: `Inbox · ${BRAND}` }] }),
  component: InboxPage,
})

function errorMessage(e: unknown) {
  if (e instanceof ConvexError && typeof e.data === 'string') return e.data
  if (e instanceof Error && e.message.includes('ConvexError: '))
    return e.message.split('ConvexError: ')[1]?.split('\n')[0] ?? 'Something went wrong.'
  return 'Something went wrong. Try again.'
}

const KIND_META = {
  note: { label: 'Note', icon: NotebookPen },
  task: { label: 'Task', icon: CheckSquare },
  reminder: { label: 'Reminder', icon: Clock },
  link: { label: 'Link', icon: Link2 },
} as const

function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, '')
  } catch {
    return raw
  }
}

function searchInitial(search: InboxSearch): CaptureInitial | null {
  const shared = search.source === 'share' || Boolean(search.text || search.title || search.url)
  if (!shared && search.capture !== '1') return null
  const parts = [search.title, search.text].filter((x): x is string => Boolean(x && x.trim()))
  const url = search.url?.trim()
  return {
    text: parts.join('\n') || url || '',
    url: url || undefined,
    source: shared ? 'share' : 'app',
  }
}

function InboxPage() {
  const search = Route.useSearch()
  const navigate = useNavigate()
  const now = useNow(60_000)
  const today = dateKey(now)
  const [view, setView] = useState<View>('inbox')
  const [manualCapture, setManualCapture] = useState(false)
  const [scheduling, setScheduling] = useState<InboxItem | null>(null)

  const fromSearch = searchInitial(search)
  const captureOpen = manualCapture || fromSearch !== null
  const captureInitial = fromSearch ?? undefined

  const items = useQuery(api.inbox.list, { view })
  const summary = useQuery(api.inbox.summary, {})
  const triage = useMutation(api.inbox.triage)
  const unschedule = useMutation(api.inbox.unschedule)
  const toNote = useMutation(api.notes.fromInboxItem)

  const makeNote = async (item: InboxItem) => {
    try {
      const { id } = await toNote({ itemId: item._id })
      tap('success')
      toast(`Made a note · ${item.title}`)
      void navigate({ to: '/notes/$id', params: { id } })
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
    }
  }

  const closeCapture = () => {
    setManualCapture(false)
    if (fromSearch) void navigate({ to: '/inbox', search: {}, replace: true })
  }

  const move = async (item: InboxItem, to: 'inbox' | 'kept' | 'done' | 'dismissed') => {
    try {
      const res = await triage({ id: item._id, to })
      tap('success')
      const verb =
        to === 'done'
          ? 'Marked done'
          : to === 'kept'
            ? 'Kept for later'
            : to === 'dismissed'
              ? 'Dismissed'
              : 'Moved back to Inbox'
      const revertTo = res.was === 'scheduled' ? 'kept' : res.was
      toast(`${verb} · ${item.title}`, {
        action: {
          label: 'Undo',
          run: () => void triage({ id: item._id, to: revertTo }),
        },
        ms: 7000,
      })
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
    }
  }

  const removeSchedule = async (item: InboxItem) => {
    try {
      await unschedule({ id: item._id })
      tap('light')
      toast(`Unscheduled · ${item.title}`)
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
    }
  }

  return (
    <main className="page">
      <PageHeader
        title="Inbox"
        compactTitle="Inbox"
        subtitle="Notes, tasks, reminders and links waiting for a decision. Swipe right for done, left to dismiss."
        action={
          <button
            type="button"
            data-testid="inbox-add"
            onClick={() => setManualCapture(true)}
            className="btn btn-primary btn-sm"
          >
            <Plus className="size-4" /> Capture
          </button>
        }
      />

      <div role="tablist" aria-label="Inbox views" className="mb-5 flex w-fit rounded-full bg-surface p-1">
        {(
          [
            ['inbox', 'Inbox', summary?.waiting ?? 0],
            ['kept', 'Kept', summary?.kept ?? 0],
            ['done', 'Done', 0],
          ] as const
        ).map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={view === id}
            data-testid={`inbox-tab-${id}`}
            onClick={() => setView(id)}
            className={`press flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-[580] ${
              view === id ? 'bg-raised text-ink' : 'text-muted hover:text-ink'
            }`}
          >
            {label}
            {count > 0 && (
              <span className="num rounded-full bg-accent-dim px-1.5 py-0.5 text-xs font-[650] text-accent">
                {count}
              </span>
            )}
          </button>
        ))}
      </div>

      {items === undefined ? (
        <ListSkeleton rows={5} />
      ) : items.length === 0 ? (
        view === 'inbox' ? (
          <section
            data-testid="inbox-zero"
            className="animate-fade flex flex-col items-center rounded-[28px] border border-line bg-surface px-6 py-12 text-center"
          >
            <span className="grid size-16 place-items-center rounded-full bg-accent-dim text-accent">
              <Sparkles className="size-8" strokeWidth={1.75} />
            </span>
            <h2 className="mt-5 text-2xl font-[700] tracking-[-0.025em] text-ink">Inbox zero.</h2>
            <p className="mt-2 max-w-[320px] text-callout text-muted">
              Everything is triaged — enjoy the clear head. Capture anything the moment it crosses your mind.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                data-testid="inbox-zero-capture"
                onClick={() => setManualCapture(true)}
                className="btn btn-primary"
              >
                <Plus className="size-4" /> Capture something
              </button>
              {(summary?.kept ?? 0) > 0 && (
                <button type="button" onClick={() => setView('kept')} className="btn btn-secondary">
                  View {summary?.kept} kept
                </button>
              )}
            </div>
          </section>
        ) : (
          <Empty
            icon={view === 'kept' ? Bookmark : InboxIcon}
            title={view === 'kept' ? 'Nothing kept for later' : 'Nothing cleared yet'}
            body={
              view === 'kept'
                ? 'Items you keep or schedule into your day show up here.'
                : 'Items you mark done or dismiss land here so you can always bring them back.'
            }
          />
        )
      ) : (
        <ul className="space-y-3" data-testid="inbox-list">
          {items.map((item) => (
            <InboxCard
              key={item._id}
              item={item}
              view={view}
              now={now}
              onDone={() => void move(item, 'done')}
              onKeep={() => void move(item, 'kept')}
              onDismiss={() => void move(item, 'dismissed')}
              onRestore={() => void move(item, 'inbox')}
              onSchedule={() => setScheduling(item)}
              onUnschedule={() => void removeSchedule(item)}
              onNote={() => void makeNote(item)}
            />
          ))}
        </ul>
      )}

      <CaptureSheet open={captureOpen} onClose={closeCapture} initial={captureInitial} />

      <ScheduleSheet
        key={scheduling?._id ?? 'closed'}
        item={scheduling}
        today={today}
        onClose={() => setScheduling(null)}
        onScheduled={(item, info) => {
          toast(`Scheduled · ${fmtClock(info.start)}–${fmtClock(info.end)}`, {
            action: { label: 'Undo', run: () => void unschedule({ id: item._id }) },
            ms: 7000,
          })
        }}
      />
    </main>
  )
}

function InboxCard({
  item,
  view,
  now,
  onDone,
  onKeep,
  onDismiss,
  onRestore,
  onSchedule,
  onUnschedule,
  onNote,
}: {
  item: InboxItem
  view: View
  now: number
  onDone: () => void
  onKeep: () => void
  onDismiss: () => void
  onRestore: () => void
  onSchedule: () => void
  onUnschedule: () => void
  onNote: () => void
}) {
  const [dx, setDx] = useState(0)
  const start = useRef<{ x: number; y: number } | null>(null)
  const swiping = useRef(false)
  const meta = KIND_META[item.kind]
  const KindIcon = meta.icon
  const canSwipe = view !== 'done'

  const onPointerDown = (e: React.PointerEvent) => {
    if (!canSwipe || (e.target as HTMLElement).closest('button, a')) return
    start.current = { x: e.clientX, y: e.clientY }
    swiping.current = false
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!start.current) return
    const mx = e.clientX - start.current.x
    const my = e.clientY - start.current.y
    if (!swiping.current) {
      if (Math.abs(mx) > 12 && Math.abs(mx) > Math.abs(my) * 1.4) swiping.current = true
      else if (Math.abs(my) > 12) start.current = null
      return
    }
    setDx(Math.max(-120, Math.min(120, mx)))
  }
  const onPointerEnd = () => {
    if (swiping.current) {
      if (dx >= 72) onDone()
      else if (dx <= -72) onDismiss()
    }
    start.current = null
    swiping.current = false
    setDx(0)
  }

  return (
    <li className="relative overflow-hidden rounded-2xl" data-testid="inbox-item">
      {canSwipe && (
        <div aria-hidden className="absolute inset-0 flex items-center justify-between px-5">
          <span className={`flex items-center gap-1.5 text-sm font-[650] ${dx > 20 ? 'text-accent' : 'text-subtle'}`}>
            <Check className="size-4" /> Done
          </span>
          <span className={`flex items-center gap-1.5 text-sm font-[650] ${dx < -20 ? 'text-danger' : 'text-subtle'}`}>
            Dismiss <X className="size-4" />
          </span>
        </div>
      )}

      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        style={{
          transform: dx ? `translateX(${dx}px)` : undefined,
          transition: dx ? undefined : 'transform 180ms cubic-bezier(.2,.8,.2,1)',
        }}
        className="relative rounded-2xl border border-line bg-surface p-4"
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl bg-raised text-muted">
            <KindIcon className="size-4" strokeWidth={1.8} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-callout font-[600] leading-snug text-ink">{item.title}</p>
              <AgentChip ids={[item._id]} />
            </div>
            {item.summary && <p className="mt-1 line-clamp-2 whitespace-pre-line text-sm text-muted">{item.summary}</p>}
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-subtle">
              <span>{meta.label}</span>
              <span>·</span>
              <span className="num">{fmtRelativeDay(item.occurredAt, now)}</span>
              {item.dueAt !== null && (
                <>
                  <span>·</span>
                  <span className="num font-[560] text-warning">
                    Due {fmtRelativeDay(item.dueAt, now)}{' '}
                    {fmtDate(item.dueAt, { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' })}
                  </span>
                </>
              )}
              {item.url && (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  <ExternalLink className="size-3" /> {hostOf(item.url)}
                </a>
              )}
              {item.block && (
                <Link
                  to="/plan"
                  search={{ date: item.block.date }}
                  className="inline-flex items-center gap-1 rounded-full bg-accent-dim px-2 py-0.5 font-[600] text-accent"
                >
                  <CalendarClock className="size-3" /> Scheduled · {item.block.date}
                </Link>
              )}
              {item.status === 'dismissed' && <span className="text-subtle">· Dismissed</span>}
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5 pl-11">
          {view !== 'done' ? (
            <>
              <button
                type="button"
                data-testid="inbox-action-done"
                onClick={onDone}
                className="press inline-flex h-8 items-center gap-1.5 rounded-full bg-accent-dim px-3 text-caption font-[620] text-accent"
              >
                <Check className="size-3.5" /> Done
              </button>
              <button
                type="button"
                data-testid="inbox-action-schedule"
                onClick={onSchedule}
                className="press inline-flex h-8 items-center gap-1.5 rounded-full bg-raised px-3 text-caption font-[580] text-ink hover:bg-pressed"
              >
                <CalendarClock className="size-3.5 text-muted" />
                {item.block ? 'Reschedule' : 'Schedule'}
              </button>
              {view === 'inbox' && (
                <button
                  type="button"
                  data-testid="inbox-action-keep"
                  onClick={onKeep}
                  className="press inline-flex h-8 items-center gap-1.5 rounded-full bg-raised px-3 text-caption font-[580] text-ink hover:bg-pressed"
                >
                  <Bookmark className="size-3.5 text-muted" /> Keep
                </button>
              )}
              <button
                type="button"
                data-testid="inbox-action-note"
                onClick={onNote}
                className="press inline-flex h-8 items-center gap-1.5 rounded-full bg-raised px-3 text-caption font-[580] text-ink hover:bg-pressed"
              >
                <NotebookPen className="size-3.5 text-muted" /> Make a note
              </button>
              {item.block && (
                <button
                  type="button"
                  data-testid="inbox-action-unschedule"
                  onClick={onUnschedule}
                  className="press inline-flex h-8 items-center gap-1.5 rounded-full bg-raised px-3 text-caption font-[580] text-muted hover:text-ink"
                >
                  <RotateCcw className="size-3.5" /> Unschedule
                </button>
              )}
              <button
                type="button"
                data-testid="inbox-action-dismiss"
                onClick={onDismiss}
                className="press ml-auto inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-caption font-[560] text-muted hover:bg-raised hover:text-danger"
              >
                <Archive className="size-3.5" /> Dismiss
              </button>
            </>
          ) : (
            <button
              type="button"
              data-testid="inbox-action-restore"
              onClick={onRestore}
              className="press inline-flex h-8 items-center gap-1.5 rounded-full bg-raised px-3 text-caption font-[580] text-ink hover:bg-pressed"
            >
              <RotateCcw className="size-3.5" /> Move back to Inbox
            </button>
          )}
        </div>
      </div>
    </li>
  )
}

function ScheduleSheet({
  item,
  today,
  onClose,
  onScheduled,
}: {
  item: InboxItem | null
  today: string
  onClose: () => void
  onScheduled: (item: InboxItem, info: { date: string; key: string; start: number; end: number }) => void
}) {
  const rhythm = useQuery(api.planner.rhythm)
  const schedule = useMutation(api.inbox.schedule)
  const areas = rhythm?.areas ?? []
  const [date, setDate] = useState(item?.block?.date ?? today)
  const [minutes, setMinutes] = useState(30)
  const [chosenAreaId, setChosenAreaId] = useState<Id<'areas'> | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const defaultArea = areas.find((a) => /personal/i.test(a.name)) ?? areas[0]
  const areaId = chosenAreaId ?? defaultArea?._id

  const days = [
    { date: today, label: 'Today' },
    { date: shiftDate(today, 1), label: 'Tomorrow' },
    { date: shiftDate(today, 2), label: shiftDate(today, 2).slice(5) },
  ]

  const confirm = async () => {
    if (!item) return
    setBusy(true)
    setError('')
    try {
      const info = await schedule({
        id: item._id,
        date,
        minutes,
        ...(areaId ? { areaId } : {}),
      })
      tap('success')
      onClose()
      onScheduled(item, info)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={Boolean(item)}
      onClose={onClose}
      title="Schedule into your day"
      footer={
        areas.length > 0 ? (
          <button
            type="button"
            data-testid="schedule-confirm"
            disabled={busy}
            onClick={() => void confirm()}
            className="btn btn-primary w-full"
          >
            <CalendarClock className="size-4" />
            {busy ? 'Scheduling…' : 'Schedule block'}
          </button>
        ) : (
          <Link to="/plan" onClick={onClose} className="btn btn-primary w-full">
            Set up your week first
          </Link>
        )
      }
    >
      {item && (
        <div className="space-y-5">
          <div className="rounded-2xl bg-raised px-4 py-3">
            <p className="text-callout font-[600] text-ink">{item.title}</p>
            {item.summary && <p className="mt-1 line-clamp-2 text-caption text-muted">{item.summary}</p>}
          </div>

          {areas.length === 0 ? (
            <p className="text-sm leading-6 text-muted">
              Set up your usual week in Plan first so scheduled inbox items have an area and time slot to land in.
            </p>
          ) : (
            <>
              <div>
                <p className="mb-2 text-xs font-[650] uppercase tracking-[0.08em] text-subtle">Day</p>
                <div className="grid grid-cols-3 gap-2">
                  {days.map((d) => (
                    <button
                      key={d.date}
                      type="button"
                      data-testid={`schedule-day-${d.label.toLowerCase()}`}
                      onClick={() => setDate(d.date)}
                      className={`press h-10 rounded-xl text-sm font-[600] ${
                        date === d.date ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-2 text-xs font-[650] uppercase tracking-[0.08em] text-subtle">Length</p>
                <div className="grid grid-cols-4 gap-2">
                  {[15, 30, 45, 60].map((m) => (
                    <button
                      key={m}
                      type="button"
                      data-testid={`schedule-min-${m}`}
                      onClick={() => setMinutes(m)}
                      className={`press num h-10 rounded-xl text-sm font-[600] ${
                        minutes === m ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'
                      }`}
                    >
                      {m}m
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-2 text-xs font-[650] uppercase tracking-[0.08em] text-subtle">Area</p>
                <div className="flex flex-wrap gap-2">
                  {areas.map((a) => {
                    const color = areaColor(a.colorId)
                    const on = areaId === a._id
                    return (
                      <button
                        key={a._id}
                        type="button"
                        onClick={() => setChosenAreaId(a._id)}
                        className={`press inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-caption font-[580] ${
                          on ? 'bg-raised text-ink ring-1 ring-accent' : 'bg-surface text-muted'
                        }`}
                      >
                        <span className="size-2.5 rounded-full" style={{ backgroundColor: color }} />
                        {a.name}
                      </button>
                    )
                  })}
                </div>
              </div>

              <p className="text-caption text-subtle">
                Picks the first free slot automatically and links the block back to this item.
              </p>
            </>
          )}

          {error && (
            <p role="alert" className="text-caption text-danger">
              {error}
            </p>
          )}
        </div>
      )}
    </Sheet>
  )
}
