import { useMutation, useQuery } from 'convex/react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Sheet } from '#/components/Sheet'
import { shiftDate } from '#/components/plan/parts'
import { formatError, parsePaise, tintColor } from '#/lib/money'
import { toast } from '#/lib/toast'

export function MoneyAddSheet({ open, today, onClose }: { open: boolean; today: string; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Add a transaction">
      {open && <MoneyAddForm today={today} onClose={onClose} />}
    </Sheet>
  )
}

function MoneyAddForm({ today, onClose }: { today: string; onClose: () => void }) {
  const cats = useQuery(api.money.categories) ?? []
  const add = useMutation(api.money.add)
  const [direction, setDirection] = useState<'debit' | 'credit'>('debit')
  const [amount, setAmount] = useState('')
  const [merchant, setMerchant] = useState('')
  const [categoryKey, setCategoryKey] = useState('')
  const [date, setDate] = useState(today)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const yesterday = shiftDate(today, -1)
  const choices = cats.filter((c) =>
    direction === 'credit' ? c.kind === 'income' : c.kind === 'spend' || c.key === 'upi' || c.kind === 'invest',
  )

  const submit = async () => {
    const amountPaise = parsePaise(amount)
    if (amountPaise === null) {
      setError('Enter an amount above zero.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await add({
        date,
        amountPaise,
        direction,
        merchant,
        ...(categoryKey ? { categoryKey } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      })
      toast('Transaction added')
      onClose()
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4 pb-4" data-testid="money-add-form">
      <div role="radiogroup" aria-label="Direction" className="grid grid-cols-2 gap-1 rounded-xl bg-raised p-1">
        <button
          type="button"
          role="radio"
          aria-checked={direction === 'debit'}
          data-testid="money-add-out"
          onClick={() => {
            setDirection('debit')
            setCategoryKey('')
          }}
          className={`press min-h-11 rounded-lg text-sm font-semibold ${direction === 'debit' ? 'bg-accent text-accent-ink' : 'text-muted'}`}
        >
          Spent
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={direction === 'credit'}
          data-testid="money-add-in"
          onClick={() => {
            setDirection('credit')
            setCategoryKey('')
          }}
          className={`press min-h-11 rounded-lg text-sm font-semibold ${direction === 'credit' ? 'bg-accent text-accent-ink' : 'text-muted'}`}
        >
          Received
        </button>
      </div>

      <div>
        <label htmlFor="txn-amount" className="mb-1.5 block text-xs font-semibold text-muted">
          Amount (₹)
        </label>
        <input
          id="txn-amount"
          data-testid="money-add-amount"
          type="text"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="0"
          className="field num text-2xl font-bold"
        />
      </div>

      <div>
        <label htmlFor="txn-merchant" className="mb-1.5 block text-xs font-semibold text-muted">
          {direction === 'credit' ? 'From whom?' : 'Merchant'}
        </label>
        <input
          id="txn-merchant"
          data-testid="money-add-merchant"
          type="text"
          value={merchant}
          onChange={(e) => setMerchant(e.target.value)}
          maxLength={60}
          placeholder={direction === 'credit' ? 'e.g. Salary, Refund' : 'e.g. Blue Tokai'}
          className="field"
        />
      </div>

      <div>
        <div className="mb-1.5 text-xs font-semibold text-muted">Date</div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setDate(today)}
            className="chip h-9"
            data-on={date === today ? 'true' : 'false'}
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => setDate(yesterday)}
            className="chip h-9"
            data-on={date === yesterday ? 'true' : 'false'}
          >
            Yesterday
          </button>
          <input
            type="date"
            aria-label="Date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="field h-11 min-w-0 grow basis-40 px-3 text-sm"
          />
        </div>
      </div>

      <div>
        <div className="mb-1.5 text-xs font-semibold text-muted">Category</div>
        <div className="flex flex-wrap gap-1.5">
          {choices.map((c) => (
            <button
              key={c.key}
              type="button"
              data-testid={`money-add-cat-${c.key}`}
              data-on={categoryKey === c.key ? 'true' : 'false'}
              onClick={() => setCategoryKey(categoryKey === c.key ? '' : c.key)}
              className="chip h-9"
            >
              <span className="size-2 rounded-full" style={{ backgroundColor: tintColor(c.tint) }} />
              {c.name}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor="txn-note" className="mb-1.5 block text-xs font-semibold text-muted">
          Note (optional)
        </label>
        <input
          id="txn-note"
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={280}
          placeholder="Add a note"
          className="field"
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      <button
        type="button"
        data-testid="money-add-save"
        disabled={busy || !amount.trim()}
        onClick={() => void submit()}
        className="btn btn-primary w-full"
      >
        {busy ? 'Saving…' : 'Save transaction'}
      </button>
    </div>
  )
}
