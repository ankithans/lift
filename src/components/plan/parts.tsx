/** Pieces shared by the Today and Plan screens. */
import { useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { CalendarCheck2, Check, Pencil, Play, Sparkles, Zap } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { ConnectCalendarButton, useCalendarStatus } from '#/components/calendar/CalendarConnection'
import { alpha, areaColor, clock, duration } from '#/components/plan/colors'
import { WEEKDAY_SHORT } from '#/components/plan/fields'
import { useUndoable, type DayBlock, type DayData } from '#/components/plan/sheets'
import type { TLBlock } from '#/components/plan/Timeline'
import { DayDial } from '#/components/plan/DayDial'
import { ClockFace, isFace, type FaceBlock } from '#/components/plan/ClockFaces'
import { tap } from '#/lib/haptics'
import { dateKey, fromDateKey } from '#/lib/time'
import { useNow } from '#/lib/useNow'
import { useWhoop } from '#/components/whoop/useWhoop'

export const shiftDate = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00`)
  d.setDate(d.getDate() + n)
  return dateKey(d.getTime())
}
export const weekdayOf = (date: string) => new Date(`${date}T12:00:00`).getDay()
export const weekStart = (date: string, startsOn: number) => shiftDate(date, -((weekdayOf(date) - startsOn + 7) % 7))
export const minutesNow = (at: number) => {
  const d = new Date(at)
  return d.getHours() * 60 + d.getMinutes()
}

export function useIsDesktop() {
  const [desktop, setDesktop] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches,
  )
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)')
    const on = () => setDesktop(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return desktop
}

export function dayTitle(date: string, today: string) {
  if (date === today) return 'Today'
  if (date === shiftDate(today, 1)) return 'Tomorrow'
  if (date === shiftDate(today, -1)) return 'Yesterday'
  return new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(fromDateKey(date))
}

export type Week = NonNullable<ReturnType<typeof useQuery<typeof api.planner.week>>>

export function findInWeek(week: Week | undefined, date: string, key: string) {
  return (week?.days.find((d) => d.date === date)?.blocks.find((b) => b.key === key) as DayBlock | undefined) ?? null
}

export function weekLabel(start: string) {
  const a = fromDateKey(start)
  const b = fromDateKey(shiftDate(start, 6))
  const f = (t: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, o).format(t)
  return new Date(a).getMonth() === new Date(b).getMonth()
    ? `${f(a, { day: 'numeric' })}–${f(b, { day: 'numeric', month: 'short' })}`
    : `${f(a, { day: 'numeric', month: 'short' })} – ${f(b, { day: 'numeric', month: 'short' })}`
}

// ---------------------------------------------------------------------------

export function SyncPill({ compact = false }: { compact?: boolean }) {
  const status = useCalendarStatus()
  if (status === undefined) return null
  if (!status?.connected) {
    return compact ? (
      <ConnectCalendarButton className="icon-btn ml-auto size-10 [&>svg]:size-[18px]" label="" />
    ) : (
      <ConnectCalendarButton className="chip ml-auto h-9" label="Sync to Google Calendar" />
    )
  }
  if (compact) {
    return (
      <a
        href="https://calendar.google.com/calendar/r"
        target="_blank"
        rel="noreferrer"
        aria-label="Open Google Calendar"
        className={`icon-btn ml-auto size-10 ${status.error ? 'text-warning' : ''}`}
      >
        <CalendarCheck2 className="size-[18px]" />
      </a>
    )
  }
  return (
    <a
      href="https://calendar.google.com/calendar/r"
      target="_blank"
      rel="noreferrer"
      className={`ml-auto flex h-9 items-center gap-1.5 rounded-full px-3 text-[12.5px] ${status.error ? 'text-warning' : 'text-subtle'} hover:text-ink`}
      title={
        status.error ??
        (status.lastSyncedAt ? `Synced ${new Date(status.lastSyncedAt).toLocaleTimeString()}` : 'Syncing')
      }
    >
      <CalendarCheck2 className="size-4" />
      {status.status === 'reconnect'
        ? 'Reconnect calendar'
        : status.error
          ? 'Calendar needs attention'
          : status.syncing
            ? 'Syncing…'
            : 'In Google Calendar'}
    </a>
  )
}

export function WeekStrip({
  week,
  date,
  today,
  onPick,
}: {
  week: Week | undefined
  date: string
  today: string
  onPick: (d: string) => void
}) {
  return (
    <div className="mb-5 grid grid-cols-7 gap-1">
      {(week?.days ?? []).map((d) => {
        const on = d.date === date
        const live = d.blocks.filter((b) => b.status !== 'skipped')
        const total = live.reduce((n, b) => n + (b.end - b.start), 0) || 1
        return (
          <button
            key={d.date}
            onClick={() => onPick(d.date)}
            className={`press flex flex-col items-center rounded-2xl py-2 ${on ? 'bg-raised' : ''}`}
            aria-pressed={on}
            aria-label={d.date}
          >
            <span className={`text-[11px] font-[600] ${d.date === today ? 'text-accent' : 'text-subtle'}`}>
              {WEEKDAY_SHORT[weekdayOf(d.date)].slice(0, 2)}
            </span>
            <span className={`num mt-0.5 text-[17px] font-[640] ${d.date === today && !on ? 'text-accent' : ''}`}>
              {Number(d.date.slice(8))}
            </span>
            <span className="mt-1.5 flex h-1 w-8 overflow-hidden rounded-full bg-line">
              {d.mode === 'off'
                ? null
                : live.map((b) => (
                    <span
                      key={b.key}
                      style={{ width: `${((b.end - b.start) / total) * 100}%`, background: areaColor(b.area?.colorId) }}
                    />
                  ))}
            </span>
          </button>
        )
      })}
    </div>
  )
}

export function toTL(
  blocks: DayBlock[],
  col: number,
  date: string,
  today: string,
  nowMin: number,
  nowKey?: string | null,
): TLBlock[] {
  return blocks
    .filter((b) => b.status !== 'skipped')
    .map((b) => ({
      id: `${date}|${b.key}`,
      col,
      start: b.start,
      end: b.end,
      title: b.title,
      detail: b.intent ?? null,
      colorId: b.area?.colorId,
      done: b.status === 'done',
      past: date < today || (date === today && b.end <= nowMin),
      fixed: b.fixed,
      workout: b.kind === 'workout',
      movable: !(b.kind === 'workout' && b.workout?.workoutId) && date >= today,
      highlight: b.key === nowKey,
    }))
}

export function useDialSize(desktop: boolean) {
  const calc = () =>
    typeof window === 'undefined'
      ? 340
      : desktop
        ? Math.round(Math.max(380, Math.min(540, window.innerHeight - 320, window.innerWidth * 0.28)))
        : Math.max(260, Math.min(window.innerWidth - 48, 380))
  const [size, setSize] = useState(calc)
  useEffect(() => {
    const on = () => setSize(calc())
    on()
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop])
  return size
}

/** The live 24-hour clock for a day: ticks every second when it's today. */
export function LiveDial({
  day,
  isToday,
  size,
  onOpen,
  after,
}: {
  day: DayData
  isToday: boolean
  size: number
  onOpen: (key: string) => void
  after?: string | null
}) {
  const now = useNow(1000, isToday)
  const d = new Date(now)
  const nowMin = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60
  const live = day.blocks.filter((b) => b.status !== 'skipped')
  const current = isToday ? live.find((b) => b.start <= nowMin && b.end > nowMin) : undefined
  const next = isToday ? live.filter((b) => b.start > nowMin).sort((a, b) => a.start - b.start)[0] : undefined
  const planned = live.reduce((n, b) => n + (b.end - b.start), 0)
  const big = size * 0.165
  return (
    <DayDial
      blocks={day.blocks.map((b) => ({
        key: b.key,
        start: b.start,
        end: b.end,
        title: b.title,
        colorId: b.area?.colorId,
        status: b.status,
      }))}
      busy={day.busy}
      nowMin={isToday ? nowMin : null}
      size={size}
      seconds={false}
      onTapBlock={onOpen}
      center={
        isToday ? (
          <div className="text-center" style={{ maxWidth: size * 0.52 }}>
            <div className="num font-[640] leading-none tracking-[-0.04em]" style={{ fontSize: big }}>
              {d.getHours()}:{String(d.getMinutes()).padStart(2, '0')}
              <span className="text-subtle" style={{ fontSize: big * 0.34 }}>
                :{String(d.getSeconds()).padStart(2, '0')}
              </span>
            </div>
            {current ? (
              <>
                <div
                  className="mt-2 truncate font-[620]"
                  style={{ color: areaColor(current.area?.colorId), fontSize: Math.max(13, size * 0.05) }}
                >
                  {current.title}
                </div>
                <div className="num text-muted" style={{ fontSize: Math.max(11, size * 0.036) }}>
                  {duration(Math.ceil(current.end - nowMin))} left
                </div>
              </>
            ) : next ? (
              <>
                <div className="mt-2 text-muted" style={{ fontSize: Math.max(12, size * 0.04) }}>
                  Free · next in {duration(Math.ceil(next.start - nowMin))}
                </div>
                <div
                  className="truncate font-[600]"
                  style={{ color: areaColor(next.area?.colorId), fontSize: Math.max(12, size * 0.042) }}
                >
                  {next.title}
                </div>
              </>
            ) : (
              <>
                <div className="mt-2 font-[600] text-ink/90" style={{ fontSize: Math.max(13, size * 0.045) }}>
                  Day done
                </div>
                {after && (
                  <div className="truncate text-muted" style={{ fontSize: Math.max(11, size * 0.035) }}>
                    {after}
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="text-center">
            <div className="font-[640] tracking-[-0.03em]" style={{ fontSize: size * 0.09 }}>
              {new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(fromDateKey(day.date))}
            </div>
            <div className="num text-muted" style={{ fontSize: Math.max(12, size * 0.04) }}>
              {duration(planned)} planned
            </div>
          </div>
        )
      }
    />
  )
}

/** Actions for what's on right now, under the clock. */
export function NowActions({
  day,
  nowMin,
  onOpen,
  onAdjust,
}: {
  day: DayData
  nowMin: number
  onOpen: (key: string) => void
  onAdjust: () => void
}) {
  const update = useMutation(api.planner.updateBlock)
  const extend = useMutation(api.planner.extendBlock)
  const startWorkout = useMutation(api.workouts.start)
  const navigate = useNavigate()
  const undoable = useUndoable()
  const now = day.blocks.find((b) => b.status !== 'skipped' && b.start <= nowMin && b.end > nowMin)
  if (!now) return null
  const workout = now.kind === 'workout' ? now.workout : null
  return (
    <div className="mt-4 flex items-center gap-2">
      <button onClick={() => onOpen(now.key)} className="press min-w-0 flex-1 text-left">
        <div className="truncate text-[13px] text-muted">
          {now.intent ? (
            `→ ${now.intent}`
          ) : (
            <span className="inline-flex items-center gap-1">
              <Pencil className="size-3" /> What exactly?
            </span>
          )}
        </div>
      </button>
      {workout && !workout.workoutId && workout.programDayId ? (
        <button
          className="btn btn-primary btn-sm"
          onClick={async () => {
            await startWorkout({ programDayId: workout.programDayId! })
            navigate({ to: '/workout' })
          }}
        >
          <Play className="size-4 fill-current" /> Start
        </button>
      ) : workout?.status === 'active' ? (
        <button className="btn btn-primary btn-sm" onClick={() => navigate({ to: '/workout' })}>
          <Play className="size-4 fill-current" /> Resume
        </button>
      ) : (
        <button
          className="btn btn-primary btn-sm"
          disabled={now.status === 'done'}
          onClick={() =>
            void undoable(
              day.date,
              day.snapshot,
              () => update({ date: day.date, key: now.key, status: 'done' }),
              `${now.title} done`,
            )
          }
        >
          <Check className="size-4" strokeWidth={2.6} /> Done
        </button>
      )}
      <button
        className="btn btn-secondary btn-sm px-3.5"
        onClick={() =>
          void undoable(
            day.date,
            day.snapshot,
            () => extend({ date: day.date, key: now.key, minutes: 15 }),
            `${now.title} +15 min, the rest of the day moved`,
          )
        }
      >
        +15
      </button>
      <button className="btn btn-secondary btn-sm px-3" aria-label="Adjust the day" onClick={onAdjust}>
        <Zap className="size-4" />
      </button>
    </div>
  )
}

/** Morning check-in: energy (and WHOOP recovery) → suggest a minimum day when low. */
export function CheckIn({
  day,
  date,
  nowMin,
  onAdjust,
}: {
  day: DayData
  date: string
  nowMin: number
  onAdjust: () => void
}) {
  const checkIn = useMutation(api.planner.checkIn)
  const setMode = useMutation(api.planner.setDayMode)
  const undoable = useUndoable()
  const today = fromDateKey(date)
  const whoop = useWhoop(today - 12 * 3600_000, today + 12 * 3600_000)
  const recovery = whoop.data?.today?.metrics.recovery ?? null
  const low = (day.energy !== null && day.energy <= 2) || (recovery !== null && recovery < 34)
  if (day.mode !== 'normal') return null
  if (day.energy === null && nowMin < 14 * 60) {
    return (
      <section className="mb-4 rounded-[20px] bg-surface p-4 animate-rise">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[15px] font-[620]">How's your energy?</h2>
          {recovery !== null && (
            <span className="num text-[12.5px] text-muted">WHOOP recovery {Math.round(recovery)}%</span>
          )}
        </div>
        <div className="mt-3 grid grid-cols-5 gap-2">
          {['😵', '🥱', '🙂', '😄', '🔥'].map((e, i) => (
            <button
              key={e}
              aria-label={`Energy ${i + 1} of 5`}
              className="press grid h-12 place-items-center rounded-xl bg-raised text-[22px]"
              onClick={() => {
                tap()
                void checkIn({ date, energy: i + 1 })
              }}
            >
              {e}
            </button>
          ))}
        </div>
      </section>
    )
  }
  if (low && nowMin < 18 * 60) {
    return (
      <section className="mb-4 flex items-center gap-3 rounded-[20px] bg-surface p-4 animate-rise">
        <Sparkles className="size-5 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-[600]">Low tank today</div>
          <div className="text-[13px] leading-[18px] text-muted">
            A minimum day keeps the streak without burning you out. Never miss twice.
          </div>
        </div>
        <div className="flex shrink-0 flex-col gap-1">
          <button
            className="btn btn-primary btn-sm h-9 px-3 text-[13px]"
            onClick={() =>
              void undoable(
                date,
                day.snapshot,
                () => setMode({ date, mode: 'minimum', nowMin }),
                'Minimum day. Small wins count.',
              )
            }
          >
            Go minimum
          </button>
          <button className="h-8 text-[12px] text-muted" onClick={onAdjust}>
            Other options
          </button>
        </div>
      </section>
    )
  }
  return null
}

export function NowCard({
  day,
  nowMin,
  onOpen,
  onAdjust,
  panel,
}: {
  day: DayData | undefined
  nowMin: number
  onOpen: (key: string) => void
  onAdjust: () => void
  panel?: boolean
}) {
  const update = useMutation(api.planner.updateBlock)
  const extend = useMutation(api.planner.extendBlock)
  const startWorkout = useMutation(api.workouts.start)
  const navigate = useNavigate()
  const undoable = useUndoable()
  const date = day?.date ?? ''
  const { now, next } = useMemo(() => {
    const live = (day?.blocks ?? []).filter((b) => b.status !== 'skipped').sort((a, b) => a.start - b.start)
    const now = live.find((b) => b.start <= nowMin && b.end > nowMin) ?? null
    const next = live.find((b) => b.start >= (now ? now.end : nowMin) && b !== now) ?? null
    return { now, next }
  }, [day, nowMin])
  if (!day) return null

  if (!now) {
    const until = next ? next.start - nowMin : null
    return (
      <section className={`${panel ? '' : 'mb-5'} rounded-[22px] bg-surface p-5`}>
        <div className="text-[12px] font-[650] uppercase tracking-[0.08em] text-subtle">Now</div>
        <div className="mt-1 text-[22px] font-[640] tracking-[-0.02em]">
          {next ? 'Free time' : nowMin >= 20 * 60 ? 'Wind down' : 'Nothing planned'}
        </div>
        {next && (
          <button onClick={() => onOpen(next.key)} className="mt-3 flex w-full items-center gap-3 text-left">
            <span className="h-9 w-1 rounded-full" style={{ background: areaColor(next.area?.colorId) }} />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] text-muted">
                Next{until !== null ? ` in ${duration(until)}` : ''} · {clock(next.start)}
              </span>
              <span className="block truncate text-[15px] font-[580]">{next.title}</span>
            </span>
          </button>
        )}
      </section>
    )
  }

  const color = areaColor(now.area?.colorId)
  const left = now.end - nowMin
  const progress = (nowMin - now.start) / Math.max(1, now.end - now.start)
  const workout = now.kind === 'workout' ? now.workout : null
  return (
    <section
      className={`${panel ? '' : 'mb-5'} relative overflow-hidden rounded-[22px] p-5`}
      style={{ background: `linear-gradient(160deg, ${alpha(color, 0.22)}, ${alpha(color, 0.07)} 70%)` }}
    >
      <div className="flex items-center gap-2 text-[12px] font-[650] uppercase tracking-[0.08em]" style={{ color }}>
        <span className="relative flex size-2">
          <span
            className="absolute inline-flex size-full animate-ping rounded-full opacity-60"
            style={{ background: color }}
          />
          <span className="relative inline-flex size-2 rounded-full" style={{ background: color }} />
        </span>
        Now · {now.area?.name}
        <span className="num ml-auto normal-case tracking-normal text-ink/80">{duration(left)} left</span>
      </div>
      <button onClick={() => onOpen(now.key)} className="mt-2 block w-full text-left">
        <div className="text-[24px] font-[660] leading-[29px] tracking-[-0.025em]">{now.title}</div>
        <div className={`mt-1 text-[14.5px] leading-5 ${now.intent ? 'text-ink/85' : 'text-muted'}`}>
          {now.intent ? (
            `→ ${now.intent}`
          ) : (
            <span className="inline-flex items-center gap-1">
              <Pencil className="size-3.5" /> Add what exactly you'll do
            </span>
          )}
        </div>
      </button>
      {now.todos && now.todos.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {now.todos.map((t, i) => (
            <li key={i}>
              <button
                className="flex items-center gap-2 text-left text-[14px]"
                onClick={() =>
                  void update({
                    date,
                    key: now.key,
                    todos: now.todos!.map((x, j) => (j === i ? { ...x, done: !x.done } : x)),
                  })
                }
              >
                <span
                  className={`grid size-5 place-items-center rounded-md border ${t.done ? 'border-transparent' : 'border-ink/40'}`}
                  style={t.done ? { background: color } : undefined}
                >
                  {t.done && <Check className="size-3.5 text-black" strokeWidth={3} />}
                </span>
                <span className={t.done ? 'text-muted line-through' : ''}>{t.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 h-1 overflow-hidden rounded-full bg-black/40">
        <div
          className="h-full rounded-full transition-[width] duration-700"
          style={{ width: `${Math.min(100, progress * 100)}%`, background: color }}
        />
      </div>
      <div className="mt-4 flex gap-2">
        {workout && !workout.workoutId && workout.programDayId ? (
          <button
            className="btn btn-primary btn-sm flex-1"
            onClick={async () => {
              await startWorkout({ programDayId: workout.programDayId! })
              navigate({ to: '/workout' })
            }}
          >
            <Play className="size-4 fill-current" /> Start workout
          </button>
        ) : workout?.status === 'active' ? (
          <button className="btn btn-primary btn-sm flex-1" onClick={() => navigate({ to: '/workout' })}>
            <Play className="size-4 fill-current" /> Resume
          </button>
        ) : (
          <button
            className="btn btn-primary btn-sm flex-1"
            disabled={now.status === 'done'}
            onClick={() =>
              void undoable(
                date,
                day.snapshot,
                () => update({ date, key: now.key, status: 'done' }),
                `${now.title} done`,
              )
            }
          >
            <Check className="size-4" strokeWidth={2.6} /> {now.status === 'done' ? 'Done' : 'Done'}
          </button>
        )}
        <button
          className="btn btn-secondary btn-sm px-4"
          onClick={() =>
            void undoable(
              date,
              day.snapshot,
              () => extend({ date, key: now.key, minutes: 15 }),
              `${now.title} +15 min, rest of the day pushed`,
            )
          }
        >
          +15
        </button>
        <button className="btn btn-secondary btn-sm px-4" aria-label="Adjust the day" onClick={onAdjust}>
          <Zap className="size-4" />
        </button>
      </div>
      {next && (
        <button
          onClick={() => onOpen(next.key)}
          className="mt-4 flex w-full items-center gap-2 border-t border-white/10 pt-3 text-left text-[13px] text-muted"
        >
          <span className="size-2 rounded-full" style={{ background: areaColor(next.area?.colorId) }} />
          Next {clock(next.start)} · <span className="truncate text-ink/90">{next.title}</span>
        </button>
      )}
    </section>
  )
}

export function NowPanel({
  day,
  today,
  nowMin,
  onOpen,
  onAdjust,
}: {
  day: DayData | undefined
  today: string
  nowMin: number
  onOpen: (key: string) => void
  onAdjust: () => void
}) {
  const fallback = useQuery(api.planner.day, day ? 'skip' : { date: today })
  const d = day ?? fallback
  return (
    <>
      {d && <CheckIn day={d} date={today} nowMin={nowMin} onAdjust={onAdjust} />}
      <NowCard day={d} nowMin={nowMin} onOpen={onOpen} onAdjust={onAdjust} panel />
    </>
  )
}

export function Scoreboard({
  week,
  className = '',
  variant = 'card',
}: {
  week: Week | undefined
  className?: string
  variant?: 'card' | 'strip'
}) {
  if (!week) return null
  const rows = week.scoreboard.filter((r) => r.plannedMin > 0)
  if (!rows.length) return null
  const max = Math.max(...rows.map((r) => r.plannedMin))
  const done = rows.reduce((n, r) => n + r.doneMin, 0)
  const planned = rows.reduce((n, r) => n + r.plannedMin, 0)
  if (variant === 'strip') {
    return (
      <section
        aria-label="This week"
        className={`flex flex-wrap items-center gap-x-8 gap-y-3 rounded-[16px] bg-surface px-4 py-3 ${className}`}
      >
        <div className="shrink-0">
          <div className="text-[13px] font-[620]">This week</div>
          <div className="num text-[12px] text-muted">
            {duration(done)} of {duration(planned)}
          </div>
        </div>
        {rows.map((r) => (
          <div key={r.areaId} className="min-w-[150px] flex-1">
            <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
              <span className="truncate font-[560]">{r.name}</span>
              <span className="num shrink-0 text-muted">
                {(r.doneMin / 60).toFixed(1)} / {(r.plannedMin / 60).toFixed(1)}h
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-raised">
              <div
                className="h-full rounded-full"
                style={{ width: `${(r.doneMin / Math.max(1, r.plannedMin)) * 100}%`, background: areaColor(r.colorId) }}
              />
            </div>
          </div>
        ))}
      </section>
    )
  }
  return (
    <section className={`rounded-[20px] bg-surface p-4 ${className}`}>
      <div className="flex items-baseline justify-between">
        <h2 className="text-[15px] font-[620]">This week</h2>
        <span className="num text-[12.5px] text-muted">
          {duration(done)} of {duration(planned)}
        </span>
      </div>
      <div className="mt-3 space-y-3">
        {rows.map((r) => {
          const c = areaColor(r.colorId)
          return (
            <div key={r.areaId}>
              <div className="flex items-baseline justify-between text-[13px]">
                <span className="font-[560]">{r.name}</span>
                <span className="num text-muted">
                  {(r.doneMin / 60).toFixed(1)} / {(r.plannedMin / 60).toFixed(1)} h
                </span>
              </div>
              <div
                className="mt-1.5 h-2 overflow-hidden rounded-full bg-raised"
                style={{ width: `${Math.max(18, (r.plannedMin / max) * 100)}%` }}
              >
                <div
                  className="h-full rounded-full"
                  style={{ width: `${(r.doneMin / Math.max(1, r.plannedMin)) * 100}%`, background: c }}
                />
              </div>
            </div>
          )
        })}
      </div>
      <p className="mt-3 text-[11.5px] leading-4 text-subtle">
        Ended blocks count as done unless you skip them. Lead measures, not to-do lists.
      </p>
    </section>
  )
}

/** This week per area as small progress rings: done out of planned hours. Light, no card. */
export function WeekPulse({ week, className = '' }: { week: Week | undefined; className?: string }) {
  if (!week) return null
  const rows = week.scoreboard.filter((r) => r.plannedMin > 0)
  if (!rows.length) return null
  const done = rows.reduce((n, r) => n + r.doneMin, 0)
  const planned = rows.reduce((n, r) => n + r.plannedMin, 0)
  return (
    <section aria-label="This week" className={className}>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-[12px] font-[650] uppercase tracking-[0.08em] text-subtle">This week</h2>
        <span className="num text-[12px] text-subtle">
          {duration(done)} of {duration(planned)}
        </span>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-x-4 gap-y-3">
        {rows.map((r) => {
          const c = areaColor(r.colorId)
          const f = Math.min(1, r.doneMin / Math.max(1, r.plannedMin))
          const R = 13,
            C = 2 * Math.PI * R
          return (
            <div key={r.areaId} className="flex min-w-0 items-center gap-2.5">
              <svg viewBox="0 0 34 34" className="size-[34px] shrink-0" aria-hidden>
                <circle cx="17" cy="17" r={R} fill="none" stroke={alpha(c, 0.18)} strokeWidth="4" />
                <circle
                  cx="17"
                  cy="17"
                  r={R}
                  fill="none"
                  stroke={c}
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={C}
                  strokeDashoffset={C * (1 - f)}
                  transform="rotate(-90 17 17)"
                />
              </svg>
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-[580]">{r.name}</span>
                <span className="num block text-[11.5px] text-subtle">
                  {(r.doneMin / 60).toFixed(1)} / {(r.plannedMin / 60).toFixed(1)}h
                </span>
              </span>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** Day blocks in the shape the clock faces draw. */
export function toFaceBlocks(blocks: DayData['blocks']): FaceBlock[] {
  return blocks.map((b) => ({
    key: b.key,
    start: b.start,
    end: b.end,
    title: b.title,
    intent: b.intent ?? null,
    color: areaColor(b.area?.colorId),
    area: b.area?.name ?? null,
    status: b.status,
  }))
}

/** Today's live clock in the face picked in Settings (Classic by default). Ticks every second. */
export function LiveClock({
  day,
  size,
  onOpen,
  after,
  face,
}: {
  day: DayData
  size: number
  onOpen: (key: string) => void
  after?: string | null
  face?: string | null
}) {
  const now = useNow(1000)
  const d = new Date(now)
  const nowMin = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60
  const blocks = useMemo(() => toFaceBlocks(day.blocks), [day.blocks])
  return (
    <ClockFace
      face={isFace(face) ? face : 'classic'}
      blocks={blocks}
      busy={day.busy}
      nowMin={nowMin}
      size={size}
      dateLabel={new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(now)}
      after={after}
      onOpen={onOpen}
    />
  )
}
