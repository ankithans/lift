import { createContext, useContext, useId, type CSSProperties, type ReactNode } from 'react'
import { useElementSize } from '#/lib/hooks/screen'

export type Frame = { w: number; h: number; u: number; wide: boolean; tall: boolean; ultra: boolean }

const FrameContext = createContext<Frame>({ w: 1080, h: 1920, u: 10.8, wide: false, tall: true, ultra: false })
export const useFrame = () => useContext(FrameContext)

export function FrameProvider({ w, h, children }: { w: number; h: number; children: ReactNode }) {
  const a = w / Math.max(1, h)
  const u = Math.min(w, h) / 100
  return <FrameContext value={{ w, h, u, wide: a > 1.2, tall: a < 0.85, ultra: a > 1.9 }}>{children}</FrameContext>
}

export const tint = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, transparent)`

export const ZONE_COLORS = ['var(--scr-z1)', 'var(--scr-z2)', 'var(--scr-z3)', 'var(--scr-z4)', 'var(--scr-z5)']

export function Fill({ children }: { children: (w: number, h: number) => ReactNode }) {
  const [ref, { w, h }] = useElementSize<HTMLDivElement>()
  return (
    <div ref={ref} className="min-h-0 flex-1">
      {w > 0 && h > 0 ? children(Math.floor(w), Math.floor(h)) : null}
    </div>
  )
}

export function Label({ children, color, size = 1 }: { children: ReactNode; color?: string; size?: number }) {
  const { u } = useFrame()
  return (
    <div
      className="font-[650] uppercase text-muted"
      style={{ fontSize: u * 1.9 * size, letterSpacing: '0.12em', lineHeight: 1.2, color }}
    >
      {children}
    </div>
  )
}

export function Num({
  value,
  unit,
  size,
  color,
  weight = 700,
}: {
  value: string
  unit?: string
  size: number
  color?: string
  weight?: number
}) {
  return (
    <span className="num inline-flex items-baseline whitespace-nowrap" style={{ color }}>
      <span style={{ fontSize: size, fontWeight: weight, letterSpacing: '-0.035em', lineHeight: 1 }}>{value}</span>
      {unit && value !== '–' && (
        <span className="text-muted" style={{ fontSize: size * 0.42, fontWeight: 560, marginLeft: size * 0.08 }}>
          {unit}
        </span>
      )}
    </span>
  )
}

export function Card({
  children,
  style,
  className = '',
  accent,
}: {
  children: ReactNode
  style?: CSSProperties
  className?: string
  accent?: string
}) {
  const { u } = useFrame()
  return (
    <div
      className={`relative min-w-0 overflow-hidden ${className}`}
      style={{
        padding: u * 2.6,
        borderRadius: u * 2.4,
        background: accent
          ? `linear-gradient(160deg, ${tint(accent, 12)}, ${tint(accent, 3)} 60%), var(--scr-card)`
          : 'var(--scr-card)',
        boxShadow: `inset 0 0 0 1px var(--scr-card-edge)`,
        ...style,
      }}
    >
      {children}
    </div>
  )
}

export function Backdrop({ color, x = 50, y = 18 }: { color: string; x?: number; y?: number }) {
  return (
    <div
      className="pointer-events-none absolute inset-0"
      style={{ background: `radial-gradient(ellipse 70% 45% at ${x}% ${y}%, ${tint(color, 16)}, transparent 70%)` }}
    />
  )
}

export function Delta({
  now,
  base,
  better,
  fmt,
}: {
  now: number | null
  base: number | null
  better: 'up' | 'down' | null
  fmt: (v: number) => string
}) {
  const { u } = useFrame()
  if (now === null || base === null || base === 0) return null
  const d = now - base
  const flat = Math.abs(d) / Math.abs(base) < 0.03
  const good = flat || better === null ? null : (better === 'up') === d > 0
  const color = good === null ? 'var(--color-muted)' : good ? 'var(--scr-better)' : 'var(--scr-worse)'
  return (
    <span className="num inline-flex items-center whitespace-nowrap" style={{ fontSize: u * 1.9, color, gap: u * 0.5 }}>
      <span style={{ fontSize: u * 1.4 }}>{flat ? '●' : d > 0 ? '▲' : '▼'}</span>
      {flat ? 'usual' : `${fmt(Math.abs(d))} vs ${fmt(base)}`}
    </span>
  )
}

const polar = (c: number, r: number, f: number) => {
  const a = f * 2 * Math.PI - Math.PI / 2
  return [c + r * Math.cos(a), c + r * Math.sin(a)] as const
}
function arc(c: number, r: number, f0: number, f1: number) {
  const [x0, y0] = polar(c, r, f0)
  const [x1, y1] = polar(c, r, f1)
  return `M ${x0} ${y0} A ${r} ${r} 0 ${f1 - f0 > 0.5 ? 1 : 0} 1 ${x1} ${y1}`
}

export function Ring({
  size,
  value,
  color,
  thickness = 0.07,
  target,
  children,
}: {
  size: number
  value: number
  color: string
  thickness?: number
  target?: [number, number]
  children?: ReactNode
}) {
  const id = useId()
  const sw = size * thickness
  const c = size / 2
  const tickR = c - size * 0.012
  const r = tickR - size * 0.045 - sw / 2
  const f = Math.max(0, Math.min(0.9999, value))
  const ticks = 90
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="absolute inset-0 overflow-visible">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={`color-mix(in srgb, ${color} 70%, white)`} />
            <stop offset="1" stopColor={color} />
          </linearGradient>
        </defs>
        {Array.from({ length: ticks }, (_, i) => {
          const [x0, y0] = polar(c, tickR, i / ticks)
          const [x1, y1] = polar(c, tickR - size * (i % 15 === 0 ? 0.03 : 0.016), i / ticks)
          return (
            <line
              key={i}
              x1={x0}
              y1={y0}
              x2={x1}
              y2={y1}
              stroke={i / ticks < f ? tint(color, 80) : 'var(--scr-tick)'}
              strokeWidth={Math.max(1, size * 0.004)}
              strokeLinecap="round"
            />
          )
        })}
        <circle cx={c} cy={c} r={r} fill="none" stroke={tint(color, 14)} strokeWidth={sw} />
        {target && (
          <path
            d={arc(c, r, target[0], target[1])}
            fill="none"
            stroke={tint(color, 38)}
            strokeWidth={sw}
            strokeLinecap="butt"
          />
        )}
        {f > 0.003 && (
          <path
            d={arc(c, r, 0, f)}
            fill="none"
            stroke={`url(#${id})`}
            strokeWidth={sw}
            strokeLinecap="round"
            style={{ filter: `drop-shadow(0 0 ${sw * 0.7}px ${tint(color, 65)})` }}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  )
}

