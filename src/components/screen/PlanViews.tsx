import { areaColor } from '#/components/plan/colors'
import { fmtDate, hm, span, type Box, type ViewData, type Zoned } from './parts'

type Block = ViewData['day']['blocks'][number]

const live = (blocks: Block[]) => blocks.filter((b) => b.status !== 'skipped').sort((a, b) => a.start - b.start)

export function nowNext(blocks: Block[], m: number) {
  const l = live(blocks)
  return { now: l.find((b) => b.start <= m && b.end > m) ?? null, upcoming: l.filter((b) => b.start > m) }
}

function firstTomorrow(data: ViewData) {
  const i = data.week.days.findIndex((d) => d.date === data.day.date)
  const next = i >= 0 ? data.week.days[i + 1] : undefined
  return next ? (live(next.blocks)[0] ?? null) : null
}

const angle = (m: number) => (m / 1440) * 2 * Math.PI + Math.PI
const at = (cx: number, r: number, m: number) => [cx + r * Math.sin(angle(m)), cx - r * Math.cos(angle(m))] as const

function arc(cx: number, r: number, a: number, b: number) {
  const [x1, y1] = at(cx, r, a)
  const [x2, y2] = at(cx, r, b)
  return `M ${x1} ${y1} A ${r} ${r} 0 ${b - a > 720 ? 1 : 0} 1 ${x2} ${y2}`
}

function Dial({ data, t, size }: { data: ViewData; t: Zoned; size: number }) {
  const cx = size / 2
  const stroke = Math.round(size * 0.05)
  const r = cx - stroke / 2 - 56
  const { now } = nowNext(data.day.blocks, t.minutes)
  return (
    <svg width={size} height={size} className="block">
      <circle cx={cx} cy={cx} r={r} fill="none" stroke="var(--scr-rule)" strokeWidth={stroke} />
      {data.day.busy.map((x, i) => (
        <path
          key={`b${i}`}
          d={arc(cx, r, x.start, Math.max(x.start + 4, x.end - 2))}
          fill="none"
          stroke="var(--scr-ink-3)"
          strokeOpacity={0.5}
          strokeWidth={stroke * 0.4}
        />
      ))}
      {live(data.day.blocks).map((b) => {
        const isNow = now?.key === b.key
        const past = b.end <= t.minutes
        return (
          <path
            key={b.key}
            d={arc(cx, r, b.start + 1.5, Math.max(b.start + 3, b.end - 1.5))}
            fill="none"
            stroke={areaColor(b.area?.colorId)}
            strokeOpacity={isNow ? 1 : past ? 0.2 : 0.35}
            strokeWidth={stroke}
          />
        )
      })}
      {[0, 6, 12, 18].map((h) => {
        const [x, y] = at(cx, r + stroke / 2 + 30, h * 60)
        return (
          <text
            key={h}
            x={x}
            y={y}
            textAnchor="middle"
            dominantBaseline="central"
            className="num fill-scr-ink-3 text-scr-fine"
          >
            {h}
          </text>
        )
      })}
      {(() => {
        const [x1, y1] = at(cx, r - stroke / 2 - 18, t.minutes)
        const [x2, y2] = at(cx, r + stroke / 2 + 4, t.minutes)
        return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--scr-ink)" strokeWidth={6} />
      })()}
    </svg>
  )
}

function Agenda({ blocks, t, max }: { blocks: Block[]; t: Zoned; max: number }) {
  return (
    <div className="flex flex-col gap-8">
      {blocks.slice(0, max).map((b) => (
        <div key={b.key} className="flex items-center gap-8">
          <span className="num w-[150px] shrink-0 text-right text-scr-label text-scr-ink-2">{hm(b.start)}</span>
          <span className="h-12 w-1.5 shrink-0" style={{ background: areaColor(b.area?.colorId) }} />
          <span className="min-w-0 flex-1 truncate text-scr-body font-[500]">{b.title}</span>
        </div>
      ))}
      {!blocks.length && (
        <div className="text-scr-body text-scr-ink-2">
          {t.h >= 20 ? 'Nothing left today.' : 'Nothing else planned.'}
        </div>
      )}
    </div>
  )
}

export function NowView({ data, t, box }: { data: ViewData; t: Zoned; box: Box }) {
  const { now, upcoming } = nowNext(data.day.blocks, t.minutes)
  const size = box.land ? Math.min(box.h, box.w * 0.52) : Math.min(box.w + 72, box.h * 0.56)
  const next = upcoming[0]
  const line = now ? `${now.title} · ${span(now.end - t.minutes)} left` : next ? `Free until ${hm(next.start)}` : null
  return (
    <div className={`flex h-full ${box.land ? 'flex-row items-center gap-24' : 'flex-col'}`}>
      <div className="relative shrink-0 self-center" style={{ width: size, height: size }}>
        <Dial data={data} t={t} size={size} />
        <div className="absolute inset-0 flex flex-col items-center justify-center px-40 text-center">
          <div className="num text-scr-dial font-[600] tracking-[-0.045em]">{hm(t.minutes)}</div>
          {line && <div className="mt-4 line-clamp-2 text-scr-label text-scr-ink-2">{line}</div>}
        </div>
      </div>
      <div className={`min-w-0 ${box.land ? 'flex-1' : 'mt-16'}`}>
        <div className="mb-8 text-scr-label text-scr-ink-2">
          {fmtDate(t.date, { weekday: 'long', day: 'numeric', month: 'long' })}
        </div>
        <Agenda blocks={upcoming} t={t} max={box.land ? 5 : 4} />
      </div>
    </div>
  )
}

