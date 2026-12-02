import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ConvexError } from 'convex/values'
import { Check, ChevronRight, Dumbbell, Flame, Plus } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { AgentChip } from '#/components/activity/AgentChip'
import { Empty } from '#/components/Empty'
import { PageHeader } from '#/components/PageHeader'
import { Sheet } from '#/components/Sheet'
import { DAY_LETTERS, DAY_NAMES, HABIT_COLORS, HABIT_ICONS, WEEK_ORDER, daysText } from '#/components/habits/habitParts'
import { areaColor } from '#/components/plan/colors'
import { dateKey } from '#/lib/time'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'

export const Route = createFileRoute('/_app/habits')({
  head: () => ({ meta: [{ title: 'Habits · Lift' }] }),
  component: HabitsPage,
})

type Habit = FunctionReturnType<typeof api.habits.list>[number]
type Draft = { id: Id<'habits'> | null; name: string; icon: string; colorId: string; days: number[]; workout: boolean }

const MAX = 6

function errorText(e: unknown) {
  if (e instanceof ConvexError && typeof e.data === 'string') return e.data
  return 'Something went wrong. Try again.'
}

function HabitsPage() {
  const today = dateKey(useNow(60_000))
  const list = useQuery(api.habits.list, {})
  const create = useMutation(api.habits.create)
  const update = useMutation(api.habits.update)
  const remove = useMutation(api.habits.remove)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const full = (list?.length ?? 0) >= MAX

  const openNew = () => {
    setError('')
    setDraft({
      id: null,
      name: '',
      icon: 'check',
      colorId: HABIT_COLORS[Math.min(5, list?.length ?? 0)],
      days: [0, 1, 2, 3, 4, 5, 6],
      workout: false,
    })
  }
  const openEdit = (h: Habit) => {
    setError('')
    setDraft({ id: h._id, name: h.name, icon: h.icon, colorId: h.colorId, days: h.days, workout: h.link === 'workout' })
  }
  const patch = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d))

  const save = async () => {
    if (!draft || busy) return
    if (draft.days.length === 0) return setError('Pick at least one day; the others are rest days.')
    setBusy(true)
    setError('')
    try {
      const fields = { name: draft.name, icon: draft.icon, colorId: draft.colorId, days: draft.days }
      if (draft.id) await update({ habitId: draft.id, ...fields, link: draft.workout ? 'workout' : null })
      else await create({ ...fields, today, ...(draft.workout ? { link: 'workout' as const } : {}) })
      setDraft(null)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const del = async () => {
    if (!draft?.id || busy) return
    setBusy(true)
    try {
      await remove({ habitId: draft.id })
      toast(`Deleted ${draft.name}`)
      setDraft(null)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="page">
      <PageHeader
        title="Habits"
        back="/"
        subtitle="Your daily non-negotiables. A day with everything done adds to your streak; rest days never break it."
        action={
          !full && (
            <button
              type="button"
              className="icon-btn"
              aria-label="Add a habit"
              data-testid="habits-add"
              onClick={openNew}
            >
              <Plus className="size-5" />
            </button>
          )
        }
      />
      {list === undefined ? null : list.length === 0 ? (
        <Empty
          icon={Flame}
          title="No habits yet"
          body="Add up to six things you do every day: training, reading, a walk, sleep on time."
          action={
            <button type="button" className="btn btn-primary" data-testid="habits-empty-add" onClick={openNew}>
              Add a habit
            </button>
          }
        />
      ) : (
        <>
          <ul className="overflow-hidden rounded-[20px] bg-surface" data-testid="habits-list">
            {list.map((h, i) => {
              const Icon = HABIT_ICONS[h.icon] ?? Check
              return (
                <li key={h._id} className={i === 0 ? '' : 'border-t border-line'}>
                  <button
                    type="button"
                    onClick={() => openEdit(h)}
                    data-testid={`habits-row-${i}`}
                    className="press flex min-h-[60px] w-full items-center gap-3 px-4 py-2 text-left"
                  >
                    <span
                      className="grid size-9 shrink-0 place-items-center rounded-xl text-surface"
                      style={{ backgroundColor: areaColor(h.colorId) }}
                    >
                      <Icon className="size-[18px]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span data-testid={`habits-name-${i}`} className="truncate text-callout font-[600] text-ink">
                          {h.name}
                        </span>
                        <AgentChip ids={[h._id]} compact />
                      </span>
                      <span className="block text-caption text-muted">
                        {daysText(h.days)}
                        {h.link === 'workout' ? ' · checks itself when you log a workout' : ''}
                      </span>
                    </span>
                    <ChevronRight className="size-4 text-subtle" />
                  </button>
                </li>
              )
            })}
          </ul>
          {full ? (
            <p className="mt-4 text-center text-caption text-subtle" data-testid="habits-full">
              Six habits is the most Today holds. Delete one to add another.
            </p>
          ) : (
            <button type="button" className="btn mt-4 w-full" data-testid="habits-add-more" onClick={openNew}>
              <Plus className="size-4" /> Add a habit
            </button>
          )}
        </>
      )}

      <Sheet open={draft !== null} onClose={() => setDraft(null)} title={draft?.id ? 'Edit habit' : 'New habit'}>
        {draft && (
          <div className="space-y-5 pb-2">
            <input
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
              placeholder="Read 10 pages"
              maxLength={40}
              aria-label="Habit name"
              data-testid="habit-name-input"
              className="field h-12 w-full"
            />
            <fieldset>
              <legend className="mb-2 text-caption font-[650] text-muted">Days</legend>
              <div className="flex gap-1.5">
                {WEEK_ORDER.map((d, i) => {
                  const on = draft.days.includes(d)
                  return (
                    <button
                      key={d}
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      aria-label={DAY_NAMES[i]}
                      data-testid={`habit-day-toggle-${i}`}
                      onClick={() =>
                        patch({
                          days: on ? draft.days.filter((x) => x !== d) : [...draft.days, d].sort((a, b) => a - b),
                        })
                      }
                      className={`h-10 flex-1 rounded-xl text-callout font-[650] ${
                        on ? 'bg-accent text-accent-ink' : 'bg-raised text-muted'
                      }`}
                    >
                      {DAY_LETTERS[i]}
                    </button>
                  )
                })}
              </div>
              <p className="mt-1.5 text-caption text-subtle">
                Days left off are rest days: they never break your streak.
              </p>
            </fieldset>
            <fieldset>
              <legend className="mb-2 text-caption font-[650] text-muted">Icon</legend>
              <div className="flex flex-wrap gap-2">
                {Object.entries(HABIT_ICONS).map(([name, Icon]) => (
                  <button
                    key={name}
                    type="button"
                    aria-label={name}
                    aria-pressed={draft.icon === name}
                    data-testid={`habit-icon-${name}`}
                    onClick={() => patch({ icon: name })}
                    className="grid size-10 place-items-center rounded-xl"
                    style={
                      draft.icon === name
                        ? { backgroundColor: areaColor(draft.colorId), color: 'var(--color-surface)' }
                        : { backgroundColor: 'var(--color-raised)' }
                    }
                  >
                    <Icon className="size-[18px]" />
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-2 text-caption font-[650] text-muted">Colour</legend>
              <div className="flex flex-wrap gap-2">
                {HABIT_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Colour ${c}`}
                    aria-pressed={draft.colorId === c}
                    data-testid={`habit-color-${c}`}
                    onClick={() => patch({ colorId: c })}
                    className={`size-8 rounded-full ${draft.colorId === c ? 'ring-[3px] ring-ink ring-offset-2 ring-offset-surface' : ''}`}
                    style={{ backgroundColor: areaColor(c) }}
                  />
                ))}
              </div>
            </fieldset>
            <button
              type="button"
              role="switch"
              aria-checked={draft.workout}
              data-testid="habit-workout-toggle"
              onClick={() =>
                patch({
                  workout: !draft.workout,
                  icon: !draft.workout && draft.icon === 'check' ? 'dumbbell' : draft.icon,
                })
              }
              className="flex w-full items-center gap-3 rounded-xl bg-raised px-3 py-2.5 text-left"
            >
              <Dumbbell className="size-5 text-ink" />
              <span className="min-w-0 flex-1">
                <span className="block text-callout font-[600] text-ink">Done when I log a workout</span>
                <span className="block text-caption text-muted">
                  Checks itself on any day a workout is logged, and unchecks if it is deleted.
                </span>
              </span>
              <span
                className={`flex h-[26px] w-11 shrink-0 rounded-full p-[3px] transition-colors ${
                  draft.workout ? 'justify-end bg-success' : 'justify-start bg-line-strong'
                }`}
              >
                <span className="size-5 rounded-full bg-surface" />
              </span>
            </button>
            {error && (
              <p role="alert" data-testid="habit-error" className="text-sm text-danger">
                {error}
              </p>
            )}
            <button
              type="button"
              className="btn btn-primary w-full"
              disabled={busy || draft.name.trim() === ''}
              data-testid="habit-save"
              onClick={() => void save()}
            >
              {busy ? 'Saving…' : draft.id ? 'Save' : 'Add habit'}
            </button>
            {draft.id && (
              <button
                type="button"
                className="h-12 w-full text-callout font-[600] text-danger"
                data-testid="habit-delete"
                onClick={() => void del()}
              >
                Delete habit
              </button>
            )}
          </div>
        )}
      </Sheet>
    </main>
  )
}
