import { Check, Dumbbell, Lock } from 'lucide-react'
import { AgentChip } from '#/components/activity/AgentChip'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { tap } from '#/lib/haptics'
import { alpha, areaColor, clock, span } from './colors'

export type TLBlock = {
  id: string
  col: number
  start: number
  end: number
  title: string
  detail?: string | null
  colorId?: string | null
  done?: boolean
  past?: boolean
  fixed?: boolean
  workout?: boolean
  /** Can be dragged / resized. */
  movable?: boolean
  highlight?: boolean
}
export type TLBusy = { col: number; start: number; end: number; title: string }
export type TLColumn = { key: string; label: ReactNode; isToday?: boolean }

const SNAP = 15
const LONG_PRESS = 320

type Drag = {
  id: string
  mode: 'move' | 'resize'
  pointerId: number
  y0: number
  start: number
  end: number
  dy: number
  active: boolean
}

/** Side-by-side lanes for overlapping items in one column. */
function lanes<T extends { start: number; end: number }>(items: T[]) {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end)
  const out = new Map<T, { lane: number; of: number }>()
  let cluster: T[] = []
  let clusterEnd = -1
  let laneEnds: number[] = []
  const flush = () => {
    for (const it of cluster) out.set(it, { lane: out.get(it)!.lane, of: laneEnds.length })
    cluster = []
    laneEnds = []
  }
  for (const it of sorted) {
    if (it.start >= clusterEnd) {
      flush()
      clusterEnd = -1
    }
    let lane = laneEnds.findIndex((e) => e <= it.start)
    if (lane === -1) {
      lane = laneEnds.length
      laneEnds.push(it.end)
    } else laneEnds[lane] = it.end
    out.set(it, { lane, of: 0 })
    cluster.push(it)
    clusterEnd = Math.max(clusterEnd, it.end)
  }
  flush()
  return out
}

/**
 * The hour grid shared by Day, Week and the usual-week editor. Blocks are
 * coloured by area; other Google Calendar events are grey. Drag a block to move
 * it, drag its grip to resize (15-minute steps; on touch, press and hold first).
 */
