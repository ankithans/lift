import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { CalendarCheck2, CalendarDays, Check, ChevronLeft, ChevronRight, Moon, Pencil, Play, Plus, RotateCcw, Sparkles, Zap } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { PageHeader } from '#/components/PageHeader'
import { BlockSkeleton } from '#/components/Skeletons'
import { ConnectCalendarButton, useCalendarReturnNotice, useCalendarStatus } from '#/components/calendar/CalendarConnection'
import { alpha, areaColor, clock, duration, span } from '#/components/plan/colors'
import { WEEKDAY_SHORT, type Area } from '#/components/plan/fields'
import {
  AdjustSheet, AreaSheet, BlockSheet, CloseoutSheet, RhythmBlockSheet, useUndoable, type DayBlock, type DayData, type RhythmBlock,
} from '#/components/plan/sheets'
import { Timeline, type TLBlock, type TLColumn } from '#/components/plan/Timeline'
import { tap } from '#/lib/haptics'
import { useMe } from '#/lib/me'
import { dateKey, fromDateKey } from '#/lib/time'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'
import { useWhoop } from '#/components/whoop/useWhoop'

type View = 'day' | 'week' | 'rhythm'

export const Route = createFileRoute('/_app/plan')({
  head: () => ({ meta: [{ title: 'Plan · Lift' }] }),
  validateSearch: (s: Record<string, unknown>): { date?: string; view?: View } => ({
    date: typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? s.date : undefined,
    view: s.view === 'week' || s.view === 'rhythm' || s.view === 'day' ? s.view : undefined,
  }),
  component: Plan,
})

