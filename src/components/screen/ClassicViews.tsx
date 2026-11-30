import { Agenda, type AgendaBlock } from '#/components/plan/Agenda'
import { ClockFace, type FaceBlock, type FaceId } from '#/components/plan/ClockFaces'
import { alpha, areaColor, clock, duration } from '#/components/plan/colors'
import type { ViewData, Zoned } from './parts'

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
function afterText(data: ScreenData) {
  const i = data.week.days.findIndex((d) => d.date === data.day.date)
  const tomorrow = i >= 0 ? data.week.days[i + 1] : undefined
  const first = tomorrow?.blocks.filter((b) => b.status !== 'skipped').sort((a, b) => a.start - b.start)[0]
  return first ? `Tomorrow ${clock(first.start)} · ${first.title}` : null
}

function nowNext(blocks: AgendaBlock[], m: number) {
  const live = blocks.filter((b) => b.status !== 'skipped').sort((a, b) => a.start - b.start)
  const now = live.find((b) => b.start <= m && b.end > m) ?? null
  const upcoming = live.filter((b) => b.start > m)
  return { now, upcoming }
}

function Recovery({ value, size = 18 }: { value: number | null; size?: number }) {
  if (value === null) return null
  const color = value >= 67 ? '#3fae6e' : value >= 34 ? '#f6c945' : '#ff5a5a'
  return (
    <span className="inline-flex items-center gap-2 text-muted" style={{ fontSize: size }}>
      <span className="rounded-full" style={{ width: size * 0.55, height: size * 0.55, background: color }} />
      WHOOP recovery <span className="num font-[650] text-ink">{Math.round(value)}%</span>
    </span>
  )
}

