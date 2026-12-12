import { useAction, useMutation, useQuery } from 'convex/react'
import { Camera, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Empty } from '#/components/Empty'
import { TrainingDelete, type TrainingDeletion } from '#/components/TrainingDelete'
import { Sheet } from '#/components/Sheet'
import { fmtNum, fmtWeight, fromDisplayWeight, toDisplayWeight } from '#/lib/format'
import { useUnit } from '#/lib/me'
import { dateKey } from '#/lib/time'
import { toast } from '#/lib/toast'

type TargetKind = 'weight' | 'waist' | 'bodyFat'
type Pose = 'front' | 'side' | 'back'

function measurement(raw: string) {
  const text = raw.trim().replace(',', '.')
  if (!/^(?:\d+|\d*\.\d+)$/.test(text)) return null
  const number = Number(text)
  return Number.isFinite(number) && number > 0 ? number : null
}

export function BodyTargetsSection() {
  const unit = useUnit()
  const targets = useQuery(api.progress.bodyMetricTargets)
  const waistRows = useQuery(api.progress.bodyMetrics, { kind: 'waist', limit: 20 })
  const bfRows = useQuery(api.progress.bodyMetrics, { kind: 'bodyFat', limit: 20 })
  const setTarget = useMutation(api.progress.setBodyMetricTarget)
  const clearTarget = useMutation(api.progress.deleteBodyMetricTarget)
  const logMetric = useMutation(api.progress.logBodyMetric)
  const deleteMetric = useMutation(api.progress.deleteBodyMetric)

  const [editKind, setEditKind] = useState<TargetKind | null>(null)
  const [targetVal, setTargetVal] = useState('')
  const [targetDate, setTargetDate] = useState('')
  const [logKind, setLogKind] = useState<'waist' | 'bodyFat' | null>(null)
  const [logVal, setLogVal] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deletion, setDeletion] = useState<TrainingDeletion | null>(null)
  const [clearing, setClearing] = useState(false)

  const byKind = new Map((targets ?? []).map((t) => [t.kind, t]))
  const defs: { kind: TargetKind; label: string; u: string }[] = [
    { kind: 'weight', label: 'Weight', u: unit },
    { kind: 'waist', label: 'Waist', u: 'cm' },
    { kind: 'bodyFat', label: 'Body fat', u: '%' },
  ]

  function openEdit(kind: TargetKind) {
    const existing = byKind.get(kind)
    setClearing(false)
    setEditKind(kind)
    setTargetVal(
      existing ? (kind === 'weight' ? fmtWeight(existing.targetValue, unit) : String(existing.targetValue)) : '',
    )
    setTargetDate(existing?.targetDate ?? '')
    setError('')
  }

  async function saveTarget() {
    if (!editKind || saving) return
    const n = measurement(targetVal)
    const value = n && editKind === 'weight' ? fromDisplayWeight(n, unit) : n
    const limit = editKind === 'bodyFat' ? 80 : 1000
    if (!clearing && (!value || Math.round(value * 10) < 1 || Math.round(value * 10) >= limit * 10)) {
      setError(
        editKind === 'bodyFat'
          ? 'Enter a body fat target from 0.1% to 79.9%.'
          : editKind === 'waist'
            ? 'Enter a waist target from 0.1 to 999.9 cm.'
            : 'Enter a valid weight target in ' + unit + '.',
      )
      return
    }
    setSaving(true)
    setError('')
    try {
      if (clearing) {
        await clearTarget({ kind: editKind })
        toast('Target cleared')
      } else if (value !== null) {
        await setTarget({ kind: editKind, targetValue: value, targetDate: targetDate || null })
        toast('Target saved')
      }
      setEditKind(null)
    } catch {
      setError('Couldn’t update the target. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  async function saveMeasurement() {
    if (!logKind || saving) return
    const n = measurement(logVal)
    if (!n || Math.round(n * 10) < 1 || (logKind === 'bodyFat' ? n > 100 : Math.round(n * 10) >= 10000)) {
      setError(
        logKind === 'bodyFat' ? 'Enter body fat from 0.1% to 100%.' : 'Enter a waist measurement from 0.1 to 999.9 cm.',
      )
      return
    }
    setSaving(true)
    setError('')
    try {
      await logMetric({ kind: logKind, value: n })
      toast('Measurement logged')
      setLogKind(null)
      setLogVal('')
    } catch {
      setError('Couldn’t save the measurement. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const targetName = defs.find((d) => d.kind === editKind)
  const currentTarget = editKind && byKind.get(editKind)

  return (
    <section className="mt-8 space-y-4" data-testid="web-body-targets">
      <div className="rounded-2xl bg-surface p-5">
        <div className="flex items-baseline justify-between">
          <h3 className="text-lg font-semibold text-ink">Targets</h3>
          <span className="text-xs text-muted">Weight · Waist · Body fat</span>
        </div>
        <div className="mt-3 divide-y divide-line">
          {defs.map((d) => {
            const row = byKind.get(d.kind)
            const fmt = (v: number) => (d.kind === 'weight' ? fmtWeight(v, unit) : fmtNum(v))
            const deltaAbs =
              row && row.delta !== null
                ? d.kind === 'weight'
                  ? (toDisplayWeight(Math.abs(row.delta), unit) ?? 0)
                  : Math.abs(row.delta)
                : null
            return (
              <div key={d.kind} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-sm font-semibold text-ink">{d.label}</span>
                    {row && row.latestValue !== null && (
                      <span className="num text-xs text-muted">
                        Now {fmt(row.latestValue)} {d.u}
                      </span>
                    )}
                  </div>
                  {row ? (
                    <div className="num text-xs text-accent">
                      Goal {fmt(row.targetValue)} {d.u}
                      {deltaAbs !== null && row.delta !== null
                        ? row.delta === 0
                          ? ' · On target'
                          : ` · ${fmtNum(Math.round(deltaAbs * 10) / 10)} ${d.u} ${row.delta > 0 ? 'above' : 'below'}`
                        : ''}
                      {row.targetDate ? ` · by ${row.targetDate}` : ''}
                    </div>
                  ) : (
                    <div className="text-xs text-muted">No target set</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => openEdit(d.kind)}
                  data-testid={`web-target-edit-${d.kind}`}
                  aria-label={`${row ? 'Edit' : 'Set'} ${d.label.toLowerCase()} target`}
                  disabled={!targets}
                  className="press min-h-12 min-w-12 rounded-full bg-raised px-4 text-sm font-semibold text-ink"
                >
                  {row ? 'Edit' : 'Set'}
                </button>
              </div>
            )
          })}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setLogKind('waist')
              setLogVal('')
              setError('')
            }}
            data-testid="web-log-waist"
            className="press flex min-h-12 items-center justify-center gap-1.5 rounded-xl bg-raised text-sm font-medium text-ink"
          >
            <Plus className="size-4" /> Log waist
          </button>
          <button
            type="button"
            onClick={() => {
              setLogKind('bodyFat')
              setLogVal('')
              setError('')
            }}
            data-testid="web-log-bodyfat"
            className="press flex min-h-12 items-center justify-center gap-1.5 rounded-xl bg-raised text-sm font-medium text-ink"
          >
            <Plus className="size-4" /> Log body fat
          </button>
        </div>
      </div>

      {((waistRows && waistRows.length > 0) || (bfRows && bfRows.length > 0)) && (
        <div className="rounded-2xl bg-surface p-5">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted">Waist & body fat</h4>
          <ul className="mt-2 divide-y divide-line">
            {[...(waistRows ?? []), ...(bfRows ?? [])]
              .sort((a, b) => b.measuredAt - a.measuredAt)
              .map((r) => {
                const metric = r.kind === 'waist' ? 'Waist' : 'Body fat'
                const reading = `${fmtNum(r.value)} ${r.kind === 'waist' ? 'cm' : '%'}`
                const date = dateKey(r.measuredAt)
                return (
                  <li key={r._id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <span className="text-muted">
                      {metric} · {date}
                    </span>
                    <span className="num ml-auto font-semibold text-ink">{reading}</span>
                    <button
                      type="button"
                      aria-label={`Delete ${metric.toLowerCase()} entry ${reading}, ${date}`}
                      onClick={() =>
                        setDeletion({
                          title: 'Delete this measurement?',
                          detail: `${metric} · ${reading} · ${date}`,
                          remove: () => deleteMetric({ metricId: r._id }),
                        })
                      }
                      className="icon-btn -mr-2 size-12 shrink-0"
                    >
                      <Trash2 className="size-4 text-muted" />
                    </button>
                  </li>
                )
              })}
          </ul>
        </div>
      )}

      {deletion && <TrainingDelete selection={deletion} close={() => setDeletion(null)} />}
      <Sheet
        open={editKind !== null}
        onClose={() => {
          if (!saving) setEditKind(null)
        }}
        title={clearing ? `Clear ${targetName?.label.toLowerCase()} target?` : `${targetName?.label} target`}
      >
        <form
          className="space-y-4 pb-2"
          onSubmit={(event) => {
            event.preventDefault()
            void saveTarget()
          }}
        >
          {clearing ? (
            <p className="text-muted">
              This removes the goal of{' '}
              {currentTarget &&
                (editKind === 'weight'
                  ? fmtWeight(currentTarget.targetValue, unit)
                  : fmtNum(currentTarget.targetValue))}{' '}
              {targetName?.u}. Your measurements stay in your log.
            </p>
          ) : (
            <>
              <label className="block text-sm text-muted">
                Target ({targetName?.u})
                <input
                  inputMode="decimal"
                  value={targetVal}
                  onChange={(e) => setTargetVal(e.target.value)}
                  className="field num mt-1"
                />
              </label>
              <label className="block text-sm text-muted">
                Target date (optional)
                <input
                  type="date"
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                  className="field mt-1 [color-scheme:dark]"
                />
              </label>
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          {clearing ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={saving}
                onClick={() => {
                  setClearing(false)
                  setError('')
                }}
              >
                Cancel
              </button>
              <button type="submit" className="btn bg-danger/15 text-danger" disabled={saving}>
                {saving ? 'Clearing…' : 'Clear target'}
              </button>
            </div>
          ) : (
            <>
              <button type="submit" disabled={saving} className="btn btn-primary w-full">
                {saving ? 'Saving…' : 'Save target'}
              </button>
              {currentTarget && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setClearing(true)
                    setError('')
                  }}
                  className="btn w-full text-danger"
                >
                  Clear target
                </button>
              )}
            </>
          )}
        </form>
      </Sheet>
      <Sheet
        open={logKind !== null}
        onClose={() => {
          if (!saving) setLogKind(null)
        }}
        title={logKind === 'waist' ? 'Log waist' : 'Log body fat'}
      >
        <form
          className="space-y-4 pb-2"
          onSubmit={(event) => {
            event.preventDefault()
            void saveMeasurement()
          }}
        >
          <label className="block text-sm text-muted">
            {logKind === 'waist' ? 'Waist (cm)' : 'Body fat (%)'}
            <input
              inputMode="decimal"
              value={logVal}
              onChange={(e) => setLogVal(e.target.value)}
              placeholder={logKind === 'waist' ? '82.5' : '15.0'}
              className="field num mt-1"
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <button type="submit" disabled={saving} className="btn btn-primary w-full">
            {saving ? 'Saving…' : 'Save measurement'}
          </button>
        </form>
      </Sheet>
    </section>
  )
}

export function ProgressPhotosSection() {
  const [poseFilter, setPoseFilter] = useState<'' | Pose>('')
  const photos = useQuery(api.photos.list, poseFilter ? { pose: poseFilter, limit: 60 } : { limit: 60 })
  const upload = useAction(api.photos.add)
  const remove = useMutation(api.photos.remove)

  const [open, setOpen] = useState(false)
  const [pose, setPose] = useState<Pose>('front')
  const [date, setDate] = useState(() => dateKey(Date.now()))
  const [notes, setNotes] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    if (!file) {
      setError('Choose a photo first.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const bytes = await file.arrayBuffer()
      await upload({
        date,
        pose,
        contentType: file.type || 'image/jpeg',
        bytes,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      })
      toast('Photo uploaded')
      setOpen(false)
      setFile(null)
      setNotes('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="animate-fade space-y-4" data-testid="web-progress-photos">
      <div className="flex flex-wrap items-center gap-2">
        {(['', 'front', 'side', 'back'] as const).map((p) => (
          <button
            key={p || 'all'}
            type="button"
            onClick={() => setPoseFilter(p)}
            className={`press h-9 rounded-full px-3.5 text-xs font-semibold ${
              poseFilter === p ? 'bg-accent-dim text-accent' : 'bg-surface text-muted'
            }`}
          >
            {p === '' ? 'All' : p.charAt(0).toUpperCase() + p.slice(1)}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            setOpen(true)
            setError('')
          }}
          data-testid="web-photos-add"
          className="btn btn-primary ml-auto h-9 px-4 text-xs"
        >
          <Plus className="size-4" /> Upload photo
        </button>
      </div>

      {photos && photos.length === 0 ? (
        <Empty
          icon={Camera}
          title="No progress photos yet"
          body="Upload dated front, side or back photos. Stored privately with signed URLs."
          action={
            <button type="button" onClick={() => setOpen(true)} className="btn btn-primary">
              Upload photo
            </button>
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {(photos ?? []).map((p) => (
            <article key={p._id} className="overflow-hidden rounded-2xl bg-surface p-3.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2">
                  <span className="rounded-full bg-accent-dim px-2.5 py-0.5 text-xs font-semibold capitalize text-accent">
                    {p.pose}
                  </span>
                  <span className="num text-xs font-medium text-muted">{p.date}</span>
                </span>
                <button
                  type="button"
                  aria-label="Delete photo"
                  onClick={() => void remove({ photoId: p._id })}
                  className="icon-btn size-8"
                >
                  <Trash2 className="size-4 text-muted" />
                </button>
              </div>
              {p.url && (
                <img
                  src={p.url}
                  alt={`${p.pose} progress photo ${p.date}`}
                  className="h-64 w-full rounded-xl bg-raised object-cover"
                />
              )}
              {p.notes && <p className="mt-2 text-xs text-muted">{p.notes}</p>}
            </article>
          ))}
        </div>
      )}

      <Sheet open={open} onClose={() => setOpen(false)} title="Upload progress photo">
        <div className="space-y-4 pb-2">
          <div className="grid grid-cols-3 gap-2">
            {(['front', 'side', 'back'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPose(p)}
                className={`press h-10 rounded-xl text-sm font-medium capitalize ${
                  pose === p ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="h-11 w-full rounded-xl bg-raised px-3 text-sm text-ink outline-none"
          />
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full text-sm text-muted"
          />
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notes (optional)"
            className="h-11 w-full rounded-xl bg-raised px-3 text-sm text-ink outline-none"
          />
          {error && <p className="text-sm text-danger">{error}</p>}
          <button
            type="button"
            disabled={busy || !file}
            onClick={() => void submit()}
            className="btn btn-primary w-full"
          >
            {busy ? 'Uploading…' : 'Upload photo'}
          </button>
        </div>
      </Sheet>
    </div>
  )
}
