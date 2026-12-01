import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { Lock, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Empty } from '#/components/Empty'
import { PageHeader } from '#/components/PageHeader'
import { Sheet } from '#/components/Sheet'
import { dateKey } from '#/lib/time'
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
  const [kind, setKind] = useState<Kind>('lab')
  const [date, setDate] = useState(() => dateKey(Date.now()))
  const [title, setTitle] = useState('')
  const [provider, setProvider] = useState('')
  const [notes, setNotes] = useState('')
  const [bodyPart, setBodyPart] = useState('')
  const [severity, setSeverity] = useState<Severity>('mild')
  const [status, setStatus] = useState<Status>('active')
  const [marker, setMarker] = useState('')
  const [val, setVal] = useState('')
  const [unit, setUnit] = useState('')
  const [refRange, setRefRange] = useState('')
  const [flag, setFlag] = useState<Flag>('normal')
  const [error, setError] = useState('')

  async function save() {
    if (!title.trim()) return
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
        ...(kind === 'injury' ? { severity, injuryStatus: status } : {}),
        ...(kind === 'lab' && marker.trim() && val.trim()
          ? {
              labValues: [
                {
                  marker: marker.trim(),
                  value: Number.isFinite(parsedVal) ? parsedVal : val.trim(),
                  unit: unit.trim(),
                  ...(refRange.trim() ? { refRange: refRange.trim() } : {}),
                  flag,
                },
              ],
            }
          : {}),
      })
      toast('Health record saved')
      setOpen(false)
      setTitle('')
      setProvider('')
      setNotes('')
      setBodyPart('')
      setMarker('')
      setVal('')
      setUnit('')
      setRefRange('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save record.')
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
            onClick={() => {
              setOpen(true)
              setError('')
            }}
            data-testid="web-medical-add"
            className="btn btn-primary h-9 px-4 text-xs"
          >
            <Plus className="size-4" /> Add
          </button>
        }
      />

      <div className="mb-4 flex items-center gap-2.5 rounded-2xl bg-surface px-4 py-3 text-xs text-muted">
        <Lock className="size-4 shrink-0 text-accent" />
        <span>Private and sealed at rest. Agent reads are logged in What your AI did.</span>
      </div>

      <div className="mb-5 flex gap-2">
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
            onClick={() => setFilter(k)}
            className={`press h-9 rounded-full px-3.5 text-xs font-semibold ${
              filter === k ? 'bg-accent-dim text-accent' : 'bg-surface text-muted'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {records && records.length === 0 ? (
        <Empty
          icon={Lock}
          title="No health records yet"
          body="Keep bloodwork, lab results, injuries and medical notes privately sealed at rest."
          action={
            <button type="button" onClick={() => setOpen(true)} className="btn btn-primary">
              Add health record
            </button>
          }
        />
      ) : (
        <div className="space-y-3">
          {(records ?? []).map((r) => (
            <article key={r._id} className="space-y-2 rounded-2xl bg-surface p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-accent-dim px-2.5 py-0.5 text-xs font-semibold capitalize text-accent">
                    {r.kind === 'lab' ? 'Bloodwork' : r.kind}
                  </span>
                  <span className="num text-xs text-muted">{r.date}</span>
                </div>
                <button
                  type="button"
                  aria-label={`Delete ${r.title}`}
                  onClick={() => void removeRecord({ recordId: r._id })}
                  className="icon-btn size-8"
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
                  <button
                    type="button"
                    onClick={() => {
                      const next: Status =
                        r.injuryStatus === 'active'
                          ? 'recovering'
                          : r.injuryStatus === 'recovering'
                            ? 'resolved'
                            : 'active'
                      void updateRecord({ recordId: r._id, injuryStatus: next })
                    }}
                    className="press rounded-full bg-raised px-2.5 py-1 font-semibold capitalize text-ink"
                  >
                    Status: {r.injuryStatus ?? 'active'}
                  </button>
                </div>
              )}
              {r.labValues.length > 0 && (
                <ul className="space-y-1.5 pt-1">
                  {r.labValues.map((lv, idx) => (
                    <li
                      key={`${r._id}-${idx}`}
                      className="flex items-center justify-between rounded-xl bg-raised px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-ink">{lv.marker}</span>
                      <span
                        className={`num font-semibold ${lv.flag === 'high' || lv.flag === 'low' ? 'text-danger' : 'text-ink'}`}
                      >
                        {lv.value} {lv.unit}
                        {lv.refRange ? ` (${lv.refRange})` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {r.notes && <p className="text-xs leading-relaxed text-muted">{r.notes}</p>}
            </article>
          ))}
        </div>
      )}

      <Sheet open={open} onClose={() => setOpen(false)} title="Add health record">
        <div className="space-y-3 pb-2">
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['lab', 'Bloodwork'],
                ['injury', 'Injury'],
                ['note', 'Note'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={`press h-10 rounded-xl text-xs font-semibold ${
                  kind === k ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title"
            data-testid="web-medical-title"
            className="h-11 w-full rounded-xl bg-raised px-3 text-sm text-ink outline-none"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-11 rounded-xl bg-raised px-3 text-sm text-ink outline-none"
            />
            <input
              type="text"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              placeholder="Lab / Doctor"
              className="h-11 rounded-xl bg-raised px-3 text-sm text-ink outline-none"
            />
          </div>
          {kind === 'lab' && (
            <div className="space-y-2 rounded-xl bg-raised p-3">
              <input
                type="text"
                value={marker}
                onChange={(e) => setMarker(e.target.value)}
                placeholder="Marker (e.g. Vitamin D)"
                className="h-10 w-full rounded-lg bg-surface px-3 text-sm text-ink outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={val}
                  onChange={(e) => setVal(e.target.value)}
                  placeholder="Value (e.g. 38.5)"
                  className="h-10 rounded-lg bg-surface px-3 text-sm text-ink outline-none"
                />
                <input
                  type="text"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="Unit (ng/mL)"
                  className="h-10 rounded-lg bg-surface px-3 text-sm text-ink outline-none"
                />
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={refRange}
                  onChange={(e) => setRefRange(e.target.value)}
                  placeholder="Ref range"
                  className="h-10 flex-1 rounded-lg bg-surface px-3 text-sm text-ink outline-none"
                />
                {(['low', 'normal', 'high'] as const).map((fl) => (
                  <button
                    key={fl}
                    type="button"
                    onClick={() => setFlag(fl)}
                    className={`press h-10 rounded-lg px-2.5 text-xs font-semibold capitalize ${
                      flag === fl ? 'bg-accent-dim text-accent' : 'bg-surface text-muted'
                    }`}
                  >
                    {fl}
                  </button>
                ))}
              </div>
            </div>
          )}
          {kind === 'injury' && (
            <div className="space-y-2">
              <input
                type="text"
                value={bodyPart}
                onChange={(e) => setBodyPart(e.target.value)}
                placeholder="Body part"
                className="h-11 w-full rounded-xl bg-raised px-3 text-sm text-ink outline-none"
              />
              <div className="grid grid-cols-3 gap-2">
                {(['mild', 'moderate', 'severe'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSeverity(s)}
                    className={`press h-9 rounded-lg text-xs font-semibold capitalize ${
                      severity === s ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['active', 'recovering', 'resolved'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStatus(s)}
                    className={`press h-9 rounded-lg text-xs font-semibold capitalize ${
                      status === s ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          <textarea
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notes (sealed at rest)"
            className="w-full rounded-xl bg-raised p-3 text-sm text-ink outline-none"
          />
          {error && <p className="text-sm text-danger">{error}</p>}
          <button
            type="button"
            disabled={!title.trim()}
            onClick={() => void save()}
            data-testid="web-medical-save"
            className="btn btn-primary w-full"
          >
            Save record
          </button>
        </div>
      </Sheet>
    </main>
  )
}
