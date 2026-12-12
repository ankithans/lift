import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { ChevronLeft, ChevronRight, Coffee, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Empty } from '#/components/Empty'
import { PageHeader } from '#/components/PageHeader'
import { TrainingDelete, type TrainingDeletion } from '#/components/TrainingDelete'
import { BlockSkeleton } from '#/components/Skeletons'
import { Sheet } from '#/components/Sheet'
import { shiftDate } from '#/components/plan/parts'
import { fmtDate } from '#/lib/format'
import { dateKey, fromDateKey } from '#/lib/time'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'

type Kind = 'meal' | 'supplement' | 'caffeine' | 'alcohol'
type Slot = 'breakfast' | 'lunch' | 'dinner' | 'snack'

export const Route = createFileRoute('/_app/nutrition')({
  head: () => ({ meta: [{ title: 'Nutrition · Lift' }] }),
  component: NutritionPage,
})

function MacroBar({
  label,
  value,
  target,
  unit = 'g',
}: {
  label: string
  value: number
  target: number | null
  unit?: string
}) {
  const frac = target && target > 0 ? Math.min(1, value / target) : 0
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className="num text-xs font-semibold text-ink">
        {value}
        {target ? `/${target}` : ''}
        {unit}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-raised">
        <div className="h-full rounded-full bg-accent" style={{ width: `${frac * 100}%` }} />
      </div>
    </div>
  )
}

class EntryError extends Error {}

function amount(raw: string, name: string, max: number, whole = false, target = false) {
  const text = raw.trim().replace(',', '.')
  if (!text) return undefined
  const n = Number(text)
  const min = target ? (whole ? 1 : 0.1) : 0
  if (
    !/^(?:\d+|\d*\.\d+)$/.test(text) ||
    !Number.isFinite(n) ||
    n < min ||
    n > max ||
    (whole && !Number.isInteger(n))
  ) {
    throw new EntryError(`${name} must be ${whole ? 'a whole number ' : ''}between ${min} and ${max}.`)
  }
  return n
}

function AmountField({
  label,
  value,
  change,
  tid,
  whole = false,
}: {
  label: string
  value: string
  change: (v: string) => void
  tid?: string
  whole?: boolean
}) {
  return (
    <label className="block min-w-0 text-sm text-muted">
      {label}
      <input
        value={value}
        inputMode={whole ? 'numeric' : 'decimal'}
        onChange={(e) => change(e.target.value)}
        data-testid={tid}
        className="field num mt-1"
      />
    </label>
  )
}

function dayName(date: string, today: string) {
  if (date === today) return 'Today'
  if (date === shiftDate(today, -1)) return 'Yesterday'
  return fmtDate(fromDateKey(date), { day: 'numeric', month: 'short', year: 'numeric' })
}

