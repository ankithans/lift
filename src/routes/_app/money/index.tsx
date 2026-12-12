import { Link, createFileRoute } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import {
  ArrowLeftRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  FileCheck,
  FileUp,
  Lock,
  MessageSquareText,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { isMonth } from '../../../../convex/money/dates'
import { api } from '../../../../convex/_generated/api'
import { Avatar } from '#/components/Avatar'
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
    <header className="sticky top-0 z-30 flex items-center gap-1 min-[360px]:gap-2 border-b-2 border-accent bg-canvas pb-3 pt-[calc(var(--safe-top)+1rem)]">
      <h1 className="flex-1 font-serif text-3xl leading-none tracking-tight min-[360px]:text-4xl sm:text-5xl">Money</h1>
      {welcome ? (
        <span className="text-caption font-medium text-accent">{monthLabel(shownMonth)}</span>
      ) : (
        overview && (
          <>
            <Link
              to="/money/import"
              data-testid="money-import"
              aria-label="Import a statement"
              className="btn btn-secondary btn-sm size-11 px-0 min-[380px]:w-auto min-[380px]:px-3"
            >
              <FileUp aria-hidden className="size-4" />
              <span className="hidden min-[380px]:inline">Import</span>
            </Link>
            <button
              type="button"
              data-testid="money-add"
              aria-label="Add a transaction"
              onClick={() => setAdding(true)}
              className="btn btn-primary btn-sm h-11 px-3"
            >
              <Plus aria-hidden className="size-4" />
              Add
            </button>
          </>
        )
      )}
      <Link
        to="/settings"
        className="press -mr-1.5 grid size-11 place-items-center rounded-full lg:hidden"
        aria-label="Settings"
      >
        <Avatar size={32} />
      </Link>
    </header>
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
    <div
      className={
        welcome
          ? 'divide-hair border-y border-line'
          : 'flex flex-wrap items-center justify-between gap-x-3 border-b border-line sm:justify-start sm:gap-6'
      }
    >
      <MoneyLinks compact={!welcome} />
      <Link
        to="/money/alerts"
        data-testid="money-alerts-open"
        className="press group flex min-h-12 items-center gap-2 text-caption font-medium text-muted hover:text-ink"
      >
        <MessageSquareText
          aria-hidden
          className={welcome ? 'mr-1 size-5 shrink-0 text-accent' : 'size-4 text-accent'}
        />
        {welcome ? (
          <>
            <span className="min-w-0 flex-1 py-4">
              <span className="block text-base font-semibold text-ink">Bank alerts</span>
              <span className="block font-normal">Log transactions from bank texts</span>
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 transition-transform group-hover:translate-x-1" />
          </>
        ) : (
          'Bank alerts'
        )}
      </Link>
    </div>
  )

  if (welcome) {
    return (
      <main className="page">
        {header}
        <div data-testid="money-welcome">
          {review}
          <p className="max-w-lg py-5 text-base leading-6 text-muted sm:py-7 sm:text-lg">
            <strong className="font-semibold text-ink">No transactions yet.</strong> Start with a bank or UPI statement.
            Lift sorts payments by category and skips duplicates.
          </p>
          <Link
            to="/money/import"
            data-testid="money-welcome-import"
            className="press group flex items-center justify-between gap-2 rounded-2xl bg-accent px-5 py-5 text-accent-ink hover:bg-accent/90 sm:p-7"
          >
            <span>
              <span className="block text-xl font-semibold leading-tight tracking-tight min-[360px]:text-2xl sm:text-3xl">
                Import statement
              </span>
              <span className="mt-1 block text-sm">CSV, Excel or PDF</span>
            </span>
            <ArrowUpRight
              aria-hidden
              className="size-8 shrink-0 transition-transform group-hover:-translate-y-1 group-hover:translate-x-1"
            />
          </Link>
          <button
            type="button"
            data-testid="money-welcome-add"
            onClick={() => setAdding(true)}
            className="press group flex min-h-16 w-full items-center gap-3 text-left font-semibold hover:text-accent"
          >
            <Plus aria-hidden className="size-5 text-accent" />
            Add by hand
            <ChevronRight
              aria-hidden
              className="ml-auto size-4 text-muted transition-transform group-hover:translate-x-1"
            />
          </button>
          {sources}
          <div className="mt-5 flex items-start gap-2.5 text-caption leading-5 text-muted">
            <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
            <p>Lift uses your PDF password once and shows only the last four digits of account numbers.</p>
          </div>
        </div>
        <MoneyAddSheet open={adding} today={today} onClose={() => setAdding(false)} />
      </main>
    )
  }

  const emptyMonth = (
    <div className="flex flex-col items-center gap-3 py-5 text-center">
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

  const netPaise = overview.incomePaise - overview.spentPaise
  const spent = formatInr(overview.spentPaise)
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

      <div className="flex flex-col pt-4" data-testid="money">
        <section className="border-b border-line pb-5" data-testid="money-in-out">
          <div className="flex items-center justify-between gap-2">
            <span data-testid="money-month" aria-live="polite" className="font-medium text-ink">
              {monthLabel(shownMonth)}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="money-prev"
                aria-label="Previous month"
                onClick={() => setMonth(prevMonth(shownMonth))}
                className="icon-btn border border-line-strong text-ink"
              >
                <ChevronLeft aria-hidden className="size-5" />
              </button>
              <button
                type="button"
                data-testid="money-next"
                aria-label="Next month"
                disabled={!canNext}
                onClick={() => canNext && setMonth(nextMonth(shownMonth))}
                className="icon-btn border border-line-strong text-ink disabled:opacity-35"
              >
                <ChevronRight aria-hidden className="size-5" />
              </button>
            </div>
          </div>
          <div className="mt-3 grid items-end gap-4 lg:grid-cols-[3fr_2fr]">
            <div className="min-w-0 [container-type:inline-size]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="t-eyebrow text-accent">Spent</span>
                {vsLast.text && (
                  <span data-testid="money-vs-last" className={`num text-xs font-medium ${vsLast.tone}`}>
                    {vsLast.text}
                  </span>
                )}
              </div>
              <div
                data-testid="money-spent"
                className="num mt-1 font-[550] leading-none tracking-[-0.06em] text-accent wrap-anywhere"
                style={{ fontSize: `clamp(1.25rem, ${Math.min(20, 155 / spent.length)}cqi, 5rem)` }}
              >
                {spent}
              </div>
            </div>
            <div data-testid="money-summary" className="num min-w-0 text-sm text-muted">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                <span className="text-base font-semibold text-ink wrap-anywhere">
                  {formatInr(overview.incomePaise)} in
                </span>
                <span>
                  {overview.count} {overview.count === 1 ? 'transaction' : 'transactions'}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 border-t border-dashed border-line-strong pt-2">
                Net cash flow
                <span
                  data-testid="money-ov-net"
                  className={`text-xl font-semibold tracking-tight wrap-anywhere ${netPaise >= 0 ? 'text-success' : 'text-danger'}`}
                >
                  {formatInr(Math.abs(netPaise), netPaise >= 0 ? '+' : '−')}
                </span>
              </div>
            </div>
          </div>
          {review}
        </section>
        {sources}

        <div
          role="tablist"
          aria-label="Money view"
          className="mb-5 flex justify-between border-b border-line sm:justify-start sm:gap-8"
        >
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
              className={`press min-h-12 border-b-2 text-caption font-semibold sm:text-sm ${tab === id ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-ink'}`}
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
                className="press flex items-center gap-3 border-b border-line pb-4 text-left hover:bg-raised/60"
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
                <MoneyFlowChart days={breakdown.days} monthName={monthLabel(shownMonth)} netPositive={netPaise >= 0} />

                <div className="grid gap-6 lg:grid-cols-3">
                  <div className="lg:col-span-2">
                    <MoneyCategoryBars categories={breakdown.categories} month={shownMonth} />
                  </div>
                  <div className="flex flex-col gap-4">
                    {breakdown.merchants.length > 0 && (
                      <section className="border-t border-line-strong" data-testid="money-merchants-card">
                        <div className="flex flex-wrap items-center justify-between gap-x-2 pt-2">
                          <h2 className="font-serif text-2xl tracking-tight">Top merchants</h2>
                          <button
                            type="button"
                            onClick={() => setTab('list')}
                            className="press min-h-11 text-xs font-semibold text-accent"
                          >
                            All transactions
                          </button>
                        </div>
                        <div className="divide-hair">
                          {breakdown.merchants.map((m, i) => (
                            <div key={m.name} className="flex items-center gap-3 py-3">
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
                        className="flex items-center gap-2.5 border-t border-line py-3 text-xs text-muted"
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
            <div className="flex items-center gap-2 rounded-xl bg-surface px-3.5 focus-within:ring-1 focus-within:ring-accent">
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
                  className="icon-btn -mr-3"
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
                  <div className="divide-hair border-t border-line">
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
                          className={`press flex items-center gap-3 py-3 hover:bg-raised/60 ${t.selfTransfer ? 'opacity-65' : ''}`}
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
                            className={`num max-w-[60%] shrink-0 text-right text-sm font-semibold wrap-anywhere ${t.selfTransfer ? 'text-muted line-through' : t.direction === 'credit' ? 'text-success' : 'text-ink'}`}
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