const shiftDate = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00`)
  d.setDate(d.getDate() + n)
  return dateKey(d.getTime())
}
const weekdayOf = (date: string) => new Date(`${date}T12:00:00`).getDay()
const weekStart = (date: string, startsOn: number) => shiftDate(date, -((weekdayOf(date) - startsOn + 7) % 7))
const minutesNow = (at: number) => {
  const d = new Date(at)
  return d.getHours() * 60 + d.getMinutes()
}

function useIsDesktop() {
  const [desktop, setDesktop] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)')
    const on = () => setDesktop(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return desktop
}

function dayTitle(date: string, today: string) {
  if (date === today) return 'Today'
  if (date === shiftDate(today, 1)) return 'Tomorrow'
  if (date === shiftDate(today, -1)) return 'Yesterday'
  return new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(fromDateKey(date))
}

function Plan() {
  const me = useMe()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: '/plan' })
  const desktop = useIsDesktop()
  const now = useNow(30_000)
  const today = dateKey(now)
  const nowMin = minutesNow(now)
  const date = search.date ?? today
  const view: View = search.view ?? (desktop ? 'week' : 'day')
  const startsOn = me.profile?.weekStartsOn ?? 1
  const wStart = weekStart(date, startsOn)
  useCalendarReturnNotice()

  const rhythm = useQuery(api.planner.rhythm)
  const week = useQuery(api.planner.week, { start: wStart, today, nowMin: Math.floor(nowMin / 30) * 30 })
  const day = useQuery(api.planner.day, { date })
  const tomorrow = useQuery(api.planner.day, date === today ? { date: shiftDate(today, 1) } : 'skip')
  const areas: Area[] = rhythm?.areas ?? []

  const [sheet, setSheet] = useState<
    | null
    | { t: 'block'; date: string; key: string }
    | { t: 'new'; date: string; start: number; end: number }
    | { t: 'adjust' }
    | { t: 'closeout' }
  >(null)

  const go = (patch: { date?: string; view?: View }) => navigate({ search: (s: { date?: string; view?: View }) => ({ ...s, ...patch }), replace: true })

  // Keyboard (desktop): t today, ←/→ move, n new, a adjust.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || el.closest('input, textarea, [contenteditable="true"], [role="dialog"]')) return
      const step = view === 'week' ? 7 : 1
      if (e.key === 't') go({ date: today })
      else if (e.key === 'ArrowRight' || e.key === 'k') go({ date: shiftDate(date, step) })
      else if (e.key === 'ArrowLeft' || e.key === 'j') go({ date: shiftDate(date, -step) })
      else if (e.key === 'a') setSheet({ t: 'adjust' })
      else if (e.key === 'n') {
        const s = date === today ? Math.ceil(nowMin / 15) * 15 : 9 * 60
        setSheet({ t: 'new', date, start: s, end: s + 60 })
      } else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (rhythm === undefined) {
    return (
      <main className="page">
        <PageHeader title="Plan" />
        <div className="space-y-3"><BlockSkeleton h={140} /><BlockSkeleton h={480} /></div>
      </main>
    )
  }
  if (areas.length === 0) return <EmptyPlanner />

  const editing = sheet?.t === 'block' ? (sheet.date === date ? day : undefined)?.blocks.find((b) => b.key === sheet.key) ?? findInWeek(week, sheet.date, sheet.key) : null
  const sheetDay = sheet && 'date' in sheet ? (sheet.date === date ? day : undefined) : day

  return (
    <main className={`page ${view !== 'day' || desktop ? 'page-wide' : ''}`}>
      <PageHeader
        eyebrow={view === 'rhythm' ? 'The rhythm every day starts from' : new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(fromDateKey(date))}
        title={view === 'rhythm' ? 'Usual week' : view === 'week' ? weekLabel(wStart) : dayTitle(date, today)}
        compactTitle={view === 'rhythm' ? 'Usual week' : view === 'week' ? 'Week' : dayTitle(date, today)}
        action={
          view !== 'rhythm' ? (
            <button className="icon-btn" aria-label="Adjust the day (a)" onClick={() => setSheet({ t: 'adjust' })}>
              <Zap className="size-5" />
            </button>
          ) : undefined
        }
      />

      <div className="-mt-3 mb-4 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="View" className="flex rounded-full bg-surface p-1">
          {(desktop ? (['day', 'week', 'rhythm'] as const) : (['day', 'rhythm'] as const)).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => go({ view: v })}
              className={`press h-9 rounded-full px-4 text-[13.5px] font-[580] ${view === v ? 'bg-raised text-ink' : 'text-muted hover:text-ink'}`}
            >
              {v === 'day' ? 'Day' : v === 'week' ? 'Week' : 'Usual week'}
            </button>
          ))}
        </div>
        {view !== 'rhythm' && (
          <div className="flex items-center">
            <button className="icon-btn size-10" aria-label={view === 'week' ? 'Previous week' : 'Previous day'} onClick={() => go({ date: shiftDate(date, view === 'week' ? -7 : -1) })}>
              <ChevronLeft className="size-5" />
            </button>
            {date !== today && (
              <button className="chip h-9" onClick={() => go({ date: today })}>Today</button>
            )}
            <button className="icon-btn size-10" aria-label={view === 'week' ? 'Next week' : 'Next day'} onClick={() => go({ date: shiftDate(date, view === 'week' ? 7 : 1) })}>
              <ChevronRight className="size-5" />
            </button>
          </div>
        )}
        <SyncPill />
      </div>

      {view === 'rhythm' ? (
        <RhythmEditor areas={areas} blocks={rhythm.blocks} desktop={desktop} startsOn={startsOn} />
      ) : view === 'week' ? (
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-6">
          <WeekGrid
            week={week}
            today={today}
            nowMin={nowMin}
            onTap={(d, key) => (d === date ? setSheet({ t: 'block', date: d, key }) : (go({ date: d }), setSheet({ t: 'block', date: d, key })))}
            onEmpty={(d, m) => { go({ date: d }); setSheet({ t: 'new', date: d, start: m, end: m + 60 }) }}
          />
          <aside className="mt-6 space-y-4 lg:sticky lg:top-20 lg:mt-0 lg:self-start">
            {date === today || wStart === weekStart(today, startsOn) ? (
              <NowPanel day={date === today ? day : undefined} today={today} nowMin={nowMin} onOpen={(key) => setSheet({ t: 'block', date: today, key })} onAdjust={() => setSheet({ t: 'adjust' })} />
            ) : null}
            <Scoreboard week={week} />
          </aside>
        </div>
      ) : (
        <div className={desktop ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-6' : ''}>
          <div>
            {!desktop && <WeekStrip week={week} date={date} today={today} onPick={(d) => go({ date: d })} />}
            <DayView
              day={day}
              date={date}
              today={today}
              nowMin={nowMin}
              desktop={desktop}
              onOpen={(key) => setSheet({ t: 'block', date, key })}
              onNew={(start) => setSheet({ t: 'new', date, start, end: start + 60 })}
              onAdjust={() => setSheet({ t: 'adjust' })}
              onCloseout={() => setSheet({ t: 'closeout' })}
              onSwipe={(dir) => go({ date: shiftDate(date, dir) })}
            />
            {!desktop && <Scoreboard week={week} className="mt-8" />}
          </div>
          {desktop && (
            <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
              <NowPanel day={date === today ? day : undefined} today={today} nowMin={nowMin} onOpen={(key) => setSheet({ t: 'block', date: today, key })} onAdjust={() => setSheet({ t: 'adjust' })} />
              <Scoreboard week={week} />
            </aside>
          )}
        </div>
      )}

      <BlockSheet
        open={sheet?.t === 'block' || sheet?.t === 'new'}
        onClose={() => setSheet(null)}
        date={sheet && 'date' in sheet ? sheet.date : date}
        block={sheet?.t === 'block' ? editing ?? null : null}
        draft={sheet?.t === 'new' ? { start: sheet.start, end: sheet.end } : undefined}
        areas={areas}
        day={sheetDay}
      />
      <AdjustSheet
        open={sheet?.t === 'adjust'}
        onClose={() => setSheet(null)}
        date={date}
        day={day}
        isToday={date === today}
        nowMin={nowMin}
        onCloseout={() => setSheet({ t: 'closeout' })}
        onEditRhythm={() => go({ view: 'rhythm' })}
      />
      <CloseoutSheet open={sheet?.t === 'closeout'} onClose={() => setSheet(null)} date={date} day={day} tomorrow={tomorrow} />
    </main>
  )
}

type Week = NonNullable<ReturnType<typeof useQuery<typeof api.planner.week>>>

function findInWeek(week: Week | undefined, date: string, key: string) {
  return (week?.days.find((d) => d.date === date)?.blocks.find((b) => b.key === key) as DayBlock | undefined) ?? null
}

function weekLabel(start: string) {
  const a = fromDateKey(start)
  const b = fromDateKey(shiftDate(start, 6))
  const f = (t: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, o).format(t)
  return new Date(a).getMonth() === new Date(b).getMonth() ? `${f(a, { day: 'numeric' })}–${f(b, { day: 'numeric', month: 'short' })}` : `${f(a, { day: 'numeric', month: 'short' })} – ${f(b, { day: 'numeric', month: 'short' })}`
}

// ---------------------------------------------------------------------------

function SyncPill() {
  const status = useCalendarStatus()
  if (status === undefined) return null
  if (!status?.connected) {
    return <ConnectCalendarButton className="chip ml-auto h-9" label="Sync to Google Calendar" />
  }
  return (
    <a
      href="https://calendar.google.com/calendar/r"
      target="_blank"
      rel="noreferrer"
      className={`ml-auto flex h-9 items-center gap-1.5 rounded-full px-3 text-[12.5px] ${status.error ? 'text-warning' : 'text-subtle'} hover:text-ink`}
      title={status.error ?? (status.lastSyncedAt ? `Synced ${new Date(status.lastSyncedAt).toLocaleTimeString()}` : 'Syncing')}
    >
      <CalendarCheck2 className="size-4" />
      {status.status === 'reconnect' ? 'Reconnect calendar' : status.error ? 'Calendar needs attention' : status.syncing ? 'Syncing…' : 'In Google Calendar'}
    </a>
  )
}

function WeekStrip({ week, date, today, onPick }: { week: Week | undefined; date: string; today: string; onPick: (d: string) => void }) {
  return (
    <div className="mb-5 grid grid-cols-7 gap-1">
      {(week?.days ?? []).map((d) => {
        const on = d.date === date
        const live = d.blocks.filter((b) => b.status !== 'skipped')
        const total = live.reduce((n, b) => n + (b.end - b.start), 0) || 1
        return (
          <button key={d.date} onClick={() => onPick(d.date)} className={`press flex flex-col items-center rounded-2xl py-2 ${on ? 'bg-raised' : ''}`} aria-pressed={on} aria-label={d.date}>
            <span className={`text-[11px] font-[600] ${d.date === today ? 'text-accent' : 'text-subtle'}`}>{WEEKDAY_SHORT[weekdayOf(d.date)].slice(0, 2)}</span>
            <span className={`num mt-0.5 text-[17px] font-[640] ${d.date === today && !on ? 'text-accent' : ''}`}>{Number(d.date.slice(8))}</span>
            <span className="mt-1.5 flex h-1 w-8 overflow-hidden rounded-full bg-line">
              {d.mode === 'off' ? null : live.map((b) => (
                <span key={b.key} style={{ width: `${((b.end - b.start) / total) * 100}%`, background: areaColor(b.area?.colorId) }} />
              ))}
            </span>
          </button>
        )
      })}
    </div>
  )
}

function toTL(blocks: DayBlock[], col: number, date: string, today: string, nowMin: number, nowKey?: string | null): TLBlock[] {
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

function DayView({
  day,
  date,
  today,
  nowMin,
  desktop,
  onOpen,
  onNew,
  onAdjust,
  onCloseout,
  onSwipe,
}: {
  day: DayData | undefined
  date: string
  today: string
  nowMin: number
  desktop: boolean
  onOpen: (key: string) => void
  onNew: (start: number) => void
  onAdjust: () => void
  onCloseout: () => void
  onSwipe: (dir: 1 | -1) => void
}) {
  const update = useMutation(api.planner.updateBlock)
  const undoable = useUndoable()
  const touch = useRef<{ x: number; y: number } | null>(null)
  if (!day) return <BlockSkeleton h={520} />
  const isToday = date === today
  const live = day.blocks.filter((b) => b.status !== 'skipped')
  const current = isToday ? live.find((b) => b.start <= nowMin && b.end > nowMin) : undefined
  const skipped = day.blocks.filter((b) => b.status === 'skipped')

  return (
    <div
      onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
      onTouchEnd={(e) => {
        const t = touch.current
        touch.current = null
        if (!t) return
        const dx = e.changedTouches[0].clientX - t.x
        const dy = e.changedTouches[0].clientY - t.y
        if (Math.abs(dx) > 70 && Math.abs(dy) < 40) onSwipe(dx < 0 ? 1 : -1)
      }}
    >
      {isToday && !desktop && (
        <>
          <CheckIn day={day} date={date} nowMin={nowMin} onAdjust={onAdjust} />
          <NowCard day={day} nowMin={nowMin} onOpen={onOpen} onAdjust={onAdjust} />
        </>
      )}
      {isToday && nowMin >= 20 * 60 + 30 && !day.closedAt && (
        <button onClick={onCloseout} className="press mb-4 flex w-full items-center gap-3 rounded-2xl border border-line bg-surface p-4 text-left">
          <Moon className="size-5 text-accent" />
          <span className="flex-1">
            <span className="block text-[15px] font-[600]">Close the day</span>
            <span className="block text-[13px] text-muted">Two minutes: what got done, and tomorrow's first move.</span>
          </span>
          <ChevronRight className="size-4 text-muted" />
        </button>
      )}
      {day.mode !== 'normal' && (
        <div className="mb-4 flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-[14px]">
          <Sparkles className="size-4 text-accent" />
          <span className="flex-1">{day.mode === 'minimum' ? 'Minimum day: small wins keep the streak.' : 'Day off. Rest is part of the plan.'}</span>
          <button className="text-[13px] font-[600] text-accent" onClick={onAdjust}>Change</button>
        </div>
      )}
      {live.length === 0 && (
        <div className="mb-4 rounded-2xl border border-dashed border-line-strong p-6 text-center">
          <CalendarDays className="mx-auto size-6 text-subtle" />
          <p className="mt-2 text-[15px] font-[560]">{day.mode === 'off' ? 'Nothing planned. Enjoy it.' : 'An open day'}</p>
          <p className="mt-1 text-[13px] text-muted">Tap the timeline to add a block, or set up your usual week.</p>
        </div>
      )}
      <Timeline
        columns={[{ key: date, label: null, isToday }]}
        blocks={toTL(day.blocks, 0, date, today, nowMin, current?.key)}
        busy={day.busy.map((b) => ({ ...b, col: 0 }))}
        nowMin={isToday ? nowMin : null}
        nowCol={0}
        pxPerMin={desktop ? 1.05 : 1.15}
        onTapBlock={(id) => onOpen(id.split('|')[1])}
        onTapEmpty={(_, m) => (date >= today ? onNew(m) : undefined)}
        onChange={(id, start, end) => {
          const key = id.split('|')[1]
          const b = day.blocks.find((x) => x.key === key)
          void undoable(date, day.snapshot, () => update({ date, key, start, end }), `${b?.title ?? 'Block'} moved to ${span(start, end)}`)
        }}
      />
      {skipped.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 text-[13px] font-[550] text-muted">Skipped</h3>
          <div className="flex flex-wrap gap-2">
            {skipped.map((b) => (
              <button
                key={b.key}
                className="chip h-9"
                onClick={() => void undoable(date, day.snapshot, () => update({ date, key: b.key, status: 'planned' }), `${b.title} is back on`)}
              >
                <RotateCcw className="size-3.5" /> {b.title}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** Morning check-in: energy (and WHOOP recovery) → suggest a minimum day when low. */
function CheckIn({ day, date, nowMin, onAdjust }: { day: DayData; date: string; nowMin: number; onAdjust: () => void }) {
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
          {recovery !== null && <span className="num text-[12.5px] text-muted">WHOOP recovery {Math.round(recovery)}%</span>}
        </div>
        <div className="mt-3 grid grid-cols-5 gap-2">
          {['😵', '🥱', '🙂', '😄', '🔥'].map((e, i) => (
            <button key={e} aria-label={`Energy ${i + 1} of 5`} className="press grid h-12 place-items-center rounded-xl bg-raised text-[22px]" onClick={() => { tap(); void checkIn({ date, energy: i + 1 }) }}>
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
          <div className="text-[13px] leading-[18px] text-muted">A minimum day keeps the streak without burning you out. Never miss twice.</div>
        </div>
        <div className="flex shrink-0 flex-col gap-1">
          <button className="btn btn-primary btn-sm h-9 px-3 text-[13px]" onClick={() => void undoable(date, day.snapshot, () => setMode({ date, mode: 'minimum', nowMin }), 'Minimum day. Small wins count.')}>Go minimum</button>
          <button className="h-8 text-[12px] text-muted" onClick={onAdjust}>Other options</button>
        </div>
      </section>
    )
  }
  return null
}

function NowCard({ day, nowMin, onOpen, onAdjust, panel }: { day: DayData | undefined; nowMin: number; onOpen: (key: string) => void; onAdjust: () => void; panel?: boolean }) {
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
        <div className="mt-1 text-[22px] font-[640] tracking-[-0.02em]">{next ? 'Free time' : nowMin >= 20 * 60 ? 'Wind down' : 'Nothing planned'}</div>
        {next && (
          <button onClick={() => onOpen(next.key)} className="mt-3 flex w-full items-center gap-3 text-left">
            <span className="h-9 w-1 rounded-full" style={{ background: areaColor(next.area?.colorId) }} />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] text-muted">Next{until !== null ? ` in ${duration(until)}` : ''} · {clock(next.start)}</span>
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
    <section className={`${panel ? '' : 'mb-5'} relative overflow-hidden rounded-[22px] p-5`} style={{ background: `linear-gradient(160deg, ${alpha(color, 0.22)}, ${alpha(color, 0.07)} 70%)` }}>
      <div className="flex items-center gap-2 text-[12px] font-[650] uppercase tracking-[0.08em]" style={{ color }}>
        <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full opacity-60" style={{ background: color }} /><span className="relative inline-flex size-2 rounded-full" style={{ background: color }} /></span>
        Now · {now.area?.name}
        <span className="num ml-auto normal-case tracking-normal text-ink/80">{duration(left)} left</span>
      </div>
      <button onClick={() => onOpen(now.key)} className="mt-2 block w-full text-left">
        <div className="text-[24px] font-[660] leading-[29px] tracking-[-0.025em]">{now.title}</div>
        <div className={`mt-1 text-[14.5px] leading-5 ${now.intent ? 'text-ink/85' : 'text-muted'}`}>
          {now.intent ? `→ ${now.intent}` : <span className="inline-flex items-center gap-1"><Pencil className="size-3.5" /> Add what exactly you'll do</span>}
        </div>
      </button>
      {now.todos && now.todos.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {now.todos.map((t, i) => (
            <li key={i}>
              <button
                className="flex items-center gap-2 text-left text-[14px]"
                onClick={() => void update({ date, key: now.key, todos: now.todos!.map((x, j) => (j === i ? { ...x, done: !x.done } : x)) })}
              >
                <span className={`grid size-5 place-items-center rounded-md border ${t.done ? 'border-transparent' : 'border-ink/40'}`} style={t.done ? { background: color } : undefined}>
                  {t.done && <Check className="size-3.5 text-black" strokeWidth={3} />}
                </span>
                <span className={t.done ? 'text-muted line-through' : ''}>{t.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 h-1 overflow-hidden rounded-full bg-black/40">
        <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.min(100, progress * 100)}%`, background: color }} />
      </div>
      <div className="mt-4 flex gap-2">
        {workout && !workout.workoutId && workout.programDayId ? (
          <button
            className="btn btn-primary btn-sm flex-1"
            onClick={async () => { await startWorkout({ programDayId: workout.programDayId! }); navigate({ to: '/workout' }) }}
          >
            <Play className="size-4 fill-current" /> Start workout
          </button>
        ) : workout?.status === 'active' ? (
          <button className="btn btn-primary btn-sm flex-1" onClick={() => navigate({ to: '/workout' })}><Play className="size-4 fill-current" /> Resume</button>
        ) : (
          <button
            className="btn btn-primary btn-sm flex-1"
            disabled={now.status === 'done'}
            onClick={() => void undoable(date, day.snapshot, () => update({ date, key: now.key, status: 'done' }), `${now.title} done`)}
          >
            <Check className="size-4" strokeWidth={2.6} /> {now.status === 'done' ? 'Done' : 'Done'}
          </button>
        )}
        <button className="btn btn-secondary btn-sm px-4" onClick={() => void undoable(date, day.snapshot, () => extend({ date, key: now.key, minutes: 15 }), `${now.title} +15 min, rest of the day pushed`)}>
          +15
        </button>
        <button className="btn btn-secondary btn-sm px-4" aria-label="Adjust the day" onClick={onAdjust}>
          <Zap className="size-4" />
        </button>
      </div>
      {next && (
        <button onClick={() => onOpen(next.key)} className="mt-4 flex w-full items-center gap-2 border-t border-white/10 pt-3 text-left text-[13px] text-muted">
          <span className="size-2 rounded-full" style={{ background: areaColor(next.area?.colorId) }} />
          Next {clock(next.start)} · <span className="truncate text-ink/90">{next.title}</span>
        </button>
      )}
    </section>
  )
}

