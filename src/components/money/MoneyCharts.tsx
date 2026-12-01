import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { deltaLabel, inr as formatInr, shortDay, tintColor } from '#/lib/money'

type DayPoint = {
  date: string
  outPaise: number
  inPaise: number
  cumSpentPaise: number
  netPaise: number
  prevCumSpentPaise: number
}

export function MoneyFlowChart({
  days,
  monthName,
  netPositive,
}: {
  days: DayPoint[]
  monthName: string
  netPositive: boolean
}) {
  const id = useId()
  const [mode, setMode] = useState<'net' | 'spend'>('net')
  const [hover, setHover] = useState<number | null>(null)
  const w = 600
  const h = 160
  const pad = { t: 14, r: 10, b: 22, l: 10 }

  const geo = useMemo(() => {
    if (days.length === 0) return null
    const values = days.map((d) => (mode === 'net' ? d.netPaise : d.cumSpentPaise))
    const prevValues = mode === 'spend' ? days.map((d) => d.prevCumSpentPaise) : []
    const all = [...values, ...prevValues, ...(mode === 'net' ? [0] : [0])]
    let minY = Math.min(...all)
    let maxY = Math.max(...all)
    if (minY === maxY) {
      minY -= 100
      maxY += 100
    }
    const spanY = maxY - minY
    const sx = (i: number) =>
      pad.l + (days.length === 1 ? (w - pad.l - pad.r) / 2 : (i / (days.length - 1)) * (w - pad.l - pad.r))
    const sy = (y: number) => pad.t + (1 - (y - minY) / spanY) * (h - pad.t - pad.b)
    const pts = days.map((d, i) => ({
      date: d.date,
      y: values[i],
      prev: prevValues[i] ?? 0,
      px: sx(i),
      py: sy(values[i]),
    }))
    const line =
      pts.length === 1
        ? `M${pad.l},${pts[0].py.toFixed(1)} L${(w - pad.r).toFixed(1)},${pts[0].py.toFixed(1)}`
        : pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.px.toFixed(1)},${p.py.toFixed(1)}`).join(' ')
    const baseY = mode === 'net' ? sy(0) : h - pad.b
    const area =
      pts.length > 1
        ? `${line} L${pts[pts.length - 1].px.toFixed(1)},${baseY.toFixed(1)} L${pts[0].px.toFixed(1)},${baseY.toFixed(1)} Z`
        : ''
    const prevLine =
      mode === 'spend'
        ? pts.length === 1
          ? `M${pad.l},${sy(pts[0].prev).toFixed(1)} L${(w - pad.r).toFixed(1)},${sy(pts[0].prev).toFixed(1)}`
          : pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.px.toFixed(1)},${sy(p.prev).toFixed(1)}`).join(' ')
        : ''
    return { pts, line, area, prevLine, zeroY: sy(0), hasZero: mode === 'net' && minY < 0 && maxY > 0 }
  }, [days, mode, h, pad.b, pad.l, pad.r, pad.t])

  if (!geo) return null
  const active = hover !== null && hover < geo.pts.length ? geo.pts[hover] : geo.pts[geo.pts.length - 1]
  const strokeColor =
    mode === 'spend' ? 'var(--color-accent)' : netPositive ? 'var(--color-success)' : 'var(--color-warning)'

  return (
    <section className="card p-4" data-testid="money-flow-card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="t-eyebrow text-subtle">{mode === 'net' ? 'Cash flow' : 'Spend pace'}</div>
          <div className="num mt-0.5 text-xl font-bold text-ink">
            {active.y < 0 ? formatInr(-active.y, '−') : formatInr(active.y, mode === 'net' && active.y > 0 ? '+' : '')}
            <span className="ml-2 text-xs font-normal text-subtle">{shortDay(active.date)}</span>
          </div>
        </div>
        <div role="radiogroup" aria-label="Chart view" className="flex gap-1 rounded-xl bg-raised p-1">
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'net'}
            data-testid="money-chart-net"
            onClick={() => setMode('net')}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${mode === 'net' ? 'bg-ink text-canvas' : 'text-muted'}`}
          >
            Cash flow
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'spend'}
            data-testid="money-chart-spend"
            onClick={() => setMode('spend')}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${mode === 'spend' ? 'bg-ink text-canvas' : 'text-muted'}`}
          >
            vs Last mo
          </button>
        </div>
      </div>

      <svg
        role="img"
        aria-label={`${mode === 'net' ? 'Cash flow' : 'Cumulative spend'} chart for ${monthName}`}
        viewBox={`0 0 ${w} ${h}`}
        className="h-auto w-full touch-none select-none overflow-visible"
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          const x = ((e.clientX - rect.left) / rect.width) * w
          let best = 0
          for (let i = 1; i < geo.pts.length; i++)
            if (Math.abs(geo.pts[i].px - x) < Math.abs(geo.pts[best].px - x)) best = i
          setHover(best)
        }}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={`${id}-fill`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.2" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
          </linearGradient>
        </defs>
        {geo.hasZero && (
          <line
            x1={pad.l}
            x2={w - pad.r}
            y1={geo.zeroY}
            y2={geo.zeroY}
            stroke="var(--color-line-strong)"
            strokeWidth="1"
            strokeDasharray="3 4"
          />
        )}
        {mode === 'spend' && geo.prevLine && (
          <path
            d={geo.prevLine}
            fill="none"
            stroke="var(--color-edge)"
            strokeWidth="1.75"
            strokeDasharray="4 4"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}
        {geo.area && <path d={geo.area} fill={`url(#${id}-fill)`} />}
        <path
          d={geo.line}
          fill="none"
          stroke={strokeColor}
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {hover !== null && active ? (
          <>
            <line
              x1={active.px}
              x2={active.px}
              y1={pad.t}
              y2={h - pad.b}
              stroke="var(--color-line-strong)"
              strokeDasharray="3 4"
            />
            <circle
              cx={active.px}
              cy={active.py}
              r="4.5"
              fill={strokeColor}
              stroke="var(--color-surface)"
              strokeWidth="2"
            />
          </>
        ) : (
          <circle
            cx={geo.pts[geo.pts.length - 1].px}
            cy={geo.pts[geo.pts.length - 1].py}
            r="4.5"
            fill={strokeColor}
            stroke="var(--color-surface)"
            strokeWidth="2"
          />
        )}
      </svg>

      <div className="mt-1 flex items-center justify-between text-xs text-subtle">
        <span className="num">{shortDay(days[0].date)}</span>
        {mode === 'spend' && (
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3 bg-accent" /> {monthName}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3 border-t border-dashed border-edge" /> Last month
            </span>
          </div>
        )}
        <span className="num">{shortDay(days[days.length - 1].date)}</span>
      </div>
    </section>
  )
}

