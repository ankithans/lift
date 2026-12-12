import { Link, createFileRoute } from '@tanstack/react-router'
import { useAction, useMutation, useQuery } from 'convex/react'
import { Check, FileUp, Lock, Trash2, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { api } from '../../../../convex/_generated/api'
import { PageHeader } from '#/components/PageHeader'
import { dayLabel, formatError, inr as formatInr, tintColor } from '#/lib/money'
import { dateKey } from '#/lib/time'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'

export const Route = createFileRoute('/_app/money/import')({
  head: () => ({ meta: [{ title: 'Import statement · Lift' }] }),
  component: MoneyImportPage,
})

function StatementReview({ statementId, today, onDone }: { statementId: string; today: string; onDone: () => void }) {
  const raw = useQuery(api.money.statement, { id: statementId })
  const cats = useQuery(api.money.categories) ?? []
  const setLine = useMutation(api.money.setLine)
  const confirm = useMutation(api.money.confirm)
  const discard = useMutation(api.money.discard)
  const [discarding, setDiscarding] = useState(false)
  const [keepOriginal, setKeepOriginal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [doneCount, setDoneCount] = useState<number | null>(null)

  if (raw === undefined) return <div className="skeleton h-48 w-full" />
  const s = raw.statement
  const allDuplicates = raw.lines.length > 0 && raw.lines.every((l) => l.duplicate)
  const adding = raw.lines.filter((l) => !l.duplicate && !l.skip).length

  if (doneCount !== null || s.status === 'imported') {
    const added = doneCount ?? s.added
    return (
      <section className="card flex flex-col items-center gap-3 p-6 text-center" data-testid="money-imported">
        <div className="grid size-14 place-items-center rounded-2xl bg-accent-dim text-accent">
          <Check className="size-7" />
        </div>
        <h2 className="t-title text-ink" data-testid="money-imported-count">
          {added} {added === 1 ? 'transaction' : 'transactions'} added
        </h2>
        <p className="text-sm text-muted">
          {s.format === 'alerts' ? s.fileName : `${s.bank} ${s.last4 ? `••${s.last4}` : ''}`}
        </p>
        <div className="mt-2 flex gap-2">
          <Link
            to="/money"
            search={raw.lastAddedMonth ? { month: raw.lastAddedMonth } : {}}
            className="btn btn-primary min-h-12"
          >
            Open Money
          </Link>
          <button type="button" onClick={onDone} className="btn btn-secondary btn-sm">
            Import another
          </button>
        </div>
      </section>
    )
  }

  const editLine = async (order: number, patch: { skip: boolean } | { categoryKey: string }) => {
    if (busy) return
    setBusy(true)
    setError('')
    setDiscarding(false)
    try {
      await setLine({ statementId, order, ...patch })
    } catch (e) {
      setError(formatError(e))
      toast('Change didn’t save. Please try again.', { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const doConfirm = async () => {
    setBusy(true)
    setError('')
    try {
      const r = await confirm({ statementId, keepOriginal })
      setDoneCount(r.added)
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  const doDiscard = async () => {
    if (!discarding) {
      setDiscarding(true)
      return
    }
    setBusy(true)
    try {
      await discard({ statementId })
      toast('Statement discarded')
      onDone()
    } catch (e) {
      setError(formatError(e))
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4" data-testid="money-statement-review">
      <section className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="t-title text-ink" data-testid="money-statement-title">
              {s.format === 'alerts' ? s.fileName : s.last4 ? `${s.bank} ••${s.last4}` : s.bank}
            </h2>
            <p className="text-xs text-muted">
              {s.format.toUpperCase()} · {s.from && s.to ? `${s.from} – ${s.to}` : s.fileName}
            </p>
          </div>
          <div className="flex gap-4 text-right">
            <div>
              <div className="num text-lg font-bold text-ink">{s.rows}</div>
              <div className="text-xs text-muted">rows</div>
            </div>
            <div>
              <div className="num text-lg font-bold text-accent">{s.fresh}</div>
              <div className="text-xs text-muted">new</div>
            </div>
            {s.duplicates > 0 && (
              <div>
                <div className="num text-lg font-bold text-muted">{s.duplicates}</div>
                <div className="text-xs text-muted">skipped</div>
              </div>
            )}
          </div>
        </div>

        {raw.lines.some((l) => l.possibleMatch) && (
          <p className="mt-3 text-sm text-muted">
            Possible matches start unchecked. Check a row to add it as a separate transaction.
          </p>
        )}
        {s.originalUntil > 0 && (
          <button
            type="button"
            role="switch"
            aria-checked={keepOriginal}
            onClick={() => setKeepOriginal((k) => !k)}
            className="mt-4 flex w-full items-center justify-between gap-3 rounded-xl bg-raised px-3.5 py-2.5 text-left"
          >
            <div>
              <div className="text-sm font-medium text-ink">Keep the original file</div>
              <div className="text-xs text-muted">
                {' '}
                {keepOriginal
                  ? 'Stored encrypted until you delete it.'
                  : 'Encrypted and deleted automatically on ' +
                    new Date(s.originalUntil).toISOString().slice(0, 10) +
                    '.'}
              </div>
            </div>
            <span
              className={`flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 ${keepOriginal ? 'justify-end bg-accent' : 'justify-start bg-pressed'}`}
            >
              <span className={`size-6 rounded-full ${keepOriginal ? 'bg-accent-ink' : 'bg-muted'}`} />
            </span>
          </button>
        )}

        {error && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        )}

        {discarding && (
          <p role="alert" className="mt-3 text-sm text-ink">
            Discard this statement and its unsaved changes? Your existing transactions will stay.
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          {discarding ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setDiscarding(false)}
              className="btn btn-secondary min-h-12 flex-1"
            >
              Keep reviewing
            </button>
          ) : (
            <button
              type="button"
              data-testid="money-confirm"
              disabled={busy || (adding === 0 && !allDuplicates)}
              onClick={() => void doConfirm()}
              className="btn btn-primary min-h-12 flex-1"
            >
              {busy
                ? 'Saving…'
                : allDuplicates
                  ? 'Finish review'
                  : `Add ${adding} ${adding === 1 ? 'transaction' : 'transactions'}`}
            </button>
          )}
          <button
            type="button"
            data-testid="money-discard"
            disabled={busy}
            onClick={() => void doDiscard()}
            className="btn btn-secondary min-h-12 text-danger"
          >
            <Trash2 className="size-4" /> {discarding ? 'Confirm discard' : 'Discard'}
          </button>
        </div>
      </section>

      <section className="card divide-hair overflow-hidden">
        {raw.lines.map((l) => (
          <div
            key={l.order}
            className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 px-2 py-2 pr-4 ${l.duplicate ? 'opacity-75' : ''}`}
          >
            <label className="grid min-h-12 min-w-12 place-items-center">
              <input
                type="checkbox"
                aria-label={`Include ${l.merchant}`}
                disabled={busy || l.duplicate}
                checked={!l.duplicate && !l.skip}
                onChange={() => void editLine(l.order, { skip: !l.skip })}
                className="size-5 accent-accent"
              />
            </label>
            <div className="min-w-0">
              <div className="wrap-anywhere text-sm font-semibold text-ink">{l.merchant}</div>
              <div className="text-xs text-muted">
                {dayLabel(l.date, today)}
                {l.duplicate
                  ? ' · Already in Lift'
                  : l.possibleMatch
                    ? ' · Possible match · left out'
                    : l.skip
                      ? ' · Left out'
                      : ''}
              </div>
            </div>
            <span
              className={`num text-right text-sm font-semibold ${l.direction === 'credit' ? 'text-success' : 'text-ink'}`}
            >
              {formatInr(l.amountPaise, l.direction === 'credit' ? '+' : '−')}
            </span>
            {!l.duplicate && !l.skip && (
              <div className="col-span-2 col-start-2 flex min-w-0 items-center gap-2">
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: tintColor(l.tint) }}
                  aria-hidden="true"
                />
                <select
                  aria-label={`Category for ${l.merchant}`}
                  disabled={busy}
                  value={l.categoryKey}
                  onChange={(e) => void editLine(l.order, { categoryKey: e.target.value })}
                  className="min-h-12 min-w-0 flex-1 rounded-lg border border-line bg-raised px-3 text-sm font-medium text-ink"
                >
                  {cats.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        ))}
      </section>
    </div>
  )
}

function MoneyImportPage() {
  const now = useNow(60_000)
  const today = dateKey(now)
  const importStatement = useAction(api.money.importStatement)
  const statements = useQuery(api.money.statements, {}) ?? []
  const inputRef = useRef<HTMLInputElement>(null)

  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [lockedFile, setLockedFile] = useState<{ name: string; bytes: ArrayBuffer } | null>(null)
  const [password, setPassword] = useState('')
  const [alreadyImported, setAlreadyImported] = useState(false)

  const upload = async (name: string, bytes: ArrayBuffer, pwd?: string) => {
    setBusy(true)
    setError('')
    setAlreadyImported(false)
    try {
      const r = await importStatement({
        fileName: name,
        bytes,
        ...(pwd ? { password: pwd } : {}),
      })
      if (r.status === 'password' || r.status === 'wrong-password') {
        setLockedFile({ name, bytes })
        if (r.status === 'wrong-password') setError('That password didn’t open the PDF. Try again.')
      } else if (r.status === 'already') {
        setLockedFile(null)
        setPassword('')
        setAlreadyImported(true)
      } else if (r.status === 'failed') {
        setLockedFile(null)
        setPassword('')
        setError(r.error || 'Could not read that file as a statement.')
      } else {
        setLockedFile(null)
        setPassword('')
        setActiveId(r.statementId)
      }
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  const handleFile = async (file: File | undefined) => {
    if (!file || busy) return
    setBusy(true)
    try {
      await upload(file.name, await file.arrayBuffer())
    } catch {
      setError('Couldn’t open the file. Download it to this device and try again.')
      setBusy(false)
    }
  }

  return (
    <main className="page page-wide">
      <PageHeader title="Import statement" back="/money" />

      <div className="flex flex-col gap-5" data-testid="money-import-page">
        {activeId ? (
          <StatementReview statementId={activeId} today={today} onDone={() => setActiveId(null)} />
        ) : lockedFile ? (
          <section className="card flex flex-col gap-4 p-5" data-testid="money-password">
            <div className="flex items-center gap-3">
              <span className="grid size-11 place-items-center rounded-xl bg-accent-dim text-accent">
                <Lock className="size-5" />
              </span>
              <div>
                <h2 className="text-base font-semibold text-ink">Password-protected PDF</h2>
                <p className="text-xs text-muted">Used once to open {lockedFile.name} and never stored.</p>
              </div>
            </div>
            <input
              type="password"
              data-testid="money-password-field"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void upload(lockedFile.name, lockedFile.bytes, password)}
              placeholder="PDF password"
              className="field"
            />
            {error && (
              <p role="alert" data-testid="money-password-error" className="text-sm text-danger">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                data-testid="money-unlock"
                disabled={busy || !password}
                onClick={() => void upload(lockedFile.name, lockedFile.bytes, password)}
                className="btn btn-primary min-h-12 flex-1"
              >
                {busy ? 'Opening…' : 'Open PDF'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLockedFile(null)
                  setPassword('')
                  setError('')
                }}
                className="btn btn-secondary btn-sm"
              >
                Cancel
              </button>
            </div>
          </section>
        ) : (
          <section
            data-testid="money-dropzone"
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              void handleFile(e.dataTransfer.files[0])
            }}
            className={`card flex flex-col items-center gap-3 border-2 border-dashed p-8 text-center transition-colors ${dragging ? 'border-accent bg-accent-dim' : 'border-line-strong'}`}
          >
            <input
              ref={inputRef}
              type="file"
              data-testid="money-file-input"
              accept=".csv,.xls,.xlsx,.pdf"
              onChange={(e) => {
                void handleFile(e.target.files?.[0])
                e.currentTarget.value = ''
              }}
              className="hidden"
            />
            <div className="grid size-14 place-items-center rounded-2xl bg-accent-dim text-accent">
              {dragging ? <Upload className="size-6" /> : <FileUp className="size-6" />}
            </div>
            <h2 className="t-title text-ink">
              {busy ? 'Reading statement…' : dragging ? 'Drop statement here' : 'Drop a bank or UPI statement'}
            </h2>
            <p className="max-w-md text-sm text-muted">
              CSV, XLS, XLSX or PDF from HDFC, ICICI, SBI, Axis, Kotak, PhonePe, Google Pay or Paytm. Duplicates are
              skipped automatically.
            </p>
            <button
              type="button"
              disabled={busy}
              data-testid="money-choose-file"
              onClick={() => inputRef.current?.click()}
              className="btn btn-primary btn-sm mt-1"
            >
              Choose file
            </button>
            {alreadyImported && (
              <p data-testid="money-already" className="mt-1 text-sm font-medium text-accent">
                This statement was already imported — nothing new to add.
              </p>
            )}
            {error && (
              <p role="alert" className="mt-1 text-sm text-danger">
                {error}
              </p>
            )}
          </section>
        )}

        {statements.length > 0 && (
          <section className="card overflow-hidden">
            <div className="px-4 pb-2 pt-4">
              <h2 className="t-eyebrow text-subtle">Recent statements</h2>
            </div>
            <div className="divide-hair">
              {statements.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  disabled={s.status === 'failed'}
                  onClick={() => s.status !== 'failed' && setActiveId(s.id)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-raised/60 disabled:opacity-60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-ink">
                      {s.status === 'failed' || s.format === 'alerts'
                        ? s.fileName
                        : s.last4
                          ? `${s.bank} ••${s.last4}`
                          : s.bank}
                    </div>
                    <div className="text-xs text-muted">
                      {s.status === 'imported'
                        ? `${s.added} added${s.duplicates > 0 ? ` · ${s.duplicates} already in Lift` : ''}`
                        : s.status === 'review'
                          ? `${s.fresh} new · waiting for review`
                          : s.error}
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.status === 'review' ? 'bg-accent-dim text-accent' : s.status === 'failed' ? 'bg-danger/15 text-danger' : 'bg-raised text-muted'}`}
                  >
                    {s.status === 'review' ? 'Review' : s.status === 'imported' ? 'Imported' : 'Failed'}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  )
}
