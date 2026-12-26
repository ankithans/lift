import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMutation } from 'convex/react'
import { CalendarDays, ChevronLeft, ChevronRight, Plus, RotateCcw, Sparkles, Zap } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { quickNextSlot } from '../../../shared/quickadd'
import { useHotkey } from '#/lib/hooks/keyboard'
import { overlayCount, subscribeOverlays } from '#/lib/overlays'
import { api } from '../../../convex/_generated/api'
import { PageHeader } from '#/components/PageHeader'
import { BlockSkeleton } from '#/components/Skeletons'
import { useCalendarReturnNotice } from '#/components/calendar/CalendarConnection'
import { alpha, areaColor, span } from '#/components/plan/colors'
import { WEEKDAY_SHORT, type Area } from '#/components/plan/fields'
import {
  AdjustSheet,
  AreaSheet,
  BlockSheet,
  CloseoutSheet,
  RhythmBlockSheet,
  useUndoable,
  type DayBlock,
  type DayData,
  type RhythmBlock,
} from '#/components/plan/sheets'
import { Timeline, type TLBlock, type TLColumn } from '#/components/plan/Timeline'
import { useMe } from '#/lib/me'
import { dateKey, fromDateKey } from '#/lib/time'
import { toast } from '#/lib/toast'
import { useUpdateBlock } from '#/lib/ticks'
import { useNow } from '#/lib/useNow'
import { useKeptQuery } from '#/lib/kept'
import { useWeek } from '#/components/plan/useWeek'
import {
  shiftDate,
  weekdayOf,
  weekStart,
  minutesNow,
  useIsDesktop,
  dayTitle,
  findInWeek,
  weekLabel,
  SyncPill,
  WeekStrip,
  toTL,
  Scoreboard,
  WeekPulse,
  type Week,
} from '#/components/plan/parts'

function newBlockTimes(minutes: number) {
  const start = Math.max(0, Math.min(1435, minutes))
  return { start, end: Math.min(1440, start + 60) }
}

type View = 'day' | 'week' | 'rhythm'