export function DayView({ data, t, box }: { data: ViewData; t: Zoned; box: Box }) {
  const blocks = live(data.day.blocks)
  const cur = blocks.findIndex((b) => b.end > t.minutes)
  const nextKey = blocks.find((b) => b.start > t.minutes)?.key
  const heightOf = (b: Block) =>
    96 + (b.intent && ((b.end > t.minutes && b.start <= t.minutes) || b.key === nextKey) ? 56 : 0)
  const before = blocks.slice(0, Math.max(0, cur)).reduce((n, b) => n + heightOf(b), 0)
  const listH = box.h - 200
  const shift = Math.max(0, before - listH * 0.35)
  return (
    <div className="flex h-full flex-col">
      <h1 className="text-scr-title font-[600] tracking-[-0.03em]">
        {fmtDate(t.date, { weekday: 'long', day: 'numeric', month: 'long' })}
      </h1>
      <div
        className="relative mt-16 min-h-0 flex-1 overflow-hidden"
        style={{ maskImage: 'linear-gradient(transparent 0, #000 64px, #000 85%, transparent)' }}
      >
        <div className="flex flex-col pt-8" style={{ transform: `translateY(${-shift}px)` }}>
          {blocks.map((b) => {
            const isNow = b.start <= t.minutes && b.end > t.minutes
            const past = b.end <= t.minutes
            const showIntent = Boolean(b.intent) && (isNow || b.key === nextKey)
            return (
              <div key={b.key} className="flex gap-8" style={{ minHeight: heightOf(b) }}>
                <span
                  className={`num w-[150px] shrink-0 pt-2 text-right text-scr-label ${past ? 'text-scr-ink-3' : 'text-scr-ink-2'}`}
                >
                  {hm(b.start)}
                </span>
                <span
                  className="mt-2 w-1.5 shrink-0 self-stretch"
                  style={{ background: areaColor(b.area?.colorId), opacity: past ? 0.3 : 1, marginBottom: 32 }}
                />
                <div className="min-w-0 flex-1">
                  <div
                    className={`truncate text-scr-body ${isNow ? 'font-[650]' : 'font-[500]'} ${past ? 'text-scr-ink-3' : ''}`}
                  >
                    {b.title}
                  </div>
                  {isNow && (
                    <div className="num text-scr-label text-scr-ink-2">
                      until {hm(b.end)} · {span(b.end - t.minutes)} left
                    </div>
                  )}
                  {showIntent && <div className="truncate text-scr-label text-scr-ink-2">{b.intent}</div>}
                </div>
              </div>
            )
          })}
          {!blocks.length && <div className="text-scr-body text-scr-ink-2">Nothing planned today.</div>}
        </div>
      </div>
    </div>
  )
}

