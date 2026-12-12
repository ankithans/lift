import { Link, createFileRoute } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  FileCheck,
  FileUp,
  Lock,
  MessageSquareText,
  Plus,
  Search,
  SlidersHorizontal,
  Wallet,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { isMonth } from '../../../../convex/money/dates'
import { api } from '../../../../convex/_generated/api'
import { PageHeader } from '#/components/PageHeader'
import { BlockSkeleton } from '#/components/Skeletons'
import { MoneyAddSheet } from '#/components/money/MoneyAddSheet'
import { MoneyBudgetsView } from '#/components/money/MoneyBudgetsView'
import { MoneyCategoryBars, MoneyFlowChart } from '#/components/money/MoneyCharts'
import { MoneyLinks } from '#/components/money/MoneyLinks'
import {
  accountLabel,
  dayLabel,
  deltaLabel,
  inr as formatInr,
  initialOf,
  monthLabel,
  nextMonth,
  prevMonth,
  tintColor,
} from '#/lib/money'
import { dateKey } from '#/lib/time'
import { useNow } from '#/lib/useNow'

export const Route = createFileRoute('/_app/money/')({
  head: () => ({ meta: [{ title: 'Money · Lift' }] }),
  validateSearch: (s: Record<string, unknown>): { month?: string } =>
    typeof s.month === 'string' && isMonth(s.month) ? { month: s.month } : {},
  component: MoneyPage,
})