function smooth(points: [number, number][]) {
  if (points.length < 2) return points.length ? `M ${points[0][0]} ${points[0][1]}` : ''
  let d = `M ${points[0][0]} ${points[0][1]}`
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[Math.max(0, i - 1)]
    const [x1, y1] = points[i]
    const [x2, y2] = points[i + 1]
    const [x3, y3] = points[Math.min(points.length - 1, i + 2)]
    d += ` C ${x1 + (x2 - x0) / 6} ${y1 + (y2 - y0) / 6}, ${x2 - (x3 - x1) / 6} ${y2 - (y3 - y1) / 6}, ${x2} ${y2}`
  }
  return d
}

type Series = { values: (number | null)[]; labels: string[] }

function Axis({ labels, w, step, y }: { labels: string[]; w: number; step: number; y: number }) {
  const { u } = useFrame()
  const n = labels.length
  const every = n <= 8 ? 1 : n <= 16 ? 2 : 7
  return (
    <>
      {labels.map((l, i) =>
        (n - 1 - i) % every === 0 ? (
          <text
            key={i}
            x={Math.min(w - u, Math.max(u, i * step + step / 2))}
            y={y}
            textAnchor="middle"
            fill="var(--color-subtle)"
            style={{ fontSize: u * 1.7 }}
          >
            {l}
          </text>
        ) : null,
      )}
    </>
  )
}