export function WeekView({ data, t, box }: { data: ViewData; t: Zoned; box: Box }) {
  const days = data.week.days
  const all = days.flatMap((d) => live(d.blocks))
  const from = all.length ? Math.floor(Math.min(...all.map((b) => b.start)) / 60) * 60 : 6 * 60
  const to = all.length ? Math.ceil(Math.max(...all.map((b) => b.end)) / 60) * 60 : 22 * 60
  const labelW = 150
  const axisW = box.w - labelW - 24
  const x = (m: number) => ((m - from) / Math.max(60, to - from)) * axisW
  const rows = data.week.scoreboard.filter((r) => r.plannedMin > 0)
  const footH = rows.length ? Math.ceil(rows.length / 2) * 64 + 72 : 0
  const unit = (box.h - 176 - 72 - footH) / (days.length + 1)
  const ticks: number[] = []
  for (let m = Math.ceil(from / 180) * 180; m < to; m += 180) ticks.push(m)
  return (
    <div className="flex h-full flex-col">
      <h1 className="text-scr-title font-[600] tracking-[-0.03em]">
        Week of {fmtDate(data.week.start, { day: 'numeric', month: 'long' })}
      </h1>
      <div className="relative mt-12 h-[72px]" style={{ marginLeft: labelW + 24 }}>
        {ticks.map((m) => (
          <span key={m} className="num absolute -translate-x-1/2 text-scr-fine text-scr-ink-3" style={{ left: x(m) }}>
            {m / 60}
          </span>
        ))}
      </div>
      <div className="relative">
        {days.map((d) => {
          const isToday = d.date === t.date
          const past = d.date < t.date
          const h = isToday ? unit * 2 : unit
          return (
            <div key={d.date} className="flex items-center gap-6 border-t border-scr-rule" style={{ height: h }}>
              <div
                className={`w-[150px] shrink-0 text-right ${isToday ? '' : past ? 'text-scr-ink-3' : 'text-scr-ink-2'}`}
              >
                <div className="text-scr-label">{fmtDate(d.date, { weekday: 'short' })}</div>
                {isToday && <div className="num text-scr-body font-[600]">{Number(d.date.slice(8))}</div>}
              </div>
              <div className="relative h-full flex-1">
                {ticks.map((m) => (
                  <span key={m} className="absolute inset-y-0 w-px bg-scr-rule" style={{ left: x(m) }} />
                ))}
                {d.mode === 'off' && (
                  <span className="absolute top-1/2 -translate-y-1/2 text-scr-label text-scr-ink-3">Day off</span>
                )}
                {live(d.blocks).map((b) => {
                  const w = x(b.end) - x(b.start) - 4
                  const isNow = isToday && b.start <= t.minutes && b.end > t.minutes
                  const labelled = isToday ? w > 140 : b.kind === 'workout' && w > 120
                  return (
                    <div
                      key={b.key}
                      className="absolute flex items-center overflow-hidden"
                      style={{
                        left: x(b.start) + 2,
                        width: Math.max(4, w),
                        top: h * (isToday ? 0.18 : 0.28),
                        bottom: h * (isToday ? 0.18 : 0.28),
                        background: areaColor(b.area?.colorId),
                        opacity: isNow ? 1 : past || (isToday && b.end <= t.minutes) ? 0.22 : 0.45,
                      }}
                    >
                      {labelled && (
                        <span className="truncate px-3 text-scr-fine font-[600] text-scr-bg">{b.title}</span>
                      )}
                    </div>
                  )
                })}
                {isToday && t.minutes >= from && t.minutes <= to && (
                  <span className="absolute inset-y-0 w-1 bg-scr-ink" style={{ left: x(t.minutes) }} />
                )}
              </div>
            </div>
          )
        })}
      </div>
      {rows.length > 0 && (
        <div className="mt-auto grid grid-cols-2 gap-x-12 gap-y-4 border-t border-scr-rule pt-10">
          {rows.map((r) => (
            <div key={r.areaId} className="flex items-baseline gap-4 text-scr-label">
              <span className="h-8 w-1.5 shrink-0 self-center" style={{ background: areaColor(r.colorId) }} />
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="num text-scr-ink-2">
                {(r.doneMin / 60).toFixed(1)} of {(r.plannedMin / 60).toFixed(0)} h
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function FocusView({ data, t, box }: { data: ViewData; t: Zoned; box: Box }) {
  const { now, upcoming } = nowNext(data.day.blocks, t.minutes)
  const next = upcoming[0]
  const target = now ? now.end : next ? next.start : null
  const left = target === null ? null : Math.max(0, Math.ceil(target - t.minutes))
  return (
    <div className={`flex h-full flex-col justify-center ${box.land ? 'items-start' : ''}`}>
      <div className="text-scr-label text-scr-ink-2">
        {now ? (now.area?.name ?? 'Now') : next ? `Free until ${hm(next.start)}` : 'Nothing planned'}
      </div>
      <div className="mt-4 text-scr-title font-[600] tracking-[-0.03em]">
        {now ? now.title : next ? `Then ${next.title}` : t.h >= 20 ? 'Wind down' : 'Free time'}
      </div>
      {left !== null && (
        <div className="num mt-10 text-scr-hero font-[600] tracking-[-0.05em]">
          {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
        </div>
      )}
      {left !== null && (
        <div className="text-scr-label text-scr-ink-2">{now ? `left, until ${hm(now.end)}` : `until it starts`}</div>
      )}
      {now?.intent && <div className="mt-16 text-scr-body">{now.intent}</div>}
      {now?.todos && now.todos.length > 0 && (
        <div className="mt-10 flex flex-col gap-5">
          {now.todos.map((td, i) => (
            <div key={i} className={`flex gap-6 text-scr-body ${td.done ? 'text-scr-ink-3 line-through' : ''}`}>
              <span className="w-12 shrink-0 text-scr-ink-2">{td.done ? '✓' : '○'}</span>
              <span className="min-w-0">{td.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function NightView({ data, t }: { data: ViewData; t: Zoned }) {
  const today = live(data.day.blocks).find((b) => b.start > t.minutes)
  const first = t.h < 12 ? today : firstTomorrow(data)
  return (
    <div className="flex h-full flex-col items-center justify-center text-scr-ink">
      <div className="num text-scr-dial font-[500] tracking-[-0.04em]">{hm(t.minutes)}</div>
      {first && (
        <div className="mt-8 text-scr-label text-scr-ink-2">
          First: {first.title} {hm(first.start)}
        </div>
      )}
    </div>
  )
}

export const isNight = (t: Zoned, data: ViewData | null | undefined) => {
  if (t.h >= 5 && t.h < 22) return false
  if (!data) return true
  const blocks = live(data.day.blocks)
  const first = blocks[0]
  return t.h < 12 ? !first || t.minutes < first.start - 60 : t.minutes > (blocks.at(-1)?.end ?? 22 * 60) + 30
}
