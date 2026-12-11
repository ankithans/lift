/**
 * Clock faces for Today and the wall screen. Each face is drawn on a 320×320
 * design canvas and scaled to the size it's given, so it looks the same in the
 * Today slot, on a TV and as a Settings thumbnail.
 *
 * Every face handles three moments: inside a block, free time before the next
 * one, and the day done (with tomorrow's first block when known).
 */
import type { CSSProperties, ReactNode } from 'react'
import { DayDial } from './DayDial'
import { alpha, clock, duration } from './colors'
import { wholeSeconds } from '#/lib/time'

export const FACES = [
  { id: 'classic', name: 'Classic', blurb: 'The 24-hour dial' },
  { id: 'halo', name: 'Halo', blurb: 'Thin ring, the current block glows' },
  { id: 'island', name: 'Island', blurb: 'Lock screen with a live activity' },
  { id: 'origin', name: 'Origin', blurb: 'Bold numerals and a day column' },
  { id: 'horizon', name: 'Horizon', blurb: 'Your waking day as a sun arc' },
  { id: 'tape', name: 'Tape', blurb: 'The day slides past now' },
  { id: 'focus', name: 'Focus', blurb: 'Only what is happening now' },
  { id: 'sentence', name: 'Sentence', blurb: 'Your day in words' },
  { id: 'matrix', name: 'Matrix', blurb: 'Dot numerals, quarter-hour dots' },
] as const
export type FaceId = (typeof FACES)[number]['id']
export const isFace = (s: unknown): s is FaceId => typeof s === 'string' && FACES.some((f) => f.id === s)

export type FaceBlock = {
  key: string
  start: number
  end: number
  title: string
  intent?: string | null
  color: string
  area?: string | null
  status: 'planned' | 'done' | 'skipped'
}

export type FaceProps = {
  blocks: FaceBlock[]
  busy?: { start: number; end: number; title: string }[]
  /** Minutes since local midnight, fractional (seconds). */
  nowMin: number
  size: number
  /** e.g. "Monday, 30 November". */
  dateLabel: string
  /** Shown once the day is done, e.g. "Tomorrow 6:30 · Wake up". */
  after?: string | null
  onOpen?: (key: string) => void
}

const pad = (n: number) => String(Math.floor(n)).padStart(2, '0')
const MINT = '#b8f4d0'
const D = 320

type Ctx = {
  live: FaceBlock[]
  cur: FaceBlock | null
  next: FaceBlock | null
  h: number
  m: number
  s: number
  left: number
  progress: number
}
function ctx(blocks: FaceBlock[], n: number): Ctx {
  const live = blocks.filter((b) => b.status !== 'skipped').sort((a, b) => a.start - b.start)
  const cur = live.find((b) => b.start <= n && b.end > n) ?? null
  const next = live.find((b) => b.start > n) ?? null
  return {
    live,
    cur,
    next,
    h: Math.floor(n / 60) % 24,
    m: Math.floor(n % 60),
    s: wholeSeconds(n) % 60,
    left: cur ? cur.end - n : next ? next.start - n : 0,
    progress: cur ? (n - cur.start) / Math.max(1, cur.end - cur.start) : 0,
  }
}
const hms = (min: number) => {
  const sec = Math.max(0, wholeSeconds(min))
  return `${Math.floor(sec / 3600)}:${pad((sec / 60) % 60)}:${pad(sec % 60)}`
}

/** A button only when there's something to do (thumbnails sit inside the picker's own button). */
function Tap({
  onClick,
  className,
  style,
  children,
}: {
  onClick?: () => void
  className?: string
  style?: CSSProperties
  children: ReactNode
}) {
  return onClick ? (
    <button onClick={onClick} className={className} style={style}>
      {children}
    </button>
  ) : (
    <div className={className} style={style}>
      {children}
    </div>
  )
}

/** Scale a 320×320 design to `size`. */
function Canvas({ size, children }: { size: number; children: ReactNode }) {
  return (
    <div className="relative mx-auto select-none" style={{ width: size, height: size }}>
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{ width: D, height: D, transform: `scale(${size / D})` }}
      >
        {children}
      </div>
    </div>
  )
}

