import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { Lock, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Empty } from '#/components/Empty'
import { PageHeader } from '#/components/PageHeader'
import { TrainingDelete, type TrainingDeletion } from '#/components/TrainingDelete'
import { ListSkeleton } from '#/components/Skeletons'
import { Sheet } from '#/components/Sheet'
import { dateKey, fromDateKey } from '#/lib/time'
import { toast } from '#/lib/toast'

type Kind = 'lab' | 'injury' | 'note'
type Flag = 'low' | 'normal' | 'high'
type Severity = 'mild' | 'moderate' | 'severe'
type Status = 'active' | 'recovering' | 'resolved'

export const Route = createFileRoute('/_app/medical')({
  head: () => ({ meta: [{ title: 'Health records · Lift' }] }),
  component: MedicalPage,
})

function MedicalPage() {
  const [filter, setFilter] = useState<'' | Kind>('')
  const records = useQuery(api.medical.list, filter ? { kind: filter, limit: 100 } : { limit: 100 })
  const addRecord = useMutation(api.medical.add)
  const updateRecord = useMutation(api.medical.update)
  const removeRecord = useMutation(api.medical.remove)

  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deletion, setDeletion] = useState<TrainingDeletion | null>(null)
  const [updating, setUpdating] = useState(false)
  const [kind, setKind] = useState<Kind>('lab')
  const [date, setDate] = useState(() => dateKey(Date.now()))
  const [title, setTitle] = useState('')
  const [provider, setProvider] = useState('')
  const [notes, setNotes] = useState('')
  const [bodyPart, setBodyPart] = useState('')
  const [severity, setSeverity] = useState<Severity | ''>('')
  const [status, setStatus] = useState<Status>('active')
  const [marker, setMarker] = useState('')
  const [val, setVal] = useState('')
  const [unit, setUnit] = useState('')
  const [refRange, setRefRange] = useState('')
  const [flag, setFlag] = useState<Flag | ''>('')
  const [error, setError] = useState('')

  function begin() {
    setKind(filter || 'lab')
    setDate(dateKey(Date.now()))
    setTitle('')
    setProvider('')
    setNotes('')
    setBodyPart('')
    setSeverity('')
    setStatus('active')
    setMarker('')
    setVal('')
    setUnit('')
    setRefRange('')
    setFlag('')
    setError('')
    setOpen(true)
  }

  async function save() {
    if (saving || !title.trim()) return
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || dateKey(fromDateKey(date)) !== date) {
      setError('Choose a valid record date.')
      return
    }
    if (
      kind === 'lab' &&
      (marker.trim() || val.trim() || unit.trim() || refRange.trim() || flag) &&
      (!marker.trim() || !val.trim())
    ) {
      setError('Enter both a marker and a value, or clear the lab result.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const parsedVal = Number(val.trim())
      await addRecord({
        kind,
        date,
        title: title.trim(),
        ...(provider.trim() ? { provider: provider.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        ...(kind === 'injury' && bodyPart.trim() ? { bodyPart: bodyPart.trim() } : {}),
        ...(kind === 'injury' && severity ? { severity } : {}),
        ...(kind === 'injury' ? { injuryStatus: status } : {}),
        ...(kind === 'lab' && marker.trim() && val.trim()
          ? {
              labValues: [
                {
                  marker: marker.trim(),
                  value: Number.isFinite(parsedVal) && String(parsedVal) === val.trim() ? parsedVal : val.trim(),
                  unit: unit.trim(),
                  ...(refRange.trim() ? { refRange: refRange.trim() } : {}),
                  ...(flag ? { flag } : {}),
                },
              ],
            }
          : {}),
      })
      toast('Health record saved')
      if (filter && filter !== kind) setFilter(kind)
      setOpen(false)
    } catch {
      setError('Couldn’t save this record. Your entries are still here. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="page" data-testid="web-medical">
      <PageHeader
        back
        title="Health records"
        action={
          <button
            type="button"
            onClick={begin}
            data-testid="web-medical-add"
            className="btn btn-primary min-h-12 px-4 text-sm"
          >
            <Plus className="size-4" /> Add
          </button>
        }
      />

      <div className="mb-4 flex items-center gap-2.5 rounded-2xl bg-surface px-4 py-3 text-xs text-muted">
        <Lock className="size-4 shrink-0 text-accent" />
        <span>Records are encrypted when stored. See when an AI reads them in Activity.</span>
      </div>

      <div className="mb-5 grid grid-cols-4 gap-1.5">
        {(
          [
            ['', 'All'],
            ['lab', 'Labs'],
            ['injury', 'Injuries'],
            ['note', 'Notes'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k || 'all'}
            type="button"
            aria-pressed={filter === k}
            onClick={() => setFilter(k)}
            className={`press min-h-12 rounded-full text-sm font-semibold ${
              filter === k ? 'bg-accent-dim text-accent' : 'bg-surface text-muted'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {records === undefined ? (
        <ListSkeleton rows={3} />
      ) : records.length === 0 ? (
        <Empty
          icon={Lock}
          title={filter ? 'No records in this category' : 'No health records yet'}
          body={filter ? 'Choose All to see other records.' : 'Keep lab results, injuries and notes together.'}
          action={
            <button type="button" onClick={begin} className="btn btn-primary">
              Add health record
            </button>
          }
        />
      ) : (
        <div className="space-y-3">
          {(records ?? []).map((r) => (
            <article key={r._id} className="space-y-2 rounded-2xl bg-surface p-4 [overflow-wrap:anywhere]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-accent-dim px-2.5 py-0.5 text-xs font-semibold capitalize text-accent">
                    {r.kind === 'lab' ? 'Lab result' : r.kind}
                  </span>
                  <span className="num text-xs text-muted">{r.date}</span>
                </div>
                <button
                  type="button"
                  aria-label={`Delete ${r.title}`}
                  onClick={() =>
                    setDeletion({
                      title: 'Delete this health record?',
                      detail: `${r.title} · ${r.date}. This also deletes its results and notes.`,
                      remove: () => removeRecord({ recordId: r._id }),
                    })
                  }
                  className="icon-btn -mr-2 size-12"
                >
                  <Trash2 className="size-4 text-muted" />
                </button>
              </div>
              <h3 className="text-base font-semibold text-ink">{r.title}</h3>
              {r.provider && <div className="text-xs text-muted">{r.provider}</div>}
              {r.kind === 'injury' && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {r.bodyPart && <span className="rounded-full bg-raised px-2.5 py-1 text-ink">{r.bodyPart}</span>}
                  {r.severity && (
                    <span className="rounded-full bg-raised px-2.5 py-1 capitalize text-warning">{r.severity}</span>
                  )}
                  <label className="flex w-full items-center justify-between gap-2 text-sm text-muted">
                    Status
                    <select
                      aria-label={`Injury status for ${r.title}`}
                      value={r.injuryStatus ?? 'active'}
                      disabled={updating}
                      onChange={async (event) => {
                        if (updating) return
                        const injuryStatus = event.target.value as Status
                        setUpdating(true)
                        try {
                          await updateRecord({ recordId: r._id, injuryStatus })
                        } catch {
                          toast('Couldn’t change the injury status. Please try again.', { tone: 'error' })
                        } finally {
                          setUpdating(false)
                        }
                      }}
                      className="min-h-12 rounded-xl bg-raised px-3 font-medium text-ink"
                    >
                      <option value="active">Active</option>
                      <option value="recovering">Recovering</option>
                      <option value="resolved">Resolved</option>
                    </select>
                  </label>
                </div>
              )}
              {r.labValues.length > 0 && (
                <ul className="space-y-1.5 pt-1">
                  {r.labValues.map((lv, idx) => (
                    <li
                      key={`${r._id}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-raised px-3 py-2 text-sm"
                    >
                      <span className="font-medium text-ink">{lv.marker}</span>
                      <span
                        className={`num font-semibold ${lv.flag === 'high' || lv.flag === 'low' ? 'text-danger' : 'text-ink'}`}
                      >
                        {lv.value} {lv.unit}
                        {lv.refRange ? ` (${lv.refRange})` : ''}
                        {lv.flag ? ` · ${lv.flag}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {r.notes && <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted">{r.notes}</p>}
            </article>
          ))}
        </div>
      )}

      {deletion && <TrainingDelete selection={deletion} close={() => setDeletion(null)} />}
      <Sheet
        open={open}
        onClose={() => {
          if (!saving) setOpen(false)
        }}
        title="Add health record"
        aboveKeyboard
      >
        <form
          className="space-y-3 pb-2"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['lab', 'Lab result'],
                ['injury', 'Injury'],
                ['note', 'Note'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setKind(k)
                  setError('')
                }}
                aria-pressed={kind === k}
                className={`press min-h-12 rounded-xl text-sm font-semibold ${kind === k ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="block text-sm text-muted">
            Title
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={200}
              data-testid="web-medical-title"
              className="field mt-1"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="min-w-0 text-sm text-muted">
              Record date
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="field mt-1 min-w-0 [color-scheme:dark]"
              />
            </label>
            <label className="min-w-0 text-sm text-muted">
              Lab or doctor
              <input
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                maxLength={160}
                className="field mt-1"
              />
            </label>
          </div>
          {kind === 'lab' && (
            <fieldset className="grid grid-cols-2 gap-2 rounded-2xl bg-raised p-3">
              <legend className="sr-only">Lab result (optional)</legend>
              {(
                [
                  ['Marker', marker, setMarker, 120],
                  ['Value', val, setVal, 80],
                  ['Unit', unit, setUnit, 40],
                  ['Reference range', refRange, setRefRange, 80],
                ] as const
              ).map(([name, text, change, max]) => (
                <label key={name} className="min-w-0 text-sm text-muted">
                  {name}
                  <input
                    value={text}
                    onChange={(event) => change(event.target.value)}
                    maxLength={max}
                    className="mt-1 h-12 w-full min-w-0 rounded-xl bg-surface px-3 text-base text-ink"
                  />
                </label>
              ))}
              <div className="col-span-2 mt-1 text-sm text-muted">Flag on the report (optional)</div>
              <div className="col-span-2 grid grid-cols-3 gap-2">
                {(['low', 'normal', 'high'] as const).map((fl) => (
                  <button
                    type="button"
                    key={fl}
                    aria-pressed={flag === fl}
                    onClick={() => setFlag(flag === fl ? '' : fl)}
                    className={`press min-h-12 rounded-xl text-sm font-medium capitalize ${flag === fl ? 'bg-accent-dim text-accent' : 'bg-surface text-ink'}`}
                  >
                    {fl}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          {kind === 'injury' && (
            <>
              <label className="block text-sm text-muted">
                Body part
                <input
                  value={bodyPart}
                  onChange={(e) => setBodyPart(e.target.value)}
                  maxLength={120}
                  className="field mt-1"
                />
              </label>
              <fieldset>
                <legend className="mb-1 text-sm text-muted">Severity (optional)</legend>
                <div className="grid grid-cols-3 gap-2">
                  {(['mild', 'moderate', 'severe'] as const).map((s) => (
                    <button
                      type="button"
                      key={s}
                      aria-pressed={severity === s}
                      onClick={() => setSeverity(severity === s ? '' : s)}
                      className={`press min-h-12 rounded-xl text-sm font-medium capitalize ${severity === s ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'}`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="mb-1 text-sm text-muted">Injury status</legend>
                <div className="grid grid-cols-3 gap-2">
                  {(['active', 'recovering', 'resolved'] as const).map((s) => (
                    <button
                      type="button"
                      key={s}
                      aria-pressed={status === s}
                      onClick={() => setStatus(s)}
                      className={`press min-h-12 rounded-xl text-sm font-medium capitalize ${status === s ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'}`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </fieldset>
            </>
          )}
          <label className="block text-sm text-muted">
            Notes (optional)
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={4000}
              rows={2}
              className="mt-1 w-full rounded-xl bg-raised p-3 text-base text-ink"
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={saving || !title.trim()}
            data-testid="web-medical-save"
            className="btn btn-primary w-full"
          >
            {saving ? 'Saving…' : 'Save record'}
          </button>
        </form>
      </Sheet>
    </main>
  )
}
