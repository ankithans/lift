import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { CalendarDays, ChevronRight, Moon, Plus, RotateCcw, Sparkles, Zap } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { PageHeader } from '#/components/PageHeader'
import { BlockSkeleton } from '#/components/Skeletons'
import { useCalendarReturnNotice } from '#/components/calendar/CalendarConnection'
import { Agenda } from '#/components/plan/Agenda'
import { CheckIn, LiveDial, NowActions, Scoreboard, SyncPill, minutesNow, shiftDate, useDialSize, useIsDesktop, weekStart } from '#/components/plan/parts'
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
  const week = useQuery(api.planner.week, { start: weekStart(today, startsOn), today, nowMin: Math.floor(nowMin / 30) * 30 })
  const update = useMutation(api.planner.updateBlock)
  const undoable = useUndoable()
  const size = useDialSize(desktop)
  const areas: Area[] = rhythm?.areas ?? []

  const [sheet, setSheet] = useState<null | { t: 'block'; key: string } | { t: 'new'; start: number } | { t: 'adjust' } | { t: 'closeout' }>(null)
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
        <section className="rounded-[24px] bg-surface p-6">
          <h2 className="text-[22px] font-[650] tracking-[-0.02em]">Plan your days in time blocks</h2>
          <p className="mt-2 text-[15px] leading-6 text-muted">Design your usual week once. Today becomes a live clock of it, and it all mirrors to Google Calendar.</p>
          <Link to="/plan" className="btn btn-primary mt-6 w-full">Set up my week</Link>
        </section>
      </main>
    )
  }

  const live = day.blocks.filter((b) => b.status !== 'skipped')
  const skipped = day.blocks.filter((b) => b.status === 'skipped')
  const dayOver = !live.some((b) => b.end > nowMin)
  const editing = sheet?.t === 'block' ? day.blocks.find((b) => b.key === sheet.key) ?? null : null

  const banners = (
    <>
      <CheckIn day={day} date={today} nowMin={nowMin} onAdjust={() => setSheet({ t: 'adjust' })} />
      {nowMin >= 20 * 60 + 30 && !day.closedAt && (
        <button onClick={() => setSheet({ t: 'closeout' })} className="press mb-4 flex w-full items-center gap-3 rounded-2xl border border-line bg-surface p-4 text-left">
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
          <button className="text-[13px] font-[600] text-accent" onClick={() => setSheet({ t: 'adjust' })}>Change</button>
        </div>
      )}
    </>
  )

  const clock = (
    <section aria-label="Clock">
      <LiveDial day={day} isToday size={size} onOpen={open} />
      <NowActions day={day} nowMin={nowMin} onOpen={open} onAdjust={() => setSheet({ t: 'adjust' })} />
    </section>
  )

  const agenda = (
    <>
      {live.length === 0 && (
        <div className="mb-4 rounded-2xl border border-dashed border-line-strong p-6 text-center">
          <CalendarDays className="mx-auto size-6 text-subtle" />
          <p className="mt-2 text-[15px] font-[560]">{day.mode === 'off' ? 'Nothing planned. Enjoy it.' : 'An open day'}</p>
        </div>
      )}
      <Agenda blocks={day.blocks} busy={day.busy} nowMin={nowMin} onOpen={open} onAdd={add} />
      <button onClick={() => add(Math.ceil(nowMin / 15) * 15)} className="press mt-2 flex h-11 w-full items-center gap-2 rounded-[14px] pl-[52px] text-[13.5px] text-muted hover:text-ink">
        <Plus className="size-4" /> Add a block
      </button>
      {skipped.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-2 text-[13px] font-[550] text-muted">Skipped</h3>
          <div className="flex flex-wrap gap-2">
            {skipped.map((b) => (
              <button key={b.key} className="chip h-9" onClick={() => void undoable(today, day.snapshot, () => update({ date: today, key: b.key, status: 'planned' }), `${b.title} is back on`)}>
                <RotateCcw className="size-3.5" /> {b.title}
              </button>
            ))}
          </div>
        </div>
      )}
      {dayOver && tomorrow && tomorrow.blocks.some((b) => b.status !== 'skipped') && (
        <section className="mt-6">
          <Link to="/plan" search={{ date: shiftDate(today, 1) }} className="press mb-1 flex w-full items-center justify-between pl-[52px]">
            <span className="text-[13px] font-[600] text-muted">Tomorrow · {new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(fromDateKey(shiftDate(today, 1)))}</span>
            <ChevronRight className="size-4 text-subtle" />
          </Link>
          <Agenda blocks={tomorrow.blocks} busy={tomorrow.busy} nowMin={null} foldPast={false} />
        </section>
      )}
    </>
  )

  return (
    <main className={`page ${desktop ? 'page-wide' : ''}`}>
      {header}
      {desktop ? (
        <div className="grid grid-cols-[420px_minmax(0,1fr)] gap-10">
          <div className="sticky top-20 self-start">
            {clock}
            <Scoreboard week={week} className="mt-8" />
          </div>
          <div>
            {banners}
            {agenda}
          </div>
        </div>
      ) : (
        <>
          {banners}
          {clock}
          <div className="mt-6">{agenda}</div>
          <Scoreboard week={week} className="mt-8" />
        </>
      )}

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
      <CloseoutSheet open={sheet?.t === 'closeout'} onClose={() => setSheet(null)} date={today} day={day} tomorrow={tomorrow} />
    </main>
  )
}
