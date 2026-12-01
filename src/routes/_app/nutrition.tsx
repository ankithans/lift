import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { ChevronLeft, ChevronRight, Coffee, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Empty } from '#/components/Empty'
import { PageHeader } from '#/components/PageHeader'
import { Sheet } from '#/components/Sheet'
import { shiftDate } from '#/components/plan/parts'
import { dateKey } from '#/lib/time'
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

function NutritionPage() {
  const now = useNow(60_000)
  const today = dateKey(now)
  const [pickedDate, setPickedDate] = useState<string | null>(null)
  const date = pickedDate ?? today
  const setDate = (d: string) => setPickedDate(d)
  const day = useQuery(api.nutrition.day, { date })
  const logEntry = useMutation(api.nutrition.log)
  const removeEntry = useMutation(api.nutrition.remove)
  const setTargets = useMutation(api.nutrition.setTargets)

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
    setLogKind(kind)
    setName('')
    setSlot('lunch')
    setCal('')
    setProt('')
    setCarb('')
    setFat('')
    setDose('')
    setCaff(kind === 'caffeine' ? '100' : '')
    setAlc(kind === 'alcohol' ? '1' : '')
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

  const optNum = (raw: string) => (raw.trim() === '' ? undefined : Number(raw.trim()))
  const optTarget = (raw: string) => (raw.trim() === '' ? null : Number(raw.trim()))

  async function saveLog() {
    if (!logKind || !name.trim()) return
    try {
      await logEntry({
        date,
        kind: logKind,
        name: name.trim(),
        ...(logKind === 'meal' ? { mealSlot: slot } : {}),
        ...(optNum(cal) !== undefined ? { calories: optNum(cal) } : {}),
        ...(optNum(prot) !== undefined ? { proteinG: optNum(prot) } : {}),
        ...(optNum(carb) !== undefined ? { carbsG: optNum(carb) } : {}),
        ...(optNum(fat) !== undefined ? { fatG: optNum(fat) } : {}),
        ...(dose.trim() ? { dose: dose.trim() } : {}),
        ...(optNum(caff) !== undefined ? { caffeineMg: optNum(caff) } : {}),
        ...(optNum(alc) !== undefined ? { alcoholDrinks: optNum(alc) } : {}),
      })
      toast('Logged')
      setLogKind(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not log entry.')
    }
  }

  async function saveTargets() {
    try {
      await setTargets({
        calories: optTarget(tCal),
        proteinG: optTarget(tProt),
        carbsG: optTarget(tCarb),
        fatG: optTarget(tFat),
        caffeineMaxMg: optTarget(tCaff),
      })
      toast('Targets saved')
      setTargetsOpen(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save targets.')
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
          <button type="button" onClick={openTargets} aria-label="Daily targets" className="icon-btn">
            <SlidersHorizontal className="size-5" />
          </button>
        }
      />

      <div className="mb-5 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setDate(shiftDate(date, -1))}
          aria-label="Previous day"
          className="icon-btn"
        >
          <ChevronLeft className="size-5" />
        </button>
        <span className="num text-sm font-semibold text-ink">{date === today ? 'Today' : date}</span>
        <button
          type="button"
          disabled={date >= today}
          onClick={() => setDate(shiftDate(date, 1))}
          aria-label="Next day"
          className="icon-btn disabled:opacity-30"
        >
          <ChevronRight className="size-5" />
        </button>
      </div>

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
              className="press h-9 rounded-full bg-raised px-3.5 text-xs font-semibold text-ink"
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
                Alcohol {tot.alcoholDrinks} drinks
              </span>
            )}
          </div>
        </section>
      )}

      <div className="mt-4 grid grid-cols-4 gap-2">
        {(
          [
            ['meal', '+ Meal'],
            ['supplement', '+ Supp'],
            ['caffeine', '+ Caff'],
            ['alcohol', '+ Alc'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => openLog(k)}
            data-testid={`web-nutrition-add-${k}`}
            className={`press h-10 rounded-xl text-xs font-semibold ${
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
                  <div className="truncate text-sm font-semibold text-ink">{e.name}</div>
                  <div className="num text-xs text-muted">
                    {[
                      e.mealSlot ?? e.kind,
                      e.proteinG !== undefined ? `${e.proteinG}g P` : null,
                      e.carbsG !== undefined ? `${e.carbsG}g C` : null,
                      e.fatG !== undefined ? `${e.fatG}g F` : null,
                      e.dose ?? null,
                      e.caffeineMg !== undefined ? `${e.caffeineMg} mg` : null,
                      e.alcoholDrinks !== undefined ? `${e.alcoholDrinks} drinks` : null,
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
                  onClick={() => void removeEntry({ entryId: e._id })}
                  className="icon-btn size-8"
                >
                  <Trash2 className="size-4 text-muted" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Sheet
        open={logKind !== null}
        onClose={() => setLogKind(null)}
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
        <div className="space-y-3 pb-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name"
            data-testid="web-nutrition-name"
            className="h-11 w-full rounded-xl bg-raised px-3 text-sm text-ink outline-none"
          />
          {logKind === 'meal' && (
            <>
              <div className="grid grid-cols-4 gap-1.5">
                {(['breakfast', 'lunch', 'dinner', 'snack'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSlot(s)}
                    className={`press h-9 rounded-lg text-xs font-semibold capitalize ${
                      slot === s ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  placeholder="Calories"
                  value={cal}
                  onChange={(e) => setCal(e.target.value)}
                  data-testid="web-nutrition-cal"
                  className="h-11 rounded-xl bg-raised px-3 text-sm text-ink outline-none"
                />
                <input
                  type="number"
                  placeholder="Protein (g)"
                  value={prot}
                  onChange={(e) => setProt(e.target.value)}
                  data-testid="web-nutrition-prot"
                  className="h-11 rounded-xl bg-raised px-3 text-sm text-ink outline-none"
                />
                <input
                  type="number"
                  placeholder="Carbs (g)"
                  value={carb}
                  onChange={(e) => setCarb(e.target.value)}
                  className="h-11 rounded-xl bg-raised px-3 text-sm text-ink outline-none"
                />
                <input
                  type="number"
                  placeholder="Fat (g)"
                  value={fat}
                  onChange={(e) => setFat(e.target.value)}
                  className="h-11 rounded-xl bg-raised px-3 text-sm text-ink outline-none"
                />
              </div>
            </>
          )}
          {logKind === 'supplement' && (
            <input
              type="text"
              placeholder="Dose (e.g. 5 g)"
              value={dose}
              onChange={(e) => setDose(e.target.value)}
              className="h-11 w-full rounded-xl bg-raised px-3 text-sm text-ink outline-none"
            />
          )}
          {logKind === 'caffeine' && (
            <input
              type="number"
              placeholder="Caffeine (mg)"
              value={caff}
              onChange={(e) => setCaff(e.target.value)}
              className="h-11 w-full rounded-xl bg-raised px-3 text-sm text-ink outline-none"
            />
          )}
          {logKind === 'alcohol' && (
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step="0.5"
                placeholder="Standard drinks"
                value={alc}
                onChange={(e) => setAlc(e.target.value)}
                className="h-11 rounded-xl bg-raised px-3 text-sm text-ink outline-none"
              />
              <input
                type="number"
                placeholder="Calories"
                value={cal}
                onChange={(e) => setCal(e.target.value)}
                className="h-11 rounded-xl bg-raised px-3 text-sm text-ink outline-none"
              />
            </div>
          )}
          {error && <p className="text-sm text-danger">{error}</p>}
          <button
            type="button"
            disabled={!name.trim()}
            onClick={() => void saveLog()}
            data-testid="web-nutrition-save"
            className="btn btn-primary w-full"
          >
            Save
          </button>
        </div>
      </Sheet>

      <Sheet open={targetsOpen} onClose={() => setTargetsOpen(false)} title="Daily targets">
        <div className="space-y-3 pb-2">
          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              placeholder="Calories (kcal)"
              value={tCal}
              onChange={(e) => setTCal(e.target.value)}
              className="h-11 rounded-xl bg-raised px-3 text-sm text-ink outline-none"
            />
            <input
              type="number"
              placeholder="Protein (g)"
              value={tProt}
              onChange={(e) => setTProt(e.target.value)}
              className="h-11 rounded-xl bg-raised px-3 text-sm text-ink outline-none"
            />
            <input
              type="number"
              placeholder="Carbs (g)"
              value={tCarb}
              onChange={(e) => setTCarb(e.target.value)}
              className="h-11 rounded-xl bg-raised px-3 text-sm text-ink outline-none"
            />
            <input
              type="number"
              placeholder="Fat (g)"
              value={tFat}
              onChange={(e) => setTFat(e.target.value)}
              className="h-11 rounded-xl bg-raised px-3 text-sm text-ink outline-none"
            />
          </div>
          <input
            type="number"
            placeholder="Caffeine cap (mg)"
            value={tCaff}
            onChange={(e) => setTCaff(e.target.value)}
            className="h-11 w-full rounded-xl bg-raised px-3 text-sm text-ink outline-none"
          />
          {error && <p className="text-sm text-danger">{error}</p>}
          <button type="button" onClick={() => void saveTargets()} className="btn btn-primary w-full">
            Save targets
          </button>
        </div>
      </Sheet>
    </main>
  )
}
