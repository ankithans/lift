import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMutation, usePaginatedQuery, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ArrowUpRight, BookOpen, Check, ChevronLeft, ChevronRight, GripVertical, Lock, Play, Plus } from 'lucide-react'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { Avatar } from '#/components/Avatar'
import { AgentChip } from '#/components/activity/AgentChip'
import { Sheet } from '#/components/Sheet'
import { BlockSkeleton } from '#/components/Skeletons'
import { announce } from '#/lib/announce'
import { fmtDate, fmtDuration, fmtReps, WEEKDAYS, WEEKDAYS_LONG } from '#/lib/format'
import { usePendingWorkout } from '#/lib/hooks/workoutSync'
import { tap } from '#/lib/haptics'
import { useMe } from '#/lib/me'
import { startOfDay, weekBoundaries } from '#/lib/time'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'
import { useWhoop, dayKey, type WhoopView } from '#/components/whoop/useWhoop'
import { WhoopToday, WhoopWeekSummary, WhoopMetricLine, WhoopDayButton } from '#/components/whoop/WhoopCalendar'
import { WhoopConnectRow } from '#/components/whoop/WhoopConnection'

export const Route = createFileRoute('/_app/train')({
  head: () => ({ meta: [{ title: 'Train · Lift' }] }),
  component: Train,
})

type Week = NonNullable<FunctionReturnType<typeof api.programs.week>>
type ServerDay = Week['days'][number]
/** 'before': a day that predates the account (shown plainly, never "missed"). */
type Day = Omit<ServerDay, 'status'> & { status: ServerDay['status'] | 'before' }

const ROW_H = 52
const WHOOP_ROW_H = 68
// The click that ends a drag must not also open the day.
let lastDragEnd = 0

const dayName = (d: Day | undefined) => (d?.planned?.kind === 'workout' ? d.planned.title : 'Rest')

function rangeLabel(start: number, end: number) {
  const a = new Date(start)
  const b = new Date(end - 1)
  return a.getMonth() === b.getMonth()
    ? `${a.getDate()}–${b.getDate()} ${fmtDate(start, { month: 'short' })}`
    : `${fmtDate(start, { day: 'numeric', month: 'short' })} – ${fmtDate(b.getTime(), { day: 'numeric', month: 'short' })}`
}

// Days before the account existed aren't missed.
function weekDays(w: Week | undefined, joined: number): Day[] | undefined {
  return w?.days.map((d): Day => (d.start < joined && d.status !== 'done' ? { ...d, status: 'before' } : d))
}

function Train() {
  const me = useMe()
  const weekStartsOn = me.profile?.weekStartsOn ?? 0
  const now = useNow(60_000)
  const today = startOfDay(now)
  const [offset, setOffset] = useState(0)
  const boundaries = useMemo(() => weekBoundaries(today, weekStartsOn, offset), [today, weekStartsOn, offset])
  const week = useQuery(api.programs.week, { boundaries, now: today })
  const whoop = useWhoop(boundaries[0], boundaries[7])
  const thisWeekBounds = useMemo(() => weekBoundaries(today, weekStartsOn, 0), [today, weekStartsOn])
  const thisWeek = useQuery(api.programs.week, offset === 0 ? 'skip' : { boundaries: thisWeekBounds, now: today })

  const joined = startOfDay(me.profile?._creationTime ?? 0)
  const days = useMemo(() => weekDays(week, joined), [week, joined])
  const currentDays = offset === 0 ? days : weekDays(thisWeek, joined)
  const todayDay = currentDays?.find((d) => d.isToday)

  const planned = days?.filter((d) => d.planned?.kind === 'workout' && d.status !== 'before').length ?? 0
  const doneCount = days?.filter((d) => d.status === 'done').length ?? 0

  return (
    <main className="page page-wide">
      <header className="sticky top-0 z-30 mb-5 flex items-center border-b border-line-strong bg-canvas pt-[var(--safe-top)] lg:mb-8">
        <h1 className="flex h-14 items-center text-lg font-bold tracking-tight">Train</h1>
        <span className="ml-3 border-l border-line-strong pl-3 text-caption font-medium text-muted">
          {fmtDate(now)}
        </span>
        <div className="-mr-2 ml-auto flex lg:hidden">
          <Link to="/library" className="icon-btn" aria-label="Exercise library">
            <BookOpen className="size-5" />
          </Link>
          <Link to="/settings" className="icon-btn" aria-label="Settings">
            <Avatar size={30} />
          </Link>
        </div>
      </header>
      {week === undefined || !days ? (
        <BlockSkeleton h={300} />
      ) : (
        <div className="lg:grid lg:grid-cols-[minmax(0,1.3fr)_minmax(19rem,1fr)] lg:items-start lg:gap-x-12 xl:gap-x-20">
          {(!week.program || todayDay) && (
            <TodayHero day={week.program ? todayDay : undefined} days={currentDays ?? []} whoop={whoop} />
          )}
          {week.program && (
            <WeekSection
              whoop={whoop}
              key={offset}
              days={days}
              today={today}
              title={offset === 0 ? 'This week' : offset === -1 ? 'Last week' : offset === 1 ? 'Next week' : 'Week'}
              range={rangeLabel(boundaries[0], boundaries[7])}
              summary={planned ? `${doneCount} of ${planned} sessions` : ''}
              offset={offset}
              setOffset={setOffset}
            />
          )}
          <div className="lg:col-start-1">
            {week.program && offset === 0 && <LastSession />}
            {(!week.program || whoop.data?.status === 'disconnected') && <WhoopConnectRow />}
          </div>
        </div>
      )}
    </main>
  )
}

