import { CalendarDays, Dumbbell, Lock } from 'lucide-react'
import type { AgendaBlock } from '#/components/plan/Agenda'
import { ClockFace, type FaceBlock, type FaceId } from '#/components/plan/ClockFaces'
import { alpha, areaColor, clock, duration } from '#/components/plan/colors'
import { firstTomorrow, live, nowNext } from './schedule'
import { BAND_COLOR, bandOf, type ViewData, type Zoned } from './parts'

const fmtDate = (date: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(undefined, { ...o, timeZone: 'UTC' }).format(Date.parse(`${date}T12:00:00Z`))

type ScreenData = ViewData
type VP = { w: number; h: number }

const toFace = (blocks: AgendaBlock[]): FaceBlock[] =>
  blocks.map((b) => ({
    key: b.key,
    start: b.start,
    end: b.end,
    title: b.title,
    intent: b.intent ?? null,
    color: areaColor(b.area?.colorId),
    area: b.area?.name ?? null,
    status: b.status,
  }))

type ClassicProps = { data: ScreenData; t: Zoned; vp: VP; face: FaceId }

export function ClockView(props: ClassicProps & { name: string | null }) {
  return <DailyDisplay {...props} detailed={false} />
}

export function DayView(props: ClassicProps) {
  return <DailyDisplay {...props} name={null} detailed />
}

function greeting(h: number) {
  return h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

type Entry = { key: string; title: string; start: number; end: number; block?: AgendaBlock }

function EntryTitle({ entry }: { entry: Entry }) {
  const b = entry.block
  return (
    <span className="flex min-w-0 flex-1 items-center gap-[0.35em]">
      {!b && <CalendarDays className="size-[0.9em] shrink-0 text-muted" />}
      {b?.kind === 'workout' && <Dumbbell className="size-[0.9em] shrink-0 text-muted" />}
      {b?.status === 'done' && <span>✓</span>}
      <span className="truncate">{entry.title}</span>
      {b?.fixed && <Lock className="size-[0.7em] shrink-0 text-muted" />}
    </span>
  )
}

function DailyDisplay({
  data,
  t,
  vp,
  face,
  name,
  detailed,
}: ClassicProps & { name: string | null; detailed: boolean }) {
  const side = vp.w > vp.h * 1.15
  const gap = Math.min(vp.w, vp.h) * 0.04
  const size = Math.floor(
    side
      ? Math.min(vp.h * 0.88, vp.w * (detailed ? 0.36 : 0.5))
      : Math.min(vp.w * 0.9, vp.h * (detailed ? 0.35 : 0.48)),
  )
  const width = vp.w - 2 * gap - (side ? size + gap : 0)
  const height = vp.h - 2 * gap - (side ? 0 : size + gap)
  const u = Math.min(width / (detailed ? 28 : 22), height / (detailed ? 31 : 24))
  const date = fmtDate(t.date, { weekday: 'long', day: 'numeric', month: 'long' })
  const first = firstTomorrow(data)
  const after = first ? `Tomorrow ${clock(first.start)} · ${first.title}` : null
  const blocks = live(data.day.blocks)
  const doneMin = blocks
    .filter((b) => b.end <= t.minutes || b.status === 'done')
    .reduce((n, b) => n + b.end - b.start, 0)
  const planMin = blocks.reduce((n, b) => n + b.end - b.start, 0)

  // Only Day lists calendar titles. Keep the dial's block first when a meeting overlaps it.
  const meetings = data.day.busy.map((event, i) => ({
    ...event,
    key: `busy-${i}`,
    title: detailed ? event.title : 'Busy',
  }))
  const entries: Entry[] = [
    ...blocks
      .filter((b) => b.status === 'planned')
      .map((block) => ({ key: block.key, start: block.start, end: block.end, title: block.title, block })),
    ...(detailed ? meetings : []),
  ]
  const { active, upcoming } = nowNext(entries, t.minutes)
  const now = active[0]
  const next = upcoming[0]
  // A face that only knows about blocks would say “Free” during a calendar
  // meeting. Promote the same current and next meetings as the Day list.
  const faceBlocks = toFace(blocks)
  const busy = []
  for (const event of meetings) {
    if (event === now || event === next) faceBlocks.push({ ...event, status: 'planned', color: areaColor(null) })
    else busy.push(event)
  }
  const steps = now?.block?.todos?.filter((step) => !step.done) ?? []
  // Budget the two-line headline, status, details and footer before adding rows.
  const details =
    Number(detailed && !!now?.block?.intent) + Number(detailed && steps.length > 0) + Number(active.length > 1)
  const reserved = now ? 15 + 1.7 * details : 9
  const limit = Math.min(detailed ? 9 : 4, Math.floor((height / u - reserved) / 3))
  const color = (entry: Entry) => (entry.block ? areaColor(entry.block.area?.colorId) : 'var(--color-edge)')

  return (
    <div
      className={`flex h-full items-center justify-center ${side ? 'flex-row' : 'flex-col'}`}
      style={{ gap, padding: gap }}
    >
      <div className="shrink-0 [overflow-wrap:anywhere]">
        <ClockFace
          face={face}
          blocks={faceBlocks}
          busy={busy}
          nowMin={t.minutes}
          size={size}
          dateLabel={date}
          after={after}
        />
      </div>
      <div className="flex min-w-0 flex-col gap-[1.15em] leading-tight" style={{ width, fontSize: u }}>
        <div className="truncate text-muted">{name ? `${greeting(t.h)}, ${name}` : date}</div>
        {now && (
          <section className="border-l-[0.24em] pl-[0.9em]" style={{ borderColor: color(now) }}>
            <div className="num flex items-baseline justify-between font-[600]">
              <span>
                Now{' '}
                <span className="ml-[0.35em] text-muted">
                  {clock(now.start)}–{clock(now.end)}
                </span>
              </span>
              <span>{duration(Math.ceil(now.end - t.minutes))} left</span>
            </div>
            <div className="mt-[0.18em] line-clamp-2 text-[1.8em] leading-[1.12] font-[660] tracking-[-0.03em] [overflow-wrap:anywhere]">
              {now.title}
            </div>
            {detailed && now.block?.intent && <div className="mt-[0.4em] truncate text-muted">{now.block.intent}</div>}
            {steps.length > 0 && detailed && (
              <div className="mt-[0.4em] flex gap-[0.5em]">
                <span className="truncate">○ {steps[0].text}</span>
                {steps.length > 1 && <span className="num shrink-0 text-muted">+{steps.length - 1}</span>}
              </div>
            )}
            {active.length > 1 && (
              <div className="mt-[0.4em] truncate text-muted">
                Also now · {active[1].title}
                {active.length > 2 && ` +${active.length - 2}`}
              </div>
            )}
          </section>
        )}
        {next ? (
          <section>
            <div className="num mb-[0.4em] flex justify-between font-[600] text-muted">
              <span>Next in {duration(Math.ceil(next.start - t.minutes))}</span>
              {upcoming.length > limit && <span>+{upcoming.length - limit} later</span>}
            </div>
            <div className="divide-y divide-line">
              {upcoming.slice(0, limit).map((entry, i) => (
                <div key={entry.key} className="flex h-[3em] items-center gap-[0.75em]">
                  <span className={`num w-[3em] shrink-0 text-right ${i === 0 ? 'font-[600]' : 'text-muted'}`}>
                    {clock(entry.start)}
                  </span>
                  <span className="h-[1.65em] w-[0.2em] shrink-0 rounded-full" style={{ background: color(entry) }} />
                  <div className={`flex min-w-0 flex-1 font-[600] ${i === 0 ? 'text-[1.3em]' : 'text-[1.12em]'}`}>
                    <EntryTitle entry={entry} />
                  </div>
                  {detailed && <span className="num shrink-0 text-muted">{duration(entry.end - entry.start)}</span>}
                </div>
              ))}
            </div>
          </section>
        ) : (
          !now && (
            <div className="line-clamp-2 text-[1.5em] font-[600] [overflow-wrap:anywhere]">
              {after ??
                (data.day.mode === 'off' ? 'Day off' : planMin ? 'No more blocks today' : 'Nothing planned today')}
            </div>
          )
        )}
        <div className="num flex flex-wrap items-center gap-x-[1.5em] gap-y-[0.5em] text-muted">
          {planMin > 0 && (
            <span>
              <span className="font-[650] text-ink">{duration(doneMin)}</span> of {duration(planMin)} today
            </span>
          )}
          {data.recovery !== null && (
            <span className="inline-flex items-center gap-[0.35em]">
              <span className="size-[0.55em] rounded-full" style={{ background: BAND_COLOR[bandOf(data.recovery)] }} />
              WHOOP recovery <span className="font-[650] text-ink">{Math.round(data.recovery)}%</span>
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

export function WeekView({ data, t, vp }: { data: ScreenData; t: Zoned; vp: VP }) {
  const narrow = vp.w < 900
  const u = Math.max(11, Math.min(vp.w / (narrow ? 48 : 68), vp.h / 48))
  const cols = Math.max(1, Math.min(6, Math.floor(vp.w / (u * 16))))
  const rows = data.week.scoreboard.filter((r) => r.plannedMin > 0)
  // Keep the footer to two lines and preserve every area's minutes.
  if (rows.length > cols * 2) {
    const rest = rows.splice(cols * 2 - 1)
    rows.push({
      areaId: rest[0].areaId,
      name: `Other (${rest.length})`,
      colorId: '8',
      plannedMin: rest.reduce((n, r) => n + r.plannedMin, 0),
      doneMin: rest.reduce((n, r) => n + r.doneMin, 0),
    })
  }
  const max = Math.max(1, ...rows.map((r) => r.plannedMin))
  const days = narrow ? data.week.days.filter((d) => d.date >= t.date).slice(0, 3) : data.week.days
  const all = days.flatMap((d) => [...d.blocks.filter((b) => b.status !== 'skipped'), ...d.busy])
  const from = all.length ? Math.floor(Math.min(...all.map((b) => b.start)) / 60) * 60 : 7 * 60
  const to = all.length ? Math.ceil(Math.max(...all.map((b) => b.end)) / 60) * 60 : 22 * 60
  const footer = rows.length ? (1.3 + 3 * Math.ceil(rows.length / cols)) * u : 0
  const gridH = Math.max(1, vp.h * 0.94 - 10 * u - footer)
  const ppm = gridH / Math.max(60, to - from)
  const y = (m: number) => (m - from) * ppm
  const hours: number[] = []
  for (let m = from; m <= to; m += 60 * Math.ceil((1.4 * u) / (60 * ppm))) hours.push(m)
  return (
    <div className="flex h-full flex-col px-[3vw]" style={{ paddingBlock: vp.h * 0.03, fontSize: u }}>
      <div className="flex h-[4em] shrink-0 items-baseline justify-between">
        <h1 className="min-w-0 truncate font-[660] tracking-[-0.03em]" style={{ fontSize: u * 2.2 }}>
          Week of {fmtDate(data.week.start, { day: 'numeric', month: 'long' })}
        </h1>
        <span className="num ml-3 shrink-0 text-muted" style={{ fontSize: u * 1.3 }}>
          {t.h}:{String(t.m).padStart(2, '0')}
        </span>
      </div>
      <div className="flex h-[6em] shrink-0" style={{ paddingLeft: u * 3.2 }}>
        {days.map((d) => {
          const isToday = d.date === t.date
          const planned = d.blocks.filter((b) => b.status !== 'skipped').reduce((n, b) => n + (b.end - b.start), 0)
          return (
            <div key={d.date} className="min-w-0 flex-1 text-center">
              <div
                className={`font-[650] uppercase tracking-[0.08em] ${isToday ? 'text-accent' : 'text-subtle'}`}
                style={{ fontSize: u * 0.85 }}
              >
                {fmtDate(d.date, { weekday: 'short' })}
              </div>
              <div
                className={`num font-[640] ${isToday ? 'text-accent' : d.date < t.date ? 'text-subtle' : ''}`}
                style={{ fontSize: u * 1.8, lineHeight: 1.1 }}
              >
                {Number(d.date.slice(8))}
              </div>
              <div className="num text-subtle" style={{ fontSize: u * 0.75 }}>
                {d.mode === 'off' ? 'day off' : planned ? duration(planned) : '–'}
              </div>
            </div>
          )
        })}
      </div>
      <div className="relative flex shrink-0" style={{ height: gridH }}>
        <div className="relative shrink-0" style={{ width: u * 3.2 }}>
          {hours.map((m) => (
            <div
              key={m}
              className="num absolute right-3 -translate-y-1/2 text-subtle"
              style={{ top: y(m), fontSize: u * 0.75 }}
            >
              {m > from && m < to ? clock(m).replace(':00', '') : ''}
            </div>
          ))}
        </div>
        <div className="relative flex flex-1">
          {hours.map((m) => (
            <div
              key={m}
              className="pointer-events-none absolute inset-x-0 border-t border-line/60"
              style={{ top: y(m) }}
            />
          ))}
          {days.map((d, i) => {
            const isToday = d.date === t.date
            return (
              <div
                key={d.date}
                className={`relative min-w-0 flex-1 ${i ? 'border-l border-line/60' : ''} ${isToday ? 'bg-white/[0.035]' : ''} ${d.date < t.date ? 'opacity-50' : ''}`}
              >
                {d.busy.map((x, j) => (
                  <div
                    key={`x${j}`}
                    className="absolute right-1 overflow-hidden rounded-lg border border-dashed border-edge px-1.5 text-subtle"
                    style={{
                      top: y(x.start) + 1,
                      height: Math.max(2, (x.end - x.start) * ppm - 2),
                      width: d.blocks.some((b) => b.status !== 'skipped' && b.start < x.end && b.end > x.start)
                        ? '38%'
                        : 'calc(100% - 8px)',
                      fontSize: u * 0.7,
                    }}
                  >
                    {(x.end - x.start) * ppm >= 1.2 * u + 4 && <div className="truncate">{x.title}</div>}
                  </div>
                ))}
                {d.blocks
                  .filter((b) => b.status !== 'skipped')
                  .map((b) => {
                    const color = areaColor(b.area?.colorId)
                    const h = Math.max(2, (b.end - b.start) * ppm - 3)
                    const overlap = d.busy.some((x) => x.start < b.end && x.end > b.start)
                    const isNow = isToday && b.start <= t.minutes && b.end > t.minutes
                    const past = d.date < t.date || (isToday && b.end <= t.minutes)
                    return (
                      <div
                        key={b.key}
                        className="absolute inset-x-1 overflow-hidden rounded-[10px]"
                        style={{
                          top: y(b.start) + 1.5,
                          right: overlap ? '41%' : undefined,
                          height: h,
                          background: alpha(color, isNow ? 0.38 : past ? 0.16 : 0.26),
                          boxShadow: isNow ? `inset 0 0 0 2px ${color}` : undefined,
                        }}
                      >
                        <div className="absolute inset-y-0 left-0 w-[4px]" style={{ background: color }} />
                        {h >= u && (
                          <div
                            className="pl-3 pr-1.5"
                            style={{
                              paddingTop: h > u * 2.8 ? u * 0.3 : 0,
                              display: h > u * 2.8 ? 'block' : 'flex',
                              alignItems: 'center',
                              height: h > u * 2.8 ? undefined : '100%',
                            }}
                          >
                            <div
                              className={`truncate font-[620] leading-tight ${b.status === 'done' ? 'text-ink/70' : ''}`}
                              style={{ fontSize: u * (h > u * 1.4 ? 0.95 : 0.75) }}
                            >
                              {b.status === 'done' ? '✓ ' : ''}
                              {b.title}
                            </div>
                            {h > u * 2.8 && (
                              <div className="num truncate text-ink/60" style={{ fontSize: u * 0.72 }}>
                                {clock(b.start)}–{clock(b.end)}
                              </div>
                            )}
                            {h > u * 5.2 && b.intent && (
                              <div className="mt-0.5 line-clamp-2 text-ink/75" style={{ fontSize: u * 0.72 }}>
                                {b.intent}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })}
                {isToday && t.minutes >= from && t.minutes <= to && (
                  <div className="pointer-events-none absolute inset-x-0 z-10" style={{ top: y(t.minutes) }}>
                    <div className="absolute -left-[6px] -top-[5px] size-[11px] rounded-full bg-accent" />
                    <div className="h-[2px] bg-accent" />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
      {rows.length > 0 && (
        <div
          className="grid shrink-0 gap-x-[1.5em] pt-[1.3em]"
          style={{ height: footer, gridTemplateColumns: `repeat(${Math.min(rows.length, cols)}, minmax(0, 1fr))` }}
        >
          {rows.map((r) => (
            <div key={r.areaId}>
              <div className="flex items-baseline justify-between" style={{ fontSize: u }}>
                <span className="truncate font-[600]">{r.name}</span>
                <span className="num ml-[0.5em] shrink-0 text-muted">
                  {(r.doneMin / 60).toFixed(1)} / {(r.plannedMin / 60).toFixed(1)} h
                </span>
              </div>
              <div
                className="mt-[0.35em] h-[0.55em] overflow-hidden rounded-full bg-raised"
                style={{ width: `${Math.max(25, (r.plannedMin / max) * 100)}%` }}
              >
                <div
                  className="h-full rounded-full"
                  style={{ width: `${(r.doneMin / r.plannedMin) * 100}%`, background: areaColor(r.colorId) }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