function NowPanel({ day, today, nowMin, onOpen, onAdjust }: { day: DayData | undefined; today: string; nowMin: number; onOpen: (key: string) => void; onAdjust: () => void }) {
  const fallback = useQuery(api.planner.day, day ? 'skip' : { date: today })
  const d = day ?? fallback
  return (
    <>
      {d && <CheckIn day={d} date={today} nowMin={nowMin} onAdjust={onAdjust} />}
      <NowCard day={d} nowMin={nowMin} onOpen={onOpen} onAdjust={onAdjust} panel />
    </>
  )
}

function Scoreboard({ week, className = '' }: { week: Week | undefined; className?: string }) {
  if (!week) return null
  const rows = week.scoreboard.filter((r) => r.plannedMin > 0)
  if (!rows.length) return null
  const max = Math.max(...rows.map((r) => r.plannedMin))
  const done = rows.reduce((n, r) => n + r.doneMin, 0)
  const planned = rows.reduce((n, r) => n + r.plannedMin, 0)
  return (
    <section className={`rounded-[20px] bg-surface p-4 ${className}`}>
      <div className="flex items-baseline justify-between">
        <h2 className="text-[15px] font-[620]">This week</h2>
        <span className="num text-[12.5px] text-muted">{duration(done)} of {duration(planned)}</span>
      </div>
      <div className="mt-3 space-y-3">
        {rows.map((r) => {
          const c = areaColor(r.colorId)
          return (
            <div key={r.areaId}>
              <div className="flex items-baseline justify-between text-[13px]">
                <span className="font-[560]">{r.name}</span>
                <span className="num text-muted">{(r.doneMin / 60).toFixed(1)} / {(r.plannedMin / 60).toFixed(1)} h</span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-raised" style={{ width: `${Math.max(18, (r.plannedMin / max) * 100)}%` }}>
                <div className="h-full rounded-full" style={{ width: `${(r.doneMin / Math.max(1, r.plannedMin)) * 100}%`, background: c }} />
              </div>
            </div>
          )
        })}
      </div>
      <p className="mt-3 text-[11.5px] leading-4 text-subtle">Ended blocks count as done unless you skip them. Lead measures, not to-do lists.</p>
    </section>
  )
}