function MoneyPage() {
  const now = useNow(60_000)
  const today = dateKey(now)
  const thisMonth = today.slice(0, 7)
  const { month: initialMonth } = Route.useSearch()
  const [month, setMonth] = useState(initialMonth ?? '')
  const [tab, setTab] = useState<'overview' | 'budgets' | 'list'>(initialMonth ? 'list' : 'overview')
  const [category, setCategory] = useState('')
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)

  const shownMonth = month || thisMonth
  const overview = useQuery(api.money.overview, { month: shownMonth, today })
  const breakdown = useQuery(api.money.breakdown, { month: shownMonth, today })
  const list = useQuery(api.money.list, {
    month: shownMonth,
    ...(category ? { categoryKey: category } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
    limit: 500,
  })
  const cats = useQuery(api.money.categories) ?? []
  const chips = cats.filter((c) => c.kind === 'spend' || c.kind === 'income' || c.key === 'upi')
  const canNext = shownMonth < thisMonth

  const welcome = overview && !overview.hasData && !category && !search
  const header = (
    <PageHeader
      title="Money"
      size="medium"
      action={
        overview &&
        !welcome && (
          <div className="flex items-center gap-2">
            <Link
              to="/money/import"
              data-testid="money-import"
              aria-label="Import a statement"
              className="btn btn-secondary btn-sm px-3"
            >
              <FileUp aria-hidden className="size-4" />
              Import
            </Link>
            <button
              type="button"
              data-testid="money-add"
              aria-label="Add a transaction"
              onClick={() => setAdding(true)}
              className="btn btn-primary btn-sm px-3"
            >
              <Plus aria-hidden className="size-4" />
              Add
            </button>
          </div>
        )
      }
    />
  )

  if (overview === undefined) {
    return (
      <main className="page page-wide">
        {header}
        <BlockSkeleton h={320} />
      </main>
    )
  }

  const review = overview.reviewCount > 0 && (
    <Link
      to="/money/import"
      data-testid="money-review"
      className="press mt-4 flex w-full items-center gap-2.5 rounded-xl bg-accent-dim px-3.5 py-2.5 text-left text-sm font-semibold text-ink"
    >
      <FileCheck aria-hidden className="size-4 text-accent" />
      <span className="flex-1">
        {overview.reviewCount} {overview.reviewCount === 1 ? 'statement' : 'statements'} waiting for review
      </span>
      <ChevronRight aria-hidden className="size-4 text-muted" />
    </Link>
  )

  const sources = (
    <div className="grid gap-2 sm:grid-cols-2 sm:gap-4">
      <Link
        to="/money/alerts"
        data-testid="money-alerts-open"
        className="press card flex items-center gap-3 p-4 hover:bg-raised"
      >
        <MessageSquareText aria-hidden className="size-5 shrink-0 text-accent" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-ink">Bank alerts</span>
          <span className="block text-caption text-muted">Log transactions from bank texts</span>
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
      </Link>
      <MoneyLinks />
    </div>
  )

  if (welcome) {
    return (
      <main className="page">
        {header}
        <div className="flex flex-col gap-5" data-testid="money-welcome">
          <section className="card flex flex-col gap-3 p-5 sm:p-6">
            <div className="grid size-12 place-items-center rounded-2xl bg-accent-dim text-accent">
              <Wallet aria-hidden className="size-6" />
            </div>
            <h2 className="t-title text-ink">Track your first transaction</h2>
            <p className="text-sm leading-relaxed text-muted">
              Import a bank or UPI statement to see where your money goes. Lift sorts transactions into categories and
              skips duplicates.
            </p>
            <div className="mt-1 flex flex-col gap-2.5 sm:flex-row">
              <Link to="/money/import" data-testid="money-welcome-import" className="btn btn-primary sm:flex-1">
                <FileUp aria-hidden className="size-4" /> Import statement
              </Link>
              <button
                type="button"
                data-testid="money-welcome-add"
                onClick={() => setAdding(true)}
                className="btn btn-secondary sm:flex-1"
              >
                <Plus aria-hidden className="size-4" /> Add by hand
              </button>
            </div>
            {review}
            <p className="text-caption leading-5 text-muted">
              CSV, Excel or PDF from HDFC, ICICI, SBI, Axis, Kotak, PhonePe, Google Pay or Paytm.
            </p>
          </section>

          {sources}

          <p className="flex items-start gap-2 px-1 text-caption leading-5 text-muted">
            <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
            Lift uses your PDF password once and shows only the last four digits of account numbers.
          </p>
        </div>
        <MoneyAddSheet open={adding} today={today} onClose={() => setAdding(false)} />
      </main>
    )
  }

  const emptyMonth = (
    <div className="card flex flex-col items-center gap-3 p-5 text-center">
      <p className="text-base font-semibold text-ink">No transactions in {monthLabel(shownMonth)}</p>
      {canNext && (
        <button type="button" onClick={() => setMonth('')} className="btn btn-secondary btn-sm">
          Back to this month
        </button>
      )}
      <Link to="/money/import" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-accent">
        <FileUp aria-hidden className="size-4" /> Import a statement
      </Link>
    </div>
  )

  const netPaise = breakdown ? breakdown.incomePaise - breakdown.spentPaise : overview.incomePaise - overview.spentPaise
  const maxBar = Math.max(breakdown?.incomePaise ?? 0, breakdown?.spentPaise ?? 0, 1)
  const vsLast = breakdown ? deltaLabel(breakdown.spentPaise, breakdown.prevSamePointPaise) : { text: '', tone: '' }

  const dayGroups: { date: string; label: string; spent: number; items: NonNullable<typeof list>['items'] }[] = []
  for (const t of list?.items ?? []) {
    let g = dayGroups.at(-1)
    if (!g || g.date !== t.date) {
      g = { date: t.date, label: dayLabel(t.date, today), spent: 0, items: [] }
      dayGroups.push(g)
    }
    if (!t.selfTransfer) g.spent += t.spendPaise
    g.items.push(t)
  }

  return (
    <main className="page page-wide">
      {header}

      <div className="flex flex-col gap-5" data-testid="money">
        <section className="card p-5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-testid="money-prev"
              aria-label="Previous month"
              onClick={() => setMonth(prevMonth(shownMonth))}
              className="icon-btn"
            >
              <ChevronLeft className="size-5" />
            </button>
            <span data-testid="money-month" className="text-sm font-semibold text-muted">
              {monthLabel(shownMonth)}
            </span>
            <button
              type="button"
              data-testid="money-next"
              aria-label="Next month"
              disabled={!canNext}
              onClick={() => canNext && setMonth(nextMonth(shownMonth))}
              className="icon-btn disabled:opacity-30"
            >
              <ChevronRight className="size-5" />
            </button>
          </div>

          <div className="mt-2 text-center">
            <div data-testid="money-spent" className="num text-4xl font-bold tracking-tight text-ink">
              {formatInr(overview.spentPaise)}
            </div>
            <p data-testid="money-summary" className="num mt-1 text-xs text-muted">
              spent · {formatInr(overview.incomePaise)} in · {overview.count}{' '}
              {overview.count === 1 ? 'transaction' : 'transactions'}
            </p>
          </div>

          {review}
        </section>

        {sources}

        <div role="tablist" aria-label="Money view" className="grid grid-cols-3 gap-1 rounded-2xl bg-surface p-1.5">
          {(
            [
              ['overview', 'Overview'],
              ['budgets', 'Budgets'],
              ['list', 'Transactions'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              data-testid={`money-tab-${id}`}
              onClick={() => setTab(id)}
              className={`min-h-12 rounded-xl text-sm font-semibold transition-colors ${tab === id ? 'bg-pressed text-ink' : 'text-muted hover:text-ink'}`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'overview' && (
          <div className="flex flex-col gap-4" data-testid="money-overview">
            {overview.hasBudgets && overview.safeTodayPaise >= 0 && (
              <button
                type="button"
                data-testid="money-safe-pill"
                onClick={() => setTab('budgets')}
                className="press card flex items-center gap-3 p-4 text-left hover:bg-raised/60"
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-dim text-accent">
                  <SlidersHorizontal className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-muted">Safe to spend today</div>
                  <div className="num text-base font-bold text-ink">{formatInr(overview.safeTodayPaise)}</div>
                </div>
                <ChevronRight className="size-4 text-muted" />
              </button>
            )}

            {breakdown === undefined ? (
              <BlockSkeleton h={200} />
            ) : breakdown.count === 0 && breakdown.categories.length === 0 ? (
              <div data-testid="money-overview-empty">{emptyMonth}</div>
            ) : (
              <>
                <div className="grid gap-4 lg:grid-cols-2">
                  <section className="card flex flex-col justify-between gap-4 p-4" data-testid="money-in-out">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="t-eyebrow text-subtle">Income vs spend</h2>
                      {vsLast.text && (
                        <span data-testid="money-vs-last" className={`num text-xs font-semibold ${vsLast.tone}`}>
                          {vsLast.text}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-baseline justify-between text-xs">
                          <span className="text-muted">Income</span>
                          <span className="num font-semibold text-success">{formatInr(breakdown.incomePaise)}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-raised">
                          <div
                            className="h-full rounded-full bg-success"
                            style={{ width: `${Math.max(2, Math.round((breakdown.incomePaise / maxBar) * 100))}%` }}
                          />
                        </div>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-baseline justify-between text-xs">
                          <span className="text-muted">Spent</span>
                          <span className="num font-semibold text-ink">{formatInr(breakdown.spentPaise)}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-raised">
                          <div
                            className="h-full rounded-full bg-accent"
                            style={{ width: `${Math.max(2, Math.round((breakdown.spentPaise / maxBar) * 100))}%` }}
                          />
                        </div>
                      </div>
                    </div>
                    <div className="flex items-baseline justify-between border-t border-line pt-3">
                      <span className="text-xs font-semibold text-muted">Net cash flow</span>
                      <span
                        data-testid="money-ov-net"
                        className={`num text-base font-bold ${netPaise >= 0 ? 'text-success' : 'text-danger'}`}
                      >
                        {formatInr(Math.abs(netPaise), netPaise >= 0 ? '+' : '−')}
                      </span>
                    </div>
                  </section>

                  <MoneyFlowChart
                    days={breakdown.days}
                    monthName={monthLabel(shownMonth)}
                    netPositive={netPaise >= 0}
                  />
                </div>

                <div className="grid gap-4 lg:grid-cols-3">
                  <div className="lg:col-span-2">
                    <MoneyCategoryBars categories={breakdown.categories} month={shownMonth} />
                  </div>
                  <div className="flex flex-col gap-4">
                    {breakdown.merchants.length > 0 && (
                      <section className="card overflow-hidden" data-testid="money-merchants-card">
                        <div className="flex items-baseline justify-between px-4 pb-2 pt-4">
                          <h2 className="t-eyebrow text-subtle">Top merchants</h2>
                          <button
                            type="button"
                            onClick={() => setTab('list')}
                            className="text-xs font-semibold text-accent"
                          >
                            All transactions
                          </button>
                        </div>
                        <div className="divide-hair">
                          {breakdown.merchants.map((m, i) => (
                            <div key={m.name} className="flex items-center gap-3 px-4 py-3">
                              <span className="num w-5 text-center text-xs font-semibold text-subtle">{i + 1}</span>
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-sm font-semibold text-ink">{m.name}</div>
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

                    {breakdown.transferCount > 0 && (
                      <div
                        data-testid="money-transfers-note"
                        className="card flex items-center gap-2.5 px-4 py-3 text-xs text-muted"
                      >
                        <ArrowLeftRight className="size-4 shrink-0" />
                        <span className="num">
                          Excluded {breakdown.transferCount}{' '}
                          {breakdown.transferCount === 1 ? 'self-transfer' : 'self-transfers'} (
                          {formatInr(breakdown.transfersPaise)})
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'budgets' && <MoneyBudgetsView month={shownMonth} today={today} />}

        {tab === 'list' && (
          <div className="flex flex-col gap-3" data-testid="money-list">
            <div className="flex items-center gap-2 rounded-2xl bg-surface px-3.5">
              <Search className="size-4 shrink-0 text-muted" />
              <input
                type="search"
                data-testid="money-search"
                aria-label="Search transactions"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search merchants, notes"
                className="h-11 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-subtle"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearch('')}
                  className="p-1 text-muted"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>

            <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1" role="radiogroup" aria-label="Category">
              <button
                type="button"
                role="radio"
                aria-checked={category === ''}
                data-on={category === '' ? 'true' : 'false'}
                onClick={() => setCategory('')}
                className="chip h-9"
              >
                All
              </button>
              {chips.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  role="radio"
                  aria-checked={category === c.key}
                  data-on={category === c.key ? 'true' : 'false'}
                  onClick={() => setCategory(category === c.key ? '' : c.key)}
                  className="chip h-9"
                >
                  <span className="size-2 rounded-full" style={{ backgroundColor: tintColor(c.tint) }} />
                  {c.name}
                </button>
              ))}
            </div>

            {list === undefined ? (
              <BlockSkeleton h={220} />
            ) : dayGroups.length === 0 ? (
              <div data-testid="money-none">
                {search.trim() || category ? (
                  <div className="card p-6 text-center">
                    <p className="text-base font-semibold text-ink wrap-anywhere">
                      {search.trim() ? `Nothing matches “${search.trim()}”` : 'No transactions in this category'}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearch('')
                        setCategory('')
                      }}
                      className="btn btn-secondary btn-sm mt-3"
                    >
                      Clear filters
                    </button>
                  </div>
                ) : (
                  emptyMonth
                )}
              </div>
            ) : (
              dayGroups.map((g) => (
                <section key={g.date} className="flex flex-col gap-1.5">
                  <div className="flex items-baseline justify-between px-1 pt-2">
                    <h3 className="text-xs font-semibold text-muted">{g.label}</h3>
                    {g.spent > 0 && <span className="num text-xs text-muted">{formatInr(g.spent, '−')}</span>}
                  </div>
                  <div className="card divide-hair overflow-hidden">
                    {g.items.map((t) => {
                      const acct = accountLabel(t.accountName, t.last4)
                      const tag = t.selfTransfer
                        ? 'Self-transfer'
                        : t.splits.length > 0
                          ? `Split (${t.splits.length})`
                          : t.categoryName
                      const sub = [tag, acct, t.note].filter(Boolean).join(' · ')
                      return (
                        <Link
                          key={t.id}
                          to="/money/$id"
                          params={{ id: t.id }}
                          data-testid={`money-row-${t.id}`}
                          className={`press flex items-center gap-3 px-4 py-3 hover:bg-raised/60 ${t.selfTransfer ? 'opacity-65' : ''}`}
                        >
                          <span
                            className="grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold"
                            style={{
                              backgroundColor: `color-mix(in srgb, ${tintColor(t.tint)} 20%, transparent)`,
                              color: tintColor(t.tint),
                            }}
                          >
                            {initialOf(t.merchant)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold text-ink">{t.merchant}</div>
                            <div className="truncate text-xs text-muted">{sub}</div>
                          </div>
                          <span
                            className={`num shrink-0 text-sm font-semibold ${t.selfTransfer ? 'text-muted line-through' : t.direction === 'credit' ? 'text-success' : 'text-ink'}`}
                          >
                            {formatInr(t.amountPaise, t.direction === 'credit' ? '+' : '−')}
                          </span>
                        </Link>
                      )
                    })}
                  </div>
                </section>
              ))
            )}
          </div>
        )}
      </div>

      <MoneyAddSheet open={adding} today={today} onClose={() => setAdding(false)} />
    </main>
  )
}