export function ClockFace({ face, ...p }: FaceProps & { face: FaceId }) {
  switch (face) {
    case 'halo':
      return <Halo {...p} />
    case 'island':
      return <Island {...p} />
    case 'origin':
      return <Origin {...p} />
    case 'horizon':
      return <Horizon {...p} />
    case 'tape':
      return <Tape {...p} />
    case 'focus':
      return <Focus {...p} />
    case 'sentence':
      return <Sentence {...p} />
    case 'matrix':
      return <Matrix {...p} />
    default:
      return <Classic {...p} />
  }
}

function Status({ c, n, after, size = 14 }: { c: Ctx; n: number; after?: string | null; size?: number }) {
  if (c.cur)
    return (
      <>
        <span style={{ color: c.cur.color }}>{c.cur.title}</span>{' '}
        <span className="text-muted">· {duration(Math.ceil(c.cur.end - n))} left</span>
      </>
    )
  if (c.next)
    return (
      <span className="text-muted" style={{ fontSize: size }}>
        Free · <span style={{ color: c.next.color }}>{c.next.title}</span> in {duration(Math.ceil(c.next.start - n))}
      </span>
    )
  return <span className="text-muted">Day done{after ? ` · ${after}` : ''}</span>
}

// ---------------------------------------------------------------------------
// Classic: the 24-hour dial

function Classic({ blocks, busy, nowMin, size, after, onOpen }: FaceProps) {
  const c = ctx(blocks, nowMin)
  const big = size * 0.165
  return (
    <DayDial
      blocks={blocks.map((b) => ({
        key: b.key,
        start: b.start,
        end: b.end,
        title: b.title,
        colorId: null,
        color: b.color,
        status: b.status,
      }))}
      busy={busy}
      nowMin={nowMin}
      size={size}
      onTapBlock={onOpen}
      center={
        <div className="text-center" style={{ maxWidth: size * 0.54 }}>
          <div className="num font-[640] leading-none tracking-[-0.04em]" style={{ fontSize: big }}>
            {c.h}:{pad(c.m)}
            <span className="text-subtle" style={{ fontSize: big * 0.34 }}>
              :{pad(c.s)}
            </span>
          </div>
          {c.cur ? (
            <>
              <div
                className="mt-2 truncate font-[620]"
                style={{ color: c.cur.color, fontSize: Math.max(13, size * 0.05) }}
              >
                {c.cur.title}
              </div>
              <div className="num text-muted" style={{ fontSize: Math.max(11, size * 0.036) }}>
                {duration(Math.ceil(c.cur.end - nowMin))} left
              </div>
            </>
          ) : c.next ? (
            <>
              <div className="mt-2 text-muted" style={{ fontSize: Math.max(12, size * 0.04) }}>
                Free · next in {duration(Math.ceil(c.next.start - nowMin))}
              </div>
              <div
                className="truncate font-[600]"
                style={{ color: c.next.color, fontSize: Math.max(12, size * 0.042) }}
              >
                {c.next.title}
              </div>
            </>
          ) : (
            <>
              <div className="mt-2 font-[600] text-ink/90" style={{ fontSize: Math.max(13, size * 0.045) }}>
                Day done
              </div>
              {after && (
                <div className="truncate text-muted" style={{ fontSize: Math.max(11, size * 0.035) }}>
                  {after}
                </div>
              )}
            </>
          )}
        </div>
      }
    />
  )
}

// ---------------------------------------------------------------------------
// Halo: thin ring, the current block glows

function polar(r: number, min: number) {
  const a = ((min - 720) / 1440) * Math.PI * 2 // noon at the top
  return [160 + r * Math.sin(a), 160 - r * Math.cos(a)] as const
}
function ring(r: number, s: number, e: number) {
  const [x1, y1] = polar(r, s)
  const [x2, y2] = polar(r, Math.min(e, s + 1439.9))
  return `M${x1} ${y1} A${r} ${r} 0 ${e - s > 720 ? 1 : 0} 1 ${x2} ${y2}`
}