function WeekGrid({ week, today, nowMin, onTap, onEmpty }: { week: Week | undefined; today: string; nowMin: number; onTap: (date: string, key: string) => void; onEmpty: (date: string, m: number) => void }) {
  const update = useMutation(api.planner.updateBlock)
  if (!week) return <BlockSkeleton h={600} />
  const columns: TLColumn[] = week.days.map((d) => ({
    key: d.date,
    isToday: d.date === today,
    label: (
      <div className={d.date === today ? 'text-accent' : ''}>
        <div className="text-[11px] font-[650] uppercase tracking-[0.06em] text-subtle">{WEEKDAY_SHORT[weekdayOf(d.date)]}</div>
        <div className={`num text-[20px] font-[640] ${d.date === today ? 'text-accent' : ''}`}>{Number(d.date.slice(8))}</div>
      </div>
    ),
  }))
  const blocks = week.days.flatMap((d, i) => toTL(d.blocks as DayBlock[], i, d.date, today, nowMin))
  const busy = week.days.flatMap((d, i) => d.busy.map((b) => ({ ...b, col: i })))
  const nowCol = week.days.findIndex((d) => d.date === today)
  return (
    <Timeline
      columns={columns}
      blocks={blocks}
      busy={busy}
      nowMin={nowMin}
      nowCol={nowCol >= 0 ? nowCol : null}
      pxPerMin={0.95}
      maxHeight="calc(100dvh - 230px)"
      scrollTo={Math.max(6 * 60, nowMin - 120)}
      onTapBlock={(id) => { const [d, k] = id.split('|'); onTap(d, k) }}
      onTapEmpty={(col, m) => onEmpty(week.days[col].date, m)}
      onChange={(id, start, end) => {
        const [d, key] = id.split('|')
        void update({ date: d, key, start, end }).then(() => toast(`Moved to ${span(start, end)}`), () => toast('Could not move it.', { tone: 'error' }))
      }}
    />
  )
}

