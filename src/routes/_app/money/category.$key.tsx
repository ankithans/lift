import { Link, createFileRoute } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../../convex/_generated/api'
import { PageHeader } from '#/components/PageHeader'
import { BlockSkeleton } from '#/components/Skeletons'
import { BudgetEditorSheet } from '#/components/money/MoneyBudgetsView'
import { accountLabel, dayLabel, deltaLabel, inr as formatInr, initialOf, monthLabel, tintColor } from '#/lib/money'
import { dateKey } from '#/lib/time'
import { useNow } from '#/lib/useNow'

export const Route = createFileRoute('/_app/money/category/$key')({
  validateSearch: (search: Record<string, unknown>) => ({
    month: typeof search.month === 'string' ? search.month : '',
  }),
  head: () => ({ meta: [{ title: 'Category · Lift' }] }),
  component: MoneyCategoryPage,
})

function MoneyCategoryPage() {
  const { key } = Route.useParams()
  const { month: searchMonth } = Route.useSearch()
  const now = useNow(60_000)
  const today = dateKey(now)
  const month = searchMonth || today.slice(0, 7)

  const detail = useQuery(api.money.category, { month, categoryKey: key, today })
  const list = useQuery(api.money.list, { month, categoryKey: key, limit: 300 })
  const [editing, setEditing] = useState(false)

  if (detail === undefined) {
    return (
      <main className="page">
        <PageHeader title="Category" back="/money" />
        <BlockSkeleton h={280} />
      </main>
    )
  }

  const d = deltaLabel(detail.paise, detail.prevPaise)
  const maxWeek = Math.max(...detail.weeks.map((w) => w.paise), 1)
  const b = detail.budget
  const barColor = b
    ? b.status === 'over'
      ? 'var(--color-danger)'
      : b.status === 'near'
        ? 'var(--color-warning)'
        : tintColor(b.tint)
    : tintColor(detail.tint)

  return (
    <main className="page">
      <PageHeader title={detail.name} eyebrow={monthLabel(month)} back="/money" />

      <div className="flex flex-col gap-4" data-testid="money-category-screen">
        <section className="card flex flex-col items-center gap-1.5 p-6 text-center">
          <div className="flex items-center gap-2 text-sm font-semibold text-muted">
            <span className="size-2.5 rounded-full" style={{ backgroundColor: tintColor(detail.tint) }} />
            {detail.name}
          </div>
          <div data-testid="money-cat-spent" className="num text-4xl font-bold tracking-tight text-ink">
            {formatInr(detail.paise)}
          </div>
          <div className="flex items-center gap-3 text-xs">
            {detail.shareOfSpend > 0 && (
              <span className="num text-muted">{Math.round(detail.shareOfSpend * 100)}% of spend</span>
            )}
            {d.text && <span className={`num font-semibold ${d.tone}`}>{d.text}</span>}
          </div>
        </section>

        {b ? (
          <button
            type="button"
            data-testid="money-cat-budget"
            onClick={() => setEditing(true)}
            className="press card flex flex-col gap-2 p-4 text-left hover:bg-raised/60"
          >
            <div className="flex items-center justify-between text-sm">
              <span className="font-semibold text-ink">Monthly budget</span>
              <span
                className={`num font-semibold ${b.status === 'over' ? 'text-danger' : b.status === 'near' ? 'text-warning' : 'text-ink'}`}
              >
                {b.leftPaise < 0 ? `${formatInr(-b.leftPaise)} over` : `${formatInr(b.leftPaise)} left`}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-raised">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.min(100, Math.max(2, Math.round((b.spentPaise / Math.max(1, b.availablePaise)) * 100)))}%`,
                  backgroundColor: barColor,
                }}
              />
            </div>
            <div className="num text-xs text-muted">
              {formatInr(b.spentPaise)} of {formatInr(Math.max(0, b.availablePaise))}
            </div>
          </button>
        ) : (
          <button
            type="button"
            data-testid="money-cat-set-budget"
            onClick={() => setEditing(true)}
            className="press card flex items-center gap-3 p-4 text-left text-sm font-semibold text-ink hover:bg-raised/60"
          >
            <SlidersHorizontal className="size-4 text-accent" />
            Set a monthly budget for {detail.name}
          </button>
        )}

        {detail.weeks.length > 0 && (
          <section className="card p-4" data-testid="money-cat-weeks">
            <h2 className="t-eyebrow mb-3 text-subtle">By week of month</h2>
            <div className="grid h-32 grid-cols-5 items-end gap-2">
              {detail.weeks.map((w) => (
                <div key={w.label} className="flex h-full flex-col items-center justify-end gap-1.5">
                  <span className="num text-xs text-muted">{w.paise > 0 ? formatInr(w.paise) : '—'}</span>
                  <div
                    className="w-full max-w-10 rounded-lg"
                    style={{
                      height: `${Math.max(6, Math.round((w.paise / maxWeek) * 72))}px`,
                      backgroundColor: w.paise > 0 ? tintColor(detail.tint) : 'var(--color-raised)',
                    }}
                  />
                  <span className="num text-xs text-subtle">{w.label}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {detail.merchants.length > 0 && (
          <section className="card overflow-hidden" data-testid="money-cat-merchants">
            <div className="px-4 pb-2 pt-4">
              <h2 className="t-eyebrow text-subtle">Top merchants</h2>
            </div>
            <div className="divide-hair">
              {detail.merchants.map((m) => (
                <div key={m.name} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <div className="text-sm font-semibold text-ink">{m.name}</div>
                    <div className="text-xs text-muted">
                      {m.count} {m.count === 1 ? 'payment' : 'payments'}
                    </div>
                  </div>
                  <span className="num text-sm font-semibold text-ink">{formatInr(m.paise)}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {list && list.items.length > 0 && (
          <section className="card divide-hair overflow-hidden">
            <div className="px-4 pb-2 pt-4">
              <h2 className="t-eyebrow text-subtle">Transactions</h2>
            </div>
            {list.items.map((t) => (
              <Link
                key={t.id}
                to="/money/$id"
                params={{ id: t.id }}
                className="press flex items-center gap-3 px-4 py-3 hover:bg-raised/60"
              >
                <span
                  className="grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold"
                  style={{
                    backgroundColor: `color-mix(in srgb, ${tintColor(t.tint)} 20%, transparent)`,
                    color: tintColor(t.tint),
                  }}
                >
                  {initialOf(t.merchant)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-ink">{t.merchant}</div>
                  <div className="truncate text-xs text-muted">
                    {[dayLabel(t.date, today), accountLabel(t.accountName, t.last4)].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <span className="num text-sm font-semibold text-ink">
                  {formatInr(t.amountPaise, t.direction === 'credit' ? '+' : '−')}
                </span>
              </Link>
            ))}
          </section>
        )}
      </div>

      <BudgetEditorSheet
        target={
          editing
            ? {
                key: detail.key,
                name: detail.name,
                monthlyPaise: b?.monthlyPaise ?? 0,
                rollover: b?.rollover ?? false,
                exists: b !== null,
              }
            : null
        }
        month={month}
        onClose={() => setEditing(false)}
      />
    </main>
  )
}