export const Route = createFileRoute('/_app/plan')({
  head: () => ({ meta: [{ title: 'Plan · Lift' }] }),
  validateSearch: (s: Record<string, unknown>): { date?: string; view?: View } => ({
    date: typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? s.date : undefined,
    view: s.view === 'week' || s.view === 'rhythm' || s.view === 'day' ? s.view : undefined,
  }),
  component: Plan,
})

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

  const rhythm = useKeptQuery(api.planner.rhythm, {})
  const week = useWeek(wStart, today, nowMin)
  const day = useKeptQuery(api.planner.day, { date })
  const tomorrow = useKeptQuery(api.planner.day, date === today ? { date: shiftDate(today, 1) } : 'skip')
  const areas: Area[] = rhythm?.areas ?? []

  const [sheet, setSheet] = useState<
    | null
    | { t: 'block'; date: string; key: string }
    | { t: 'new'; date: string; start: number; end: number }
    | { t: 'adjust' }
    | { t: 'closeout' }
  >(null)

  const go = (patch: { date?: string; view?: View }) =>
    navigate({ search: (s: { date?: string; view?: View }) => ({ ...s, ...patch }), replace: true })

  const overlays = useSyncExternalStore(subscribeOverlays, overlayCount, () => 0)
  const shortcuts = areas.length > 0 && overlays === 0 && !sheet && view !== 'rhythm'
  const moveDay = (delta: number) => go({ date: shiftDate(date, delta * (view === 'week' ? 7 : 1)) })
  useHotkey('t', shortcuts, () => go({ date: today }))
  useHotkey('arrowright', shortcuts, () => moveDay(1))
  useHotkey('k', shortcuts, () => moveDay(1))
  useHotkey('arrowleft', shortcuts, () => moveDay(-1))
  useHotkey('j', shortcuts, () => moveDay(-1))
  useHotkey('a', shortcuts, () => setSheet({ t: 'adjust' }))
  useHotkey('n', shortcuts && date >= today, () =>
    setSheet({ t: 'new', date, ...newBlockTimes(date === today ? quickNextSlot(nowMin) : 9 * 60) }),
  )

  if (rhythm === undefined) {
    return (
      <main className="page">
        <PageHeader title="Plan" />
        <div className="space-y-3">
          <BlockSkeleton h={140} />
          <BlockSkeleton h={480} />
        </div>
      </main>
    )
  }
  if (areas.length === 0) return <EmptyPlanner />

  const editing =
    sheet?.t === 'block'
      ? ((sheet.date === date ? day : undefined)?.blocks.find((b) => b.key === sheet.key) ??
        findInWeek(week, sheet.date, sheet.key))
      : null
  const sheetDay = sheet && 'date' in sheet ? (sheet.date === date ? day : undefined) : day

  return (
    <main className={`page ${desktop && view !== 'day' ? 'page-full' : desktop ? 'page-wide' : ''}`}>
      <PageHeader
        eyebrow={
          view === 'rhythm'
            ? 'The rhythm every day starts from'
            : `Plan · ${new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(fromDateKey(date))}`
        }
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

      <div className="-mt-3 mb-4 flex items-center gap-1.5 lg:flex-wrap lg:gap-2">
        <div role="tablist" aria-label="View" className="flex rounded-full bg-surface p-1">
          {(desktop ? (['day', 'week', 'rhythm'] as const) : (['day', 'rhythm'] as const)).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => go({ view: v })}
              className={`press h-9 whitespace-nowrap rounded-full px-3 text-[13.5px] font-[580] lg:px-4 ${view === v ? 'bg-raised text-ink' : 'text-muted hover:text-ink'}`}
            >
              {v === 'day' ? 'Day' : v === 'week' ? 'Week' : 'Usual week'}
            </button>
          ))}
        </div>
        {view !== 'rhythm' && (
          <div className="flex items-center">
            <button
              className="icon-btn size-10"
              aria-label={view === 'week' ? 'Previous week' : 'Previous day'}
              onClick={() => go({ date: shiftDate(date, view === 'week' ? -7 : -1) })}
            >
              <ChevronLeft className="size-5" />
            </button>
            {date !== today && (
              <button className="chip h-9" onClick={() => go({ date: today })}>
                Today
              </button>
            )}
            <button
              className="icon-btn size-10"
              aria-label={view === 'week' ? 'Next week' : 'Next day'}
              onClick={() => go({ date: shiftDate(date, view === 'week' ? 7 : 1) })}
            >
              <ChevronRight className="size-5" />
            </button>
          </div>
        )}
        <SyncPill compact={!desktop} />
      </div>

      {view === 'rhythm' ? (
        <RhythmEditor areas={areas} blocks={rhythm.blocks} desktop={desktop} startsOn={startsOn} />
      ) : view === 'week' ? (
        <div>
          <Scoreboard week={week} variant="strip" className="mb-4" />
          <WeekGrid
            week={week}
            today={today}
            nowMin={nowMin}
            onTap={(d, key) =>
              d === date
                ? setSheet({ t: 'block', date: d, key })
                : (go({ date: d }), setSheet({ t: 'block', date: d, key }))
            }
            onEmpty={(d, m) => {
              go({ date: d })
              setSheet({ t: 'new', date: d, ...newBlockTimes(m) })
            }}
          />
        </div>
      ) : (
        <div>
          <WeekStrip week={week} date={date} today={today} onPick={(d) => go({ date: d })} />
          <DayView
            day={day}
            date={date}
            today={today}
            nowMin={nowMin}
            desktop={desktop}
            week={week}
            onOpen={(key) => setSheet({ t: 'block', date, key })}
            onNew={(start) => setSheet({ t: 'new', date, ...newBlockTimes(start) })}
            onAdjust={() => setSheet({ t: 'adjust' })}
          />
        </div>
      )}

      <BlockSheet
        open={sheet?.t === 'block' || sheet?.t === 'new'}
        onClose={() => setSheet(null)}
        date={sheet && 'date' in sheet ? sheet.date : date}
        block={sheet?.t === 'block' ? (editing ?? null) : null}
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
      <CloseoutSheet
        open={sheet?.t === 'closeout'}
        onClose={() => setSheet(null)}
        date={date}
        day={day}
        tomorrow={tomorrow}
      />
    </main>
  )
}

