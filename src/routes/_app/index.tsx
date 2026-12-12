import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { ChevronRight, Moon, Plus, RotateCcw, Sparkles, Sun, Zap } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { PageHeader } from '#/components/PageHeader'
import { BlockSkeleton } from '#/components/Skeletons'
import { useCalendarReturnNotice } from '#/components/calendar/CalendarConnection'
import { TodayHabits } from '#/components/habits/TodayHabits'
import { TodayInbox } from '#/components/inbox/TodayInbox'
import { TodayNotes } from '#/components/notes/TodayNotes'
import { Agenda } from '#/components/plan/Agenda'
import {
  CheckIn,
  LiveClock,
  NowActions,
  SyncPill,
  WeekPulse,
  minutesNow,
  shiftDate,
  useDialSize,
  useIsDesktop,
  weekStart,
} from '#/components/plan/parts'
import { ScreenRemoteButton } from '#/components/plan/ScreenLink'
import { areaColor, clock as fmtClock, duration, span } from '#/components/plan/colors'
import { AdjustSheet, BlockSheet, CloseoutSheet, useUndoable } from '#/components/plan/sheets'
import type { Area } from '#/components/plan/fields'
import { useMe } from '#/lib/me'
import { dateKey, fromDateKey } from '#/lib/time'
import { useNow } from '#/lib/useNow'

export const Route = createFileRoute('/_app/')({
  head: () => ({ meta: [{ title: 'Today · Lift' }] }),
  component: Today,
})