export function AreaChart({
  values,
  labels,
  w,
  h,
  color,
  avg,
}: Series & { w: number; h: number; color: string; avg?: number | null }) {
  const { u } = useFrame()
  const id = useId()
  const axisH = u * 3.2
  const ch = h - axisH
  const v = values.filter((x): x is number => x !== null)
  if (!v.length) return <div style={{ width: w, height: h }} />
  const lo = Math.min(...v, avg ?? Infinity)
  const hi = Math.max(...v, avg ?? -Infinity)
  const pad = (hi - lo || 1) * 0.18
  const y = (x: number) => ch - ((x - lo + pad) / (hi - lo + 2 * pad)) * ch
  const step = w / values.length
  const pts = values.flatMap((x, i) => (x === null ? [] : [[i * step + step / 2, y(x)] as [number, number]]))
  const line = smooth(pts)
  const last = pts[pts.length - 1]
  return (
    <svg width={w} height={h} className="block overflow-visible">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity={0.38} />
          <stop offset="1" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={`${line} L ${last[0]} ${ch} L ${pts[0][0]} ${ch} Z`} fill={`url(#${id})`} />
      {avg != null && (
        <line
          x1={0}
          x2={w}
          y1={y(avg)}
          y2={y(avg)}
          stroke="var(--color-muted)"
          strokeOpacity={0.6}
          strokeDasharray={`${u * 0.8} ${u * 0.8}`}
          strokeWidth={Math.max(1, u * 0.18)}
        />
      )}
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth={u * 0.45}
        strokeLinejoin="round"
        strokeLinecap="round"
        style={{ filter: `drop-shadow(0 0 ${u * 0.6}px ${tint(color, 55)})` }}
      />
      <circle cx={last[0]} cy={last[1]} r={u * 2} fill={tint(color, 22)} />
      <circle cx={last[0]} cy={last[1]} r={u * 0.95} fill={color} />
      <Axis labels={labels} w={w} step={step} y={h - u * 0.6} />
    </svg>
  )
}

export function BarChart({
  values,
  labels,
  w,
  h,
  color,
  avg,
  tops,
}: Series & {
  w: number
  h: number
  color: (v: number, i: number) => string
  avg?: number | null
  tops?: (v: number) => string
}) {
  const { u } = useFrame()
  const axisH = u * 3.2
  const topH = tops ? u * 3 : u * 0.5
  const ch = h - axisH - topH
  const v = values.filter((x): x is number => x !== null)
  const hi = Math.max(1e-9, ...v, avg ?? 0)
  const step = w / values.length
  const bw = Math.max(u * 0.6, step * 0.62)
  const y = (x: number) => topH + ch - (x / hi) * ch
  const last = values.length - 1
  const id = useId()
  return (
    <svg width={w} height={h} className="block overflow-visible">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="white" stopOpacity={1} />
          <stop offset="1" stopColor="white" stopOpacity={0.35} />
        </linearGradient>
        <mask id={`${id}m`} maskContentUnits="objectBoundingBox">
          <rect width="1" height="1" fill={`url(#${id})`} />
        </mask>
      </defs>
      {values.map((x, i) => {
        const bx = i * step + (step - bw) / 2
        if (x === null)
          return (
            <rect
              key={i}
              x={bx}
              y={topH + ch - u * 0.4}
              width={bw}
              height={u * 0.4}
              rx={u * 0.2}
              fill="var(--scr-tick)"
            />
          )
        const c = color(x, i)
        return (
          <g key={i}>
            <rect
              x={bx}
              y={y(x)}
              width={bw}
              height={Math.max(u * 0.4, topH + ch - y(x))}
              rx={Math.min(bw / 2, u * 0.8)}
              fill={i === last ? c : tint(c, 60)}
              mask={`url(#${id}m)`}
              style={i === last ? { filter: `drop-shadow(0 0 ${u * 0.8}px ${tint(c, 55)})` } : undefined}
            />
            {tops && (
              <text
                x={bx + bw / 2}
                y={y(x) - u * 0.9}
                textAnchor="middle"
                className="num"
                fill={i === last ? 'var(--color-ink)' : 'var(--color-muted)'}
                style={{ fontSize: u * 1.8, fontWeight: 600 }}
              >
                {tops(x)}
              </text>
            )}
          </g>
        )
      })}
      {avg != null && avg > 0 && (
        <line
          x1={0}
          x2={w}
          y1={y(avg)}
          y2={y(avg)}
          stroke="var(--color-muted)"
          strokeOpacity={0.6}
          strokeDasharray={`${u * 0.8} ${u * 0.8}`}
          strokeWidth={Math.max(1, u * 0.18)}
        />
      )}
      <Axis labels={labels} w={w} step={step} y={h - u * 0.6} />
    </svg>
  )
}

export function StackBar({ parts, w, h }: { parts: { value: number; color: string }[]; w: number; h: number }) {
  const { u } = useFrame()
  const total = parts.reduce((n, p) => n + p.value, 0) || 1
  const gap = u * 0.35
  const live = parts.filter((p) => p.value > 0)
  const room = w - gap * (live.length - 1)
  return (
    <div className="flex" style={{ width: w, height: h, gap }}>
      {live.map((p, i) => (
        <div
          key={i}
          style={{
            width: (p.value / total) * room,
            background: p.color,
            borderRadius: h / 2.5,
            boxShadow: `0 0 ${u}px ${tint(p.color, 35)}`,
          }}
        />
      ))}
    </div>
  )
}
