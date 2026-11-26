import { Link } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import type { OptimisticLocalStore } from 'convex/browser'
import type { FunctionReturnType } from 'convex/server'
import { ArrowUp, Check, GripVertical, Maximize2, Pause, Play, Trash } from 'lucide-react'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'
import { focusSeconds, groupTasks, MAX_SESSION_SEC, shiftDate } from '../../convex/lib/taskBoard'
import { announce } from '#/lib/announce'
import { fmtClock, fmtDate, fmtDuration } from '#/lib/format'
import { tap } from '#/lib/haptics'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'

/**
 * The day planner on the client: the board query, optimistic task mutations,
 * the actions a row offers, and the row, focus card and drag-to-reorder UI.
 */

export { focusSeconds }

export type Board = FunctionReturnType<typeof api.tasks.board>
export type Task = Board['today'][number]
/** Where a task is shown, which decides the actions it offers. */
export type TaskVariant = 'today' | 'upcoming' | 'later' | 'done'
export type When = 'today' | 'tomorrow' | 'later'

const pad = (n: number) => String(n).padStart(2, '0')

/** The device's local calendar date as YYYY-MM-DD. */
export function todayKey(at = Date.now()) {
  const d = new Date(at)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Today's date key, refreshed so the board rolls over at midnight. */
export function useToday() {
  return todayKey(useNow(30_000))
}

/** Optimistic rows exist only on this device until the server answers. */
export const isPending = (id: string) => id.startsWith('pending:')

/** The id of a task the server knows (pending ids are filtered out before calls). */
export const asTaskId = (id: string) => id as Id<'tasks'>

function resolveWhen(when: string, today: string) {
  return when === 'today' ? today : when === 'tomorrow' ? shiftDate(today, 1) : when
}

const bankedSpent = (t: Task, now: number) =>
  t.startedAt ? t.spentSec + Math.min(MAX_SESSION_SEC, Math.max(0, Math.round((now - t.startedAt) / 1000))) : t.spentSec

const edge = (tasks: Task[], end: 'top' | 'bottom') => {
  const orders = tasks.filter((t) => t.status === 'open').map((t) => t.order)
  return orders.length === 0 ? 0 : end === 'top' ? Math.min(...orders) - 1 : Math.max(...orders) + 1
}

/** Apply `change` to every cached board (flattened), then regroup it. */
function updateBoards(store: OptimisticLocalStore, change: (tasks: Task[], today: string) => Task[]) {
  for (const { args, value } of store.getAllQueries(api.tasks.board)) {
    if (!value) continue
    const all = [...value.today, ...value.upcoming, ...value.later, ...value.done]
    store.setQuery(api.tasks.board, args, groupTasks(change(all, args.today), args.today))
  }
}

const updateOne =
  (id: string, fn: (t: Task, all: Task[], today: string) => Task) =>
  (all: Task[], today: string) =>
    all.map((t) => (t._id === id ? fn(t, all, today) : t))

export function useTaskBoard(today: string) {
  return useQuery(api.tasks.board, { today })
}

/** Task mutations with optimistic updates, so the list reacts instantly (and offline). */
export function useTaskMutations() {
  const add = useMutation(api.tasks.add).withOptimisticUpdate((store, args) =>
    updateBoards(store, (all, today) => [
      ...all,
      {
        _id: `pending:${Math.random().toString(36).slice(2)}` as Id<'tasks'>,
        title: args.title.replace(/\s+/g, ' ').trim(),
        note: args.note?.trim() || null,
        status: 'open',
        when: resolveWhen(args.when ?? 'today', today),
        order: edge(all, args.top ? 'top' : 'bottom'),
        doneAt: null,
        startedAt: null,
        spentSec: 0,
      },
    ]),
  )
  const complete = useMutation(api.tasks.complete).withOptimisticUpdate((store, args) => {
    const now = Date.now()
    updateBoards(
      store,
      updateOne(args.taskId, (t, all, today) => {
        if (args.done) return { ...t, status: 'done', when: today, doneAt: now, startedAt: null, spentSec: bankedSpent(t, now) }
        const clash = all.some((o) => o.status === 'open' && o.order === t.order)
        return { ...t, status: 'open', when: today, doneAt: null, order: clash ? edge(all, 'bottom') : t.order }
      }),
    )
  })
  const update = useMutation(api.tasks.update).withOptimisticUpdate((store, args) =>
    updateBoards(
      store,
      updateOne(args.taskId, (t, all, today) => {
        const next = { ...t }
        if (args.title !== undefined) next.title = args.title.replace(/\s+/g, ' ').trim() || t.title
        if (args.note !== undefined) next.note = args.note.trim() || null
        if (args.when !== undefined) {
          const when = resolveWhen(args.when, today)
          if (when !== t.when) {
            next.when = when
            next.order = edge(all, 'bottom')
            if (t.startedAt && when !== today) Object.assign(next, { startedAt: null, spentSec: bankedSpent(t, Date.now()) })
          }
        }
        return next
      }),
    ),
  )
  const start = useMutation(api.tasks.start).withOptimisticUpdate((store, args) => {
    const now = Date.now()
    updateBoards(store, (all, today) => {
      const top = edge(
        all.filter((t) => t._id !== args.taskId),
        'top',
      )
      return all.map((t) =>
        t._id === args.taskId
          ? { ...t, when: today, order: Math.min(t.order, top), startedAt: t.startedAt ?? now }
          : t.startedAt
            ? { ...t, startedAt: null, spentSec: bankedSpent(t, now) }
            : t,
      )
    })
  })
  const stop = useMutation(api.tasks.stop).withOptimisticUpdate((store, args) =>
    updateBoards(
      store,
      updateOne(args.taskId, (t) => ({ ...t, startedAt: null, spentSec: bankedSpent(t, Date.now()) })),
    ),
  )
  const move = useMutation(api.tasks.move).withOptimisticUpdate((store, args) =>
    updateBoards(store, (all) => {
      const open = all.filter((t) => t._id !== args.taskId && t.status === 'open')
      let order: number
      if (args.afterId === null) order = edge(open, 'top')
      else {
        const after = all.find((t) => t._id === args.afterId)
        if (!after) return all
        const next = open.filter((t) => t.order > after.order).reduce((m, t) => Math.min(m, t.order), Infinity)
        order = next === Infinity ? after.order + 1 : (after.order + next) / 2
      }
      return all.map((t) => (t._id === args.taskId ? { ...t, order } : t))
    }),
  )
  const remove = useMutation(api.tasks.remove).withOptimisticUpdate((store, args) =>
    updateBoards(store, (all) => all.filter((t) => t._id !== args.taskId)),
  )
  return useMemo(() => ({ add, complete, update, start, stop, move, remove }), [add, complete, update, start, stop, move, remove])
}

export type TaskMutations = ReturnType<typeof useTaskMutations>

/** What a person can do to a task, with feedback (haptics, screen reader, undo). */
export function taskHandlers(today: string, m: TaskMutations) {
  return {
    toggle(t: Task) {
      if (isPending(t._id)) return
      const done = t.status !== 'done'
      if (done) tap('success')
      void m.complete({ taskId: asTaskId(t._id), done, today })
      announce(done ? `Done: ${t.title}` : `Reopened: ${t.title}`)
    },
    moveTo(t: Task, when: When) {
      if (isPending(t._id)) return
      tap()
      void m.update({ taskId: asTaskId(t._id), when, today })
      announce(`Moved to ${when}: ${t.title}`)
    },
    start(t: Task) {
      if (isPending(t._id)) return
      tap()
      void m.start({ taskId: asTaskId(t._id), today })
    },
    stop(t: Task) {
      void m.stop({ taskId: asTaskId(t._id) })
    },
    remove(t: Task) {
      if (isPending(t._id)) return
      void m.remove({ taskId: asTaskId(t._id) })
      toast('Task deleted', {
        action: {
          label: 'Undo',
          run: () =>
            void (async () => {
              const wasDone = t.status === 'done'
              const id = await m.add({ title: t.title, note: t.note ?? undefined, when: wasDone ? 'today' : t.when, today })
              if (wasDone) await m.complete({ taskId: id, done: true, today })
            })().catch(() => toast('Could not restore the task.', { tone: 'error' })),
        },
      })
    },
    save(t: Task, patch: { title?: string; note?: string }) {
      if (isPending(t._id)) return
      if (patch.title !== undefined && !patch.title.trim()) delete patch.title
      if (patch.title !== undefined || patch.note !== undefined) void m.update({ taskId: asTaskId(t._id), ...patch, today })
    },
  }
}

export type TaskHandlers = ReturnType<typeof taskHandlers>

// ---------------------------------------------------------------------------
// UI

function DoneToggle({ done, onClick, label }: { done: boolean; onClick: () => void; label: string }) {
  return (
    <button onClick={onClick} aria-label={label} aria-pressed={done} className="press -ml-2 grid size-12 shrink-0 place-items-center rounded-full">
      <span
        className={`grid size-[22px] place-items-center rounded-full border-[1.5px] transition-colors duration-150 ${
          done ? 'border-accent bg-accent text-accent-ink' : 'border-edge hover:border-muted'
        }`}
      >
        {done && <Check className="size-[14px] animate-pop" strokeWidth={3} aria-hidden />}
      </span>
    </button>
  )
}

/** "Tomorrow" or a short date for a task planned ahead. */
function dayLabel(when: string, today: string) {
  const tomorrow = new Date(`${today}T12:00:00`)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const d = new Date(`${when}T12:00:00`)
  return d.toDateString() === tomorrow.toDateString() ? 'Tomorrow' : fmtDate(d.getTime(), { weekday: 'short', day: 'numeric', month: 'short' })
}

export function TaskRow({
  task,
  today,
  handlers,
  expanded,
  onExpand,
  dim,
  showNote,
  variant = 'today',
  dragHandle,
  style,
  rowRef,
  onDoFirst,
}: {
  task: Task
  today: string
  handlers: TaskHandlers
  expanded: boolean
  onExpand: (open: boolean) => void
  dim?: boolean
  showNote?: boolean
  variant?: TaskVariant
  dragHandle?: (e: ReactPointerEvent) => void
  style?: CSSProperties
  rowRef?: (el: HTMLLIElement | null) => void
  onDoFirst?: () => void
}) {
  const done = task.status === 'done'
  const pending = isPending(task._id)
  const meta: string[] = []
  if (variant === 'upcoming') meta.push(dayLabel(task.when, today))
  if (done && task.spentSec >= 60) meta.push(fmtDuration(task.spentSec))
  if (!done && !task.startedAt && task.spentSec >= 60) meta.push(`${fmtDuration(task.spentSec)} so far`)

  return (
    <li ref={rowRef} style={style} className={`relative border-b border-line bg-black ${pending ? 'opacity-70' : ''}`}>
      <div className="flex min-h-14 items-center gap-1">
        <DoneToggle done={done} onClick={() => handlers.toggle(task)} label={done ? `Reopen ${task.title}` : `Done: ${task.title}`} />
        <button onClick={() => onExpand(!expanded)} aria-expanded={expanded} className="min-w-0 flex-1 py-3 text-left">
          <span
            className={`block break-words text-[16px] leading-[22px] ${
              done ? 'text-muted line-through decoration-faint' : dim ? 'text-muted' : 'text-ink'
            }`}
          >
            {task.title}
          </span>
          {showNote && task.note && !expanded && <span className="mt-0.5 block text-[14px] leading-5 text-subtle">→ {task.note}</span>}
          {meta.length > 0 && <span className="mt-0.5 block text-[13px] leading-[18px] text-subtle">{meta.join(' · ')}</span>}
        </button>
        {variant === 'later' && !expanded && (
          <button onClick={() => handlers.moveTo(task, 'today')} className="icon-btn shrink-0" aria-label={`Do today: ${task.title}`}>
            <ArrowUp className="size-5" strokeWidth={1.8} />
          </button>
        )}
        {dragHandle && !expanded && (
          <span
            onPointerDown={dragHandle}
            className="grid size-11 shrink-0 cursor-grab touch-none place-items-center text-faint hover:text-muted active:cursor-grabbing"
            aria-hidden
          >
            <GripVertical className="size-[18px]" />
          </span>
        )}
      </div>
      {expanded && (
        <TaskEditor task={task} today={today} variant={variant} handlers={handlers} onDoFirst={onDoFirst} onClose={() => onExpand(false)} />
      )}
    </li>
  )
}

function TaskEditor({
  task,
  today,
  variant,
  handlers,
  onDoFirst,
  onClose,
}: {
  task: Task
  today: string
  variant: TaskVariant
  handlers: TaskHandlers
  onDoFirst?: () => void
  onClose: () => void
}) {
  const [title, setTitle] = useState(task.title)
  const [note, setNote] = useState(task.note ?? '')
  const saved = useRef({ title: task.title, note: task.note ?? '' })
  const done = task.status === 'done'
  const current: When | null =
    variant === 'today' || variant === 'later' ? variant : variant === 'upcoming' && dayLabel(task.when, today) === 'Tomorrow' ? 'tomorrow' : null

  const save = () => {
    const patch: { title?: string; note?: string } = {}
    if (title.trim() && title.trim() !== saved.current.title.trim()) patch.title = title
    if (note.trim() !== saved.current.note.trim()) patch.note = note
    saved.current = { title: patch.title ?? saved.current.title, note }
    handlers.save(task, patch)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      save()
      onClose()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }

  return (
    <div className="animate-fade pb-4 pl-10">
      <label className="sr-only" htmlFor={`title-${task._id}`}>
        Title
      </label>
      <input
        id={`title-${task._id}`}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={save}
        onKeyDown={onKeyDown}
        maxLength={200}
        className="field h-11 text-[15px]"
      />
      {!done && (
        <>
          <label className="sr-only" htmlFor={`note-${task._id}`}>
            First step
          </label>
          <input
            id={`note-${task._id}`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={save}
            onKeyDown={onKeyDown}
            maxLength={280}
            placeholder="First step (optional)"
            className="field mt-2 h-11 text-[15px]"
          />
        </>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!done && !task.startedAt && (
          <button
            onClick={() => {
              handlers.start(task)
              onClose()
            }}
            className="chip border-accent/50 text-accent"
          >
            <Play className="size-3.5 fill-current" aria-hidden /> Start
          </button>
        )}
        {!done && onDoFirst && (
          <button
            onClick={() => {
              onDoFirst()
              onClose()
            }}
            className="chip"
          >
            <ArrowUp className="size-3.5" aria-hidden /> Do first
          </button>
        )}
        {!done && (
          <div role="group" aria-label="When" className="flex gap-1">
            {(['today', 'tomorrow', 'later'] as const).map((w) => (
              <button
                key={w}
                data-on={current === w}
                aria-pressed={current === w}
                onClick={() => {
                  if (current !== w) handlers.moveTo(task, w)
                  onClose()
                }}
                className="chip capitalize"
              >
                {w}
              </button>
            ))}
          </div>
        )}
        <button onClick={() => handlers.remove(task)} className="icon-btn ml-auto" aria-label={`Delete ${task.title}`}>
          <Trash className="size-[18px]" strokeWidth={1.8} />
        </button>
      </div>
    </div>
  )
}

/** The task being worked on, pinned above today's list with its running timer. */
export function NowCard({ task, handlers }: { task: Task; handlers: TaskHandlers }) {
  const now = useNow(1000)
  return (
    <section aria-label="Now" className="card mb-5 animate-fade border border-accent/25 p-4">
      <div className="flex items-center justify-between">
        <span className="t-eyebrow text-accent">Now</span>
        <span className="num text-[15px] font-[600] text-accent" aria-label="Focus time">
          {fmtClock(focusSeconds(task, now))}
        </span>
      </div>
      <div className="mt-2 break-words text-[21px] font-[620] leading-7 tracking-[-0.015em]">{task.title}</div>
      {task.note && <div className="mt-1 text-[15px] leading-[22px] text-muted">→ {task.note}</div>}
      <div className="mt-4 flex gap-2">
        <button onClick={() => handlers.toggle(task)} className="btn btn-primary btn-sm flex-1">
          <Check className="size-[18px]" strokeWidth={2.6} aria-hidden /> Done
        </button>
        <button onClick={() => handlers.stop(task)} className="btn btn-secondary btn-sm">
          <Pause className="size-4 fill-current" aria-hidden /> Pause
        </button>
        <Link to="/now" className="icon-btn size-10 bg-raised" aria-label="Full screen focus">
          <Maximize2 className="size-[17px]" strokeWidth={1.9} />
        </Link>
      </div>
    </section>
  )
}

type Drag = {
  id: string
  pointerId: number
  startY: number
  dy: number
  /** Vertical centre of every row when the drag began. */
  mids: number[]
  order: string[]
  from: number
  to: number
  /** Height of the dragged row. */
  h: number
}

/**
 * Drag to reorder a list of rows by their handle. Returns props for each row;
 * on drop calls `onMove(id, afterId)` (afterId null = first).
 */
export function useReorder(ids: string[], onMove: (id: string, afterId: string | null) => void) {
  const rows = useRef(new Map<string, HTMLLIElement>())
  const dragRef = useRef<Drag | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const moveRef = useRef(onMove)
  moveRef.current = onMove
  const dragging = drag !== null

  useEffect(() => {
    if (!dragging) return
    const follow = (d: Drag, clientY: number): Drag => {
      const dy = clientY - d.startY
      const centre = d.mids[d.from] + dy
      const to = Math.min(d.order.length - 1, d.mids.filter((m, i) => i !== d.from && centre > m).length)
      return { ...d, dy, to }
    }
    const onPointerMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d || e.pointerId !== d.pointerId) return
      e.preventDefault()
      const next = follow(d, e.clientY)
      if (next.to !== d.to) tap()
      dragRef.current = next
      setDrag(next)
    }
    const end = (commit: boolean) => (e: PointerEvent) => {
      const d = dragRef.current
      if (!d || e.pointerId !== d.pointerId) return
      const last = commit ? follow(d, e.clientY) : d
      dragRef.current = null
      setDrag(null)
      if (!commit || last.to === last.from) return
      const rest = last.order.filter((id) => id !== last.id)
      moveRef.current(last.id, last.to === 0 ? null : rest[last.to - 1])
    }
    const onUp = end(true)
    const onCancel = end(false)
    window.addEventListener('pointermove', onPointerMove, { passive: false })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
  }, [dragging])

  return (id: string, index: number) => {
    let style: CSSProperties | undefined
    if (drag) {
      const shift = 'transform 160ms var(--ease-out)'
      style =
        id === drag.id
          ? { transform: `translateY(${drag.dy}px)`, zIndex: 10, boxShadow: '0 8px 24px #000a', position: 'relative' }
          : drag.from < drag.to && index > drag.from && index <= drag.to
            ? { transform: `translateY(${-drag.h}px)`, transition: shift }
            : drag.from > drag.to && index >= drag.to && index < drag.from
              ? { transform: `translateY(${drag.h}px)`, transition: shift }
              : { transition: shift }
    }
    return {
      style,
      rowRef: (el: HTMLLIElement | null) => {
        if (el) rows.current.set(id, el)
        else rows.current.delete(id)
      },
      dragHandle:
        ids.length > 1 && !isPending(id)
          ? (e: ReactPointerEvent) => {
              if (dragRef.current) return
              e.preventDefault()
              const mids = ids.map((x) => {
                const r = rows.current.get(x)?.getBoundingClientRect()
                return r ? r.top + r.height / 2 : 0
              })
              const h = rows.current.get(id)?.getBoundingClientRect().height ?? 56
              dragRef.current = { id, pointerId: e.pointerId, startY: e.clientY, dy: 0, mids, order: [...ids], from: index, to: index, h }
              setDrag(dragRef.current)
            }
          : undefined,
    }
  }
}