export function Timeline({
  columns,
  blocks,
  busy = [],
  nowMin,
  nowCol,
  pxPerMin = 1.1,
  from,
  to,
  onTapBlock,
  onTapEmpty,
  onChange,
  showHeader = true,
  scrollTo,
  maxHeight,
}: {
  columns: TLColumn[]
  blocks: TLBlock[]
  busy?: TLBusy[]
  nowMin?: number | null
  nowCol?: number | null
  pxPerMin?: number
  from?: number
  to?: number
  onTapBlock?: (id: string) => void
  onTapEmpty?: (col: number, minute: number) => void
  onChange?: (id: string, start: number, end: number) => void
  showHeader?: boolean
  /** Scroll the (inner) scroller to this minute on mount; needs maxHeight. */
  scrollTo?: number
  maxHeight?: string
}) {
  const first = Math.min(from ?? 6 * 60, ...blocks.map((b) => b.start), ...busy.map((b) => b.start))
  const last = Math.max(to ?? 23 * 60, ...blocks.map((b) => b.end), ...busy.map((b) => b.end))
  const startMin = Math.max(0, Math.floor(first / 60) * 60)
  const endMin = Math.min(24 * 60, Math.ceil(last / 60) * 60)
  const height = (endMin - startMin) * pxPerMin
  const y = (m: number) => (m - startMin) * pxPerMin

  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  dragRef.current = drag
  const press = useRef<ReturnType<typeof setTimeout> | null>(null)
  const moved = useRef(false)
  /** The click that follows a drag or a long press must not also open the block. */
  const suppressClick = useRef(false)
  const scroller = useRef<HTMLDivElement>(null)
  /** Optimistic positions until the server catches up. */
  const [pending, setPending] = useState<Record<string, { start: number; end: number }>>({})
  const sig = blocks.map((b) => `${b.id}:${b.start}:${b.end}`).join('|')
  useEffect(() => setPending({}), [sig])

  useEffect(() => {
    if (scrollTo === undefined || !scroller.current) return
    scroller.current.scrollTop = Math.max(0, y(scrollTo) - 120)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // While dragging, the page must not scroll under the finger.
  useEffect(() => {
    if (!drag?.active) return
    const prevent = (e: TouchEvent) => e.preventDefault()
    document.addEventListener('touchmove', prevent, { passive: false })
    return () => document.removeEventListener('touchmove', prevent)
  }, [drag?.active])

  const placed = (b: TLBlock) => {
    const p = pending[b.id]
    if (drag && drag.id === b.id && drag.active) {
      const delta = Math.round(drag.dy / pxPerMin / SNAP) * SNAP
      if (drag.mode === 'move') {
        const len = drag.end - drag.start
        const s = Math.max(0, Math.min(24 * 60 - len, drag.start + delta))
        return { start: s, end: s + len }
      }
      return { start: drag.start, end: Math.max(drag.start + SNAP, Math.min(24 * 60, drag.end + delta)) }
    }
    return p ?? { start: b.start, end: b.end }
  }

  const begin = (b: TLBlock, mode: Drag['mode'], e: React.PointerEvent) => {
    if (!b.movable || !onChange) return
    e.stopPropagation()
    moved.current = false
    suppressClick.current = false
    const d: Drag = {
      id: b.id,
      mode,
      pointerId: e.pointerId,
      y0: e.clientY,
      start: b.start,
      end: b.end,
      dy: 0,
      active: false,
    }
    setDrag(d)
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    // Mouse and the resize grip start straight away; a finger on the block must hold first (so the page still scrolls).
    if (e.pointerType === 'mouse') return
    press.current = setTimeout(() => {
      setDrag((cur) => (cur && cur.id === b.id ? { ...cur, active: true } : cur))
      tap()
    }, LONG_PRESS)
  }

  const onMove = (e: React.PointerEvent) => {
    const d = dragRef.current
    if (!d || e.pointerId !== d.pointerId) return
    const dy = e.clientY - d.y0
    if (!d.active) {
      if (Math.abs(dy) > 6) {
        if (e.pointerType === 'mouse') {
          moved.current = true
          setDrag({ ...d, active: true, dy })
        } else {
          // Finger moved before the hold: it's a scroll, not a drag.
          if (press.current) clearTimeout(press.current)
          setDrag(null)
        }
      }
      return
    }
    moved.current = true
    const before = Math.round(d.dy / pxPerMin / SNAP)
    const after = Math.round(dy / pxPerMin / SNAP)
    if (before !== after) tap()
    setDrag({ ...d, dy })
  }

  const onUp = (b: TLBlock, e: React.PointerEvent) => {
    if (press.current) clearTimeout(press.current)
    const d = dragRef.current
    setDrag(null)
    if (!d || e.pointerId !== d.pointerId) return
    if (d.active && moved.current) {
      const delta = Math.round(d.dy / pxPerMin / SNAP) * SNAP
      if (delta !== 0) {
        const next =
          d.mode === 'move'
            ? { start: Math.max(0, Math.min(24 * 60 - (d.end - d.start), d.start + delta)), end: 0 }
            : { start: d.start, end: Math.max(d.start + SNAP, Math.min(24 * 60, d.end + delta)) }
        if (d.mode === 'move') next.end = next.start + (d.end - d.start)
        setPending((p) => ({ ...p, [b.id]: next }))
        onChange?.(b.id, next.start, next.end)
        suppressClick.current = true
        tap('success')
      }
      suppressClick.current = true
      return
    }
    // A finger held long enough to lift the block but let go in place: just put it down.
    if (d.active) suppressClick.current = true
  }

  const hours = useMemo(() => {
    const out: number[] = []
    for (let m = startMin; m <= endMin; m += 60) out.push(m)
    return out
  }, [startMin, endMin])

  const grid = (
    <div className="relative flex" style={{ height }}>
      {/* hour labels */}
      <div className="relative w-11 shrink-0 select-none" aria-hidden>
        {hours.map((m) => (
          <div key={m} className="num absolute right-2 -translate-y-1/2 text-[11px] text-subtle" style={{ top: y(m) }}>
            {m < 24 * 60 && m > startMin ? clock(m).replace(':00', '') : ''}
          </div>
        ))}
      </div>
      <div className="relative flex flex-1">
        {/* hour lines */}
        {hours.map((m) => (
          <div
            key={m}
            aria-hidden
            className="pointer-events-none absolute inset-x-0 border-t border-line/70"
            style={{ top: y(m) }}
          />
        ))}
        {columns.map((c, ci) => {
          const colBlocks = blocks.filter((b) => b.col === ci)
          const colBusy = busy.filter((b) => b.col === ci)
          const items: (
            { t: 'b'; b: TLBlock; start: number; end: number } | { t: 'x'; x: TLBusy; start: number; end: number }
          )[] = [
            ...colBlocks.map((b) => ({ t: 'b' as const, b, ...placed(b) })),
            ...colBusy.map((x) => ({ t: 'x' as const, x, start: x.start, end: x.end })),
          ]
          const lane = lanes(items)
          return (
            <div
              key={c.key}
              className={`relative min-w-0 flex-1 ${ci > 0 ? 'border-l border-line/70' : ''} ${c.isToday && columns.length > 1 ? 'bg-white/[0.025]' : ''}`}
              onClick={(e) => {
                if (!onTapEmpty || e.target !== e.currentTarget) return
                const rect = e.currentTarget.getBoundingClientRect()
                const m = startMin + (e.clientY - rect.top) / pxPerMin
                onTapEmpty(ci, Math.max(0, Math.min(24 * 60 - 30, Math.floor(m / SNAP) * SNAP)))
              }}
            >
              {items.map((it) => {
                const L = lane.get(it)!
                const top = y(it.start)
                const h = Math.max(14, (it.end - it.start) * pxPerMin - 2)
                const style: CSSProperties = {
                  top: top + 1,
                  height: h,
                  left: `calc(${(L.lane / L.of) * 100}% + 2px)`,
                  width: `calc(${100 / L.of}% - 4px)`,
                }
                if (it.t === 'x') {
                  return (
                    <div
                      key={`x${it.x.start}${it.x.title}`}
                      className="pointer-events-none absolute overflow-hidden rounded-[8px] border border-dashed border-line-strong px-2 py-1 text-[11px] leading-[14px] text-subtle"
                      style={{
                        ...style,
                        background: 'repeating-linear-gradient(135deg, #ffffff06 0 6px, transparent 6px 12px)',
                      }}
                      title={`${it.x.title} · ${span(it.x.start, it.x.end)}`}
                    >
                      <div className="truncate font-[550]">{it.x.title}</div>
                      {h > 30 && <div className="num truncate">{span(it.x.start, it.x.end)}</div>}
                    </div>
                  )
                }
                const b = it.b
                const color = areaColor(b.colorId)
                const dragging = drag?.id === b.id && drag.active
                const compact = h < 34
                return (
                  <div
                    key={b.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`${b.title}, ${span(it.start, it.end)}${b.done ? ', done' : ''}`}
                    onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onTapBlock?.(b.id)}
                    onPointerDown={(e) => {
                      if (b.movable && onChange) begin(b, 'move', e)
                    }}
                    onPointerMove={onMove}
                    onPointerUp={(e) => dragRef.current && onUp(b, e)}
                    onClick={() => {
                      // Taps use the browser's click, which never fires at the end of a scroll.
                      if (suppressClick.current) {
                        suppressClick.current = false
                        return
                      }
                      onTapBlock?.(b.id)
                    }}
                    onPointerCancel={() => {
                      if (press.current) clearTimeout(press.current)
                      setDrag(null)
                    }}
                    onContextMenu={(e) => e.preventDefault()}
                    className={`group absolute select-none overflow-hidden rounded-[9px] text-left outline-none transition-[box-shadow,opacity,transform] duration-150 focus-visible:ring-2 focus-visible:ring-accent ${
                      dragging ? 'z-20 scale-[1.02] shadow-[0_12px_30px_#000c]' : 'z-10'
                    } ${b.past && !b.done ? 'opacity-55' : ''} ${b.movable && onChange ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
                    style={{
                      ...style,
                      background: b.done ? alpha(color, 0.16) : alpha(color, dragging ? 0.34 : 0.24),
                      boxShadow: b.highlight ? `inset 0 0 0 1.5px ${color}` : undefined,
                      WebkitTouchCallout: 'none',
                    }}
                  >
                    <div className="absolute inset-y-0 left-0 w-[3px]" style={{ background: color }} />
                    <div className={`flex h-full flex-col pl-[9px] pr-1.5 ${compact ? 'justify-center' : 'pt-[5px]'}`}>
                      <div
                        className={`flex min-w-0 items-center gap-1 font-[620] leading-[15px] text-ink ${compact ? 'text-[11.5px]' : 'text-[12.5px]'}`}
                      >
                        {b.done && <Check aria-hidden className="size-3 shrink-0" style={{ color }} strokeWidth={3} />}
                        {b.workout && !b.done && <Dumbbell aria-hidden className="size-3 shrink-0" style={{ color }} />}
                        <span className={`truncate ${b.done ? 'text-ink/80' : ''}`}>{b.title}</span>
                        <AgentChip ids={[b.id, b.id.split('|').pop()]} compact />
                        {compact && (
                          <span className="num ml-auto shrink-0 pl-1 text-[10.5px] font-[500] text-ink/60">
                            {clock(it.start)}
                          </span>
                        )}
                        {b.fixed && !compact && <Lock aria-hidden className="ml-auto size-2.5 shrink-0 text-ink/40" />}
                      </div>
                      {!compact && (
                        <div className="num truncate text-[11px] leading-[14px] text-ink/60">
                          {span(it.start, it.end)}
                        </div>
                      )}
                      {!compact && h > 54 && b.detail && (
                        <div className="mt-0.5 line-clamp-2 text-[11px] leading-[14px] text-ink/75">{b.detail}</div>
                      )}
                    </div>
                    {b.movable && onChange && h >= 26 && (
                      <div
                        aria-hidden
                        onPointerDown={(e) => begin(b, 'resize', e)}
                        className="absolute inset-x-0 bottom-0 flex h-3 cursor-ns-resize items-end justify-center pb-[3px] opacity-0 transition-opacity group-hover:opacity-100 [@media(pointer:coarse)]:opacity-60"
                      >
                        <div className="h-[3px] w-6 rounded-full bg-ink/50" />
                      </div>
                    )}
                    {dragging && (
                      <div className="num pointer-events-none absolute right-1.5 top-1 rounded-md bg-black/70 px-1.5 text-[11px] font-[600] text-ink">
                        {span(it.start, it.end)}
                      </div>
                    )}
                  </div>
                )
              })}
              {nowMin !== null && nowMin !== undefined && nowCol === ci && nowMin >= startMin && nowMin <= endMin && (
                <div aria-hidden className="pointer-events-none absolute inset-x-0 z-30" style={{ top: y(nowMin) }}>
                  <div className="absolute -left-[5px] -top-[4px] size-[9px] rounded-full bg-accent" />
                  <div className="h-[1.5px] bg-accent" />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )

  return (
    <div>
      {showHeader && columns.length > 1 && (
        <div className="sticky top-14 z-20 flex border-b border-line bg-black pb-2 pt-1">
          <div className="w-11 shrink-0" />
          {columns.map((c) => (
            <div key={c.key} className="min-w-0 flex-1 text-center">
              {c.label}
            </div>
          ))}
        </div>
      )}
      {maxHeight ? (
        <div ref={scroller} className="overflow-y-auto pt-2" style={{ maxHeight }}>
          {grid}
        </div>
      ) : (
        <div className="pt-2">{grid}</div>
      )}
    </div>
  )
}
