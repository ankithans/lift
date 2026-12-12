import { areaColor } from '#/components/plan/colors'
import { Num, Ring, useFrame } from './body/kit'
import { hm, type ViewData, type Zoned } from './parts'
import { countdown, firstTomorrow, live, nowNext } from './schedule'

export function FocusView({ data, t }: { data: ViewData; t: Zoned }) {
  const { u, h, w, wide } = useFrame()
  const { active, upcoming } = nowNext(
    live(data.day.blocks).filter((b) => b.status === 'planned'),
    t.minutes,
  )
  const now = active[0]
  const next = upcoming[0]
  if (!now && !next) return <NightView data={undefined} t={t} />

  const target = now ? now.end : next.start
  const left = countdown(target, t.minutes)
  const color = now ? areaColor(now.area?.colorId) : 'var(--color-muted)'
  const done = now ? (t.minutes - now.start) / (now.end - now.start) : 0
  const ring = wide ? Math.min(h * 0.82, w * 0.48) : Math.min(w * 0.86, h * 0.49)
  const steps = now?.todos?.filter((step) => !step.done) ?? []
  const limit = wide || h > w * 1.3 ? 3 : 1

  return (
    <div className={`flex h-full items-center justify-center ${wide ? 'flex-row' : 'flex-col'}`} style={{ gap: u * 5 }}>
      <div data-ticking className="shrink-0">
        <Ring size={ring} value={done} color={color} thickness={0.045}>
          <div
            className="font-[550] tracking-[0.08em] text-muted"
            style={{ fontSize: ring * 0.04, marginBottom: ring * 0.025 }}
          >
            {left.length > 5 ? 'HR · MIN · SEC' : 'MIN · SEC'}
          </div>
          <Num value={left} size={ring * (left.length > 5 ? 0.15 : 0.23)} />
          <div className="num text-muted" style={{ fontSize: ring * 0.05, marginTop: ring * 0.025 }}>
            {now ? 'left · ends' : 'until'} {hm(target)}
          </div>
        </Ring>
      </div>
      <div className={`min-w-0 ${wide ? 'flex-1' : 'w-full'}`}>
        <div className="num truncate font-[600] text-muted" style={{ fontSize: u * 2.9 }}>
          {hm(t.minutes)} · {now ? 'Now' : 'Up next'}
          {now?.area && now.area.name !== now.title && ` · ${now.area.name}`}
        </div>
        <div
          className="line-clamp-2 font-[700] [overflow-wrap:anywhere]"
          style={{ fontSize: u * 7, letterSpacing: '-0.035em', lineHeight: 1.05, marginTop: u }}
        >
          {now ? now.title : next.title}
        </div>
        {now?.intent && (
          <div className="truncate text-muted" style={{ fontSize: u * 3.2, marginTop: u * 2 }}>
            {now.intent}
          </div>
        )}
        {steps.length > 0 && (
          <div style={{ marginTop: u * 2, fontSize: u * 3 }}>
            {steps.slice(0, limit).map((step, i) => (
              <div key={i} className="flex items-center" style={{ gap: u * 1.6 }}>
                <span style={{ color }}>○</span>
                <span className="truncate">{step.text}</span>
                {i === limit - 1 && steps.length > limit && (
                  <span className="num shrink-0 text-muted">+{steps.length - limit}</span>
                )}
              </div>
            ))}
          </div>
        )}
        {now && next && (
          <div
            className="flex items-baseline border-t border-line-strong"
            style={{ gap: u * 1.6, marginTop: u * 3, paddingTop: u * 2, fontSize: u * 3 }}
          >
            <span className="num shrink-0 text-muted">Next {hm(next.start)}</span>
            <span className="truncate font-[600]">{next.title}</span>
          </div>
        )}
      </div>
    </div>
  )
}

export function NightView({ data, t }: { data: ViewData | undefined; t: Zoned }) {
  const { u } = useFrame()
  const today = data ? live(data.day.blocks).find((b) => b.status === 'planned' && b.start > t.minutes) : undefined
  const first = t.h < 12 ? today : data ? firstTomorrow(data) : null
  return (
    <div className="flex h-full flex-col items-center justify-center text-scr-ink">
      <div className="num font-[500]" style={{ fontSize: u * 26, letterSpacing: '-0.04em', lineHeight: 1 }}>
        {hm(t.minutes)}
      </div>
      {first && (
        <div className="max-w-full truncate text-scr-ink-2" style={{ fontSize: u * 3.2, marginTop: u * 3 }}>
          {t.h < 12 ? 'Today' : 'Tomorrow'} {hm(first.start)} · {first.title}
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
  const lastEnd = blocks.length ? Math.max(...blocks.map((b) => b.end)) : 22 * 60
  return t.h < 12 ? !first || t.minutes < first.start - 60 : t.minutes > lastEnd + 30
}
