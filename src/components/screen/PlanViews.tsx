import { areaColor } from '#/components/plan/colors'
import { useElementSize } from '#/lib/hooks/screen'
import { Label, Num, Ring, useFrame } from './body/kit'
import { hm, type ViewData, type Zoned } from './parts'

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

export function FocusView({ data, t }: { data: ViewData; t: Zoned }) {
  const { u, h, wide } = useFrame()
  const [textRef, textSize] = useElementSize<HTMLDivElement>()
  const { now, upcoming } = nowNext(data.day.blocks, t.minutes)
  const next = upcoming[0]
  const target = now ? now.end : next ? next.start : null
  const left = target === null ? null : Math.max(0, Math.ceil(target - t.minutes))
  const color = now ? areaColor(now.area?.colorId) : 'var(--color-muted)'
  const total = now ? now.end - now.start : 0
  const done = now ? (t.minutes - now.start) / total : 0
  const gap = u * (wide ? 8 : 5)
  const textMax = h * 0.5
  const ring = wide ? u * 80 : Math.max(u * 30, Math.min(u * 86, h - Math.min(textSize.h, textMax) - gap))
  const timer = (
    <div data-ticking className="shrink-0">
      <Ring size={ring} value={now ? done : 0} color={color} thickness={0.045}>
        {left !== null && (
          <Num value={`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`} size={ring * 0.24} />
        )}
        <div className="text-muted" style={{ fontSize: ring * 0.045, marginTop: ring * 0.02 }}>
          {now ? `left · until ${hm(now.end)}` : next ? `until ${next.title}` : 'nothing planned'}
        </div>
      </Ring>
    </div>
  )
  const text = (
    <div
      ref={textRef}
      className={`min-w-0 ${wide ? 'flex-1' : 'w-full shrink-0 overflow-hidden'}`}
      style={wide ? undefined : { maxHeight: textMax }}
    >
      <Label color={now ? color : undefined}>
        {now
          ? now.area && now.area.name !== now.title
            ? now.area.name
            : `${hm(now.start)}–${hm(now.end)}`
          : next
            ? `Free until ${hm(next.start)}`
            : 'Free'}
      </Label>
      <div
        className="font-[700]"
        style={{ fontSize: u * 7, letterSpacing: '-0.035em', lineHeight: 1.05, marginTop: u }}
      >
        {now ? now.title : next ? `Then ${next.title}` : t.h >= 20 ? 'Wind down' : 'Free time'}
      </div>
      {now?.intent && (
        <div className="text-muted" style={{ fontSize: u * 3.2, marginTop: u * 2, lineHeight: 1.3 }}>
          {now.intent}
        </div>
      )}
      {now?.todos && now.todos.length > 0 && (
        <div className="flex flex-col" style={{ gap: u * 1.4, marginTop: u * 3 }}>
          {now.todos.map((td, i) => (
            <div
              key={i}
              className={`flex ${td.done ? 'text-subtle line-through' : ''}`}
              style={{ gap: u * 1.6, fontSize: u * 3 }}
            >
              <span style={{ color: td.done ? undefined : color }}>{td.done ? '✓' : '○'}</span>
              <span className="min-w-0">{td.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
  return (
    <div className={`flex h-full items-center justify-center ${wide ? 'flex-row' : 'flex-col'}`} style={{ gap }}>
      {timer}
      {text}
    </div>
  )
}

export function NightView({ data, t }: { data: ViewData | undefined; t: Zoned }) {
  const { u } = useFrame()
  const today = data ? live(data.day.blocks).find((b) => b.start > t.minutes) : undefined
  const first = t.h < 12 ? today : data ? firstTomorrow(data) : null
  return (
    <div className="flex h-full flex-col items-center justify-center text-scr-ink">
      <div className="num font-[500]" style={{ fontSize: u * 26, letterSpacing: '-0.04em', lineHeight: 1 }}>
        {hm(t.minutes)}
      </div>
      {first && (
        <div className="text-scr-ink-2" style={{ fontSize: u * 3.2, marginTop: u * 3 }}>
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
