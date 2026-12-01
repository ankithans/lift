import { Link } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { ChevronRight, Wallet } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import { inr as formatInr, monthLabel, tintColor } from '#/lib/money'

export function TodayMoneyCard({ today, className = '' }: { today: string; className?: string }) {
  const month = today.slice(0, 7)
  const o = useQuery(api.money.overview, { month, today })
  if (o === undefined) return null

  if (!o.hasData) {
    return (
      <Link
        to="/money/import"
        data-testid="today-money-start"
        className={`press flex items-center gap-3.5 rounded-2xl bg-surface p-4 text-left ${className}`}
      >
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-dim text-accent">
          <Wallet className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-ink">Money</span>
          <span className="block text-xs text-muted">{o.line}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted" />
      </Link>
    )
  }

  const rest = Math.max(0, o.spentPaise - o.top.reduce((n, c) => n + c.paise, 0))
  const segments = [
    ...o.top.map((c) => ({
      key: c.key,
      color: tintColor(c.tint),
      frac: o.spentPaise > 0 ? c.paise / o.spentPaise : 0,
    })),
    ...(rest > 0 && o.spentPaise > 0 ? [{ key: 'rest', color: 'var(--color-faint)', frac: rest / o.spentPaise }] : []),
  ]

  return (
    <Link
      to="/money"
      data-testid="today-money"
      className={`press flex flex-col gap-3 rounded-2xl bg-surface p-4 text-left ${className}`}
    >
      <div className="flex items-center gap-2">
        <Wallet className="size-4 text-accent" />
        <span className="flex-1 text-sm font-semibold text-ink">Money</span>
        {o.overCount > 0 ? (
          <span
            data-testid="today-money-over"
            className="rounded-full bg-danger/15 px-2.5 py-0.5 text-xs font-semibold text-danger"
          >
            {o.overCount} over budget
          </span>
        ) : o.reviewCount > 0 ? (
          <span
            data-testid="today-money-review"
            className="rounded-full bg-accent-dim px-2.5 py-0.5 text-xs font-semibold text-accent"
          >
            {o.reviewCount} to review
          </span>
        ) : null}
        <ChevronRight className="size-4 text-muted" />
      </div>

      <p
        data-testid="today-money-brief"
        className={`text-xs leading-relaxed ${o.overCount > 0 ? 'text-warning' : 'text-muted'}`}
      >
        {o.line}
        {o.fromAlerts > 0 && (
          <span data-testid="today-money-alerts">
            {' · '}
            {o.fromAlerts} new from bank alerts
          </span>
        )}
      </p>

      <div className="flex items-end justify-between gap-4">
        <div>
          <div className="t-meta text-muted">Yesterday</div>
          <div data-testid="today-money-yesterday" className="num text-2xl font-bold tracking-tight text-ink">
            {formatInr(o.yesterdayPaise)}
          </div>
        </div>
        <div className="text-right">
          <div className="t-meta text-muted">{monthLabel(o.month)}</div>
          <div data-testid="today-money-month" className="num text-2xl font-bold tracking-tight text-ink">
            {formatInr(o.spentPaise)}
          </div>
        </div>
      </div>

      {o.hasBudgets && o.safeTodayPaise >= 0 && (
        <div
          data-testid="today-money-safe"
          className="flex items-center justify-between rounded-xl bg-raised px-3 py-2 text-xs"
        >
          <span className="text-muted">Safe to spend today</span>
          <span className={`num font-bold ${o.overCount > 0 ? 'text-danger' : 'text-accent'}`}>
            {formatInr(o.safeTodayPaise)}
          </span>
        </div>
      )}

      {segments.length > 0 && (
        <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
          {segments.map((s) => (
            <div key={s.key} style={{ flex: Math.max(s.frac, 0.02), backgroundColor: s.color }} className="h-full" />
          ))}
        </div>
      )}
    </Link>
  )
}
