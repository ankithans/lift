import { useMutation, useQuery } from 'convex/react'
import { Plus, Repeat, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Sheet } from '#/components/Sheet'
import { formatError, inr as formatInr, monthLabel, paiseToInput, parsePaise, tintColor } from '#/lib/money'
import { toast } from '#/lib/toast'

type EditTarget = {
  key: string
  name: string
  monthlyPaise: number
  rollover: boolean
  exists: boolean
}

export function BudgetEditorSheet({
  target,
  month,
  onClose,
}: {
  target: EditTarget | null
  month: string
  onClose: () => void
}) {
  return (
    <Sheet open={target !== null} onClose={onClose} title={target ? `${target.name} budget` : 'Budget'}>
      {target && (
        <BudgetEditorForm
          key={`${target.key}:${month}:${target.monthlyPaise}`}
          target={target}
          month={month}
          onClose={onClose}
        />
      )}
    </Sheet>
  )
}

function BudgetEditorForm({ target, month, onClose }: { target: EditTarget; month: string; onClose: () => void }) {
  const setBudget = useMutation(api.money.setBudget)
  const [amount, setAmount] = useState(target.exists ? paiseToInput(target.monthlyPaise) : '')
  const [rollover, setRollover] = useState(target.rollover)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async () => {
    const clean = amount.replace(/[,\s₹]/g, '')
    const monthlyPaise = clean === '0' || clean === '0.00' ? 0 : parsePaise(amount)
    if (monthlyPaise === null) {
      setError('Enter a monthly amount in rupees.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await setBudget({ categoryKey: target.key, month, monthlyPaise, rollover })
      toast(monthlyPaise === 0 ? 'Budget removed' : `${target.name} budget saved`)
      onClose()
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    setBusy(true)
    setError('')
    try {
      await setBudget({ categoryKey: target.key, month, monthlyPaise: 0, rollover: false })
      toast('Budget removed')
      onClose()
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4 pb-4">
      <div>
        <label htmlFor="budget-amount" className="mb-1.5 block text-xs font-semibold text-muted">
          Monthly limit from {monthLabel(month)} (₹)
        </label>
        <input
          id="budget-amount"
          data-testid="money-budget-amount"
          type="text"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void save()}
          placeholder="e.g. 10000"
          className="field num text-lg font-semibold"
        />
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={rollover}
        data-testid="money-budget-rollover"
        onClick={() => setRollover((r) => !r)}
        className="flex items-center justify-between gap-3 rounded-xl bg-raised px-3.5 py-3 text-left"
      >
        <div>
          <div className="text-sm font-medium text-ink">Roll over unused balance</div>
          <div className="text-xs text-muted">
            Off by default. Carries leftover or overspent balance into next month.
          </div>
        </div>
        <span
          className={`flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors ${rollover ? 'justify-end bg-accent' : 'justify-start bg-pressed'}`}
        >
          <span className={`size-6 rounded-full ${rollover ? 'bg-accent-ink' : 'bg-muted'}`} />
        </span>
      </button>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      <button
        type="button"
        data-testid="money-budget-save"
        disabled={busy || !amount.trim()}
        onClick={() => void save()}
        className="btn btn-primary w-full"
      >
        {busy ? 'Saving…' : 'Save budget'}
      </button>

      {target.exists && (
        <button
          type="button"
          data-testid="money-budget-remove"
          disabled={busy}
          onClick={() => void remove()}
          className="btn btn-ghost w-full text-danger"
        >
          <Trash2 className="size-4" /> Remove budget
        </button>
      )}
    </div>
  )
}

export function MoneyBudgetsView({ month, today }: { month: string; today: string }) {
  const b = useQuery(api.money.budgets, { month, today })
  const [editing, setEditing] = useState<EditTarget | null>(null)

  if (b === undefined) {
    return <div className="skeleton h-44 w-full" />
  }

  const hasAny = b.overall !== null || b.lines.length > 0
  const totalLeft = b.totalAvailablePaise - b.totalSpentPaise

  const renderLine = (
    l: {
      key: string
      name: string
      tint: string
      monthlyPaise: number
      carryPaise: number
      availablePaise: number
      spentPaise: number
      leftPaise: number
      rollover: boolean
      status: 'ok' | 'near' | 'over'
    },
    standalone = false,
  ) => {
    const over = l.leftPaise < 0
    const frac = l.availablePaise > 0 ? l.spentPaise / l.availablePaise : l.spentPaise > 0 ? 1 : 0
    const barColor =
      l.status === 'over' ? 'var(--color-danger)' : l.status === 'near' ? 'var(--color-warning)' : tintColor(l.tint)
    return (
      <button
        key={l.key}
        type="button"
        data-testid={`money-budget-${l.key}`}
        onClick={() =>
          setEditing({
            key: l.key,
            name: l.name,
            monthlyPaise: l.monthlyPaise,
            rollover: l.rollover,
            exists: true,
          })
        }
        className={`press flex w-full flex-col gap-2 px-4 py-3.5 text-left hover:bg-raised/60 ${standalone ? 'card' : ''}`}
      >
        <div className="flex items-center gap-2">
          <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: tintColor(l.tint) }} />
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{l.name}</span>
          {l.rollover && (
            <span className="inline-flex items-center gap-1 rounded-full bg-raised px-2 py-0.5 text-xs font-medium text-muted">
              <Repeat className="size-3" /> Rollover
            </span>
          )}
          <span
            className={`num text-sm font-semibold ${l.status === 'over' ? 'text-danger' : l.status === 'near' ? 'text-warning' : 'text-ink'}`}
          >
            {over ? `${formatInr(-l.leftPaise)} over` : `${formatInr(l.leftPaise)} left`}
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-raised">
          <div
            className="h-full rounded-full"
            style={{ width: `${Math.min(100, Math.max(2, Math.round(frac * 100)))}%`, backgroundColor: barColor }}
          />
        </div>
        <div className="flex items-baseline justify-between gap-2 text-xs text-muted">
          <span className="num">
            {formatInr(l.spentPaise)} of {formatInr(Math.max(0, l.availablePaise))}
          </span>
          {l.carryPaise !== 0 && (
            <span className="num text-subtle">
              {l.carryPaise > 0
                ? `Includes +${formatInr(l.carryPaise)} rolled over`
                : `Includes −${formatInr(-l.carryPaise)} carried over`}
            </span>
          )}
        </div>
      </button>
    )
  }

  return (
    <div className="flex flex-col gap-4" data-testid="money-budgets">
      {!hasAny ? (
        <section className="card flex flex-col items-center gap-3 p-6 text-center" data-testid="money-budgets-empty">
          <div className="grid size-14 place-items-center rounded-2xl bg-accent-dim text-accent">
            <SlidersHorizontal className="size-6" />
          </div>
          <h2 className="t-title text-ink">Set monthly budgets</h2>
          <p className="max-w-sm text-sm text-muted">
            Pick a monthly limit for the categories you care about. Lift calculates what’s safe to spend today and warns
            you before you go over.
          </p>
          <button
            type="button"
            data-testid="money-budget-start"
            onClick={() =>
              setEditing({ key: 'all', name: 'Everything', monthlyPaise: 0, rollover: false, exists: false })
            }
            className="btn btn-primary btn-sm mt-1"
          >
            <Plus className="size-4" /> Set an overall budget
          </button>
        </section>
      ) : (
        <>
          {b.safe && (
            <section className="card p-4" data-testid="money-safe-card">
              <div className="flex items-center justify-between">
                <span className="t-eyebrow text-subtle">Safe to spend today</span>
                <span className="num text-xs text-muted">
                  {b.safe.daysLeft} {b.safe.daysLeft === 1 ? 'day' : 'days'} left
                </span>
              </div>
              <div
                data-testid="money-safe-amount"
                className={`num mt-1 text-3xl font-bold tracking-tight ${b.safe.overPaise > 0 ? 'text-danger' : 'text-accent'}`}
              >
                {b.safe.overPaise > 0 ? `${formatInr(b.safe.overPaise)} over budget` : formatInr(b.safe.todayPaise)}
              </div>
              <p className="num mt-1 text-xs text-muted">
                {b.safe.overPaise > 0
                  ? `${formatInr(b.totalSpentPaise)} spent of ${formatInr(Math.max(0, b.totalAvailablePaise))} budgeted`
                  : `${formatInr(b.safe.perDayPaise)} a day · ${formatInr(Math.abs(totalLeft), totalLeft < 0 ? '−' : '')} left of ${formatInr(Math.max(0, b.totalAvailablePaise))}`}
              </p>
            </section>
          )}

          {b.overall ? (
            renderLine(b.overall, true)
          ) : (
            <button
              type="button"
              data-testid="money-budget-add-all"
              onClick={() =>
                setEditing({ key: 'all', name: 'Everything', monthlyPaise: 0, rollover: false, exists: false })
              }
              className="press card flex items-center gap-2.5 px-4 py-3 text-sm font-semibold text-ink hover:bg-raised/60"
            >
              <Plus className="size-4 text-accent" /> Set an overall monthly budget
            </button>
          )}

          {b.lines.length > 0 && (
            <section className="card overflow-hidden" data-testid="money-budget-lines">
              <div className="flex items-baseline justify-between px-4 pb-2 pt-4">
                <h2 className="t-eyebrow text-subtle">Category budgets</h2>
                <span className="text-xs text-subtle">Click to edit</span>
              </div>
              <div className="divide-hair">{b.lines.map((l) => renderLine(l))}</div>
            </section>
          )}
        </>
      )}

      {b.unbudgeted.length > 0 && (
        <section className="card overflow-hidden" data-testid="money-budget-unbudgeted">
          <div className="flex items-baseline justify-between px-4 pb-2 pt-4">
            <h2 className="t-eyebrow text-subtle">Add a category budget</h2>
            <span className="text-xs text-subtle">{monthLabel(month)}</span>
          </div>
          <div className="divide-hair">
            {b.unbudgeted.map((u) => (
              <button
                key={u.key}
                type="button"
                data-testid={`money-budget-add-${u.key}`}
                onClick={() =>
                  setEditing({ key: u.key, name: u.name, monthlyPaise: 0, rollover: false, exists: false })
                }
                className="press flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-raised/60"
              >
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: tintColor(u.tint) }} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-ink">{u.name}</div>
                  <div className="num text-xs text-muted">{formatInr(u.spentPaise)} spent this month</div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-raised px-2.5 py-1 text-xs font-semibold text-ink">
                  <Plus className="size-3.5" /> Set
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <BudgetEditorSheet target={editing} month={month} onClose={() => setEditing(null)} />
    </div>
  )
}