/** A date as a calendar: a time grid trimmed to its blocks, with a now line on today. */
function DayView({
  day,
  date,
  today,
  nowMin,
  desktop,
  week,
  onOpen,
  onNew,
  onAdjust,
}: {
  day: DayData | undefined
  date: string
  today: string
  nowMin: number
  desktop: boolean
  week: Week | undefined
  onOpen: (key: string) => void
  onNew: (start: number) => void
  onAdjust: () => void
}) {
  const update = useUpdateBlock()
  const undoable = useUndoable()
  if (!day) return <BlockSkeleton h={520} />
  const isToday = date === today
  const live = day.blocks.filter((b) => b.status !== 'skipped')
  const skipped = day.blocks.filter((b) => b.status === 'skipped')
  const spans = [...live, ...day.busy]
  const first = spans.length ? Math.min(...spans.map((b) => b.start)) : 9 * 60
  const last = spans.length ? Math.max(...spans.map((b) => b.end)) : 18 * 60
  const current = isToday ? live.find((b) => b.status !== 'done' && b.start <= nowMin && b.end > nowMin) : undefined

  const calendar = (
    <>
      {day.mode !== 'normal' && (
        <div className="mb-4 flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-[14px]">
          <Sparkles className="size-4 text-accent" />
          <span className="flex-1">
            {day.mode === 'minimum' ? 'Minimum day: small wins keep the streak.' : 'Day off. Rest is part of the plan.'}
          </span>
          <button className="text-[13px] font-[600] text-accent" onClick={onAdjust}>
            Change
          </button>
        </div>
      )}
      {live.length === 0 && (
        <div className="mb-4 rounded-2xl border border-dashed border-line-strong p-6 text-center">
          <CalendarDays className="mx-auto size-6 text-subtle" />
          <p className="mt-2 text-[15px] font-[560]">
            {day.mode === 'off'
              ? 'Day off'
              : date < today
                ? 'No blocks planned'
                : day.busy.length
                  ? 'Plan around your calendar'
                  : 'An open day'}
          </p>
          {date >= today && (
            <button
              type="button"
              className="btn btn-primary mt-3 min-h-12 px-5"
              data-testid="plan-empty-add"
              onClick={() => onNew(isToday ? quickNextSlot(nowMin) : 9 * 60)}
            >
              <Plus className="size-4" /> Add a block
            </button>
          )}
        </div>
      )}
      <Timeline
        columns={[{ key: date, label: null, isToday }]}
        blocks={toTL(day.blocks, 0, date, today, nowMin, current?.key)}
        busy={day.busy.map((b) => ({ ...b, col: 0 }))}
        nowMin={isToday ? nowMin : null}
        nowCol={0}
        from={Math.max(0, first - 30)}
        to={Math.min(24 * 60, last + 30)}
        pxPerMin={desktop ? 0.9 : 0.95}
        onTapBlock={(id) => onOpen(id.split('|')[1])}
        onTapEmpty={(_, m) => (date >= today ? onNew(m) : undefined)}
        onChange={(id, start, end) => {
          const key = id.split('|')[1]
          const b = day.blocks.find((x) => x.key === key)
          void undoable(
            date,
            day.snapshot,
            () => update({ date, key, start, end }),
            `${b?.title ?? 'Block'} moved to ${span(start, end)}`,
          )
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
                onClick={() =>
                  void undoable(
                    date,
                    day.snapshot,
                    () => update({ date, key: b.key, status: 'planned' }),
                    `${b.title} is back on`,
                  )
                }
              >
                <RotateCcw className="size-3.5" /> {b.title}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
  if (desktop) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)_320px] gap-10">
        <div>{calendar}</div>
        <aside className="sticky top-20 self-start">
          <WeekPulse week={week} />
        </aside>
      </div>
    )
  }
  return (
    <div>
      {calendar}
      <WeekPulse week={week} className="mt-10" />
    </div>
  )
}