function Halo({ blocks, nowMin, size, after, onOpen }: FaceProps) {
  const c = ctx(blocks, nowMin)
  const [nx, ny] = polar(122, nowMin)
  return (
    <Canvas size={size}>
      <svg viewBox="0 0 320 320" width={320} height={320} role="img" aria-label="Day ring">
        <circle cx={160} cy={160} r={122} stroke="#141416" strokeWidth={6} fill="none" />
        {Array.from({ length: 24 }, (_, h) => {
          const [x1, y1] = polar(138, h * 60)
          const [x2, y2] = polar(h % 6 === 0 ? 146 : 142, h * 60)
          return (
            <line
              key={h}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={h % 6 === 0 ? '#5c5c64' : '#2b2b30'}
              strokeWidth={h % 6 === 0 ? 2 : 1}
              strokeLinecap="round"
            />
          )
        })}
        {c.live.map((b) => {
          const isC = b === c.cur
          const past = b.end <= nowMin
          return (
            <path
              key={b.key}
              d={ring(122, b.start + 3, Math.max(b.start + 4, b.end - 3))}
              stroke={b.color}
              strokeOpacity={isC ? 1 : past ? 0.22 : 0.55}
              strokeWidth={isC ? 12 : 6}
              strokeLinecap="round"
              fill="none"
              style={isC ? { filter: `drop-shadow(0 0 8px ${alpha(b.color, 0.7)})` } : undefined}
              onClick={onOpen ? () => onOpen(b.key) : undefined}
              className={onOpen ? 'cursor-pointer' : undefined}
            />
          )
        })}
        <circle cx={nx} cy={ny} r={7} fill="#000" stroke={MINT} strokeWidth={3} />
        <text
          x={160}
          y={c.cur || c.next ? 168 : 160}
          textAnchor="middle"
          fill="#fff"
          style={{
            font: "640 56px 'Inter Variable', sans-serif",
            letterSpacing: -2.5,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {c.h}:{pad(c.m)}
        </text>
        <foreignObject x={70} y={180} width={180} height={44}>
          <div className="truncate text-center text-[13.5px] font-[600]">
            <Status c={c} n={nowMin} after={after} size={12.5} />
          </div>
        </foreignObject>
      </svg>
    </Canvas>
  )
}

// ---------------------------------------------------------------------------
// Island: lock-screen numerals with a live activity card

function Island({ blocks, nowMin, size, dateLabel, after, onOpen }: FaceProps) {
  const c = ctx(blocks, nowMin)
  const b = c.cur ?? c.next
  return (
    <Canvas size={size}>
      <div className="flex h-full flex-col px-2">
        <div className="mt-3 text-center text-[14px] font-[600] text-ink/80">{dateLabel}</div>
        <div className="num mt-1 bg-[linear-gradient(180deg,#fff,#c4c4cb)] bg-clip-text text-center text-[112px] font-[700] leading-[0.95] tracking-[-0.055em] text-transparent">
          {c.h}:{pad(c.m)}
        </div>
        <Tap
          onClick={b && onOpen ? () => onOpen(b.key) : undefined}
          className="mt-auto mb-2 rounded-[24px] bg-[#1c1c1f] p-4 text-left shadow-[inset_0_0_0_1px_#2a2a2e]"
        >
          {c.cur ? (
            <>
              <div className="flex items-center gap-2.5">
                <span
                  className="grid size-8 shrink-0 place-items-center rounded-[10px]"
                  style={{ background: alpha(c.cur.color, 0.22) }}
                >
                  <span className="size-2.5 rounded-full" style={{ background: c.cur.color }} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-[620]">{c.cur.title}</span>
                  <span className="block truncate text-[12px] text-muted">{c.cur.intent || c.cur.area || ''}</span>
                </span>
                <span className="num text-[25px] font-[700]" style={{ color: c.cur.color }}>
                  {hms(c.cur.end - nowMin)}
                </span>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#2c2c30]">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${c.progress * 100}%`, background: c.cur.color }}
                />
              </div>
              <div className="num mt-1.5 flex justify-between text-[11px] text-muted">
                <span>{clock(c.cur.start)}</span>
                <span className="truncate px-2">
                  {c.next ? `Next ${clock(c.next.start)} · ${c.next.title}` : 'Last block today'}
                </span>
                <span>{clock(c.cur.end)}</span>
              </div>
            </>
          ) : c.next ? (
            <div className="flex items-center gap-3">
              <span className="size-2.5 rounded-full" style={{ background: c.next.color }} />
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] text-muted">Free · up next at {clock(c.next.start)}</span>
                <span className="block truncate text-[16px] font-[620]">{c.next.title}</span>
              </span>
              <span className="num text-[22px] font-[700] text-muted">
                {duration(Math.ceil(c.next.start - nowMin))}
              </span>
            </div>
          ) : (
            <div>
              <div className="text-[16px] font-[620]">Day done</div>
              {after && <div className="truncate text-[12.5px] text-muted">{after}</div>}
            </div>
          )}
        </Tap>
      </div>
    </Canvas>
  )
}

// ---------------------------------------------------------------------------
// Origin: bold stacked numerals, the day as a slim column

function Origin({ blocks, nowMin, size, dateLabel, after }: FaceProps) {
  const c = ctx(blocks, nowMin)
  const col = c.cur?.color ?? MINT
  const from = 6 * 60,
    to = 24 * 60
  return (
    <Canvas size={size}>
      <div className="flex h-full gap-5 px-3 py-2">
        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <div
            className="num bg-clip-text text-[132px] font-[800] leading-[0.82] tracking-[-0.065em] text-transparent"
            style={{ backgroundImage: `linear-gradient(160deg, ${col}, ${alpha(col, 0.55)})` }}
          >
            {pad(c.h)}
          </div>
          <div className="num text-[132px] font-[800] leading-[0.82] tracking-[-0.065em] text-transparent [-webkit-text-stroke:2px_#e8e8ea]">
            {pad(c.m)}
          </div>
          <div className="mt-3 truncate text-[15px] font-[600]">
            <Status c={c} n={nowMin} after={after} />
          </div>
          <div className="text-[12px] text-muted">{dateLabel}</div>
        </div>
        <div className="relative my-2 w-4 shrink-0 rounded-full bg-[#151517]">
          {c.live.map((b) => (
            <div
              key={b.key}
              className="absolute inset-x-0 rounded-[3px]"
              style={{
                top: `${((b.start - from) / (to - from)) * 100}%`,
                height: `${((b.end - b.start) / (to - from)) * 100}%`,
                background: b.color,
                opacity: b.end <= nowMin ? 0.3 : 0.9,
              }}
            />
          ))}
          <div
            className="absolute -inset-x-1.5 h-[3px] rounded-full bg-white shadow-[0_0_10px_#fff]"
            style={{ top: `${Math.min(100, Math.max(0, ((nowMin - from) / (to - from)) * 100))}%` }}
          />
        </div>
      </div>
    </Canvas>
  )
}

// ---------------------------------------------------------------------------
// Horizon: the waking day as a sun arc

function Horizon({ blocks, nowMin, size, after }: FaceProps) {
  const c = ctx(blocks, nowMin)
  const s0 = Math.min(6 * 60, c.live[0]?.start ?? 6 * 60)
  const s1 = Math.max(23 * 60 + 30, c.live.length ? c.live[c.live.length - 1].end : 0)
  const r = 132,
    cx = 160,
    cy = 172
  const ang = (m: number) => Math.PI + ((m - s0) / (s1 - s0)) * Math.PI
  const P = (m: number) => [cx + r * Math.cos(ang(m)), cy + r * Math.sin(ang(m))] as const
  const arc = (s: number, e: number) => {
    const [x1, y1] = P(s),
      [x2, y2] = P(e)
    return `M${x1} ${y1} A${r} ${r} 0 0 1 ${x2} ${y2}`
  }
  const [sx, sy] = P(Math.min(s1, Math.max(s0, nowMin)))
  const lastEnd = c.live.length ? c.live[c.live.length - 1].end : null
  return (
    <Canvas size={size}>
      <svg viewBox="0 0 320 196" width={320} height={196} aria-hidden>
        <defs>
          <radialGradient id="lift-sun">
            <stop offset="0" stopColor="#fff3c4" />
            <stop offset="1" stopColor="#f6c945" stopOpacity="0" />
          </radialGradient>
        </defs>
        <path d={arc(s0, s1)} stroke="#18181b" strokeWidth={9} fill="none" strokeLinecap="round" />
        {c.live.map((b) => (
          <path
            key={b.key}
            d={arc(b.start + 2, Math.max(b.start + 3, b.end - 2))}
            stroke={b.color}
            strokeWidth={b === c.cur ? 14 : 9}
            strokeOpacity={b.end <= nowMin ? 0.25 : 1}
            fill="none"
            strokeLinecap="round"
          />
        ))}
        <line x1={10} y1={cy} x2={310} y2={cy} stroke="#2b2b30" strokeDasharray="2 5" />
        <circle cx={sx} cy={sy} r={22} fill="url(#lift-sun)" />
        <circle cx={sx} cy={sy} r={7} fill="#fff8dc" />
        <text x={14} y={cy + 17} fill="#6b6b73" style={{ font: '600 10px ui-monospace, monospace' }}>
          {clock(s0)}
        </text>
        <text x={306} y={cy + 17} textAnchor="end" fill="#6b6b73" style={{ font: '600 10px ui-monospace, monospace' }}>
          {clock(s1)}
        </text>
      </svg>
      <div className="num -mt-1 text-center text-[66px] font-[620] leading-none tracking-[-0.045em]">
        {c.h}:{pad(c.m)}
      </div>
      <div className="mt-2 truncate px-4 text-center text-[14px] font-[560]">
        <Status c={c} n={nowMin} after={after} />
      </div>
      {lastEnd && nowMin < lastEnd && (
        <div className="mt-0.5 text-center text-[12px] text-muted">
          Your day ends {clock(lastEnd)} · {duration(Math.ceil(lastEnd - nowMin))} to go
        </div>
      )}
    </Canvas>
  )
}

// ---------------------------------------------------------------------------
// Tape: the day slides under a fixed needle

function Tape({ blocks, nowMin, size, dateLabel, after, onOpen }: FaceProps) {
  const c = ctx(blocks, nowMin)
  const pxm = 2.1,
    W = 320
  return (
    <Canvas size={size}>
      <div className="flex h-full flex-col px-2 pt-2">
        <div className="text-[13px] font-[600] text-muted">{dateLabel}</div>
        <div className="num mt-1 text-[92px] font-[700] leading-none tracking-[-0.055em]">
          {c.h}:{pad(c.m)}
          <span className="text-[30px] text-faint">:{pad(c.s)}</span>
        </div>
        <div className="mt-2 truncate text-[14px] font-[560]">
          <Status c={c} n={nowMin} after={after} />
        </div>
        <div className="relative -mx-2 mb-3 mt-auto h-[100px] overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_16%,#000_84%,transparent)]">
          {c.live.map((b) => {
            const left = W / 2 + (b.start - nowMin) * pxm
            const w = (b.end - b.start) * pxm - 3
            if (left > W + 40 || left + w < -40) return null
            const past = b.end <= nowMin
            return (
              <Tap
                key={b.key}
                onClick={onOpen ? () => onOpen(b.key) : undefined}
                className="absolute top-0 h-[66px] overflow-hidden whitespace-nowrap rounded-[12px] px-2.5 py-2 text-left"
                style={{
                  left,
                  width: w,
                  background: alpha(b.color, past ? 0.12 : 0.26),
                  boxShadow: `inset 3px 0 0 ${b.color}`,
                }}
              >
                <div className={`text-[13px] font-[620] ${past ? 'text-subtle' : 'text-ink'}`}>{b.title}</div>
                <div className="num text-[11px] text-muted">
                  {clock(b.start)}–{clock(b.end)}
                </div>
              </Tap>
            )
          })}
          {Array.from({ length: 25 }, (_, h) => {
            const x = W / 2 + (h * 60 - nowMin) * pxm
            if (x < -20 || x > W + 20) return null
            return (
              <div key={h} className="absolute top-[72px]" style={{ left: x }}>
                <div className="h-[5px] w-px bg-line-strong" />
                <div className="num -translate-x-1/2 text-[10px] font-[600] text-faint">{h}</div>
              </div>
            )
          })}
          <div
            className="absolute -top-1 bottom-6 w-[2px] bg-accent shadow-[0_0_12px_var(--color-accent)]"
            style={{ left: W / 2 }}
          />
        </div>
      </div>
    </Canvas>
  )
}

// ---------------------------------------------------------------------------
// Focus: only what's happening now, as a countdown

function Focus({ blocks, nowMin, after, size }: FaceProps) {
  const c = ctx(blocks, nowMin)
  const col = c.cur?.color ?? c.next?.color ?? MINT
  const r = 104,
    C = 2 * Math.PI * r
  const label = c.cur ? c.cur.title : c.next ? `Until ${c.next.title}` : 'Day done'
  const remaining = c.cur ? c.cur.end - nowMin : c.next ? c.next.start - nowMin : 0
  const prog = c.cur ? c.progress : 0
  return (
    <Canvas size={size}>
      <div className="flex items-center justify-between px-2 pt-1 text-[13px] font-[600]">
        <span className="text-muted">{c.cur ? 'Now' : c.next ? 'Free' : 'Tonight'}</span>
        <span className="num">
          {c.h}:{pad(c.m)}
        </span>
      </div>
      <svg viewBox="0 0 240 240" width={236} height={236} className="mx-auto block" aria-hidden>
        <circle cx={120} cy={120} r={r} stroke={alpha(col, 0.15)} strokeWidth={14} fill="none" />
        <circle
          cx={120}
          cy={120}
          r={r}
          stroke={col}
          strokeWidth={14}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={C * prog}
          transform="rotate(-90 120 120)"
        />
        <foreignObject x={30} y={70} width={180} height={100}>
          <div className="text-center">
            <div className="truncate text-[12.5px] font-[700] uppercase tracking-[0.14em]" style={{ color: col }}>
              {label}
            </div>
            <div className="num mt-1 text-[44px] font-[620] leading-none tracking-[-0.04em] text-ink">
              {c.cur || c.next ? hms(remaining) : `${c.h}:${pad(c.m)}`}
            </div>
            <div className="mt-1 truncate text-[11.5px] text-muted">
              {c.cur ? `left · ends ${clock(c.cur.end)}` : c.next ? `starts ${clock(c.next.start)}` : (after ?? '')}
            </div>
          </div>
        </foreignObject>
      </svg>
      <div className="relative mx-3 mt-1 h-1.5 overflow-hidden rounded-full bg-[#141416]">
        {c.live.map((b) => (
          <div
            key={b.key}
            className="absolute inset-y-0 rounded-[2px]"
            style={{
              left: `${((b.start - 360) / (1380 - 360)) * 100}%`,
              width: `${((b.end - b.start) / (1380 - 360)) * 100}%`,
              background: b.color,
              opacity: b.end <= nowMin ? 0.3 : 0.85,
            }}
          />
        ))}
        <div
          className="absolute inset-y-[-2px] w-[2px] bg-white"
          style={{ left: `${Math.min(100, Math.max(0, ((nowMin - 360) / (1380 - 360)) * 100))}%` }}
        />
      </div>
      {c.cur && c.next && (
        <div className="mt-2 truncate px-3 text-center text-[12px] text-muted">
          Then {c.next.title} at {clock(c.next.start)}
        </div>
      )}
    </Canvas>
  )
}

// ---------------------------------------------------------------------------
// Sentence: the day in words

function Sentence({ blocks, nowMin, size, dateLabel, after }: FaceProps) {
  const c = ctx(blocks, nowMin)
  const done = c.live.filter((b) => b.end <= nowMin).length
  const part = c.h < 12 ? 'morning' : c.h < 17 ? 'afternoon' : 'evening'
  return (
    <Canvas size={size}>
      <div className="flex h-full flex-col px-3 pt-2">
        <div className="text-[11.5px] font-[600] uppercase tracking-[0.12em] text-faint">
          {dateLabel.split(',')[0]} {part}
        </div>
        <div
          className="mt-3 text-[35px] leading-[1.1] tracking-[-0.01em]"
          style={{ fontFamily: "'Instrument Serif', Georgia, serif" }}
        >
          It's{' '}
          <i className="num">
            {c.h}:{pad(c.m)}
          </i>
          .{' '}
          {c.cur ? (
            <>
              You're in <i style={{ color: c.cur.color }}>{c.cur.title}</i> for another{' '}
              {duration(Math.ceil(c.cur.end - nowMin))}.{' '}
            </>
          ) : c.next ? (
            <>Nothing's booked right now. </>
          ) : (
            <>The day is done. </>
          )}
          {c.next ? (
            <span className="text-subtle">
              {c.cur ? 'Then' : 'Next,'} {c.next.title} at {clock(c.next.start)}.
            </span>
          ) : after ? (
            <span className="text-subtle">{after}.</span>
          ) : null}
        </div>
        <div className="mb-2 mt-auto">
          <div className="flex gap-1">
            {c.live.map((b) => (
              <span
                key={b.key}
                className="h-1 rounded-full"
                style={{
                  flex: b.end - b.start,
                  background: b.color,
                  opacity: b.end <= nowMin ? 0.25 : b === c.cur ? 1 : 0.6,
                }}
              />
            ))}
          </div>
          <div className="mt-2 text-right text-[11px] text-muted">
            {done} done · {c.live.length - done} to go
          </div>
        </div>
      </div>
    </Canvas>
  )
}

// ---------------------------------------------------------------------------
// Matrix: dot numerals, the day as quarter-hour dots

const GLYPHS: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  ':': ['0', '0', '1', '0', '1', '0', '0'],
}