type CategoryRow = {
  key: string
  name: string
  tint: string
  paise: number
  prevPaise: number
  count: number
  budgetPaise: number
}

export function MoneyCategoryBars({ categories, month }: { categories: CategoryRow[]; month: string }) {
  if (categories.length === 0) return null
  const maxPaise = Math.max(...categories.map((c) => c.paise), 1)

  return (
    <section className="card overflow-hidden" data-testid="money-cats-card">
      <div className="flex items-baseline justify-between px-4 pb-2 pt-4">
        <h2 className="t-eyebrow text-subtle">Spend by category</h2>
        <span className="text-xs text-subtle">Click for details</span>
      </div>
      <div className="divide-hair">
        {categories.map((c) => {
          const d = deltaLabel(c.paise, c.prevPaise)
          const over = c.budgetPaise > 0 && c.paise > c.budgetPaise
          const budgetNote =
            c.budgetPaise > 0
              ? over
                ? `${formatInr(c.paise - c.budgetPaise)} over ${formatInr(c.budgetPaise)} budget`
                : `${formatInr(c.budgetPaise - c.paise)} left of ${formatInr(c.budgetPaise)}`
              : `${c.count} ${c.count === 1 ? 'payment' : 'payments'}`
          const pct = c.paise > 0 ? Math.max(3, Math.round((c.paise / maxPaise) * 100)) : 0
          return (
            <Link
              key={c.key}
              to="/money/category/$key"
              params={{ key: c.key }}
              search={{ month }}
              data-testid={`money-cat-bar-${c.key}`}
              className="press flex flex-col gap-1.5 px-4 py-3 hover:bg-raised/60"
            >
              <div className="flex items-center gap-2">
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: tintColor(c.tint) }} />
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{c.name}</span>
                <span className="num text-sm font-semibold text-ink">{formatInr(c.paise)}</span>
                <ChevronRight className="size-4 text-muted" />
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-raised">
                <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: tintColor(c.tint) }} />
              </div>
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className={`num ${over ? 'text-danger' : 'text-muted'}`}>{budgetNote}</span>
                {d.text && <span className={`num font-medium ${d.tone}`}>{d.text}</span>}
              </div>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
