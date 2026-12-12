import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { CalendarDays, Check, Dumbbell, Info, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Sheet } from '#/components/Sheet'
import { WEEKDAYS } from '#/lib/format'
import { useMe } from '#/lib/me'
import { tap } from '#/lib/haptics'

export const Route = createFileRoute('/_app/welcome')({
  head: () => ({ meta: [{ title: 'Get started · Lift' }] }),
  component: Welcome,
})

function Welcome() {
  const me = useMe()
  const templates = useQuery(api.programs.templates)
  const start = useMutation(api.programs.startFromTemplate)
  const createEmpty = useMutation(api.programs.createEmpty)
  const update = useMutation(api.profile.update)
  const finish = useMutation(api.profile.finishOnboarding)
  const navigate = useNavigate()
  const [choice, setChoice] = useState<string>('')
  const [pending, setPending] = useState<'today' | 'training' | null>(null)
  const [error, setError] = useState('')
  const [info, setInfo] = useState<string | null>(null)
  const [unit, setUnit] = useState(me.profile?.unit ?? 'kg')
  const switching = Boolean(me.profile?.activeProgramId)
  const firstVisit = !switching && !me.profile?.onboardedAt
  const busy = pending !== null

  async function go() {
    if (busy || !choice) return
    setPending('training')
    setError('')
    try {
      if (!switching && unit !== (me.profile?.unit ?? 'kg')) await update({ unit })
      if (choice === 'empty') await createEmpty({ name: 'My program' })
      else await start({ template: choice })
      tap('success')
      await navigate({ to: choice === 'empty' ? '/program' : '/train', replace: true })
    } catch {
      setError('Couldn’t start your program. Check your connection and try again.')
    } finally {
      setPending(null)
    }
  }

  async function skip() {
    if (busy) return
    setPending('today')
    setError('')
    try {
      await finish({})
      tap('success')
      await navigate({ to: '/', replace: true })
    } catch {
      setError('Couldn’t open Today. Check your connection and try again.')
    } finally {
      setPending(null)
    }
  }

  const options = templates
    ? [
        ...[...templates]
          .sort((a, b) => a.daysPerWeek - b.daysPerWeek)
          .map((t) => ({
            key: t.key,
            title: `${t.daysPerWeek} days a week`,
            line: [
              ...new Set(
                t.days
                  .filter((d) => d.kind === 'workout')
                  .map((d) => d.title.replace(/\s+(?:[A-Z]|\d+)(?:\s.*)?$/, '')),
              ),
            ].join(' / '),
            t,
          })),
        { key: 'empty', title: 'Start from scratch', line: 'Add your own exercises and training days', t: null },
      ]
    : null
  const selected = options?.find((o) => o.key === choice)

  return (
    <main className="mx-auto min-h-dvh w-full max-w-[560px] px-5 pb-[calc(var(--safe-bottom)+128px)] pt-[calc(var(--safe-top)+32px)]">
      <h1 className="text-3xl font-[650] tracking-tight">
        {firstVisit ? 'Welcome to Lift' : switching ? 'Switch program' : 'Choose a training plan'}
      </h1>
      {firstVisit ? (
        <>
          <p className="mt-2 text-callout text-pretty text-muted">
            Plan your day, build habits and keep notes. You can set up workouts later in Train.
          </p>
          <button
            className="btn btn-primary mt-5 min-h-14 w-full"
            disabled={busy}
            onClick={skip}
            data-testid="welcome-skip"
          >
            {pending === 'today' ? (
              <Loader2 aria-hidden className="size-5 animate-spin" />
            ) : (
              <CalendarDays aria-hidden className="size-5" />
            )}
            {pending === 'today' ? 'Opening Today…' : 'Start with Today'}
          </button>
          <h2 className="mt-8 flex items-center gap-2 text-lg font-semibold tracking-tight">
            <Dumbbell aria-hidden className="size-5 text-muted" />
            Or choose a training plan
          </h2>
        </>
      ) : (
        <p className="mt-2 text-callout text-muted">
          {switching
            ? 'Your workout history and records stay with you.'
            : 'Choose how often you want to train. You can change your plan anytime.'}
        </p>
      )}

      <fieldset className="mt-4 overflow-hidden rounded-panel bg-surface" disabled={busy} aria-busy={options === null}>
        <legend className="sr-only">Program</legend>
        {options === null
          ? [0, 1, 2, 3].map((i) => <div key={i} className="h-[72px] border-t border-line first:border-0" />)
          : options.map((o, i) => {
              const on = choice === o.key
              return (
                <div
                  key={o.key}
                  className={`flex items-center ${i > 0 ? 'border-t border-line' : ''} ${on ? 'bg-accent-dim' : ''}`}
                >
                  <label className="flex min-h-[72px] min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 pl-4 pr-2 text-left">
                    <input
                      className="peer sr-only"
                      type="radio"
                      name="program"
                      value={o.key}
                      checked={on}
                      onChange={() => {
                        tap()
                        setChoice(o.key)
                        setError('')
                      }}
                    />
                    <span
                      aria-hidden
                      className={`grid size-5 shrink-0 place-items-center rounded-full border-[1.5px] transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-accent ${on ? 'border-accent bg-accent' : 'border-edge'}`}
                    >
                      {on && <Check className="size-3 text-accent-ink" strokeWidth={3.5} />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-base font-[550]">{o.title}</span>
                      <span className="block text-caption text-muted">{o.line}</span>
                    </span>
                  </label>
                  {o.t && (
                    <button
                      className="icon-btn mr-2 size-12 shrink-0"
                      aria-label={`About ${o.title}`}
                      onClick={() => setInfo(o.key)}
                    >
                      <Info className="size-5" />
                    </button>
                  )}
                </div>
              )
            })}
      </fieldset>

      {!switching && (
        <div className="mt-4 flex min-h-14 items-center justify-between gap-3">
          <span className="text-base" id="welcome-unit-label">
            Weight unit
          </span>
          <fieldset className="flex rounded-2xl bg-surface p-1" aria-labelledby="welcome-unit-label" disabled={busy}>
            {(['kg', 'lb'] as const).map((u) => (
              <label key={u} className="cursor-pointer">
                <input
                  type="radio"
                  className="peer sr-only"
                  name="unit"
                  value={u}
                  checked={unit === u}
                  onChange={() => setUnit(u)}
                />
                <span
                  className={`grid h-12 w-16 place-items-center rounded-control text-callout font-[550] peer-focus-visible:outline-2 peer-focus-visible:outline-accent ${unit === u ? 'bg-pressed text-ink' : 'text-muted'}`}
                >
                  {u}
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      )}

      {(error || !firstVisit || selected) && (
        <div className="fixed inset-x-0 bottom-0 z-30 bg-canvas px-5 pb-[calc(var(--safe-bottom)+16px)] pt-4">
          <div className="mx-auto max-w-[520px]">
            {error && (
              <p role="alert" className="mb-3 text-callout text-danger">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              {!firstVisit && (
                <button
                  disabled={busy}
                  className="btn btn-secondary"
                  onClick={() => navigate({ to: switching ? '/program' : '/train', replace: true })}
                >
                  Cancel
                </button>
              )}
              {(!firstVisit || selected) && (
                <button
                  disabled={busy || !selected}
                  onClick={go}
                  className="btn btn-primary h-auto min-h-14 flex-1 py-2"
                  data-testid="welcome-start"
                >
                  {pending === 'training' && <Loader2 aria-hidden className="size-5 animate-spin" />}
                  {pending === 'training'
                    ? 'Starting…'
                    : selected
                      ? selected.t
                        ? `Use ${selected.t.daysPerWeek}-day plan`
                        : 'Build my program'
                      : 'Choose a plan'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <Sheet
        open={info !== null}
        onClose={() => setInfo(null)}
        title={options?.find((o) => o.key === info)?.t?.name ?? ''}
      >
        {(() => {
          const t = options?.find((o) => o.key === info)?.t
          if (!t) return null
          return (
            <div className="pb-2">
              <p className="text-callout leading-6 text-muted">{t.description}</p>
              <p className="mt-1 text-caption text-muted">
                {t.level} · {t.goal}
              </p>
              <ul className="mt-4">
                {[0, 1, 2, 3, 4, 5, 6].map((wd) => {
                  const d = t.days.find((x) => x.weekday === wd)
                  return (
                    <li key={wd} className="flex min-h-11 items-center gap-4 border-b border-line text-callout">
                      <span className="w-10 text-caption text-muted">{WEEKDAYS[wd]}</span>
                      <span className={d?.kind === 'workout' ? '' : 'text-muted'}>
                        {d?.kind === 'workout' ? d.title : 'Rest'}
                      </span>
                      {d?.kind === 'workout' && (
                        <span className="num ml-auto text-caption text-muted">{d.exercises} exercises</span>
                      )}
                    </li>
                  )
                })}
              </ul>
              <button
                className="btn btn-primary mt-5 w-full"
                onClick={() => {
                  setChoice(t.key)
                  setError('')
                  setInfo(null)
                }}
              >
                Select this plan
              </button>
            </div>
          )
        })()}
      </Sheet>
    </main>
  )
}