function NutritionPage() {
  const now = useNow(60_000)
  const today = dateKey(now)
  const [pickedDate, setPickedDate] = useState<string | null>(null)
  const date = pickedDate ?? today
  const setDate = (d: string) => setPickedDate(d === today ? null : d)
  const day = useQuery(api.nutrition.day, { date })
  const logEntry = useMutation(api.nutrition.log)
  const removeEntry = useMutation(api.nutrition.remove)
  const setTargets = useMutation(api.nutrition.setTargets)

  const [deletion, setDeletion] = useState<TrainingDeletion | null>(null)
  const [saving, setSaving] = useState(false)
  const [logDate, setLogDate] = useState(today)
  const [logKind, setLogKind] = useState<Kind | null>(null)
  const [name, setName] = useState('')
  const [slot, setSlot] = useState<Slot>('lunch')
  const [cal, setCal] = useState('')
  const [prot, setProt] = useState('')
  const [carb, setCarb] = useState('')
  const [fat, setFat] = useState('')
  const [dose, setDose] = useState('')
  const [caff, setCaff] = useState('')
  const [alc, setAlc] = useState('')

  const [targetsOpen, setTargetsOpen] = useState(false)
  const [tCal, setTCal] = useState('')
  const [tProt, setTProt] = useState('')
  const [tCarb, setTCarb] = useState('')
  const [tFat, setTFat] = useState('')
  const [tCaff, setTCaff] = useState('')
  const [error, setError] = useState('')

  function openLog(kind: Kind) {
    setLogDate(date)
    setLogKind(kind)
    setName('')
    setSlot('lunch')
    setCal('')
    setProt('')
    setCarb('')
    setFat('')
    setDose('')
    setCaff('')
    setAlc('')
    setError('')
  }

  function openTargets() {
    const t = day?.targets
    setTCal(t?.calories ? String(t.calories) : '')
    setTProt(t?.proteinG ? String(t.proteinG) : '')
    setTCarb(t?.carbsG ? String(t.carbsG) : '')
    setTFat(t?.fatG ? String(t.fatG) : '')
    setTCaff(t?.caffeineMaxMg ? String(t.caffeineMaxMg) : '')
    setError('')
    setTargetsOpen(true)
  }

  async function saveLog() {
    if (saving || !logKind || !name.trim()) return
    if (!logDate || logDate > today || dateKey(fromDateKey(logDate)) !== logDate) {
      setError('Choose today or an earlier date.')
      return
    }
    setSaving(true)
    setError('')
    try {
      if (logKind === 'caffeine' && !caff.trim()) throw new EntryError('Enter the caffeine amount in mg.')
      if (logKind === 'alcohol' && !alc.trim()) throw new EntryError('Enter the number of standard drinks.')
      await logEntry({
        date: logDate,
        kind: logKind,
        name: name.trim(),
        ...(logKind === 'meal' ? { mealSlot: slot } : {}),
        calories: amount(cal, 'Calories', 10000, true),
        proteinG: amount(prot, 'Protein in grams', 500),
        carbsG: amount(carb, 'Carbs in grams', 1000),
        fatG: amount(fat, 'Fat in grams', 500),
        ...(dose.trim() ? { dose: dose.trim() } : {}),
        caffeineMg: amount(caff, 'Caffeine in mg', 2000, true),
        alcoholDrinks: amount(alc, 'Standard drinks', 40),
      })
      setDate(logDate)
      toast(`Logged · ${dayName(logDate, today)}`)
      setLogKind(null)
    } catch (e) {
      setError(e instanceof EntryError ? e.message : 'Couldn’t log this entry. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  async function saveTargets() {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      await setTargets({
        calories: amount(tCal, 'Daily calories', 15000, true, true) ?? null,
        proteinG: amount(tProt, 'Protein in grams', 1000, false, true) ?? null,
        carbsG: amount(tCarb, 'Carbs in grams', 2000, false, true) ?? null,
        fatG: amount(tFat, 'Fat in grams', 1000, false, true) ?? null,
        caffeineMaxMg: amount(tCaff, 'Caffeine cap in mg', 2000, true, true) ?? null,
      })
      toast('Targets saved')
      setTargetsOpen(false)
    } catch (e) {
      setError(e instanceof EntryError ? e.message : 'Couldn’t save targets. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const tot = day?.totals
  const t = day?.targets

  return (
    <main className="page" data-testid="web-nutrition">
      <PageHeader
        back
        title="Nutrition"
        action={
          <button
            type="button"
            onClick={openTargets}
            aria-label="Daily targets"
            disabled={!day}
            className="icon-btn size-12"
          >
            <SlidersHorizontal className="size-5" />
          </button>
        }
      />

      <div className="mb-5 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setDate(shiftDate(date, -1))}
          aria-label="Previous day"
          className="icon-btn size-12"
        >
          <ChevronLeft className="size-5" />
        </button>
        <div className="text-center">
          <div aria-live="polite" className="num font-semibold text-ink">
            {dayName(date, today)}
          </div>
          {(date === today || date === shiftDate(today, -1)) && (
            <div className="text-xs text-muted">{fmtDate(fromDateKey(date))}</div>
          )}
        </div>
        <button
          type="button"
          disabled={date >= today}
          onClick={() => setDate(shiftDate(date, 1))}
          aria-label="Next day"
          className="icon-btn size-12 disabled:opacity-30"
        >
          <ChevronRight className="size-5" />
        </button>
      </div>

      {date < shiftDate(today, -1) && (
        <button className="btn btn-secondary mb-4 w-full" onClick={() => setDate(today)}>
          Back to today
        </button>
      )}
      {!tot && <BlockSkeleton h={180} />}
      {tot && (
        <section className="space-y-4 rounded-2xl bg-surface p-5">
          <div className="flex items-baseline justify-between">
            <div>
              <div className="text-xs text-muted">Calories</div>
              <div className="num text-3xl font-bold text-ink">
                {tot.calories}{' '}
                <span className="text-sm font-normal text-muted">{t?.calories ? `/ ${t.calories} kcal` : 'kcal'}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={openTargets}
              data-testid="web-nutrition-targets-btn"
              className="press min-h-12 rounded-full bg-raised px-3.5 text-sm font-semibold text-ink"
            >
              {t ? 'Targets' : 'Set targets'}
            </button>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <MacroBar label="Protein" value={tot.proteinG} target={t?.proteinG ?? null} />
            <MacroBar label="Carbs" value={tot.carbsG} target={t?.carbsG ?? null} />
            <MacroBar label="Fat" value={tot.fatG} target={t?.fatG ?? null} />
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="num rounded-full bg-raised px-3 py-1 text-muted">
              Caffeine {tot.caffeineMg} mg{t?.caffeineMaxMg ? ` / ${t.caffeineMaxMg}` : ''}
            </span>
            {tot.alcoholDrinks > 0 && (
              <span className="num rounded-full bg-raised px-3 py-1 text-warning">
                Alcohol {tot.alcoholDrinks} {tot.alcoholDrinks === 1 ? 'drink' : 'drinks'}
              </span>
            )}
          </div>
        </section>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(
          [
            ['meal', '+ Meal'],
            ['supplement', '+ Supplement'],
            ['caffeine', '+ Caffeine'],
            ['alcohol', '+ Alcohol'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => openLog(k)}
            data-testid={`web-nutrition-add-${k}`}
            className={`press min-h-12 rounded-xl text-sm font-semibold ${
              k === 'meal' ? 'bg-accent text-accent-ink' : 'bg-surface text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <section className="mt-6">
        {day && day.entries.length === 0 ? (
          <Empty
            icon={Coffee}
            title="Nothing logged yet"
            body="Log meals, macros, supplements, caffeine or alcohol for this day."
          />
        ) : (
          <ul className="divide-y divide-line rounded-2xl bg-surface px-4">
            {(day?.entries ?? []).map((e) => (
              <li key={e._id} className="flex items-center gap-3 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{e.name}</div>
                  <div className="num text-xs text-muted [overflow-wrap:anywhere]">
                    {[
                      e.mealSlot ?? e.kind,
                      e.proteinG !== undefined ? `${e.proteinG} g protein` : null,
                      e.carbsG !== undefined ? `${e.carbsG} g carbs` : null,
                      e.fatG !== undefined ? `${e.fatG} g fat` : null,
                      e.dose ?? null,
                      e.caffeineMg !== undefined ? `${e.caffeineMg} mg` : null,
                      e.alcoholDrinks !== undefined
                        ? `${e.alcoholDrinks} ${e.alcoholDrinks === 1 ? 'drink' : 'drinks'}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                {e.calories !== undefined && (
                  <span className="num text-sm font-semibold text-ink">{e.calories} kcal</span>
                )}
                <button
                  type="button"
                  aria-label={`Delete ${e.name}`}
                  onClick={() =>
                    setDeletion({
                      title: `Delete this ${e.kind === 'meal' ? 'meal' : 'entry'}?`,
                      detail: `${e.name} · ${dayName(date, today)}${e.mealSlot ? ' · ' + e.mealSlot : ''}`,
                      remove: () => removeEntry({ entryId: e._id }),
                    })
                  }
                  className="icon-btn -mr-2 size-12 shrink-0"
                >
                  <Trash2 className="size-4 text-muted" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {deletion && <TrainingDelete selection={deletion} close={() => setDeletion(null)} />}
      <Sheet
        aboveKeyboard
        open={logKind !== null}
        onClose={() => {
          if (!saving) setLogKind(null)
        }}
        title={
          logKind === 'meal'
            ? 'Log meal'
            : logKind === 'supplement'
              ? 'Log supplement'
              : logKind === 'caffeine'
                ? 'Log caffeine'
                : 'Log alcohol'
        }
      >
        <form
          className="space-y-3 pb-2"
          onSubmit={(event) => {
            event.preventDefault()
            void saveLog()
          }}
        >
          <label className="block text-sm text-muted">
            Name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={160}
              data-testid="web-nutrition-name"
              className="field mt-1"
            />
          </label>
          <label className="flex min-h-12 items-center justify-between gap-2 rounded-xl bg-raised px-3 text-sm text-muted">
            {logDate ? dayName(logDate, today) : 'Date'}
            <input
              type="date"
              aria-label="Entry date"
              max={today}
              value={logDate}
              onChange={(e) => setLogDate(e.target.value)}
              className="num min-h-12 min-w-0 bg-transparent text-base text-ink [color-scheme:dark]"
            />
          </label>
          {logKind === 'meal' && (
            <>
              <div className="grid grid-cols-4 gap-1.5">
                {(['breakfast', 'lunch', 'dinner', 'snack'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSlot(s)}
                    aria-pressed={slot === s}
                    className={`press min-h-12 rounded-xl text-xs font-semibold capitalize ${slot === s ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'}`}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <p className="text-sm text-muted">Add any nutrition details you know.</p>
              <div className="grid grid-cols-2 gap-3">
                <AmountField label="Calories (kcal)" value={cal} change={setCal} whole tid="web-nutrition-cal" />
                <AmountField label="Protein (g)" value={prot} change={setProt} tid="web-nutrition-prot" />
                <AmountField label="Carbs (g)" value={carb} change={setCarb} />
                <AmountField label="Fat (g)" value={fat} change={setFat} />
              </div>
            </>
          )}
          {logKind === 'supplement' && (
            <label className="block text-sm text-muted">
              Dose (optional)
              <input value={dose} onChange={(e) => setDose(e.target.value)} maxLength={80} className="field mt-1" />
            </label>
          )}
          {logKind === 'caffeine' && <AmountField label="Caffeine (mg)" value={caff} change={setCaff} whole />}
          {logKind === 'alcohol' && (
            <div className="grid grid-cols-2 gap-3">
              <AmountField label="Standard drinks" value={alc} change={setAlc} />
              <AmountField label="Calories (kcal)" value={cal} change={setCal} whole />
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={saving || !name.trim()}
            data-testid="web-nutrition-save"
            className="btn btn-primary w-full"
          >
            {saving ? 'Saving…' : logKind === 'meal' ? 'Save meal' : 'Save entry'}
          </button>
        </form>
      </Sheet>

      <Sheet
        open={targetsOpen}
        aboveKeyboard
        onClose={() => {
          if (!saving) setTargetsOpen(false)
        }}
        title="Daily targets"
      >
        <form
          className="space-y-3 pb-2"
          onSubmit={(event) => {
            event.preventDefault()
            void saveTargets()
          }}
        >
          <p className="text-sm text-muted">Targets apply to every day. Clear a field to remove that target.</p>
          <div className="grid grid-cols-2 gap-3">
            <AmountField label="Calories (kcal)" value={tCal} change={setTCal} whole />
            <AmountField label="Protein (g)" value={tProt} change={setTProt} />
            <AmountField label="Carbs (g)" value={tCarb} change={setTCarb} />
            <AmountField label="Fat (g)" value={tFat} change={setTFat} />
          </div>
          <AmountField label="Caffeine cap (mg)" value={tCaff} change={setTCaff} whole />
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <button type="submit" disabled={saving} className="btn btn-primary w-full">
            {saving ? 'Saving…' : 'Save targets'}
          </button>
        </form>
      </Sheet>
    </main>
  )
}