export function ClockView({
  data,
  t,
  vp,
  name,
  face,
}: {
  data: ScreenData
  t: Zoned
  vp: VP
  name: string | null
  face: FaceId
}) {
  const side = vp.w > vp.h * 1.25
  const size = Math.floor(side ? Math.min(vp.h * 0.88, vp.w * 0.54) : Math.min(vp.w * 0.9, vp.h * 0.58))
  const { upcoming } = nowNext(data.day.blocks, t.minutes)
  const live = data.day.blocks.filter((b) => b.status !== 'skipped')
  const doneMin = live
    .filter((b) => b.end <= t.minutes || b.status === 'done')
    .reduce((n, b) => n + (b.end - b.start), 0)
  const planMin = live.reduce((n, b) => n + (b.end - b.start), 0)
  const u = Math.max(14, Math.min(vp.w, vp.h * 1.6) / 70)

  return (
    <div
      className={`flex h-full items-center justify-center ${side ? 'flex-row gap-[5vw] px-[4vw]' : 'flex-col gap-8 px-6 py-8'}`}
    >
      <ClockFace
        face={face}
        blocks={toFace(data.day.blocks)}
        busy={data.day.busy}
        nowMin={t.minutes}
        size={size}
        dateLabel={fmtDate(t.date, { weekday: 'long', day: 'numeric', month: 'long' })}
        after={afterText(data)}
      />
      <div className="flex min-w-0 flex-col gap-[3.2vh]" style={{ width: side ? Math.min(vp.w * 0.34, 720) : '100%' }}>
        {name && (
          <div className="text-muted" style={{ fontSize: u * 1.1 }}>
            {greeting(t.h)}, {name}
          </div>
        )}
        {upcoming.length > 0 && (
          <section>
            <div className="mb-2 font-[650] uppercase tracking-[0.1em] text-subtle" style={{ fontSize: u * 0.8 }}>
              Up next
            </div>
            <div className="divide-y divide-line">
              {upcoming.slice(0, 4).map((b) => (
                <div key={b.key} className="flex items-center gap-4 py-[1.1vh]">
                  <span className="num w-[4.2em] text-right text-muted" style={{ fontSize: u * 1.05 }}>
                    {clock(b.start)}
                  </span>
                  <span
                    className="w-1.5 self-stretch rounded-full"
                    style={{ background: areaColor(b.area?.colorId) }}
                  />
                  <span className="min-w-0 flex-1 truncate font-[600]" style={{ fontSize: u * 1.3 }}>
                    {b.title}
                  </span>
                  <span className="num text-subtle" style={{ fontSize: u * 0.95 }}>
                    in {duration(Math.ceil(b.start - t.minutes))}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
        <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
          <span className="num text-muted" style={{ fontSize: u }}>
            <span className="font-[650] text-ink">{duration(doneMin)}</span> of {duration(planMin)} today
          </span>
          <Recovery value={data.recovery} size={u} />
        </div>
      </div>
    </div>
  )
}

function greeting(h: number) {
  return h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export function DayView({ data, t, vp, face }: { data: ScreenData; t: Zoned; vp: VP; face: FaceId }) {
  const side = vp.w > vp.h * 1.2
  const size = Math.floor(side ? Math.min(vp.h * 0.7, vp.w * 0.36) : Math.min(vp.w * 0.7, vp.h * 0.38))
  return (
    <div className={`flex h-full ${side ? 'flex-row items-center gap-[4vw] px-[4vw]' : 'flex-col gap-6 px-6 py-8'}`}>
      <div className="flex shrink-0 flex-col items-center">
        <ClockFace
          face={face}
          blocks={toFace(data.day.blocks)}
          busy={data.day.busy}
          nowMin={t.minutes}
          size={size}
          dateLabel={fmtDate(t.date, { weekday: 'long', day: 'numeric', month: 'long' })}
          after={afterText(data)}
        />
        <div className="mt-6 text-center">
          <div className="text-[3.4vh] font-[650] tracking-[-0.02em]">
            {fmtDate(t.date, { weekday: 'long', day: 'numeric', month: 'long' })}
          </div>
          <div className="mt-2">
            <Recovery value={data.recovery} size={Math.max(14, vp.h / 50)} />
          </div>
        </div>
      </div>
      <div className="no-scrollbar min-w-0 flex-1 overflow-y-auto py-[6vh]" style={{ maxHeight: '100%' }}>
        <Agenda blocks={data.day.blocks} busy={data.day.busy} nowMin={t.minutes} size="lg" showTodos foldPast={false} />
      </div>
    </div>
  )
}

export function WeekView({ data, t, vp }: { data: ScreenData; t: Zoned; vp: VP }) {
  const narrow = vp.w < 900
  const u = Math.max(13, Math.min(vp.w / 110, vp.h / 60))
  const rows = data.week.scoreboard.filter((r) => r.plannedMin > 0)
  const max = Math.max(1, ...rows.map((r) => r.plannedMin))
  const days = narrow ? data.week.days.filter((d) => d.date >= t.date).slice(0, 3) : data.week.days
  const all = days.flatMap((d) => [...d.blocks.filter((b) => b.status !== 'skipped'), ...d.busy])
  const from = all.length ? Math.floor(Math.min(...all.map((b) => b.start)) / 60) * 60 : 7 * 60
  const to = all.length ? Math.ceil(Math.max(...all.map((b) => b.end)) / 60) * 60 : 22 * 60
  const gridH = vp.h * (rows.length ? 0.7 : 0.8)
  const ppm = gridH / Math.max(60, to - from)
  const y = (m: number) => (m - from) * ppm
  const hours: number[] = []
  for (let m = from; m <= to; m += 60) hours.push(m)
  return (
    <div className="flex h-full flex-col px-[3vw] py-[3vh]">
      <div className="flex items-baseline justify-between">
        <h1 className="font-[660] tracking-[-0.03em]" style={{ fontSize: u * 2.2 }}>
          Week of {fmtDate(data.week.start, { day: 'numeric', month: 'long' })}
        </h1>
        <span className="num text-muted" style={{ fontSize: u * 1.3 }}>
          {t.h}:{String(t.m).padStart(2, '0')}
        </span>
      </div>
      <div className="mt-[2vh] flex" style={{ paddingLeft: u * 3.2 }}>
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
                {d.mode === 'off' ? 'day off' : duration(planned)}
              </div>
            </div>
          )
        })}
      </div>
      <div className="relative mt-[1.5vh] flex" style={{ height: gridH }}>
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
                      height: Math.max(10, (x.end - x.start) * ppm - 2),
                      width: '38%',
                      fontSize: u * 0.7,
                    }}
                  >
                    <div className="truncate">{x.title}</div>
                  </div>
                ))}
                {d.blocks
                  .filter((b) => b.status !== 'skipped')
                  .map((b) => {
                    const color = areaColor(b.area?.colorId)
                    const h = Math.max(10, (b.end - b.start) * ppm - 3)
                    const isNow = isToday && b.start <= t.minutes && b.end > t.minutes
                    const past = d.date < t.date || (isToday && b.end <= t.minutes)
                    return (
                      <div
                        key={b.key}
                        className="absolute inset-x-1 overflow-hidden rounded-[10px]"
                        style={{
                          top: y(b.start) + 1.5,
                          height: h,
                          background: alpha(color, isNow ? 0.38 : past ? 0.16 : 0.26),
                          boxShadow: isNow ? `inset 0 0 0 2px ${color}` : undefined,
                        }}
                      >
                        <div className="absolute inset-y-0 left-0 w-[4px]" style={{ background: color }} />
                        <div
                          className="pl-3 pr-1.5"
                          style={{
                            paddingTop: h > u * 2.4 ? u * 0.3 : 0,
                            display: h > u * 2.4 ? 'block' : 'flex',
                            alignItems: 'center',
                            height: h > u * 2.4 ? undefined : '100%',
                          }}
                        >
                          <div
                            className={`truncate font-[620] leading-tight ${b.status === 'done' ? 'text-ink/70' : ''}`}
                            style={{ fontSize: u * (h > u * 1.4 ? 0.95 : 0.75) }}
                          >
                            {b.status === 'done' ? '✓ ' : ''}
                            {b.title}
                          </div>
                          {h > u * 2.4 && (
                            <div className="num truncate text-ink/60" style={{ fontSize: u * 0.72 }}>
                              {clock(b.start)}–{clock(b.end)}
                            </div>
                          )}
                          {h > u * 4.2 && b.intent && (
                            <div className="mt-0.5 line-clamp-2 text-ink/75" style={{ fontSize: u * 0.72 }}>
                              {b.intent}
                            </div>
                          )}
                        </div>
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
          className="mt-auto grid gap-x-10 gap-y-4 pt-[2.5vh]"
          style={{ gridTemplateColumns: `repeat(${Math.min(rows.length, narrow ? 2 : 6)}, minmax(0, 1fr))` }}
        >
          {rows.map((r) => (
            <div key={r.areaId}>
              <div className="flex items-baseline justify-between" style={{ fontSize: u }}>
                <span className="font-[600]">{r.name}</span>
                <span className="num text-muted">
                  {(r.doneMin / 60).toFixed(1)} / {(r.plannedMin / 60).toFixed(1)} h
                </span>
              </div>
              <div
                className="mt-2 h-2.5 overflow-hidden rounded-full bg-raised"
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