function useStartWorkout() {
  const startMut = useMutation(api.workouts.start)
  const navigate = useNavigate()
  const me = useMe()
  const [busy, setBusy] = useState(false)
  return {
    busy,
    run: async (programDayId?: Id<'programDays'>) => {
      if (busy) return
      setBusy(true)
      // Workouts left open for 6h+ are closed out by the server; say so.
      const stale = me.activeWorkout && Date.now() - me.activeWorkout.startedAt > 6 * 3600_000 ? me.activeWorkout : null
      try {
        await startMut(programDayId ? { programDayId } : {})
        tap('success')
        if (stale)
          toast(`Saved your unfinished ${stale.title} from ${fmtDate(stale.startedAt, { weekday: 'long' })}.`, {
            ms: 5000,
          })
        navigate({ to: '/workout' })
      } catch {
        toast('Could not start the workout. Check your connection.', { tone: 'error' })
      } finally {
        setBusy(false)
      }
    },
  }
}

function TodayHero({ day, days, whoop }: { day?: Day; days: Day[]; whoop: WhoopView }) {
  const { activeWorkout: active, userId } = useMe()
  const start = useStartWorkout()
  const now = useNow(60_000)
  const done = day?.status === 'done' ? day.workout : null
  const planned = day?.planned?.kind === 'workout' ? day.planned : null
  const next = day && !planned ? days.find((d) => d.start > day.start && d.planned?.kind === 'workout') : null
  const preview = active || done ? null : (planned ?? next?.planned)
  const plan = useQuery(api.programs.day, preview ? { dayId: preview._id } : 'skip')
  const live = usePendingWorkout(userId, useQuery(api.workouts.active, active ? {} : 'skip'))
  const title = active?.title ?? done?.title ?? planned?.title ?? (day ? 'Rest day' : 'Set up your week')
  let support: string
  let action: ReactNode
  const primary = 'btn btn-primary h-14 w-full rounded-xl px-4 text-lg font-bold tracking-tight'
  if (active) {
    const sets = live?.exercises.flatMap((e) => e.sets)
    support = `Started ${Math.max(1, Math.round((now - active.startedAt) / 60000))} min ago`
    if (sets?.length) support += ` · ${sets.filter((s) => s.done).length} of ${sets.length} sets`
    action = (
      <Link to="/workout" className={primary}>
        <Play aria-hidden className="size-4 shrink-0 fill-current" />
        <span className="truncate">Resume {day ? active.title : 'workout'}</span>
      </Link>
    )
  } else if (done) {
    support = done.stats ? `Done · ${fmtDuration(done.stats.durationSec)} · ${done.stats.sets} sets` : 'Done'
    action = (
      <Link to="/history/$workoutId" params={{ workoutId: done._id }} className="btn btn-secondary w-full rounded-xl">
        <Check aria-hidden className="size-5 text-accent" strokeWidth={2.6} /> View session
      </Link>
    )
  } else if (planned) {
    const count = planned.exerciseCount
    support = [
      `${count} ${count === 1 ? 'exercise' : 'exercises'}`,
      plan && `${plan.totalSets} ${plan.totalSets === 1 ? 'set' : 'sets'}`,
      `~${planned.estimatedMinutes} min`,
      day?.usual && 'just today',
    ]
      .filter(Boolean)
      .join(' · ')
    action = (
      <button disabled={start.busy} onClick={() => start.run(planned._id)} className={primary}>
        <Play aria-hidden className="size-4 shrink-0 fill-current" />
        <span className="truncate">{start.busy ? 'Starting…' : `Start ${planned.title}`}</span>
      </button>
    )
  } else if (next?.planned) {
    support = `Up next · ${next.planned.title} · ${WEEKDAYS_LONG[next.weekday]}`
    action = (
      <Link to="/day/$dayId" params={{ dayId: next.planned._id }} className="btn btn-secondary w-full rounded-xl">
        <span className="truncate">Preview {next.planned.title}</span>
      </Link>
    )
  } else {
    support = day ? 'No more workouts planned this week.' : 'Choose a weekly plan or add exercises as you go.'
  }

  return (
    <section aria-labelledby="today-title" className="min-w-0">
      {active && <p className="t-eyebrow mb-2 text-accent">In progress</p>}
      <h2
        id="today-title"
        className="text-balance text-[clamp(2.75rem,14vw,5rem)] font-[780] leading-[1.02] tracking-[-0.07em] [overflow-wrap:anywhere]"
      >
        {planned && !active && !done ? (
          <Link
            to="/day/$dayId"
            params={{ dayId: planned._id }}
            className="flex items-center justify-between gap-2 hover:text-accent"
          >
            {title}
            <ArrowUpRight aria-hidden className="size-7 shrink-0 text-accent sm:size-9" />
          </Link>
        ) : (
          title
        )}
      </h2>
      <p className="num mt-2 text-sm text-muted [overflow-wrap:anywhere]">{support}</p>
      {preview && plan !== null && preview.exerciseCount > 0 && (
        <Link
          to="/day/$dayId"
          params={{ dayId: preview._id }}
          aria-label={`Preview exercises for ${preview.title}`}
          className="mt-5 block border-y border-line-strong hover:bg-surface"
        >
          {plan ? (
            <ol className="divide-y divide-line">
              {plan.exercises.slice(0, 3).map((e, i) => {
                const reps = fmtReps(e.repLow, e.repHigh)
                return (
                  <li key={e._id} className="flex min-h-11 items-center gap-3">
                    <span className="num text-xs font-semibold text-accent">0{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate text-callout font-[550] tracking-tight">
                      {e.exercise.name}
                    </span>
                    <span className="num shrink-0 text-caption text-muted">
                      {e.sets}
                      {reps ? ` × ${reps}` : ' sets'}
                    </span>
                  </li>
                )
              })}
              {plan.exercises.length > 3 && (
                <li className="py-2 text-caption text-muted">+{plan.exercises.length - 3} more</li>
              )}
            </ol>
          ) : (
            <BlockSkeleton h={Math.min(preview.exerciseCount, 3) * 45 + (preview.exerciseCount > 3 ? 35 : 0)} />
          )}
        </Link>
      )}
      {day && <WhoopToday view={whoop} />}
      {action && <div className="mt-5">{action}</div>}
      {!active && (
        <button
          className={action ? 'btn btn-ghost h-11 w-full text-sm font-medium' : `${primary} mt-5`}
          disabled={start.busy}
          onClick={() => start.run()}
        >
          <Plus aria-hidden className="size-4" /> Start a blank workout
        </button>
      )}
      {!day && (
        <Link to="/welcome" className="btn btn-secondary mt-2 w-full rounded-xl">
          Choose a plan
        </Link>
      )}
    </section>
  )
}

type DragState = { from: number; to: number; dy: number; pointerId: number }

function WeekSection({
  whoop,
  days,
  today,
  title,
  range,
  summary,
  offset,
  setOffset,
}: {
  whoop: WhoopView
  days: Day[]
  today: number
  title: string
  range: string
  summary: string
  offset: number
  setOffset: (n: number) => void
}) {
  const arrange = useMutation(api.programs.arrangeWeek)
  const [pending, setPending] = useState<{ source: Day[]; order: Day[] } | null>(null)
  const order = pending?.source === days ? pending.order : days
  const [editing, setEditing] = useState(false)
  const sensorConnected = Boolean(whoop.data && whoop.data.status !== 'disconnected')
  const rowHeight = sensorConnected ? WHOOP_ROW_H : ROW_H
  const [drag, setDrag] = useState<DragState | null>(null)
  const [moveFrom, setMoveFrom] = useState<number | null>(null)
  const [settle, setAnimation] = useState<{ key: number; offsets: Record<number, number> } | null>(null)
  const [changed, setChanged] = useState<{ key: number; rows: number[] } | null>(null)
  const animateMove = (offsets: Record<number, number>, rows?: number[]) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const key = Math.max(settle?.key ?? 0, changed?.key ?? 0) + 1
    setAnimation({ key, offsets })
    if (rows) setChanged({ key, rows })
  }
  const startY = useRef(0)
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number; id: number } | null>(null)

  /** Done, in-progress and past days can't move: they already happened. One-off days belong to their date. */
  const movable = (i: number) => {
    const d = days[i]
    return Boolean(d) && !d.usual && d.status !== 'done' && d.status !== 'active' && d.start >= today
  }

  const commit = async (next: Day[], previous: Day[]) => {
    setPending({ source: days, order: next })
    try {
      await arrange({ slots: days.map((d, i) => ({ weekday: d.weekday, dayId: next[i]?.planned?._id ?? null })) })
    } catch {
      setPending({ source: days, order: previous })
      toast('Couldn’t save. Week restored.', { tone: 'error' })
    }
  }

  const swap = (from: number, to: number, releaseY?: number) => {
    if (from === to || !movable(from) || !movable(to)) return
    const before = order
    const next = [...order]
    ;[next[from], next[to]] = [next[to], next[from]]
    void commit(next, before)
    tap('success')
    const a = dayName(order[from])
    const b = dayName(order[to])
    // Both contents travel along their direct path; the dragged one from where it was let go.
    animateMove(
      {
        [to]: releaseY !== undefined ? releaseY - (to - from) * rowHeight : (from - to) * rowHeight,
        [from]: (to - from) * rowHeight,
      },
      [from, to],
    )
    const outcome =
      b === 'Rest'
        ? `${a} moved to ${WEEKDAYS_LONG[days[to].weekday]}`
        : a === 'Rest'
          ? `${b} moved to ${WEEKDAYS_LONG[days[from].weekday]}`
          : `${a} ↔ ${b} swapped`
    announce(
      `${a} moved to ${WEEKDAYS_LONG[days[to].weekday]}. ${b} moved to ${WEEKDAYS_LONG[days[from].weekday]}. Undo available.`,
    )
    toast(outcome, {
      action: {
        label: 'Undo',
        run: () => {
          void commit(before, next)
          animateMove({ [from]: (to - from) * rowHeight, [to]: (from - to) * rowHeight }, [from, to])
          announce('Move undone.')
        },
      },
    })
  }

  const begin = (index: number, pointerId: number, clientY: number) => {
    if (!movable(index)) return
    setEditing(true)
    startY.current = clientY
    setDrag({ from: index, to: index, dy: 0, pointerId })
    tap()
  }

  // While dragging, follow the pointer anywhere and stop touch scrolling.
  const trackDrag = (list: HTMLOListElement | null) => {
    if (!list || !drag) return
    const prevent = (e: TouchEvent) => e.preventDefault()
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== drag.pointerId) return
      const dy = e.clientY - startY.current
      // Target = slot under the card's centre, with hysteresis so it doesn't flicker on a boundary.
      const raw = drag.from + dy / rowHeight
      let to = drag.to
      if (Math.abs(raw - drag.to) > 0.6) to = Math.max(0, Math.min(days.length - 1, Math.round(raw)))
      if (to !== drag.to && movable(to)) tap()
      setDrag((d) => (d ? { ...d, dy, to } : d))
    }
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== drag.pointerId) return
      setDrag(null)
      lastDragEnd = Date.now()
      if (Math.abs(drag.dy) < 6 && drag.from === drag.to) setMoveFrom(drag.from)
      else if (drag.to !== drag.from && movable(drag.to)) swap(drag.from, drag.to, drag.dy)
      else animateMove({ [drag.from]: drag.dy }) // cancelled: glide home
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrag(null)
    document.addEventListener('touchmove', prevent, { passive: false })
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('touchmove', prevent)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('keydown', onKey)
    }
  }

  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer)
    press.current = null
  }

  const target = drag && drag.to !== drag.from && movable(drag.to) ? drag.to : null
  const destination = target === null ? null : dayName(order[target])

  return (
    <section aria-labelledby="week-title" className="mt-6 min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 id="week-title" className="text-2xl font-bold leading-tight tracking-[-0.045em]">
            {title}
          </h2>
          <div className="num mt-1 text-caption text-muted">
            {range}
            {summary && !editing ? ` · ${summary}` : ''}
          </div>
        </div>
        {editing ? (
          <button
            onClick={() => setEditing(false)}
            className="h-11 rounded-full px-4 text-[15px] font-[600] text-accent"
          >
            Done
          </button>
        ) : (
          <div className="-mr-2 flex shrink-0 items-center">
            <button className="icon-btn" aria-label="Previous week" onClick={() => setOffset(offset - 1)}>
              <ChevronLeft className="size-5" />
            </button>
            <button className="icon-btn" aria-label="Next week" onClick={() => setOffset(offset + 1)}>
              <ChevronRight className="size-5" />
            </button>
          </div>
        )}
      </div>
      {sensorConnected && <WhoopWeekSummary view={whoop} dates={days.map((d) => d.start)} />}
      {editing && (
        <p className="mb-2 text-[13px] text-muted motion-safe:animate-fade">
          Drag a workout onto another day to swap them.
        </p>
      )}

      <ol
        ref={drag ? trackDrag : undefined}
        onAnimationEnd={(event) => {
          if (event.animationName === 'swap-flash') setChanged(null)
        }}
        className="relative select-none border-b border-line"
        onPointerMove={(e) => {
          if (
            press.current &&
            press.current.id === e.pointerId &&
            Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 8
          )
            cancelPress()
        }}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
      >
        {days.map((slot, i) => {
          const item = order[i]
          const isSource = drag?.from === i
          const isTarget = target === i
          const settling = settle && settle.offsets[i] !== undefined ? settle : null
          const locked = editing && !movable(i)
          return (
            <li
              key={slot.start}
              className={`relative flex items-stretch border-t ${slot.isToday ? 'border-accent/60 bg-accent/[0.06]' : 'border-line'}`}
              style={{ height: rowHeight }}
            >
              <div
                aria-hidden
                className={`flex w-16 shrink-0 items-center gap-2 pl-1 text-caption ${slot.isToday ? 'text-accent' : 'text-muted'}`}
              >
                <span className="num w-5 text-right text-base font-bold">{new Date(slot.start).getDate()}</span>
                <span className="text-xs font-medium">{WEEKDAYS[slot.weekday]}</span>
              </div>

              {/* Source ghost: the slot the workout is leaving. */}
              {isSource && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0.5 left-16 right-0 flex items-center rounded-[14px] border border-dashed border-line-strong pl-3 text-base font-[550] text-ink/35 overflow-hidden"
                >
                  {dayName(item)}
                </div>
              )}

              <div
                key={settling ? `${slot.start}-${settling.key}` : slot.start}
                className={`relative min-w-0 flex-1 py-0.5 ${settling ? 'animate-[settle_220ms_cubic-bezier(0.22,1,0.36,1)_both]' : ''}`}
                style={{
                  transform: isSource ? `translateY(${drag!.dy}px) scale(1.025)` : undefined,
                  transition: isSource ? 'none' : undefined,
                  zIndex: isSource ? 20 : settling ? 10 : undefined,
                  ['--settle-y' as string]: settling ? `${settling.offsets[i]}px` : undefined,
                }}
                onAnimationEnd={(e) => e.target === e.currentTarget && settling && setAnimation(null)}
              >
                <DayRow
                  slot={slot}
                  whoop={whoop}
                  showSensor={sensorConnected && !editing && slot.start <= today}
                  item={item}
                  index={i}
                  editing={editing}
                  locked={locked}
                  dragging={isSource}
                  destination={isTarget || isSource ? destination : null}
                  floating={
                    isSource && target !== null
                      ? `${dayName(item)} → ${WEEKDAYS[days[target].weekday]} ${new Date(days[target].start).getDate()}`
                      : null
                  }
                  changed={Boolean(changed?.rows.includes(i))}
                  changedKey={changed?.key ?? 0}
                  onHandleDown={(e) => begin(i, e.pointerId, e.clientY)}
                  onPressStart={(e) => {
                    const { pointerId, clientX, clientY } = e
                    cancelPress()
                    if (!movable(i)) return
                    press.current = {
                      id: pointerId,
                      x: clientX,
                      y: clientY,
                      timer: setTimeout(() => {
                        press.current = null
                        begin(i, pointerId, clientY)
                      }, 300),
                    }
                  }}
                  onKeyMove={(dir) => {
                    let to = i + dir
                    while (to >= 0 && to < days.length && !movable(to)) to += dir
                    if (to < 0 || to >= days.length) return
                    swap(i, to)
                    requestAnimationFrame(() =>
                      (document.querySelector(`[data-handle="${to}"]`) as HTMLElement | null)?.focus(),
                    )
                  }}
                  onOpenMove={() => setMoveFrom(i)}
                />
              </div>
            </li>
          )
        })}
      </ol>

      {!editing && (
        <button
          onClick={() => setEditing(true)}
          className="flex h-11 w-full items-center justify-center gap-1.5 text-sm font-medium text-muted hover:text-ink"
        >
          <GripVertical aria-hidden className="size-4" /> Arrange week
        </button>
      )}

      <p id="reorder-help" className="sr-only">
        Press Enter to choose a new day, or use the up and down arrow keys to swap with the neighbouring day.
      </p>
      <Sheet
        open={moveFrom !== null}
        onClose={() => setMoveFrom(null)}
        title={moveFrom !== null ? `Move ${dayName(order[moveFrom])} to…` : ''}
      >
        {moveFrom !== null && (
          <ul className="pb-2">
            {days.map((d, j) => {
              const current = j === moveFrom
              const disabled = current || !movable(j)
              const there = dayName(order[j])
              return (
                <li key={d.start}>
                  <button
                    disabled={disabled}
                    aria-current={current ? 'true' : undefined}
                    onClick={() => {
                      setMoveFrom(null)
                      swap(moveFrom, j)
                    }}
                    className={`press -mx-2 flex min-h-14 w-[calc(100%+16px)] items-center gap-4 rounded-2xl px-2 text-left ${disabled ? 'opacity-50' : 'hover:bg-raised'}`}
                  >
                    <span className="w-24 shrink-0 text-[16px] font-[500]">{WEEKDAYS_LONG[d.weekday]}</span>
                    <span className="min-w-0 flex-1 truncate text-[14px] text-muted">
                      {current
                        ? 'Current day'
                        : !movable(j)
                          ? 'Already happened'
                          : there === 'Rest'
                            ? 'Move here (rest day)'
                            : `Swap with ${there}`}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </Sheet>
    </section>
  )
}

function DayRow({
  whoop,
  showSensor,
  slot,
  item,
  index,
  editing,
  locked,
  dragging,
  destination,
  floating,
  changed,
  changedKey,
  onHandleDown,
  onPressStart,
  onKeyMove,
  onOpenMove,
}: {
  whoop: WhoopView
  showSensor: boolean
  slot: Day
  item: Day
  index: number
  editing: boolean
  locked: boolean
  dragging: boolean
  destination: string | null
  floating: string | null
  changed: boolean
  changedKey: number
  onHandleDown: (e: React.PointerEvent) => void
  onPressStart: (e: React.PointerEvent) => void
  onKeyMove: (dir: -1 | 1) => void
  onOpenMove: () => void
}) {
  const navigate = useNavigate()
  const sensor = whoop.data?.days.find((d) => d.date === dayKey(slot.start, whoop.timezone))
  const moved = item !== slot
  const planned = item.planned ?? null
  const isRest = !planned || planned.kind === 'rest'
  const status = moved ? (isRest ? 'rest' : slot.isToday ? 'today' : 'upcoming') : slot.status
  const workout = moved ? null : slot.workout
  const title = workout?.title ?? (isRest ? 'Rest' : planned.title)

  const open = () => {
    if (Date.now() - lastDragEnd < 500 || editing) return
    if (workout?.status === 'completed') navigate({ to: '/history/$workoutId', params: { workoutId: workout._id } })
    else if (status === 'active') navigate({ to: '/workout' })
    else if (!isRest) navigate({ to: '/day/$dayId', params: { dayId: planned._id } })
  }

  return (
    <div
      key={changed ? changedKey : 'idle'}
      className={`flex h-full items-center rounded-[14px] pl-2 motion-safe:transition-[background-color,box-shadow,opacity] duration-150 ${
        changed ? 'animate-[swap-flash_1000ms_ease-out_both]' : ''
      } ${
        dragging
          ? 'bg-raised shadow-xl ring-1 ring-line-strong'
          : destination !== null
            ? 'bg-accent/[0.06] ring-1 ring-accent/65'
            : ''
      } ${locked ? 'opacity-45' : ''}`}
    >
      <button
        onClick={open}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse') return
          onPressStart(e)
        }}
        onContextMenu={(e) => e.preventDefault()}
        className="flex h-full min-w-0 flex-1 items-center gap-3 text-left [-webkit-touch-callout:none]"
      >
        <span className="min-w-0 flex-1">
          <span className="sr-only">
            {WEEKDAYS_LONG[slot.weekday]}
            {slot.isToday ? ', today' : ''}:{' '}
          </span>
          <span
            className={`block truncate text-[16px] leading-[22px] ${isRest && !workout ? 'font-[450] text-muted' : 'font-[550]'} ${
              status === 'missed' || status === 'before' ? 'text-muted' : ''
            }`}
          >
            {floating ?? title}
            {!floating && <AgentChip ids={[planned?._id, workout?._id]} className="ml-2" />}
            {!floating && !moved && slot.usual && <span className="font-[450] text-muted"> · this week only</span>}
          </span>
          {showSensor && <WhoopMetricLine day={sensor} today={slot.isToday} />}
          {destination !== null && (
            <span className="block truncate text-caption text-accent">
              {destination === 'Rest' ? 'Move here (rest day)' : `Swap with ${destination}`}
            </span>
          )}
        </span>
        {!editing && (
          <span className="shrink-0 pr-2 text-[13px]">
            {status === 'done' && (
              <>
                <Check aria-hidden className="size-[18px] text-accent" strokeWidth={2.6} />
                <span className="sr-only">, done</span>
              </>
            )}
            {status === 'today' && <span className="font-[500] text-accent">Today</span>}
            {status === 'active' && <span className="font-[500] text-accent">Now</span>}
            {status === 'missed' && <span className="text-muted">Missed</span>}
            {status === 'upcoming' && !isRest && <ChevronRight aria-hidden className="size-4 text-muted" />}
            {/* 'before': day predates the account, nothing to show */}
          </span>
        )}
      </button>
      {showSensor && <WhoopDayButton view={whoop} day={sensor} dateAt={slot.start} />}
      {editing &&
        (locked ? (
          <span
            className="grid size-11 shrink-0 place-items-center text-muted"
            aria-label="Already happened, can’t move"
          >
            <Lock aria-hidden className="size-4" />
          </span>
        ) : (
          <button
            data-handle={index}
            onPointerDown={(e) => {
              if (e.pointerType !== 'mouse') e.preventDefault()
              onHandleDown(e)
            }}
            onClick={(e) => {
              if (e.detail === 0) onOpenMove()
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault()
                onKeyMove(e.key === 'ArrowUp' ? -1 : 1)
              }
            }}
            aria-label={`Move ${title}, ${WEEKDAYS_LONG[slot.weekday]}`}
            aria-describedby="reorder-help"
            className="grid h-full w-12 shrink-0 cursor-grab touch-none place-items-center rounded-r-[14px] text-muted motion-safe:animate-fade hover:text-ink active:cursor-grabbing"
          >
            <GripVertical className="size-[18px]" />
          </button>
        ))}
    </div>
  )
}

/** One quiet row: the most recent saved session. */
function LastSession() {
  const { results } = usePaginatedQuery(api.workouts.list, {}, { initialNumItems: 1 })
  const w = results[0]
  if (!w) return null
  return (
    <section className="mt-6 border-t border-line-strong pt-4">
      <h2 className="t-eyebrow text-muted">Last session</h2>
      <Link
        to="/history/$workoutId"
        params={{ workoutId: w._id }}
        className="press -mx-2 mt-1 flex min-h-16 items-center gap-3 rounded-2xl px-2 hover:bg-surface"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-lg font-semibold tracking-tight">{w.title}</span>
          <span className="num block text-[13px] text-muted">
            {fmtDate(w.startedAt, { weekday: 'short', day: 'numeric', month: 'short' })}
            {w.stats ? ` · ${fmtDuration(w.stats.durationSec)}` : ''}
          </span>
        </span>
        <ChevronRight aria-hidden className="size-4 text-muted" />
      </Link>
    </section>
  )
}
