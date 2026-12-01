import { useAction, useMutation, useQuery } from 'convex/react'
import { Camera, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Empty } from '#/components/Empty'
import { Sheet } from '#/components/Sheet'
import { fmtNum, fmtWeight, fromDisplayWeight, toDisplayWeight } from '#/lib/format'
import { useUnit } from '#/lib/me'
import { dateKey } from '#/lib/time'
import { toast } from '#/lib/toast'

type TargetKind = 'weight' | 'waist' | 'bodyFat'
type Pose = 'front' | 'side' | 'back'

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

  const byKind = new Map((targets ?? []).map((t) => [t.kind, t]))
  const defs: { kind: TargetKind; label: string; u: string }[] = [
    { kind: 'weight', label: 'Weight', u: unit },
    { kind: 'waist', label: 'Waist', u: 'cm' },
    { kind: 'bodyFat', label: 'Body fat', u: '%' },
  ]

  function openEdit(kind: TargetKind) {
    const existing = byKind.get(kind)
    setEditKind(kind)
    setTargetVal(
      existing ? (kind === 'weight' ? fmtWeight(existing.targetValue, unit) : String(existing.targetValue)) : '',
    )
    setTargetDate(existing?.targetDate ?? '')
    setError('')
  }

  async function saveTarget() {
    if (!editKind) return
    const n = Number(targetVal.trim())
    if (!Number.isFinite(n) || n <= 0) {
      setError('Enter a positive target value.')
      return
    }
    try {
      await setTarget({
        kind: editKind,
        targetValue: editKind === 'weight' ? fromDisplayWeight(n, unit) : n,
        targetDate: targetDate.trim() === '' ? null : targetDate.trim(),
      })
      toast('Target saved')
      setEditKind(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save target.')
    }
  }

  async function saveMeasurement() {
    if (!logKind) return
    const n = Number(logVal.trim())
    if (!Number.isFinite(n) || n <= 0) {
      setError('Enter a valid measurement.')
      return
    }
    try {
      await logMetric({ kind: logKind, value: n })
      toast('Measurement logged')
      setLogKind(null)
      setLogVal('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not log measurement.')
    }
  }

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
                  className="press h-9 rounded-full bg-raised px-3 text-xs font-semibold text-ink"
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
            className="press flex h-10 items-center justify-center gap-1.5 rounded-xl bg-raised text-sm font-medium text-ink"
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
            className="press flex h-10 items-center justify-center gap-1.5 rounded-xl bg-raised text-sm font-medium text-ink"
          >
            <Plus className="size-4" /> Log body fat
          </button>
        </div>
      </div>

      {((waistRows && waistRows.length > 0) || (bfRows && bfRows.length > 0)) && (
        <div className="rounded-2xl bg-surface p-5">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted">Waist & body fat</h4>
          <ul className="mt-2 divide-y divide-line">
            {(waistRows ?? []).slice(0, 5).map((r) => (
              <li key={r._id} className="flex items-center justify-between py-2.5 text-sm">
                <span className="text-muted">Waist · {dateKey(r.measuredAt)}</span>
                <span className="flex items-center gap-2">
                  <span className="num font-semibold text-ink">{fmtNum(r.value)} cm</span>
                  <button
                    type="button"
                    aria-label="Delete waist entry"
                    onClick={() => void deleteMetric({ metricId: r._id })}
                    className="icon-btn size-8"
                  >
                    <Trash2 className="size-4 text-muted" />
                  </button>
                </span>
              </li>
            ))}
            {(bfRows ?? []).slice(0, 5).map((r) => (
              <li key={r._id} className="flex items-center justify-between py-2.5 text-sm">
                <span className="text-muted">Body fat · {dateKey(r.measuredAt)}</span>
                <span className="flex items-center gap-2">
                  <span className="num font-semibold text-ink">{fmtNum(r.value)} %</span>
                  <button
                    type="button"
                    aria-label="Delete body fat entry"
                    onClick={() => void deleteMetric({ metricId: r._id })}
                    className="icon-btn size-8"
                  >
                    <Trash2 className="size-4 text-muted" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Sheet
        open={editKind !== null}
        onClose={() => setEditKind(null)}
        title={editKind === 'weight' ? 'Weight target' : editKind === 'waist' ? 'Waist target' : 'Body fat target'}
      >
        <div className="space-y-4 pb-2">
          <input
            type="number"
            inputMode="decimal"
            step="0.1"
            value={targetVal}
            onChange={(e) => setTargetVal(e.target.value)}
            placeholder={
              editKind === 'weight' ? `Target (${unit})` : editKind === 'waist' ? 'Target (cm)' : 'Target (%)'
            }
            className="h-12 w-full rounded-xl bg-raised px-4 text-lg font-semibold text-ink outline-none"
          />
          <input
            type="date"
            value={targetDate}
            onChange={(e) => setTargetDate(e.target.value)}
            className="h-11 w-full rounded-xl bg-raised px-4 text-sm text-ink outline-none"
          />
          {error && <p className="text-sm text-danger">{error}</p>}
          <button type="button" onClick={() => void saveTarget()} className="btn btn-primary w-full">
            Save target
          </button>
          {editKind && byKind.has(editKind) && (
            <button
              type="button"
              onClick={() => {
                void clearTarget({ kind: editKind })
                setEditKind(null)
              }}
              className="btn w-full text-danger"
            >
              Clear target
            </button>
          )}
        </div>
      </Sheet>

      <Sheet
        open={logKind !== null}
        onClose={() => setLogKind(null)}
        title={logKind === 'waist' ? 'Log waist (cm)' : 'Log body fat (%)'}
      >
        <div className="space-y-4 pb-2">
          <input
            type="number"
            inputMode="decimal"
            step="0.1"
            value={logVal}
            onChange={(e) => setLogVal(e.target.value)}
            placeholder={logKind === 'waist' ? '82.5' : '15.0'}
            className="h-12 w-full rounded-xl bg-raised px-4 text-lg font-semibold text-ink outline-none"
          />
          {error && <p className="text-sm text-danger">{error}</p>}
          <button type="button" onClick={() => void saveMeasurement()} className="btn btn-primary w-full">
            Save measurement
          </button>
        </div>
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