function WeekGrid({
  week,
  today,
  nowMin,
  onTap,
  onEmpty,
}: {
  week: Week | undefined
  today: string
  nowMin: number
  onTap: (date: string, key: string) => void
  onEmpty: (date: string, m: number) => void
}) {
  const update = useMutation(api.planner.updateBlock)
  if (!week) return <BlockSkeleton h={600} />
  const columns: TLColumn[] = week.days.map((d) => ({
    key: d.date,
    isToday: d.date === today,
    label: (
      <div className={d.date === today ? 'text-accent' : ''}>
        <div className="text-[11px] font-[650] uppercase tracking-[0.06em] text-subtle">
          {WEEKDAY_SHORT[weekdayOf(d.date)]}
        </div>
        <div className={`num text-[20px] font-[640] ${d.date === today ? 'text-accent' : ''}`}>
          {Number(d.date.slice(8))}
        </div>
      </div>
    ),
  }))
  const blocks = week.days.flatMap((d, i) => toTL(d.blocks as DayBlock[], i, d.date, today, nowMin))
  const busy = week.days.flatMap((d, i) => d.busy.map((b) => ({ ...b, col: i })))
  const nowCol = week.days.findIndex((d) => d.date === today)
  // Fit the week's actual hours to the screen height instead of a fixed 6–23 scroll box.
  const spans = [...blocks, ...busy]
  const from = spans.length ? Math.max(0, Math.floor(Math.min(...spans.map((b) => b.start)) / 60) * 60) : 7 * 60
  const to = spans.length ? Math.min(24 * 60, Math.ceil(Math.max(...spans.map((b) => b.end)) / 60) * 60) : 22 * 60
  const ppm = Math.max(0.75, Math.min(1.6, (window.innerHeight - 395) / Math.max(60, to - from)))
  return (
    <Timeline
      columns={columns}
      blocks={blocks}
      busy={busy}
      nowMin={nowMin}
      nowCol={nowCol >= 0 ? nowCol : null}
      pxPerMin={ppm}
      from={from}
      to={to}
      onTapBlock={(id) => {
        const [d, k] = id.split('|')
        onTap(d, k)
      }}
      onTapEmpty={(col, m) => onEmpty(week.days[col].date, m)}
      onChange={(id, start, end) => {
        const [d, key] = id.split('|')
        void update({ date: d, key, start, end }).then(
          () => toast(`Moved to ${span(start, end)}`),
          () => toast('Could not move it.', { tone: 'error' }),
        )
      }}
    />
  )
}

// ---------------------------------------------------------------------------
// The usual week (Rhythm) editor

