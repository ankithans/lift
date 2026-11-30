import { hm, type Box, type ViewData, type Zoned } from './parts'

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

export function FocusView({ data, t, box }: { data: ViewData; t: Zoned; box: Box }) {
  const { now, upcoming } = nowNext(data.day.blocks, t.minutes)
  const next = upcoming[0]
  const target = now ? now.end : next ? next.start : null
  const left = target === null ? null : Math.max(0, Math.ceil(target - t.minutes))
  return (
    <div className={`flex h-full flex-col justify-center ${box.land ? 'items-start' : ''}`}>
      <div className="text-scr-label text-scr-ink-2">
        {now
          ? now.area && now.area.name !== now.title
            ? now.area.name
            : `${hm(now.start)}–${hm(now.end)}`
          : next
            ? `Free until ${hm(next.start)}`
            : 'Nothing planned'}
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
