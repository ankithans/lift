import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { ArrowLeftRight, ChevronRight, Link2Off, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../../convex/_generated/api'
import { PageHeader } from '#/components/PageHeader'
import { Sheet } from '#/components/Sheet'
import { BlockSkeleton } from '#/components/Skeletons'
import {
  accountLabel,
  dayLabel,
  formatError,
  inr as formatInr,
  initialOf,
  paiseToInput,
  parsePaise,
  tintColor,
} from '#/lib/money'
import { dateKey } from '#/lib/time'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'

export const Route = createFileRoute('/_app/money/$id')({
  head: () => ({ meta: [{ title: 'Transaction · Lift' }] }),
  component: MoneyDetailPage,
})

type SplitDraft = { categoryKey: string; amount: string; note: string }

function SplitSheetForm({
  id,
  amountPaise,
  initialParts,
  credit,
  cats,
  hasExisting,
  onClose,
}: {
  id: string
  amountPaise: number
  initialParts: SplitDraft[]
  credit: boolean
  cats: { key: string; name: string; kind: string; tint: string }[]
  hasExisting: boolean
  onClose: () => void
}) {
  const split = useMutation(api.money.split)
  const [rows, setRows] = useState<SplitDraft[]>(initialParts)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const splitCats = cats.filter((c) => (credit ? c.kind === 'income' : c.kind === 'spend' || c.kind === 'invest'))

  let sum = 0
  let bad = false
  for (const r of rows) {
    const p = parsePaise(r.amount)
    if (p === null) bad = true
    else sum += p
  }
  const rem = amountPaise - sum
  const balanced = !bad && rem === 0 && rows.length >= 2

  const save = async () => {
    const parts: { amountPaise: number; categoryKey: string; note?: string }[] = []
    for (const r of rows) {
      const p = parsePaise(r.amount)
      if (p === null) {
        setError('Each part needs an amount above zero.')
        return
      }
      const note = r.note.trim()
      parts.push({ amountPaise: p, categoryKey: r.categoryKey, ...(note ? { note } : {}) })
    }
    setBusy(true)
    setError('')
    try {
      await split({ id, parts })
      toast('Split saved')
      onClose()
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  const clear = async () => {
    setBusy(true)
    setError('')
    try {
      await split({ id, parts: [] })
      toast('Split removed')
      onClose()
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-3 pb-4" data-testid="money-split-sheet">
      <div className="flex items-center justify-between rounded-xl bg-raised px-3.5 py-2.5 text-sm">
        <span className="font-medium text-muted">
          {balanced ? 'Balanced' : rem < 0 ? 'Over total' : 'Left to assign'}
        </span>
        <span
          data-testid="money-split-remaining"
          className={`num font-bold ${balanced ? 'text-success' : rem < 0 ? 'text-danger' : 'text-warning'}`}
        >
          {balanced ? '₹0' : formatInr(Math.abs(rem))}
        </span>
      </div>

      {rows.map((part, i) => (
        <div key={i} className="flex flex-col gap-2.5 rounded-2xl bg-raised p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted">Part {i + 1}</span>
            {rows.length > 2 && (
              <button
                type="button"
                aria-label="Remove part"
                onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}
                className="text-muted hover:text-ink"
              >
                <X className="size-4" />
              </button>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              inputMode="decimal"
              data-testid={`money-split-amount-${i}`}
              value={part.amount}
              onChange={(e) => setRows((prev) => prev.map((r, j) => (j === i ? { ...r, amount: e.target.value } : r)))}
              placeholder="Amount in ₹"
              className="field num h-11 font-semibold"
            />
            <select
              data-testid={`money-split-cat-${i}`}
              value={part.categoryKey}
              onChange={(e) =>
                setRows((prev) => prev.map((r, j) => (j === i ? { ...r, categoryKey: e.target.value } : r)))
              }
              className="field h-11 text-sm"
            >
              {splitCats.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <input
            type="text"
            data-testid={`money-split-note-${i}`}
            value={part.note}
            maxLength={80}
            onChange={(e) => setRows((prev) => prev.map((r, j) => (j === i ? { ...r, note: e.target.value } : r)))}
            placeholder="Note (optional)"
            className="field h-10 text-sm"
          />
        </div>
      ))}

      {rows.length < 10 && (
        <button
          type="button"
          data-testid="money-split-add"
          onClick={() =>
            setRows((prev) => [...prev, { categoryKey: credit ? 'income' : 'other', amount: '', note: '' }])
          }
          className="btn btn-secondary btn-sm w-full"
        >
          <Plus className="size-4" /> Add another part
        </button>
      )}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      <button
        type="button"
        data-testid="money-split-save"
        disabled={!balanced || busy}
        onClick={() => void save()}
        className="btn btn-primary w-full"
      >
        {busy ? 'Saving…' : 'Save split'}
      </button>

      {hasExisting && (
        <button
          type="button"
          data-testid="money-split-clear"
          disabled={busy}
          onClick={() => void clear()}
          className="btn btn-ghost w-full text-danger"
        >
          Remove split
        </button>
      )}
    </div>
  )
}

function MoneyDetailPage() {
  const { id } = Route.useParams()
  const navigate = useNavigate()
  const now = useNow(60_000)
  const today = dateKey(now)
  const t = useQuery(api.money.get, { id })
  const peer = useQuery(api.money.transferMatch, { id })
  const cats = useQuery(api.money.categories) ?? []
  const update = useMutation(api.money.update)
  const remove = useMutation(api.money.remove)
  const markTransfer = useMutation(api.money.markTransfer)

  const [sheet, setSheet] = useState<null | 'category' | 'rename' | 'split' | 'delete'>(null)
  const [remember, setRemember] = useState(true)
  const [nameDraft, setNameDraft] = useState('')
  const [noteDraft, setNoteDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (t === undefined) {
    return (
      <main className="page">
        <PageHeader title="Transaction" back="/money" />
        <BlockSkeleton h={320} />
      </main>
    )
  }

  const credit = t.direction === 'credit'
  const acct = accountLabel(t.accountName, t.last4) || (t.source === 'manual' ? 'Added by hand' : '')
  const via =
    t.channel === 'upi'
      ? t.vpa
        ? `UPI · ${t.vpa}`
        : 'UPI'
      : t.channel === 'card'
        ? 'Card'
        : t.channel === 'cash'
          ? 'Cash'
          : ''

  const saveCategory = async (categoryKey: string) => {
    setBusy(true)
    setError('')
    try {
      const r = await update({ id, categoryKey, remember })
      toast(r.updated > 1 ? `Updated ${r.updated} transactions` : 'Category updated')
      setSheet(null)
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  const saveName = async () => {
    if (!nameDraft.trim()) return
    setBusy(true)
    setError('')
    try {
      await update({ id, merchant: nameDraft.trim() })
      toast('Merchant renamed')
      setSheet(null)
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  const saveNote = async () => {
    if (noteDraft === null || noteDraft === t.note) {
      setNoteDraft(null)
      return
    }
    try {
      await update({ id, note: noteDraft })
      toast('Note saved')
    } catch (e) {
      setError(formatError(e))
    } finally {
      setNoteDraft(null)
    }
  }

  const toggleTransfer = async (on: boolean, peerId?: string) => {
    setBusy(true)
    setError('')
    try {
      const r = await markTransfer({ id, on, ...(peerId ? { peerId } : {}) })
      toast(
        on
          ? r.marked > 1
            ? 'Both sides marked as self-transfer'
            : 'Marked as self-transfer'
          : 'Self-transfer cleared',
      )
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  const confirmDelete = async () => {
    setBusy(true)
    try {
      await remove({ id })
      toast('Transaction deleted')
      void navigate({ to: '/money' })
    } catch (e) {
      setError(formatError(e))
      setBusy(false)
    }
  }

  const splitInitial: SplitDraft[] =
    t.splits.length >= 2
      ? t.splits.map((p) => ({ categoryKey: p.categoryKey, amount: paiseToInput(p.amountPaise), note: p.note }))
      : [
          {
            categoryKey: cats.some(
              (c) =>
                c.key === t.categoryKey && (credit ? c.kind === 'income' : c.kind === 'spend' || c.kind === 'invest'),
            )
              ? t.categoryKey
              : credit
                ? 'income'
                : 'other',
            amount: paiseToInput(Math.floor(t.amountPaise / 2)),
            note: '',
          },
          {
            categoryKey: credit ? 'income' : t.categoryKey === 'other' ? 'shopping' : 'other',
            amount: paiseToInput(t.amountPaise - Math.floor(t.amountPaise / 2)),
            note: '',
          },
        ]

  return (
    <main className="page">
      <PageHeader title="Transaction" back="/money" />

      <div className="flex flex-col gap-5" data-testid="money-txn">
        <section className="flex flex-col items-center gap-2 py-2 text-center">
          <span
            className="grid size-16 place-items-center rounded-full text-2xl font-bold"
            style={{
              backgroundColor: `color-mix(in srgb, ${tintColor(t.tint)} 20%, transparent)`,
              color: tintColor(t.tint),
            }}
          >
            {initialOf(t.merchant)}
          </span>
          <button
            type="button"
            data-testid="money-txn-merchant"
            onClick={() => {
              setNameDraft(t.merchant)
              setSheet('rename')
            }}
            className="press inline-flex items-center gap-1.5 text-xl font-semibold text-ink"
          >
            {t.merchant} <Pencil className="size-4 text-muted" />
          </button>
          <div
            data-testid="money-txn-amount"
            className={`num text-4xl font-bold tracking-tight ${t.selfTransfer ? 'text-muted line-through' : credit ? 'text-success' : 'text-ink'}`}
          >
            {formatInr(t.amountPaise, credit ? '+' : '−')}
          </div>
          <p className="text-sm text-muted">
            {dayLabel(t.date, today)}
            {t.selfTransfer ? ' · Self-transfer' : ''}
          </p>
        </section>

        <section className="card divide-hair overflow-hidden">
          <button
            type="button"
            data-testid="money-txn-category"
            onClick={() => setSheet('category')}
            className="press flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-raised/60"
          >
            <span className="flex-1 text-sm text-muted">Category</span>
            <span className="inline-flex items-center gap-2 rounded-full bg-raised px-3 py-1 text-sm font-semibold text-ink">
              <span className="size-2 rounded-full" style={{ backgroundColor: tintColor(t.tint) }} />
              <span data-testid="money-txn-category-name">{t.categoryName}</span>
            </span>
            <ChevronRight className="size-4 text-muted" />
          </button>
          {acct && (
            <div className="flex items-center justify-between gap-3 px-4 py-3.5 text-sm">
              <span className="text-muted">Account</span>
              <span className="text-ink">{acct}</span>
            </div>
          )}
          {via && (
            <div className="flex items-center justify-between gap-3 px-4 py-3.5 text-sm">
              <span className="text-muted">Paid by</span>
              <span className="text-ink">{via}</span>
            </div>
          )}
        </section>

        <section className="card flex flex-col gap-3 p-4" data-testid="money-transfer-card">
          <div className="flex items-start gap-3">
            <ArrowLeftRight className={`mt-0.5 size-5 shrink-0 ${t.selfTransfer ? 'text-accent' : 'text-muted'}`} />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-ink">
                {t.selfTransfer ? 'Self-transfer (excluded from spend)' : 'Transfer between own accounts'}
              </div>
              <div className="text-xs text-muted">
                {peer?.found
                  ? t.selfTransfer
                    ? `Paired with ${peer.merchant} (${accountLabel(peer.accountName, peer.last4)}, ${dayLabel(peer.date, today)})`
                    : `Matched ${peer.merchant} (${accountLabel(peer.accountName, peer.last4)}, ${dayLabel(peer.date, today)})`
                  : 'Excluded from monthly spend and income.'}
              </div>
            </div>
          </div>
          {t.selfTransfer ? (
            <button
              type="button"
              data-testid="money-transfer-unmark"
              disabled={busy}
              onClick={() => void toggleTransfer(false)}
              className="btn btn-secondary btn-sm w-full"
            >
              <Link2Off className="size-4" /> Unmark self-transfer
            </button>
          ) : peer?.found ? (
            <button
              type="button"
              data-testid="money-transfer-pair"
              disabled={busy}
              onClick={() => void toggleTransfer(true, peer.id)}
              className="btn btn-primary btn-sm w-full"
            >
              <ArrowLeftRight className="size-4" /> Mark both as self-transfer
            </button>
          ) : (
            <button
              type="button"
              data-testid="money-transfer-mark"
              disabled={busy}
              onClick={() => void toggleTransfer(true)}
              className="btn btn-secondary btn-sm w-full"
            >
              <ArrowLeftRight className="size-4" /> Mark as self-transfer
            </button>
          )}
        </section>

        {!t.selfTransfer && (
          <section className="card flex flex-col gap-3 p-4" data-testid="money-split-card">
            <div className="flex items-center justify-between">
              <h2 className="t-eyebrow text-subtle">
                {t.splits.length > 0 ? `Split (${t.splits.length} parts)` : 'Split transaction'}
              </h2>
              <button
                type="button"
                data-testid="money-txn-split"
                onClick={() => setSheet('split')}
                className="text-xs font-semibold text-accent"
              >
                {t.splits.length > 0 ? 'Edit split' : 'Split'}
              </button>
            </div>
            {t.splits.length > 0 ? (
              <div className="flex flex-col gap-2">
                {t.splits.map((p, i) => (
                  <div key={`${i}-${p.categoryKey}`} className="flex items-center gap-2.5 text-sm">
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tintColor(p.tint) }} />
                    <div className="min-w-0 flex-1">
                      <span className="font-medium text-ink">{p.categoryName}</span>
                      {p.note && <span className="ml-2 text-xs text-muted">{p.note}</span>}
                    </div>
                    <span className="num font-semibold text-ink">{formatInr(p.amountPaise)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted">
                Divide one bill across categories (for example groceries and household).
              </p>
            )}
          </section>
        )}

        <div>
          <label htmlFor="detail-note" className="mb-1.5 block text-xs font-semibold text-muted">
            Note
          </label>
          <input
            id="detail-note"
            data-testid="money-txn-note"
            type="text"
            maxLength={280}
            value={noteDraft ?? t.note}
            onFocus={() => setNoteDraft(t.note)}
            onChange={(e) => setNoteDraft(e.target.value)}
            onBlur={() => void saveNote()}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            placeholder="Add a note"
            className="field"
          />
        </div>

        {t.narration && (
          <div className="px-1">
            <div className="text-xs font-semibold text-muted">From your statement</div>
            <p data-testid="money-txn-narration" className="mt-1 text-xs leading-relaxed text-subtle">
              {t.narration}
            </p>
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}

        <button
          type="button"
          data-testid="money-txn-delete"
          onClick={() => setSheet('delete')}
          className="btn btn-ghost w-full text-danger"
        >
          <Trash2 className="size-4" /> Delete transaction
        </button>
      </div>

      <Sheet open={sheet === 'category'} onClose={() => setSheet(null)} title="Category">
        <div className="flex flex-col gap-4 pb-4">
          <button
            type="button"
            role="switch"
            aria-checked={remember}
            onClick={() => setRemember((r) => !r)}
            className="flex items-center justify-between gap-3 rounded-xl bg-raised px-3.5 py-3 text-left"
          >
            <div>
              <div className="text-sm font-medium text-ink">Always for {t.merchant}</div>
              <div className="text-xs text-muted">Recent and future transactions follow.</div>
            </div>
            <span
              className={`flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 ${remember ? 'justify-end bg-accent' : 'justify-start bg-pressed'}`}
            >
              <span className={`size-6 rounded-full ${remember ? 'bg-accent-ink' : 'bg-muted'}`} />
            </span>
          </button>
          <div className="flex flex-wrap gap-2">
            {cats.map((c) => (
              <button
                key={c.key}
                type="button"
                disabled={busy}
                data-on={t.categoryKey === c.key ? 'true' : 'false'}
                onClick={() => void saveCategory(c.key)}
                className="chip"
              >
                <span className="size-2 rounded-full" style={{ backgroundColor: tintColor(c.tint) }} />
                {c.name}
              </button>
            ))}
          </div>
        </div>
      </Sheet>

      <Sheet open={sheet === 'rename'} onClose={() => setSheet(null)} title="Merchant">
        <div className="flex flex-col gap-3 pb-4">
          <input
            type="text"
            maxLength={60}
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void saveName()}
            className="field"
          />
          <button
            type="button"
            disabled={busy || !nameDraft.trim()}
            onClick={() => void saveName()}
            className="btn btn-primary w-full"
          >
            Save
          </button>
        </div>
      </Sheet>

      <Sheet
        open={sheet === 'split'}
        onClose={() => setSheet(null)}
        size="tall"
        title={`Split ${formatInr(t.amountPaise)}`}
      >
        {sheet === 'split' && (
          <SplitSheetForm
            key={`${id}:${t.splits.length}`}
            id={id}
            amountPaise={t.amountPaise}
            initialParts={splitInitial}
            credit={credit}
            cats={cats}
            hasExisting={t.splits.length > 0}
            onClose={() => setSheet(null)}
          />
        )}
      </Sheet>

      <Sheet open={sheet === 'delete'} onClose={() => setSheet(null)} title="Delete this transaction?">
        <div className="flex flex-col gap-4 pb-4">
          <p className="text-sm text-muted">This removes it from your totals. You can add it again by hand.</p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void confirmDelete()}
            className="btn w-full bg-danger/15 text-danger"
          >
            {busy ? 'Deleting…' : 'Delete'}
          </button>
        </div>
      </Sheet>
    </main>
  )
}
