import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { CalendarDays, ChevronRight, Moon, Plus, RotateCcw, Sparkles, Zap } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { PageHeader } from '#/components/PageHeader'
import { BlockSkeleton } from '#/components/Skeletons'
import { useCalendarReturnNotice } from '#/components/calendar/CalendarConnection'
import { TodayNutrition } from '#/components/coaching/TodayNutrition'
import { TodayHabits } from '#/components/habits/TodayHabits'
import { TodayInbox } from '#/components/inbox/TodayInbox'
import { TodayNotes } from '#/components/notes/TodayNotes'
import { Agenda, type AgendaActions } from '#/components/plan/Agenda'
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
import { TodayMoneyCard } from '#/components/money/TodayMoneyCard'
import { clock as fmtClock, duration } from '#/components/plan/colors'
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
 * Home: today as a live 24-hour clock, what's on now, and the rest of the day
 * as an agenda. Planning other days lives in Plan.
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
  const remove = useMutation(api.planner.removeBlock)
  const undoable = useUndoable()
  const size = useDialSize(desktop)
  const areas: Area[] = rhythm?.areas ?? []

  const [sheet, setSheet] = useState<
    null | { t: 'block'; key: string } | { t: 'new'; start: number } | { t: 'adjust' } | { t: 'closeout' }
  >(null)
  const open = (key: string) => setSheet({ t: 'block', key })
  const add = (start: number) => setSheet({ t: 'new', start })

  const header = (
    <PageHeader
      eyebrow={new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(now)}
      title={me.name ? `${greeting(new Date(now).getHours())}, ${me.name}` : 'Today'}
      compactTitle="Today"
      size="medium"
      action={
        <div className="flex items-center">
          <ScreenRemoteButton />
          <SyncPill compact />
          <button className="icon-btn" aria-label="Adjust the day" onClick={() => setSheet({ t: 'adjust' })}>
            <Zap className="size-5" />
          </button>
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
  if (areas.length === 0) {
    return (
      <main className="page">
        {header}
        <TodayHabits today={today} />
        <TodayInbox />
        <TodayNotes date={today} />
        <TodayNutrition date={today} />
        <section className="rounded-[24px] bg-surface p-6">
          <h2 className="text-[22px] font-[650] tracking-[-0.02em]">Plan your days in time blocks</h2>
          <p className="mt-2 text-[15px] leading-6 text-muted">
            Design your usual week once. Today becomes a live clock of it, and it all mirrors to Google Calendar.
          </p>
          <Link to="/plan" className="btn btn-primary mt-6 w-full">
            Set up my week
          </Link>
        </section>
        <TodayMoneyCard today={today} className="mt-4" />
      </main>
    )
  }

  const live = day.blocks.filter((b) => b.status !== 'skipped')
  const skipped = day.blocks.filter((b) => b.status === 'skipped')
  const dayOver = !live.some((b) => b.end > nowMin)
  const left = live.filter((b) => b.end > nowMin)
  const doneMin = live.filter((b) => b.end <= nowMin || b.status === 'done').reduce((n, b) => n + (b.end - b.start), 0)
  const tomorrowFirst = tomorrow?.blocks.filter((b) => b.status !== 'skipped').sort((a, b) => a.start - b.start)[0]
  const after = tomorrowFirst ? `Tomorrow ${fmtClock(tomorrowFirst.start)} · ${tomorrowFirst.title}` : null
  const sectionHead = (title: string, meta: string, to?: () => void) => (
    <div className="mb-1 flex items-baseline justify-between pl-[61px] pr-1.5">
      <h2 className="text-[12px] font-[650] uppercase tracking-[0.08em] text-subtle">{title}</h2>
      {to ? (
        <button onClick={to} className="flex items-center gap-1 text-[12px] text-subtle hover:text-ink">
          {meta} <ChevronRight className="size-3.5" />
        </button>
      ) : (
        <span className="num text-[12px] text-subtle">{meta}</span>
      )}
    </div>
  )
  const setStatus = (key: string, status: 'planned' | 'done' | 'skipped', message: string) =>
    void undoable(today, day.snapshot, () => update({ date: today, key, status }), message)
  const rowActions: AgendaActions = {
    done: (b) =>
      b.status === 'done'
        ? setStatus(b.key, 'planned', `${b.title} is back on`)
        : setStatus(b.key, 'done', `${b.title} done`),
    skip: (b) => setStatus(b.key, 'skipped', `Skipped ${b.title}`),
    remove: (b) => void undoable(today, day.snapshot, () => remove({ date: today, key: b.key }), `Removed ${b.title}`),
  }
  const editing = sheet?.t === 'block' ? (day.blocks.find((b) => b.key === sheet.key) ?? null) : null

  const banners = (
    <>
      <TodayHabits today={today} />
      <TodayInbox />
      <TodayNutrition date={today} />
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
            <span className="block text-[13px] text-muted">Sixty seconds: energy, one win, one thing to change.</span>
          </span>
          <ChevronRight className="size-4 text-muted" />
        </button>
      )}
      <TodayNotes date={today} />
      {day.mode !== 'normal' && (
        <div className="mb-4 flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-[14px]">
          <Sparkles className="size-4 text-accent" />
          <span className="flex-1">
            {day.mode === 'minimum' ? 'Minimum day: small wins keep the streak.' : 'Day off. Rest is part of the plan.'}
          </span>
          <button className="text-[13px] font-[600] text-accent" onClick={() => setSheet({ t: 'adjust' })}>
            Change
          </button>
        </div>
      )}
    </>
  )

  const clock = (
    <section aria-label="Clock">
      <LiveClock day={day} size={size} onOpen={open} after={after} face={me.profile?.clockFace} />
      <NowActions day={day} nowMin={nowMin} onOpen={open} onAdjust={() => setSheet({ t: 'adjust' })} />
    </section>
  )

  const agenda = (
    <>
      {live.length === 0 && (
        <div className="mb-4 rounded-2xl border border-dashed border-line-strong p-6 text-center">
          <CalendarDays className="mx-auto size-6 text-subtle" />
          <p className="mt-2 text-[15px] font-[560]">
            {day.mode === 'off' ? 'Nothing planned. Enjoy it.' : 'An open day'}
          </p>
        </div>
      )}
      {sectionHead('Today', dayOver ? `${duration(doneMin)} done` : `${left.length} to go · ${duration(doneMin)} done`)}
      <Agenda blocks={day.blocks} busy={day.busy} nowMin={nowMin} onOpen={open} onAdd={add} actions={rowActions} />
      <button
        onClick={() => add(Math.ceil(nowMin / 15) * 15)}
        className="press mt-1 flex h-10 w-full items-center gap-2 rounded-[14px] pl-[61px] text-[13.5px] text-subtle hover:text-ink"
      >
        <Plus className="size-4" /> Add a block
      </button>
      {skipped.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 text-[13px] font-[550] text-muted">Skipped</h3>
          <div className="flex flex-wrap gap-2">
            {skipped.map((b) => (
              <button
                key={b.key}
                className="chip h-9"
                onClick={() => setStatus(b.key, 'planned', `${b.title} is back on`)}
              >
                <RotateCcw className="size-3.5" /> {b.title}
              </button>
            ))}
          </div>
        </div>
      )}
      {dayOver && tomorrow && tomorrow.blocks.some((b) => b.status !== 'skipped') && (
        <section className="mt-8">
          {sectionHead(
            `Tomorrow · ${new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(fromDateKey(shiftDate(today, 1)))}`,
            'Open in Plan',
            () => void navigate({ to: '/plan', search: { date: shiftDate(today, 1) } }),
          )}
          <Agenda blocks={tomorrow.blocks} busy={tomorrow.busy} nowMin={null} foldPast={false} />
        </section>
      )}
    </>
  )

  return (
    <main className={`page ${desktop ? 'page-full' : ''}`}>
      <div className={desktop ? 'mx-auto max-w-[1480px]' : ''}>
        {header}
        {desktop ? (
          <div className="grid items-start gap-16" style={{ gridTemplateColumns: `${size + 40}px minmax(0, 1fr)` }}>
            <div className="sticky top-20">
              {clock}
              <WeekPulse week={week} className="mt-10" />
            </div>
            <div>
              {banners}
              {agenda}
              <TodayMoneyCard today={today} className="mt-6" />
            </div>
          </div>
        ) : (
          <>
            {banners}
            {clock}
            <div className="mt-6">{agenda}</div>
            <TodayMoneyCard today={today} className="mt-6" />
            <WeekPulse week={week} className="mt-10" />
          </>
        )}
      </div>

      <BlockSheet
        open={sheet?.t === 'block' || sheet?.t === 'new'}
        onClose={() => setSheet(null)}
        date={today}
        block={editing}
        draft={sheet?.t === 'new' ? { start: sheet.start, end: sheet.start + 60 } : undefined}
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
