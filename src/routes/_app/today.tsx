import { createFileRoute } from '@tanstack/react-router'
import { ChevronDown, Plus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { PageHeader } from '#/components/PageHeader'
import { ListSkeleton } from '#/components/Skeletons'
import { fmtDate } from '#/lib/format'
import {
  asTaskId,
  isPending,
  NowCard,
  TaskRow,
  taskHandlers,
  useReorder,
  useTaskBoard,
  useTaskMutations,
  useToday,
  type Task,
  type TaskVariant,
  type When,
} from '#/components/TaskRow'
import { useNow } from '#/lib/useNow'

export const Route = createFileRoute('/_app/today')({
  head: () => ({ meta: [{ title: 'Today · Lift' }] }),
  component: Today,
})

function Today() {
  const today = useToday()
  const board = useTaskBoard(today)
  const m = useTaskMutations()
  const handlers = taskHandlers(today, m)
  const now = useNow(60_000)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [doneOpen, setDoneOpen] = useState(false)
  const [laterOpen, setLaterOpen] = useState(false)
  const addRef = useRef<HTMLInputElement>(null)

  // "n" or "/" jumps to the add field (desktop).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || target.closest('input, textarea, [contenteditable="true"]')) return
      if (e.key === 'n' || e.key === '/') {
        e.preventDefault()
        addRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const todays = board?.today ?? []
  const running = todays.find((t) => t.startedAt)
  const list = todays.filter((t) => t !== running)
  const idKey = list.map((t) => t._id).join(',')
  const ids = useMemo(() => (idKey ? idKey.split(',') : []), [idKey])
  const move = useCallback(
    (id: string, afterId: string | null) => {
      if (isPending(id) || (afterId && isPending(afterId))) return
      void m.move({ taskId: asTaskId(id), afterId: afterId ? asTaskId(afterId) : null })
    },
    [m],
  )
  const reorder = useReorder(ids, move)
  const add = (title: string, when: When = 'today', top = false) => m.add({ title, when, top, today })

  const doneCount = board?.done.length ?? 0
  const left = todays.length
  const subtitle =
    board === undefined ? null : left === 0 && doneCount > 0 ? (
      <span className="text-accent">All done. {doneCount} finished today.</span>
    ) : doneCount > 0 ? (
      <span>
        <span className="text-accent">{doneCount} done</span> · {left} to go
      </span>
    ) : null
  const hasTomorrow = board?.upcoming.some((t) => t.when === addDays(today, 1)) ?? false
  const evening = new Date(now).getHours() >= 17

  const row = (t: Task, variant: TaskVariant, extra: Partial<Parameters<typeof TaskRow>[0]> = {}) => (
    <TaskRow
      key={t._id}
      task={t}
      today={today}
      handlers={handlers}
      variant={variant}
      expanded={expanded === t._id}
      onExpand={(open) => setExpanded(open ? t._id : null)}
      {...extra}
    />
  )
  // The first three are the focus; a running task takes one of those spots.
  const focus = 3 - Number(Boolean(running))

  return (
    <main className="page">
      <PageHeader eyebrow={fmtDate(now, { weekday: 'long', day: 'numeric', month: 'long' })} title="Today" subtitle={subtitle} />
      {running && <NowCard task={running} handlers={handlers} />}
      <AddTask inputRef={addRef} placeholder={left === 0 ? 'What matters most today?' : 'Add a task'} onAdd={(title) => add(title)} autoFocusDesktop />

      {board === undefined ? (
        <div className="mt-6">
          <ListSkeleton rows={3} />
        </div>
      ) : (
        <>
          {list.length > 0 ? (
            <ul aria-label="Today" className="mt-3">
              {list.map((t, i) => (
                <FocusDivider key={t._id} show={i === focus && i > 0}>
                  {row(t, 'today', {
                    dim: i >= focus,
                    showNote: i === 0 && !running,
                    onDoFirst: i > 0 && !isPending(t._id) ? () => move(t._id, null) : undefined,
                    ...reorder(t._id, i),
                  })}
                </FocusDivider>
              ))}
            </ul>
          ) : (
            !running && (
              <p className="mt-6 text-[15px] leading-[22px] text-muted">
                {doneCount > 0 ? 'Nothing left for today.' : 'Pick up to three things. Put the most important first.'}
              </p>
            )
          )}

          {doneCount > 0 && (
            <Fold title="Done" count={doneCount} open={doneOpen} onToggle={() => setDoneOpen(!doneOpen)}>
              <ul>{board.done.map((t) => row(t, 'done'))}</ul>
            </Fold>
          )}

          {(board.upcoming.length > 0 || evening) && (
            <section aria-label="Coming up" className="mt-8">
              <h2 className="text-[13px] font-[500] text-muted">
                {board.upcoming.every((t) => t.when === addDays(today, 1)) ? 'Tomorrow' : 'Coming up'}
              </h2>
              {board.upcoming.length > 0 && <ul className="mt-1">{board.upcoming.map((t) => row(t, 'upcoming'))}</ul>}
              {evening && !hasTomorrow && <AddTask compact placeholder="First thing tomorrow" onAdd={(title) => add(title, 'tomorrow', true)} />}
            </section>
          )}

          <Fold title="Later" count={board.later.length} open={laterOpen} onToggle={() => setLaterOpen(!laterOpen)} always>
            <AddTask compact placeholder="Add to later" onAdd={(title) => add(title, 'later')} />
            {board.later.length > 0 && <ul>{board.later.map((t) => row(t, 'later'))}</ul>}
          </Fold>
        </>
      )}
    </main>
  )
}

/** `date` (YYYY-MM-DD) plus `days`, in local time. */
function addDays(date: string, days: number) {
  const d = new Date(`${date}T12:00:00`)
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Marks where the focus ends and "if there's time" begins. */
function FocusDivider({ show, children }: { show: boolean; children: ReactNode }) {
  return (
    <>
      {show && (
        <li aria-hidden className="flex items-center gap-3 pb-1 pt-5 text-[12px] font-[550] text-subtle">
          If there's time
          <span className="h-px flex-1 bg-line" />
        </li>
      )}
      {children}
    </>
  )
}

function Fold({
  title,
  count,
  open,
  onToggle,
  always,
  children,
}: {
  title: string
  count: number
  open: boolean
  onToggle: () => void
  always?: boolean
  children: ReactNode
}) {
  if (!always && count === 0) return null
  return (
    <section aria-label={title} className="mt-8">
      <button
        onClick={onToggle}
        aria-expanded={open}
        className="press -mx-2 flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-[13px] font-[500] text-muted hover:text-ink"
      >
        {title}
        {count > 0 && <span className="num text-subtle">· {count}</span>}
        <ChevronDown className={`size-4 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && <div className="animate-fade">{children}</div>}
    </section>
  )
}

function AddTask({
  placeholder,
  onAdd,
  compact,
  autoFocusDesktop,
  inputRef,
}: {
  placeholder: string
  onAdd: (title: string) => void
  compact?: boolean
  autoFocusDesktop?: boolean
  inputRef?: RefObject<HTMLInputElement | null>
}) {
  const [value, setValue] = useState('')
  const ownRef = useRef<HTMLInputElement>(null)
  const ref = inputRef ?? ownRef
  useEffect(() => {
    if (autoFocusDesktop && window.matchMedia('(pointer: fine)').matches) ref.current?.focus()
  }, [autoFocusDesktop, ref])
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const title = value.trim()
        if (!title) return
        onAdd(title)
        setValue('')
      }}
      className={`relative ${compact ? 'mt-1' : ''}`}
    >
      <Plus
        className={`pointer-events-none absolute top-1/2 size-[18px] -translate-y-1/2 text-subtle ${compact ? 'left-1' : 'left-4'}`}
        aria-hidden
      />
      <input
        ref={ref}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setValue('')
            e.currentTarget.blur()
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        maxLength={200}
        enterKeyHint="done"
        autoComplete="off"
        className={
          compact
            ? 'h-12 w-full border-b border-line bg-transparent pl-9 text-[16px] outline-none placeholder:text-subtle focus:border-muted'
            : 'field pl-11'
        }
      />
    </form>
  )
}