function Matrix({ blocks, nowMin, size, after }: FaceProps) {
  const c = ctx(blocks, nowMin)
  const text = `${pad(c.h)}:${pad(c.m)}`
  const DOT = 7,
    GAP = 2.4
  const dots: ReactNode[] = []
  let x = 0
  for (const ch of text) {
    const g = GLYPHS[ch]
    g.forEach((row, ry) =>
      [...row].forEach((v, rx) =>
        dots.push(
          <circle
            key={`${x}-${rx}-${ry}`}
            cx={(x + rx) * (DOT + GAP) + DOT / 2}
            cy={ry * (DOT + GAP) + DOT / 2}
            r={DOT / 2}
            fill={v === '1' ? '#f5f5f5' : '#141416'}
          />,
        ),
      ),
    )
    x += g[0].length + 1
  }
  const w = x * (DOT + GAP)
  const from = 6,
    to = 24
  return (
    <Canvas size={size}>
      <div className="px-2 pt-3">
        <svg viewBox={`0 0 ${w} ${7 * (DOT + GAP)}`} width="100%" aria-label={`${c.h}:${pad(c.m)}`}>
          {dots}
        </svg>
        <div className="mt-3 truncate font-mono text-[13px] font-[600] uppercase tracking-[0.06em]">
          {c.cur
            ? `${c.cur.title} · ${duration(Math.ceil(c.cur.end - nowMin))}`
            : c.next
              ? `Free · ${c.next.title} ${clock(c.next.start)}`
              : `Done${after ? ` · ${after}` : ''}`}
        </div>
        <div
          className="mt-4 grid justify-between gap-[4px]"
          style={{ gridTemplateRows: 'repeat(4, 11px)', gridAutoFlow: 'column', gridAutoColumns: '11px' }}
        >
          {Array.from({ length: (to - from) * 4 }, (_, i) => {
            const startMin = from * 60 + i * 15
            const b = c.live.find((k) => k.start <= startMin + 7 && k.end > startMin + 7)
            const isNow = nowMin >= startMin && nowMin < startMin + 15
            return (
              <span
                key={i}
                className="rounded-full"
                style={{
                  width: 11,
                  height: 11,
                  background: b ? b.color : '#1a1a1d',
                  opacity: b && startMin + 15 <= nowMin ? 0.3 : 1,
                  boxShadow: isNow ? '0 0 0 2px #000, 0 0 0 3.5px #fff' : undefined,
                }}
              />
            )
          })}
        </div>
        <div className="mt-1.5 flex justify-between font-mono text-[9.5px] font-[600] text-faint">
          {[6, 9, 12, 15, 18, 21, 24].map((h) => (
            <span key={h}>{pad(h)}</span>
          ))}
        </div>
      </div>
    </Canvas>
  )
}
