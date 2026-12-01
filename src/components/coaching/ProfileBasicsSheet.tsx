import { useMutation } from 'convex/react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Sheet } from '#/components/Sheet'
import { useMe } from '#/lib/me'
import { toast } from '#/lib/toast'

const SEX_OPTIONS = [
  { value: 'male' as const, label: 'Male' },
  { value: 'female' as const, label: 'Female' },
  { value: 'other' as const, label: 'Other' },
]

const GOAL_OPTIONS = [
  { value: 'strength', label: 'Strength' },
  { value: 'muscle', label: 'Muscle' },
  { value: 'fitness', label: 'Fitness' },
  { value: 'habit', label: 'Habit' },
]

export function ProfileBasicsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const me = useMe()
  const p = me.profile
  const update = useMutation(api.profile.update)
  const [birthDate, setBirthDate] = useState(p?.birthDate ?? '')
  const [heightCm, setHeightCm] = useState(p?.heightCm !== undefined ? String(p.heightCm) : '')
  const [sex, setSex] = useState<'male' | 'female' | 'other' | ''>(p?.sex ?? '')
  const [goal, setGoal] = useState(p?.goal ?? '')
  const [goalDescription, setGoalDescription] = useState(p?.goalDescription ?? '')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function save() {
    setError('')
    let parsedHeight: number | null = null
    if (heightCm.trim() !== '') {
      const n = Number(heightCm.trim())
      if (!Number.isFinite(n) || n < 50 || n > 280) {
        setError('Enter height in cm between 50 and 280.')
        return
      }
      parsedHeight = n
    }
    setSaving(true)
    try {
      await update({
        birthDate: birthDate.trim() === '' ? null : birthDate.trim(),
        heightCm: parsedHeight,
        sex: sex === '' ? null : sex,
        goal: goal === '' ? null : goal,
        goalDescription: goalDescription.trim() === '' ? null : goalDescription.trim(),
      })
      toast('Profile updated')
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save profile.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="About you">
      <div className="space-y-4 pb-2">
        <label className="block">
          <span className="flex items-baseline justify-between text-sm font-medium text-ink">
            <span>Birth date</span>
            {me.age !== null && <span className="num text-xs text-muted">{me.age} years old</span>}
          </span>
          <input
            type="date"
            value={birthDate}
            onChange={(e) => setBirthDate(e.target.value)}
            data-testid="web-basics-birth"
            className="mt-1.5 h-11 w-full rounded-xl bg-raised px-3 text-sm text-ink outline-none"
          />
        </label>

        <label className="block">
          <span className="text-sm font-medium text-ink">Height (cm)</span>
          <input
            type="number"
            inputMode="decimal"
            step="0.5"
            placeholder="178"
            value={heightCm}
            onChange={(e) => setHeightCm(e.target.value)}
            data-testid="web-basics-height"
            className="mt-1.5 h-11 w-full rounded-xl bg-raised px-3 text-sm text-ink outline-none"
          />
        </label>

        <div>
          <span className="text-sm font-medium text-ink">Sex</span>
          <div className="mt-1.5 grid grid-cols-3 gap-2">
            {SEX_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                onClick={() => setSex(sex === o.value ? '' : o.value)}
                data-testid={`web-basics-sex-${o.value}`}
                className={`press h-10 rounded-xl text-sm font-medium ${
                  sex === o.value ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="text-sm font-medium text-ink">Training goal</span>
          <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {GOAL_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                onClick={() => setGoal(goal === o.value ? '' : o.value)}
                data-testid={`web-basics-goal-${o.value}`}
                className={`press h-10 rounded-xl text-sm font-medium ${
                  goal === o.value ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        <label className="block">
          <span className="text-sm font-medium text-ink">Goal description</span>
          <textarea
            rows={3}
            placeholder="What are you working towards?"
            value={goalDescription}
            onChange={(e) => setGoalDescription(e.target.value)}
            data-testid="web-basics-goal-desc"
            className="mt-1.5 w-full rounded-xl bg-raised p-3 text-sm text-ink outline-none"
          />
        </label>

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}

        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          data-testid="web-basics-save"
          className="btn btn-primary w-full"
        >
          {saving ? 'Saving…' : 'Save profile'}
        </button>
      </div>
    </Sheet>
  )
}