// ---------------------------------------------------------------------------
// The usual week (Rhythm) editor

function RhythmEditor({ areas, blocks, desktop, startsOn }: { areas: Area[]; blocks: RhythmBlock[]; desktop: boolean; startsOn: number }) {
  const save = useMutation(api.planner.setRhythmBlock)
  const [variant, setVariant] = useState<'standard' | 'minimum'>('standard')
  const [weekday, setWeekday] = useState(() => new Date().getDay())
  const [editing, setEditing] = useState<{ block: RhythmBlock | null; draft?: { start: number; end: number; weekday: number } } | null>(null)
  const [areaSheet, setAreaSheet] = useState<{ area: Area | null } | null>(null)
  const order = Array.from({ length: 7 }, (_, i) => (startsOn + i) % 7)
  const days = desktop ? order : [weekday]
  const shown = blocks.filter((b) => b.variant === variant)
  const areaById = new Map(areas.map((a) => [a._id as string, a]))

  const tl: TLBlock[] = days.flatMap((wd, col) =>
    shown
      .filter((b) => b.weekdays.includes(wd))
      .map((b) => ({
        id: `${b._id}|${wd}`,
        col,
        start: b.start,
        end: b.end,
        title: b.title,
        detail: b.intent ?? (b.weekdays.length > 1 ? b.weekdays.map((d) => WEEKDAY_SHORT[d].slice(0, 2)).join(' ') : null),
        colorId: areaById.get(b.areaId)?.colorId,
        fixed: b.fixed,
        workout: b.kind === 'workout',
        movable: true,
      })),
  )
  const minutesByArea = new Map<string, number>()
  for (const b of shown) minutesByArea.set(b.areaId, (minutesByArea.get(b.areaId) ?? 0) + (b.end - b.start) * b.weekdays.length)

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex rounded-full bg-surface p-1">
          {(['standard', 'minimum'] as const).map((v) => (
            <button key={v} onClick={() => setVariant(v)} className={`press h-9 rounded-full px-4 text-[13.5px] font-[580] ${variant === v ? 'bg-raised text-ink' : 'text-muted'}`}>
              {v === 'standard' ? 'Normal day' : 'Minimum day'}
            </button>
          ))}
        </div>
        <span className="text-[12.5px] leading-4 text-subtle">
          {variant === 'standard' ? 'Every untouched day follows this. Changing a single day never edits it.' : 'The smallest version of your day, one tap away when energy is low.'}
        </span>
      </div>

      <section className="mb-5">
        <h3 className="mb-2 text-[13px] font-[550] text-muted">Areas · hours per week</h3>
        <div className="flex flex-wrap gap-2">
          {areas.map((a) => (
            <button key={a._id} onClick={() => setAreaSheet({ area: a })} className={`chip h-10 ${a.archived ? 'opacity-50' : ''}`}>
              <span className="size-2.5 rounded-full" style={{ background: areaColor(a.colorId) }} />
              {a.name}
              <span className="num text-subtle">{((minutesByArea.get(a._id) ?? 0) / 60).toFixed(1).replace('.0', '')}h</span>
            </button>
          ))}
          <button onClick={() => setAreaSheet({ area: null })} className="chip h-10"><Plus className="size-4" /> Area</button>
        </div>
      </section>

      {!desktop && (
        <div className="mb-3 grid grid-cols-7 gap-1">
          {order.map((d) => (
            <button key={d} onClick={() => setWeekday(d)} className={`press h-11 rounded-xl text-[13px] font-[600] ${weekday === d ? 'bg-ink text-black' : 'bg-surface text-muted'}`}>
              {WEEKDAY_SHORT[d].slice(0, 2)}
            </button>
          ))}
        </div>
      )}

      {shown.length === 0 && (
        <div className="mb-4 rounded-2xl border border-dashed border-line-strong p-5 text-center text-[14px] text-muted">
          {variant === 'minimum' ? 'Add the 3–4 things that keep a bad day from being a zero: 20 minutes of practice, work, a short workout.' : 'Tap the grid to add your first block.'}
        </div>
      )}

      <Timeline
        columns={days.map((wd) => ({ key: String(wd), label: <div className="text-[12px] font-[650] uppercase tracking-[0.06em] text-muted">{WEEKDAY_SHORT[wd]}</div> }))}
        blocks={tl}
        pxPerMin={desktop ? 0.95 : 1.1}
        maxHeight={desktop ? 'calc(100dvh - 300px)' : undefined}
        scrollTo={desktop ? 6 * 60 : undefined}
        onTapBlock={(id) => setEditing({ block: blocks.find((b) => b._id === id.split('|')[0]) ?? null })}
        onTapEmpty={(col, m) => setEditing({ block: null, draft: { start: m, end: m + 60, weekday: days[col] } })}
        onChange={(id, start, end) => {
          const b = blocks.find((x) => x._id === id.split('|')[0])
          if (!b) return
          void save({ id: b._id, variant: b.variant, weekdays: b.weekdays, start, end, areaId: b.areaId, title: b.title, kind: b.kind, fixed: b.fixed, intent: b.intent ?? null, remindMin: b.remindMin ?? null }).then(
            () => toast(`${b.title} now ${span(start, end)}${b.weekdays.length > 1 ? ` on ${b.weekdays.length} days` : ''}`),
          )
        }}
      />

      <RhythmBlockSheet open={editing !== null} onClose={() => setEditing(null)} block={editing?.block ?? null} draft={editing?.draft} areas={areas} variant={variant} />
      <AreaSheet open={areaSheet !== null} onClose={() => setAreaSheet(null)} area={areaSheet?.area ?? null} count={areas.length} />
    </div>
  )
}

// ---------------------------------------------------------------------------

function EmptyPlanner() {
  const setup = useMutation(api.planner.setup)
  const [busy, setBusy] = useState(false)
  return (
    <main className="page">
      <PageHeader title="Plan" />
      <section className="rounded-[24px] bg-surface p-6">
        <div className="flex gap-1.5">
          {['3', '9', '6', '10', '5'].map((c) => <span key={c} className="h-10 flex-1 rounded-lg" style={{ background: alpha(areaColor(c), 0.5) }} />)}
        </div>
        <h2 className="mt-5 text-[22px] font-[650] tracking-[-0.02em]">Plan your days in time blocks</h2>
        <p className="mt-2 text-[15px] leading-6 text-muted">
          Design your usual week once, as coloured blocks for each area of your life. Every day starts from it and bends in a tap when life happens: running late, low energy, a fire at work. It all mirrors to Google Calendar.
        </p>
        <button className="btn btn-primary mt-6 w-full" disabled={busy} onClick={async () => { setBusy(true); await setup({}); setBusy(false) }}>
          Start with starter areas
        </button>
        <p className="mt-3 text-center text-[13px] text-subtle">Or ask Claude: “Set up my usual week in Lift.”</p>
      </section>
    </main>
  )
}

