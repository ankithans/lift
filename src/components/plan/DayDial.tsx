import { useMemo, type ReactNode } from 'react'
import { edgeGap } from './sector'
import { RaisedSlice } from './RaisedSlice'
import { alpha, areaColor, span } from './colors'

export type DialBlock = {
  key: string
  start: number
  end: number
  title: string
  colorId?: string | null
  /** Overrides colorId with a ready colour. */
  color?: string
  status: 'planned' | 'done' | 'skipped'
}
export type DialBusy = { start: number; end: number; title: string }

const TAU = Math.PI * 2

/**
 * The day as a live 24-hour clock: noon at the top, midnight at the bottom.
 * Blocks are arcs in their area colour (what's past fades, the current one
 * fills as it runs), other calendar events are a thin inner ring, the night is
 * a darker arc, and a hand points at now. `nowMin` may be fractional (seconds).
 */
export function DayDial({
  blocks,
  busy = [],
  nowMin,
  size = 320,
  thickness,
  labels = 'quarters',
  seconds = false,
  center,
  onTapBlock,
  selectedKey,
  raisedKey,
}: {
  blocks: DialBlock[]
  busy?: DialBusy[]
  /** Minutes since local midnight, or null for a day that isn't today. */
  nowMin: number | null
  size?: number
  thickness?: number
  labels?: 'quarters' | 'hours' | 'none'
  /** Show a dot orbiting once a minute (a live second hand). */
  seconds?: boolean
  center?: ReactNode
  onTapBlock?: (key: string) => void
  selectedKey?: string | null
  raisedKey?: string
}) {
  const c = size / 2
  const w = thickness ?? size * 0.058
  const r = c - w / 2 - size * 0.075
  const inner = r - w / 2 - Math.max(4, size * 0.02)
  const point = (m: number, rad: number) => {
    const a = (m / 1440) * TAU + Math.PI // midnight at the bottom
    return [c + rad * Math.sin(a), c - rad * Math.cos(a)] as const
  }
  const arc = (s: number, e: number, rad: number) => {
    const end = Math.min(e, s + 1439.9)
    const [x1, y1] = point(s, rad)
    const [x2, y2] = point(end, rad)
    return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${rad} ${rad} 0 ${end - s > 720 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`
  }
  const live = useMemo(() => blocks.filter((b) => b.status !== 'skipped').sort((a, b) => a.start - b.start), [blocks])
  const layers = raisedKey ? [...live].sort((a, b) => Number(a.key === raisedKey) - Number(b.key === raisedKey)) : live
  const first = live[0]?.start
  const last = live.length ? Math.max(...live.map((b) => b.end)) : undefined
  const tickOuter = r + w / 2 + size * 0.016
  const labelR = r + w / 2 + size * 0.05

  return (
    <div className="relative mx-auto select-none" style={{ width: size, height: size }}>
      <svg
        viewBox={`0 0 ${size} ${size}`}
        width={size}
        height={size}
        role="img"
        aria-label="Your day as a 24-hour clock"
        className="block overflow-visible"
      >
        {/* track */}
        <circle cx={c} cy={c} r={r} fill="none" stroke="var(--color-dial-track)" strokeWidth={w} />
        {/* night: a darker stretch of the track, from the later of 22:00 / the last block to the earlier of 07:00 / the first */}
        {(() => {
          const from = Math.max(last ?? 0, 22 * 60)
          const to = Math.min(first ?? 7 * 60, 7 * 60)
          if (from >= 1440 || to <= 0) return null
          return <path d={arc(from, 1440 + to, r)} fill="none" stroke="var(--color-dial-night)" strokeWidth={w} />
        })()}
        {/* One mark per quarter hour, with longer strokes on the hour. */}
        {Array.from({ length: 96 }, (_, i) => {
          const major = i % 12 === 0
          const hour = i % 4 === 0
          const [x1, y1] = point(i * 15, tickOuter)
          const [x2, y2] = point(i * 15, tickOuter + size * (major ? 0.029 : hour ? 0.018 : 0.007))
          return (
            <line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="var(--color-muted)"
              strokeOpacity={major ? 1 : hour ? 0.75 : 0.45}
              strokeWidth={size * (major ? 0.0045 : 0.003)}
              strokeLinecap="round"
            />
          )
        })}
        {labels !== 'none' &&
          Array.from({ length: 24 }, (_, h) => h)
            .filter((h) => (labels === 'hours' ? h % 2 === 0 : h % 3 === 0))
            .map((h) => {
              const [x, y] = point(h * 60, labelR + size * 0.03)
              return (
                <text
                  key={h}
                  x={x}
                  y={y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="var(--color-muted)"
                  fontSize={Math.max(9, size * 0.032)}
                  fontWeight={600}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {h}
                </text>
              )
            })}
        {/* other calendar events, inner ring */}
        {busy.map((b, i) => (
          <path
            key={i}
            d={arc(b.start + 1, Math.max(b.start + 2, b.end - 1), inner)}
            fill="none"
            stroke="#8a8a93"
            strokeOpacity={0.55}
            strokeWidth={Math.max(2, w * 0.2)}
            strokeLinecap="round"
          >
            <title>{`${b.title} · ${span(b.start, b.end)}`}</title>
          </path>
        ))}
        {/* blocks */}
        {layers.map((b) => {
          const color = b.color ?? areaColor(b.colorId)
          const gap = edgeGap(b.start, b.end)
          const s = b.start + gap
          const e = b.end - gap
          const current =
            b.status === 'planned' &&
            nowMin !== null &&
            b.start <= nowMin &&
            b.end > nowMin &&
            (!raisedKey || b.key === raisedKey)
          const past = b.status === 'done' || (nowMin !== null && b.end <= nowMin)
          const selected = selectedKey === b.key
          const width = current || selected ? w * 1.28 : w
          return (
            <g
              key={b.key}
              role={onTapBlock ? 'button' : undefined}
              tabIndex={onTapBlock ? 0 : undefined}
              aria-label={onTapBlock ? `${b.title}, ${span(b.start, b.end)}` : undefined}
              onClick={onTapBlock ? () => onTapBlock(b.key) : undefined}
              onKeyDown={
                onTapBlock
                  ? (ev) => {
                      if (ev.key !== 'Enter' && ev.key !== ' ') return
                      ev.preventDefault()
                      onTapBlock(b.key)
                    }
                  : undefined
              }
              className={onTapBlock ? 'cursor-pointer focus-visible:outline-2 focus-visible:outline-accent' : undefined}
            >
              <path d={arc(s, e, r)} fill="none" stroke="transparent" strokeWidth={Math.max(w * 1.8, size * 0.135)} />
              {current && b.key === raisedKey ? (
                <RaisedSlice block={b} nowMin={nowMin} color={color} size={size} />
              ) : current ? (
                <>
                  <path d={arc(s, e, r)} fill="none" stroke={alpha(color, 0.38)} strokeWidth={width} />
                  <path
                    d={arc(s, Math.max(s + 0.5, Math.min(e, nowMin!)), r)}
                    fill="none"
                    stroke={color}
                    strokeWidth={width}
                    style={{ filter: `drop-shadow(0 0 ${size * 0.02}px ${alpha(color, 0.55)})` }}
                  />
                </>
              ) : (
                <path
                  d={arc(s, e, r)}
                  fill="none"
                  stroke={color}
                  strokeOpacity={past ? 0.38 : 0.92}
                  strokeWidth={width}
                />
              )}
              <title>{`${b.title} · ${span(b.start, b.end)}`}</title>
            </g>
          )
        })}
        {/* now hand */}
        {nowMin !== null && (
          <NowHand
            point={point}
            from={inner - size * 0.023}
            to={tickOuter + size * 0.016}
            nowMin={nowMin}
            size={size}
            seconds={seconds}
            r={r + w / 2 + size * 0.012}
          />
        )}
      </svg>
      {center && <div className="pointer-events-none absolute inset-0 flex items-center justify-center">{center}</div>}
    </div>
  )
}

function NowHand({
  point,
  from,
  to,
  nowMin,
  size,
  seconds,
  r,
}: {
  point: (m: number, rad: number) => readonly [number, number]
  from: number
  to: number
  nowMin: number
  size: number
  seconds: boolean
  r: number
}) {
  const [x1, y1] = point(nowMin, from)
  const [x2, y2] = point(nowMin, to)
  const sec = (nowMin % 1) * 60
  const [sx, sy] = point((sec / 60) * 1440, r)
  return (
    <g className="pointer-events-none">
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke="var(--color-accent)"
        strokeWidth={Math.max(2, size * 0.008)}
        strokeLinecap="round"
      />
      <circle cx={x2} cy={y2} r={Math.max(3.5, size * 0.013)} fill="var(--color-accent)" />
      {seconds && <circle cx={sx} cy={sy} r={Math.max(2, size * 0.006)} fill="#f5f5f5" opacity={0.8} />}
    </g>
  )
}