function greeting(h: number) {
  return h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

/**
 * Home: today only. Habits, the inbox, a live 24-hour clock, what's on now and the day's
 * agenda. Nothing scrolls sideways; Money, Nutrition and other days have their own screens.
 */
function Today() {
  const me = useMe()
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  const now = useNow(30_000)
  const today = dateKey(now)
  const nowMin = minutesNow(now)
  const startsOn = me.profile?.weekStartsOn ?? 1
  useCalendarReturnNotice()

  const rhythm = useQuery(api.planner.rhythm)
  const day = useQuery(api.planner.day, { date: today })
  const tomorrow = useQuery(api.planner.day, { date: shiftDate(today, 1) })
  const week = useQuery(api.planner.week, {
    start: weekStart(today, startsOn),
    today,
    nowMin: Math.floor(nowMin / 30) * 30,
  })
  const update = useMutation(api.planner.updateBlock)
  const undoable = useUndoable()
  const dialSize = useDialSize(desktop)
  const size = Math.min(dialSize, desktop ? 440 : 296)
  const areas: Area[] = rhythm?.areas ?? []

  const [sheet, setSheet] = useState<
    null | { t: 'block'; key: string } | { t: 'new'; start: number; end: number } | { t: 'adjust' } | { t: 'closeout' }
  >(null)
  const open = (key: string) => setSheet({ t: 'block', key })

  const header = (
    <PageHeader
      eyebrow={new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(now)}
      title={
        <span className="wrap-anywhere">{me.name ? `${greeting(new Date(now).getHours())}, ${me.name}` : 'Today'}</span>
      }
      compactTitle="Today"
      size="medium"
      action={
        <div className="flex items-center">
          <ScreenRemoteButton />
          <SyncPill compact />
          {areas.length > 0 && (
            <button className="icon-btn" aria-label="Adjust the day" onClick={() => setSheet({ t: 'adjust' })}>
              <Zap className="size-5" />
            </button>
          )}
        </div>
      }
    />
  )

  if (rhythm === undefined || day === undefined) {
    return (
      <main className={`page ${desktop ? 'page-wide' : ''}`}>
        {header}
        <BlockSkeleton h={desktop ? 420 : 360} />
      </main>
    )
  }
  const daily = (
    <div className="min-w-0 wrap-anywhere">
      <TodayHabits today={today} />
      <TodayInbox />
      <TodayNotes date={today} />
    </div>
  )
  if (areas.length === 0) {
    return (
      <main className="page">
        {header}
        <section className="mb-7 rounded-panel bg-surface p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-3" aria-hidden>
            <Sun className="size-4 text-accent" />
            <div className="relative flex h-7 flex-1 items-center justify-between">
              {Array.from({ length: 49 }, (_, i) => (
                <span
                  key={i}
                  className={`w-px ${i % 6 === 0 ? 'h-4' : 'h-2'} ${i * 30 <= nowMin ? 'bg-accent/60' : 'bg-line-strong'}`}
                />
              ))}
              <span
                className="absolute h-7 w-0.5 rounded-full bg-accent"
                style={{ left: `${(nowMin / 1440) * 100}%` }}
              />
            </div>
            <Moon className="size-4 text-muted" />
          </div>
          <h2 className="text-[22px] font-[650] tracking-[-0.025em]">Plan your day</h2>
          <p className="mt-1.5 max-w-md text-callout text-pretty text-muted">
            Start with a blank calendar or a sample week. Your time blocks will appear here as the day unfolds.
          </p>
          <Link to="/plan" className="btn btn-primary btn-sm mt-5 h-11">
            Set up my week <ChevronRight className="size-4" />
          </Link>
        </section>
        {daily}
      </main>
    )
  }

  const live = day.blocks.filter((b) => b.status !== 'skipped').sort((a, b) => a.start - b.start)
  const skipped = day.blocks.filter((b) => b.status === 'skipped')
  const next = live.find((b) => b.start > nowMin && b.status === 'planned')
  const remaining = live.filter((b) => b.end > nowMin && b.status === 'planned')
  const doneMin = live.filter((b) => b.end <= nowMin || b.status === 'done').reduce((n, b) => n + (b.end - b.start), 0)
  const summary = [remaining.length > 0 && `${remaining.length} to go`, doneMin > 0 && `${duration(doneMin)} done`]
    .filter(Boolean)
    .join(' · ')
  const schedule = [...live, ...day.busy].sort((a, b) => a.start - b.start)
  const dayOver = remaining.length === 0
  const tomorrowFirst = tomorrow?.blocks.filter((b) => b.status === 'planned').sort((a, b) => a.start - b.start)[0]
  const after = tomorrowFirst ? `Tomorrow ${fmtClock(tomorrowFirst.start)} · ${tomorrowFirst.title}` : null

  // A tapped gap keeps its start. From the header, look for the next open quarter hour.
  const add = (at?: number) => {
    const step = nowMin > 1440 - 15 ? 5 : 15
    const rounded = Math.min(Math.ceil(nowMin / step) * step, 1440 - 5)
    let start = at ?? rounded
    if (at === undefined) {
      for (const item of schedule) {
        if (item.start >= start + 15) break
        if (item.end > start) start = item.end
      }
    }
    // A fully booked day still opens the editor at the usual time.
    if (start > 1440 - 5) start = rounded
    const until = schedule.find((item) => item.start >= start + 5)?.start ?? 1440
    setSheet({ t: 'new', start, end: Math.min(start + 60, until, 1440) })
  }
  const setStatus = (key: string, status: 'planned' | 'done' | 'skipped', message: string) =>
    void undoable(today, day.snapshot, () => update({ date: today, key, status }), message)
  const editing = sheet?.t === 'block' ? (day.blocks.find((b) => b.key === sheet.key) ?? null) : null

  const checkIn = (
    <>
      <CheckIn day={day} date={today} nowMin={nowMin} onAdjust={() => setSheet({ t: 'adjust' })} />
      {nowMin >= 20 * 60 + 30 && !day.closedAt && (
        <button
          onClick={() => setSheet({ t: 'closeout' })}
          data-testid="today-close-day"
          className="press mb-4 flex w-full items-center gap-3 rounded-2xl border border-line bg-surface p-4 text-left"
        >
          <Moon className="size-5 text-accent" />
          <span className="flex-1">
            <span className="block text-[15px] font-[600]">Close the day</span>
            <span className="block text-[13px] text-muted">Record your energy, a win and one thing to change.</span>
          </span>
          <ChevronRight className="size-4 text-muted" />
        </button>
      )}
      {day.mode !== 'normal' && (
        <div className="mb-4 flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-[14px]">
          <Sparkles className="size-4 text-accent" />
          <span className="flex-1">
            {day.mode === 'minimum' ? 'Minimum day. Just the essentials.' : 'Day off. Rest is part of the plan.'}
          </span>
          <button className="text-[13px] font-[600] text-accent" onClick={() => setSheet({ t: 'adjust' })}>
            Change
          </button>
        </div>
      )}
    </>
  )

  const clock = (
    <section aria-label="Clock" className="min-w-0">
      <div className="-m-4 overflow-clip p-4">
        <LiveClock day={day} size={size} onOpen={open} after={after} face={me.profile?.clockFace} />
      </div>
      <NowActions day={day} nowMin={nowMin} onOpen={open} onAdjust={() => setSheet({ t: 'adjust' })} />
      {next && (
        <button
          data-testid="today-next"
          onClick={() => open(next.key)}
          className="press mt-4 flex w-full items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-left hover:bg-raised"
        >
          <span
            className="w-1 shrink-0 self-stretch rounded-full"
            style={{ background: areaColor(next.area?.colorId) }}
          />
          <span className="min-w-0 flex-1">
            <span className="block text-caption text-muted">
              Next block <span className="num ml-1.5">{span(next.start, next.end)}</span>
            </span>
            <span className="mt-0.5 block truncate text-[17px] font-[620] tracking-[-0.015em]">{next.title}</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted" />
        </button>
      )}
    </section>
  )

  const agenda = (
    <section aria-label="Schedule" className="mb-7 min-w-0 wrap-anywhere">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-[650] tracking-[-0.02em]">
            {schedule.length === 0 ? (day.mode === 'off' ? 'Day off' : 'An open day') : 'Schedule'}
          </h2>
          {summary && <p className="num text-caption text-muted">{summary}</p>}
        </div>
        <button
          onClick={() => add()}
          className="press flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-accent-dim px-3.5 text-caption font-[620] text-accent hover:bg-accent/20"
        >
          <Plus className="size-4" /> Add a block
        </button>
      </div>
      {schedule.length > 0 && <Agenda blocks={day.blocks} busy={day.busy} nowMin={nowMin} onOpen={open} onAdd={add} />}
      {skipped.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 text-[13px] font-[550] text-muted">Skipped</h3>
          <div className="flex flex-wrap gap-2">
            {skipped.map((b) => (
              <button
                key={b.key}
                className="chip max-w-full"
                onClick={() => setStatus(b.key, 'planned', `${b.title} is back on`)}
              >
                <RotateCcw className="size-3.5 shrink-0" /> <span className="truncate">{b.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  )

  return (
    <main className="page page-full">
      <div className="mx-auto max-w-[1220px]">
        {header}
        <div
          className="grid grid-cols-1 items-start gap-y-7 lg:gap-x-8 xl:gap-x-16"
          style={desktop ? { gridTemplateColumns: `${size}px minmax(0, 1fr)` } : undefined}
        >
          <div className="min-w-0 lg:sticky lg:top-20">
            {clock}
            {desktop && <WeekPulse week={week} className="mt-8" />}
          </div>
          <div className="min-w-0">
            {checkIn}
            {agenda}
            {daily}
            {dayOver && tomorrow && tomorrowFirst && (
              <section className="mt-6 border-t border-line pt-3 wrap-anywhere">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3">
                  <h2 className="text-callout font-[620]">
                    Tomorrow ·{' '}
                    {new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(fromDateKey(tomorrow.date))}
                  </h2>
                  <Link
                    to="/plan"
                    search={{ date: tomorrow.date }}
                    className="flex min-h-11 items-center gap-1 text-caption text-muted hover:text-ink"
                  >
                    Open in Plan <ChevronRight className="size-3.5" />
                  </Link>
                </div>
                <Agenda blocks={tomorrow.blocks} busy={tomorrow.busy} nowMin={null} foldPast={false} />
              </section>
            )}
            {!desktop && <WeekPulse week={week} className="mt-8" />}
          </div>
        </div>
      </div>

      <BlockSheet
        open={sheet?.t === 'block' || sheet?.t === 'new'}
        onClose={() => setSheet(null)}
        date={today}
        block={editing}
        draft={sheet?.t === 'new' ? sheet : undefined}
        areas={areas}
        day={day}
      />
      <AdjustSheet
        open={sheet?.t === 'adjust'}
        onClose={() => setSheet(null)}
        date={today}
        day={day}
        isToday
        nowMin={nowMin}
        onCloseout={() => setSheet({ t: 'closeout' })}
        onEditRhythm={() => void navigate({ to: '/plan', search: { view: 'rhythm' } })}
      />
      <CloseoutSheet
        open={sheet?.t === 'closeout'}
        onClose={() => setSheet(null)}
        date={today}
        day={day}
        tomorrow={tomorrow}
      />
    </main>
  )
}