function RhythmEditor({
  areas,
  blocks,
  desktop,
  startsOn,
}: {
  areas: Area[]
  blocks: RhythmBlock[]
  desktop: boolean
  startsOn: number
}) {
  const save = useMutation(api.planner.setRhythmBlock)
  const [variant, setVariant] = useState<'standard' | 'minimum'>('standard')
  const [weekday, setWeekday] = useState(() => new Date().getDay())
  const [editing, setEditing] = useState<{
    block: RhythmBlock | null
    draft?: { start: number; end: number; weekday: number }
  } | null>(null)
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
        detail:
          b.intent ?? (b.weekdays.length > 1 ? b.weekdays.map((d) => WEEKDAY_SHORT[d].slice(0, 2)).join(' ') : null),
        colorId: areaById.get(b.areaId)?.colorId,
        fixed: b.fixed,
        workout: b.kind === 'workout',
        movable: true,
      })),
  )
  const minutesByArea = new Map<string, number>()
  for (const b of shown)
    minutesByArea.set(b.areaId, (minutesByArea.get(b.areaId) ?? 0) + (b.end - b.start) * b.weekdays.length)

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex rounded-full bg-surface p-1">
          {(['standard', 'minimum'] as const).map((v) => (
            <button
              key={v}
              onClick={() => setVariant(v)}
              className={`press h-9 rounded-full px-4 text-[13.5px] font-[580] ${variant === v ? 'bg-raised text-ink' : 'text-muted'}`}
            >
              {v === 'standard' ? 'Normal day' : 'Minimum day'}
            </button>
          ))}
        </div>
        <span className="text-[12.5px] leading-4 text-subtle">
          {variant === 'standard'
            ? 'Every untouched day follows this. Changing a single day never edits it.'
            : 'The smallest version of your day, one tap away when energy is low.'}
        </span>
      </div>

      <section className="mb-5">
        <h3 className="mb-2 text-[13px] font-[550] text-muted">Areas · hours per week</h3>
        <div className="flex flex-wrap gap-2">
          {areas.map((a) => (
            <button
              key={a._id}
              onClick={() => setAreaSheet({ area: a })}
              className={`chip h-10 ${a.archived ? 'opacity-50' : ''}`}
            >
              <span className="size-2.5 rounded-full" style={{ background: areaColor(a.colorId) }} />
              {a.name}
              <span className="num text-subtle">
                {((minutesByArea.get(a._id) ?? 0) / 60).toFixed(1).replace('.0', '')}h
              </span>
            </button>
          ))}
          <button onClick={() => setAreaSheet({ area: null })} className="chip h-10">
            <Plus className="size-4" /> Area
          </button>
        </div>
      </section>

      {!desktop && (
        <div className="mb-3 grid grid-cols-7 gap-1">
          {order.map((d) => (
            <button
              key={d}
              onClick={() => setWeekday(d)}
              className={`press h-11 rounded-xl text-[13px] font-[600] ${weekday === d ? 'bg-ink text-black' : 'bg-surface text-muted'}`}
            >
              {WEEKDAY_SHORT[d].slice(0, 2)}
            </button>
          ))}
        </div>
      )}

      {shown.length === 0 && (
        <div className="mb-4 rounded-2xl border border-dashed border-line-strong p-5 text-center text-[14px] text-muted">
          {variant === 'minimum'
            ? 'Add the 3–4 things that keep a bad day from being a zero: 20 minutes of practice, work, a short workout.'
            : 'Tap the grid to add your first block.'}
        </div>
      )}

      <Timeline
        columns={days.map((wd) => ({
          key: String(wd),
          label: (
            <div className="text-[12px] font-[650] uppercase tracking-[0.06em] text-muted">{WEEKDAY_SHORT[wd]}</div>
          ),
        }))}
        blocks={tl}
        pxPerMin={desktop ? 0.95 : 1.1}
        maxHeight={desktop ? 'calc(100dvh - 300px)' : undefined}
        scrollTo={desktop ? 6 * 60 : undefined}
        onTapBlock={(id) => setEditing({ block: blocks.find((b) => b._id === id.split('|')[0]) ?? null })}
        onTapEmpty={(col, m) => setEditing({ block: null, draft: { ...newBlockTimes(m), weekday: days[col] } })}
        onChange={(id, start, end) => {
          const b = blocks.find((x) => x._id === id.split('|')[0])
          if (!b) return
          void save({
            id: b._id,
            variant: b.variant,
            weekdays: b.weekdays,
            start,
            end,
            areaId: b.areaId,
            title: b.title,
            kind: b.kind,
            fixed: b.fixed,
            intent: b.intent ?? null,
            remindMin: b.remindMin ?? null,
          }).then(() =>
            toast(`${b.title} now ${span(start, end)}${b.weekdays.length > 1 ? ` on ${b.weekdays.length} days` : ''}`),
          )
        }}
      />

      <RhythmBlockSheet
        open={editing !== null}
        onClose={() => setEditing(null)}
        block={editing?.block ?? null}
        draft={editing?.draft}
        areas={areas}
        variant={variant}
      />
      <AreaSheet
        open={areaSheet !== null}
        onClose={() => setAreaSheet(null)}
        area={areaSheet?.area ?? null}
        count={areas.length}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------

function EmptyPlanner() {
  const setup = useMutation(api.planner.setup)
  const addArea = useMutation(api.planner.setArea)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const start = async (blank: boolean) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (blank) await addArea({ name: 'Personal', colorId: '8' })
      else await setup({})
    } catch {
      setError('Couldn’t set up your calendar. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="page">
      <PageHeader title="Plan" />
      <section className="rounded-[24px] bg-surface p-6">
        <div className="flex gap-1.5">
          {['3', '9', '6', '10', '5'].map((c) => (
            <span key={c} className="h-10 flex-1 rounded-lg" style={{ background: alpha(areaColor(c), 0.5) }} />
          ))}
        </div>
        <h2 className="mt-5 text-[22px] font-[650] tracking-[-0.02em]">Plan your days in time blocks</h2>
        <p className="mt-2 text-[15px] leading-6 text-muted">
          Start with a blank calendar and add blocks as you go. The starter week includes six areas and a Gym block from
          18:00 to 19:30 on weekdays.
        </p>
        <button
          className="btn btn-primary mt-6 w-full"
          data-testid="plan-blank"
          disabled={busy}
          onClick={() => void start(true)}
        >
          Start blank
        </button>
        <button
          className="btn mt-3 w-full bg-raised"
          data-testid="plan-setup"
          disabled={busy}
          onClick={() => void start(false)}
        >
          Use starter week
        </button>
        {error && (
          <p role="alert" className="mt-3 text-center text-caption text-danger">
            {error}
          </p>
        )}
      </section>
    </main>
  )
}
