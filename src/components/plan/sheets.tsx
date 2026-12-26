import { Link, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ConvexError } from 'convex/values'
import {
  ArrowLeftRight,
  CalendarRange,
  Check,
  ChevronDown,
  Coffee,
  Dumbbell,
  Moon,
  Play,
  RotateCcw,
  SkipForward,
  Sparkles,
  Trash2,
  Undo2,
  Wallet,
  Zap,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { Sheet } from '#/components/Sheet'
import { tap } from '#/lib/haptics'
import { useUpdateBlock } from '#/lib/ticks'
import { toast } from '#/lib/toast'
import { useMe } from '#/lib/me'
import { AgentChip } from '#/components/activity/AgentChip'
import { CHANGE_IDEAS, ChipField, EnergyPicker } from '#/components/notes/JournalFields'
import { areaColor, COLOR_IDS, GCAL_COLORS, span, duration } from './colors'
import {
  AreaPicker,
  Label,
  reminderLabel,
  ReminderPicker,
  TimeRange,
  Todos,
  Toggle,
  WeekdayPicker,
  type Area,
} from './fields'

export type DayData = NonNullable<FunctionReturnType<typeof api.planner.day>>
export type DayBlock = DayData['blocks'][number]
export type RhythmData = NonNullable<FunctionReturnType<typeof api.planner.rhythm>>
export type RhythmBlock = RhythmData['blocks'][number]

const isRhythmKey = (key: string) => !key.startsWith('x')

/** Run a day-bending mutation with an Undo toast that restores the previous snapshot. */
export function useUndoable() {
  const restore = useMutation(api.planner.restoreDay)
  return async (
    date: string,
    snapshot: DayData['snapshot'] | undefined,
    run: () => Promise<unknown>,
    message: string,
  ) => {
    try {
      const res = (await run()) as { skipped?: string[] } | null
      tap('success')
      const skipped = res?.skipped?.length
        ? ` ${res.skipped.length === 1 ? `“${res.skipped[0]}” didn't fit and was skipped.` : `${res.skipped.length} blocks didn't fit and were skipped.`}`
        : ''
      toast(
        message + skipped,
        snapshot ? { action: { label: 'Undo', run: () => void restore({ date, snapshot }) }, ms: 7000 } : {},
      )
    } catch (e) {
      toast(
        e instanceof Error && e.message.includes('Uncaught ConvexError')
          ? (e.message.split('ConvexError: ')[1]?.split('\n')[0] ?? 'Could not save.')
          : 'Could not save. Check your connection.',
        { tone: 'error' },
      )
    }
  }
}

// ---------------------------------------------------------------------------
// A block on one date

export function BlockSheet({
  open,
  onClose,
  date,
  block,
  draft,
  areas,
  day,
}: {
  open: boolean
  onClose: () => void
  date: string
  block: DayBlock | null
  /** New block defaults (create mode). */
  draft?: { start: number; end: number; areaId?: Id<'areas'> }
  areas: Area[]
  day: DayData | undefined
}) {
  const update = useUpdateBlock()
  const add = useMutation(api.planner.addBlock)
  const remove = useMutation(api.planner.removeBlock)
  const swap = useMutation(api.planner.swapBlocks)
  const startWorkout = useMutation(api.workouts.start)
  const navigate = useNavigate()
  const undoable = useUndoable()
  const creating = !block
  const [title, setTitle] = useState('')
  const [areaId, setAreaId] = useState<Id<'areas'> | null>(null)
  const [start, setStart] = useState(0)
  const [end, setEnd] = useState(60)
  const [intent, setIntent] = useState('')
  const [todos, setTodos] = useState<{ text: string; done: boolean }[]>([])
  const [fixed, setFixed] = useState(false)
  const [remind, setRemind] = useState<number | null>(null)
  const [alsoRhythm, setAlsoRhythm] = useState(false)
  const [swapping, setSwapping] = useState(false)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setSwapping(false)
    setAlsoRhythm(false)
    setMore(Boolean(block && (block.intent || block.todos?.length)))
    if (block) {
      setTitle(block.kind === 'workout' ? block.title.split(' · ')[0] : block.title)
      setAreaId(block.areaId)
      setStart(block.start)
      setEnd(block.end)
      setIntent(block.intent ?? '')
      setTodos(block.todos ?? [])
      setFixed(block.fixed)
      setRemind(block.remindMin ?? null)
    } else if (draft) {
      setTitle('')
      setAreaId(draft.areaId ?? areas.find((a) => !a.archived)?._id ?? null)
      setStart(draft.start)
      setEnd(draft.end)
      setIntent('')
      setTodos([])
      setFixed(false)
      setRemind(5)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, block?.key])

  const area = areas.find((a) => a._id === areaId)
  const color = areaColor(area?.colorId)
  const workout = block?.kind === 'workout'
  const snapshot = day?.snapshot

  const save = async () => {
    if (!areaId || (!workout && !title.trim())) return
    setBusy(true)
    try {
      if (creating) {
        await add({
          date,
          areaId,
          title,
          start,
          end,
          intent: intent || undefined,
          fixed,
          remindMin: remind ?? undefined,
        })
        tap('success')
      } else {
        const patch: Parameters<typeof update>[0] = { date, key: block.key }
        if (!workout && title !== block.title) patch.title = title
        if (areaId !== block.areaId) patch.areaId = areaId
        if (start !== block.start || end !== block.end) Object.assign(patch, { start, end })
        if (intent !== (block.intent ?? '')) patch.intent = intent || null
        if (JSON.stringify(todos) !== JSON.stringify(block.todos ?? [])) patch.todos = todos
        if (fixed !== block.fixed) patch.fixed = fixed
        if (remind !== (block.remindMin ?? null)) patch.remindMin = remind
        if (alsoRhythm) patch.alsoRhythm = true
        if (Object.keys(patch).length > 2) await update(patch)
      }
      onClose()
    } catch {
      toast('Could not save. Check your connection.', { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const setStatus = (status: 'planned' | 'done' | 'skipped') => {
    if (!block) return
    onClose()
    void undoable(
      date,
      snapshot,
      () => update({ date, key: block.key, status }),
      status === 'done'
        ? `${block.title} done`
        : status === 'skipped'
          ? `Skipped ${block.title}`
          : `${block.title} is back on`,
    )
  }

  const others = (day?.blocks ?? []).filter((b) => b.key !== block?.key && b.status !== 'skipped')
  const stepsLeft = todos.filter((t) => !t.done).length
  const detailLine = [
    intent.trim() ? 'Note' : '',
    stepsLeft ? `${stepsLeft} step${stepsLeft === 1 ? '' : 's'}` : '',
    `Reminder ${reminderLabel(remind).toLowerCase()}`,
    fixed ? 'Fixed time' : '',
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <Sheet
      open={open}
      onClose={onClose}
      aboveKeyboard
      focusField={creating}
      title={
        <span className="flex items-center gap-2">
          <span className="size-3 rounded-full" style={{ background: color }} />
          {creating ? 'New block' : workout ? 'Training' : 'Block'}
        </span>
      }
      footer={
        swapping ? null : (
          <button
            className="btn btn-primary w-full"
            disabled={busy || !areaId || (!workout && !title.trim())}
            onClick={save}
          >
            {creating ? 'Add to the day' : 'Save'}
          </button>
        )
      }
    >
      {swapping && block ? (
        <div className="pb-4">
          <p className="mb-3 text-[14px] text-muted">Swap “{block.title}” with… (each keeps its time slot)</p>
          {others.map((o) => (
            <button
              key={o.key}
              className="press flex min-h-14 w-full items-center gap-3 border-b border-line text-left"
              onClick={() => {
                onClose()
                void undoable(
                  date,
                  snapshot,
                  () => swap({ date, a: block.key, b: o.key }),
                  `Swapped ${block.title} and ${o.title}`,
                )
              }}
            >
              <span className="h-8 w-1 rounded-full" style={{ background: areaColor(o.area?.colorId) }} />
              <span className="flex-1 text-[15px]">{o.title}</span>
              <span className="num text-[13px] text-muted">{span(o.start, o.end)}</span>
            </button>
          ))}
          <button className="btn btn-ghost mt-3 w-full" onClick={() => setSwapping(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="pb-2">
          {!workout && (
            <input
              id="block-title"
              data-testid="block-title"
              aria-label="Title"
              className="mb-2 h-11 w-full bg-transparent text-xl font-[650] tracking-[-0.01em] text-ink placeholder:text-subtle focus:outline-none"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void save()
                }
              }}
              placeholder="What’s the block?"
              enterKeyHint="done"
              autoFocus={creating}
            />
          )}
          {!creating && (
            <div className="mb-1 flex flex-wrap gap-2" role="group" aria-label="This day">
              {block.status === 'done' ? (
                <ActionPill
                  icon={<Undo2 className="size-4" />}
                  label="Not done"
                  testId="tile-undone"
                  onClick={() => setStatus('planned')}
                />
              ) : (
                <ActionPill
                  icon={<Check className="size-4" strokeWidth={2.6} />}
                  label="Done"
                  tone="accent"
                  testId="tile-done"
                  onClick={() => setStatus('done')}
                />
              )}
              {block.status === 'skipped' ? (
                <ActionPill
                  icon={<RotateCcw className="size-4" />}
                  label="Restore"
                  testId="tile-restore"
                  onClick={() => setStatus('planned')}
                />
              ) : (
                <ActionPill
                  icon={<SkipForward className="size-4" />}
                  label="Skip today"
                  testId="tile-skip"
                  onClick={() => setStatus('skipped')}
                />
              )}
              <ActionPill
                icon={<ArrowLeftRight className="size-4" />}
                label="Swap"
                testId="tile-swap"
                onClick={() => setSwapping(true)}
              />
              <ActionPill
                icon={<Trash2 className="size-4" />}
                label="Delete block"
                iconOnly
                tone="danger"
                testId="block-delete"
                onClick={() => {
                  onClose()
                  void undoable(date, snapshot, () => remove({ date, key: block.key }), `Removed ${block.title}`)
                }}
              />
            </div>
          )}

          {workout && block?.workout && (
            <div className="mb-1 mt-3 rounded-2xl bg-raised p-4">
              <div className="flex items-center gap-2 text-caption text-muted">
                <Dumbbell className="size-4" /> From your training program
              </div>
              <div className="mt-1 text-lg font-[620]">
                {block.title.split(' · ').slice(1).join(' · ') || 'Workout'}
              </div>
              {block.workout.status === 'active' ? (
                <button className="btn btn-primary btn-sm mt-3 w-full" onClick={() => navigate({ to: '/workout' })}>
                  <Play className="size-4 fill-current" /> Resume workout
                </button>
              ) : block.workout.workoutId ? (
                <button
                  className="btn btn-secondary btn-sm mt-3 w-full"
                  onClick={() =>
                    navigate({ to: '/history/$workoutId', params: { workoutId: block.workout!.workoutId! } })
                  }
                >
                  View session
                </button>
              ) : block.workout.programDayId ? (
                <div className="mt-3 flex gap-2">
                  <button
                    className="btn btn-secondary btn-sm flex-1"
                    onClick={() => navigate({ to: '/day/$dayId', params: { dayId: block.workout!.programDayId! } })}
                  >
                    Preview
                  </button>
                  <button
                    className="btn btn-primary btn-sm flex-1"
                    onClick={async () => {
                      await startWorkout({ programDayId: block.workout!.programDayId! })
                      navigate({ to: '/workout' })
                    }}
                  >
                    <Play className="size-4 fill-current" /> Start
                  </button>
                </div>
              ) : (
                <p className="mt-1 text-caption text-muted">
                  Rest day in your program. Keep the time for mobility or a walk, or skip it.
                </p>
              )}
            </div>
          )}

          <Label>Area</Label>
          <AreaPicker areas={areas} value={areaId} onChange={setAreaId} />
          <Label>Time</Label>
          <TimeRange
            start={start}
            end={end}
            onChange={(s, e) => {
              setStart(s)
              setEnd(e)
            }}
          />
          <button
            type="button"
            data-testid="block-more"
            aria-expanded={more}
            onClick={() => setMore(!more)}
            className="mt-4 flex min-h-11 w-full items-center gap-3 border-t border-line pt-2 text-left"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-callout font-[600]">Details</span>
              {!more && (
                <span data-testid="block-more-summary" className="block truncate text-caption text-muted">
                  {detailLine}
                </span>
              )}
            </span>
            <ChevronDown className={`size-4 text-muted transition-transform ${more ? 'rotate-180' : ''}`} />
          </button>
          {more && (
            <>
              <Label htmlFor="block-intent">What exactly?</Label>
              <textarea
                id="block-intent"
                className="field h-auto min-h-[64px] resize-none py-2.5 leading-6"
                value={intent}
                onChange={(e) => setIntent(e.target.value)}
                placeholder={
                  workout
                    ? 'Optional note for the session'
                    : 'One concrete outcome, e.g. “NeetCode 150 #34–36, redo #31”'
                }
                rows={2}
              />
              {!workout && (
                <>
                  <Label>Steps</Label>
                  <Todos todos={todos} onChange={setTodos} />
                </>
              )}
              <Label>Reminder before it starts</Label>
              <ReminderPicker value={remind} onChange={setRemind} />
              <div className="mt-3 divide-y divide-line border-y border-line">
                <Toggle
                  on={fixed}
                  onChange={setFixed}
                  label="Fixed time"
                  hint="Stays put when you push the rest of the day (work hours, calls)"
                />
                {!creating && isRhythmKey(block.key) && (
                  <Toggle
                    on={alsoRhythm}
                    onChange={setAlsoRhythm}
                    label="Also change my usual week"
                    hint="Apply title, area, time and intent to every day this block repeats"
                  />
                )}
              </div>
            </>
          )}
        </div>
      )}
    </Sheet>
  )
}

function ActionPill({
  icon,
  label,
  onClick,
  tone,
  testId,
  iconOnly = false,
}: {
  icon: React.ReactNode
  label: string
  onClick: () => void
  tone?: 'accent' | 'danger'
  testId: string
  iconOnly?: boolean
}) {
  const colours =
    tone === 'accent'
      ? 'bg-accent text-accent-ink'
      : tone === 'danger'
        ? 'bg-danger/15 text-danger'
        : 'bg-raised text-ink'
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      onClick={onClick}
      className={`press inline-flex h-9 items-center gap-1.5 rounded-full text-caption font-[650] ${iconOnly ? 'px-2.5' : 'px-3.5'} ${colours}`}
    >
      {icon}
      {!iconOnly && label}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Bend the day

export function AdjustSheet({
  open,
  onClose,
  date,
  day,
  isToday,
  nowMin,
  onCloseout,
  onEditRhythm,
}: {
  open: boolean
  onClose: () => void
  date: string
  day: DayData | undefined
  isToday: boolean
  nowMin: number
  onCloseout: () => void
  onEditRhythm: () => void
}) {
  const shift = useMutation(api.planner.shiftDay)
  const mode = useMutation(api.planner.setDayMode)
  const reset = useMutation(api.planner.resetDay)
  const undoable = useUndoable()
  const snapshot = day?.snapshot
  const upcoming = (day?.blocks ?? [])
    .filter((b) => b.status === 'planned' && !b.fixed && b.start >= (isToday ? nowMin - 60 : 0))
    .sort((a, b) => a.start - b.start)
  const firstAhead = upcoming[0]
  const lateBy =
    isToday && firstAhead && firstAhead.start < nowMin ? Math.ceil((nowMin - firstAhead.start) / 15) * 15 : 0

  const push = (minutes: number, from?: number) => {
    onClose()
    void undoable(
      date,
      snapshot,
      () => shift({ date, minutes, fromMin: from ?? (isToday ? Math.max(0, firstAhead?.start ?? nowMin) : 0) }),
      `Pushed the rest of the day by ${duration(minutes)}`,
    )
  }

  return (
    <Sheet open={open} onClose={onClose} title="Adjust the day" size="tall">
      <div className="pb-4">
        {lateBy > 0 && (
          <button
            onClick={() => push(lateBy, firstAhead!.start)}
            className="press mb-5 flex w-full items-center gap-3 rounded-2xl bg-accent-dim p-4 text-left"
          >
            <Zap className="size-5 shrink-0 text-accent" />
            <span className="flex-1">
              <span className="block text-[15px] font-[620]">Start {firstAhead!.title} now</span>
              <span className="block text-[13px] text-muted">
                Push everything flexible by {duration(lateBy)}; fixed blocks stay.
              </span>
            </span>
          </button>
        )}
        <h3 className="text-[13px] font-[550] text-muted">Running late? Push the rest by</h3>
        <div className="mt-2 grid grid-cols-5 gap-2">
          {[15, 30, 45, 60, 90].map((m) => (
            <button key={m} className="press h-12 rounded-xl bg-raised text-[15px] font-[600]" onClick={() => push(m)}>
              {duration(m)}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[12px] leading-4 text-subtle">
          Flexible blocks keep their order and hop over fixed ones. Anything that won't fit before 23:30 is skipped (you
          can undo).
        </p>

        <h3 className="mt-7 text-[13px] font-[550] text-muted">How's the day going?</h3>
        <div className="mt-2 divide-y divide-line overflow-hidden rounded-2xl bg-surface">
          <ModeRow
            icon={<Sparkles className="size-5" />}
            title="Minimum day"
            hint="Low energy or chaos: keep the streak with the smallest version of your day"
            on={day?.mode === 'minimum'}
            onClick={() => {
              onClose()
              void undoable(
                date,
                snapshot,
                () => mode({ date, mode: 'minimum', nowMin: isToday ? nowMin : undefined }),
                'Minimum day. Small wins count.',
              )
            }}
          />
          <ModeRow
            icon={<Coffee className="size-5" />}
            title="Day off"
            hint="Sick, travelling or resting: clear what's ahead"
            on={day?.mode === 'off'}
            onClick={() => {
              onClose()
              void undoable(
                date,
                snapshot,
                () => mode({ date, mode: 'off', nowMin: isToday ? nowMin : undefined }),
                'Day off. Rest well.',
              )
            }}
          />
          {day?.mode !== 'normal' && (
            <ModeRow
              icon={<RotateCcw className="size-5" />}
              title="Back to the full plan"
              hint="Bring the usual blocks back for what's ahead"
              onClick={() => {
                onClose()
                void undoable(
                  date,
                  snapshot,
                  () => mode({ date, mode: 'normal', nowMin: isToday ? nowMin : undefined }),
                  'Back to the full plan',
                )
              }}
            />
          )}
        </div>

        <div className="mt-7 divide-y divide-line overflow-hidden rounded-2xl bg-surface">
          {isToday && (
            <ModeRow
              icon={<Moon className="size-5" />}
              title="Close the day"
              hint="2-minute shutdown: what got done, and tomorrow's first move"
              onClick={() => {
                onClose()
                onCloseout()
              }}
            />
          )}
          <ModeRow
            icon={<CalendarRange className="size-5" />}
            title="Edit my usual week"
            hint="The rhythm every day starts from"
            onClick={() => {
              onClose()
              onEditRhythm()
            }}
          />
          {day?.custom && (
            <ModeRow
              icon={<Undo2 className="size-5" />}
              title="Reset this day"
              hint="Forget every change and use the usual week"
              onClick={() => {
                onClose()
                void undoable(date, snapshot, () => reset({ date }), 'Day reset to your usual week')
              }}
            />
          )}
        </div>
      </div>
    </Sheet>
  )
}

function ModeRow({
  icon,
  title,
  hint,
  onClick,
  on,
}: {
  icon: React.ReactNode
  title: string
  hint: string
  onClick: () => void
  on?: boolean
}) {
  return (
    <button
      onClick={onClick}
      className="press flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-left hover:bg-raised"
    >
      <span className={on ? 'text-accent' : 'text-muted'}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-[560]">{title}</span>
        <span className="block text-[12.5px] leading-[17px] text-subtle">{hint}</span>
      </span>
      {on && <Check className="size-5 text-accent" />}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Nightly shutdown

export function CloseoutSheet({
  open,
  onClose,
  date,
  day,
  tomorrow,
}: {
  open: boolean
  onClose: () => void
  date: string
  day: DayData | undefined
  tomorrow: DayData | undefined
}) {
  const close = useMutation(api.planner.closeout)
  const money = useQuery(api.money.overview, open && date ? { month: date.slice(0, 7), today: date } : 'skip')
  const notes = useQuery(api.notes.forDay, open && date ? { date } : 'skip')
  const ready = open && notes?.date === date && day?.date === date && tomorrow !== undefined
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  const [intent, setIntent] = useState<string>()
  const [note, setNote] = useState('')
  const [draft, setDraft] = useState<{ energy?: number | null; win?: string; change?: string }>({})
  const [saving, setSaving] = useState(false)
  const blocks = (day?.blocks ?? []).filter((b) => b.status !== 'skipped' && b.kind !== 'ritual')
  const first = (tomorrow?.blocks ?? [])
    .filter((b) => b.status === 'planned' && b.kind !== 'ritual' && !b.fixed)
    .sort((a, b) => a.start - b.start)[0]
  const journal = notes?.journal ?? null
  const energy = draft.energy !== undefined ? draft.energy : (journal?.energy ?? null)
  const win = draft.win ?? journal?.win ?? ''
  const change = draft.change ?? journal?.change ?? ''

  useEffect(() => {
    if (!open) return
    setSkipped(new Set())
    setIntent(undefined)
    setNote('')
    setDraft({})
  }, [open, date])

  const doneMin = blocks.filter((b) => !skipped.has(b.key)).reduce((n, b) => n + (b.end - b.start), 0)
  const plannedMin = blocks.reduce((n, b) => n + (b.end - b.start), 0)
  const wins = [...new Set(blocks.filter((b) => !skipped.has(b.key)).map((b) => b.title.trim()))]
    .filter(Boolean)
    .slice(0, 3)
  const missed = [
    ...(day?.blocks ?? []).filter((b) => b.status === 'skipped' && b.kind !== 'ritual'),
    ...blocks.filter((b) => skipped.has(b.key)),
  ].map((b) => `Protect ${b.title.trim()}`)
  const changes = [...new Set([...missed.slice(0, 2), ...CHANGE_IDEAS])].slice(0, 4)

  const finish = async () => {
    if (!ready || saving) return
    setSaving(true)
    try {
      await close({
        date,
        skipped: [...skipped],
        tomorrowIntent: intent,
        journal: { ...draft, note: note.trim() || undefined },
      })
      tap('success')
      toast('Day closed. Tomorrow is set. 🌙')
      onClose()
    } catch (error) {
      const message =
        error instanceof ConvexError && typeof error.data === 'string'
          ? error.data
          : 'Could not close the day. Try again.'
      toast(message, { tone: 'error' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="tall"
      title="Close the day"
      footer={
        <button
          className="btn btn-primary w-full"
          data-testid="close-day"
          disabled={!ready || saving}
          onClick={() => void finish()}
        >
          {saving ? 'Closing…' : ready ? 'Close the day' : 'Loading…'}
        </button>
      }
    >
      <div className="pb-4" data-testid="closeout" inert={!ready || saving} aria-busy={!ready || saving}>
        <p className="text-callout text-muted">Sixty seconds: how it went, one win, one thing to change.</p>
        <div className="mt-4 space-y-5">
          <EnergyPicker value={energy} onChange={(v) => setDraft((d) => ({ ...d, energy: v }))} />
          <ChipField
            id="day-win"
            label="One win"
            value={win}
            onChange={(v) => setDraft((d) => ({ ...d, win: v }))}
            placeholder="What went well, however small"
            ideas={wins}
            testid="win-idea"
          />
          <ChipField
            id="day-change"
            label="One thing to change"
            value={change}
            onChange={(v) => setDraft((d) => ({ ...d, change: v }))}
            placeholder="What you'll do differently tomorrow"
            ideas={changes}
            testid="change-idea"
          />
        </div>
        {journal && journal.body && (
          <div className="mt-4 rounded-2xl bg-raised p-3.5">
            <div className="flex items-center gap-2 text-caption font-[600] text-muted">
              In today's journal <AgentChip ids={[journal._id]} />
            </div>
            <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-ink">{journal.body}</p>
          </div>
        )}
        <Label htmlFor="day-note">A note about today (optional)</Label>
        <textarea
          id="day-note"
          className="field h-auto min-h-[64px] resize-none py-3 leading-6"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Anything else worth remembering"
          rows={2}
        />

        <h3 className="mb-1 mt-6 text-caption font-[650] uppercase tracking-[0.08em] text-subtle">What got done</h3>
        <p className="text-sm text-muted">Tap anything that didn't happen. The rest counts as done.</p>
        <div className="num mt-2 text-2xl font-[650] tracking-[-0.02em]">
          {duration(doneMin)}{' '}
          <span className="text-callout font-[500] text-muted">of {duration(plannedMin)} planned</span>
        </div>
        {money?.overLine && (
          <Link
            to="/money"
            onClick={onClose}
            data-testid="close-money-over"
            className="mt-3 flex items-center gap-3 rounded-2xl bg-danger/15 px-3.5 py-3 text-left"
          >
            <Wallet className="size-4 shrink-0 text-danger" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink">{money.overLine}</span>
              <span className="block text-xs text-muted">Open Budgets in Money when you’re ready.</span>
            </span>
          </Link>
        )}
        <div className="mt-2 divide-y divide-line">
          {blocks.map((b) => {
            const off = skipped.has(b.key)
            return (
              <button
                key={b.key}
                onClick={() =>
                  setSkipped((s) => {
                    const n = new Set(s)
                    if (off) n.delete(b.key)
                    else n.add(b.key)
                    return n
                  })
                }
                className="press flex min-h-12 w-full items-center gap-3 text-left"
              >
                <span
                  className={`grid size-6 place-items-center rounded-full border ${off ? 'border-edge' : 'border-transparent'}`}
                  style={off ? undefined : { background: areaColor(b.area?.colorId) }}
                >
                  {!off && <Check className="size-4 text-black" strokeWidth={3} />}
                </span>
                <span className={`flex-1 text-callout ${off ? 'text-subtle line-through' : ''}`}>{b.title}</span>
                <span className="num text-caption text-muted">{span(b.start, b.end)}</span>
              </button>
            )
          })}
        </div>
        {(first || intent) && (
          <>
            <Label htmlFor="tomorrow-first">
              Tomorrow's first move{first ? ` · ${first.title} at ${span(first.start, first.end).split('–')[0]}` : ''}
            </Label>
            <textarea
              id="tomorrow-first"
              className="field h-auto min-h-[76px] resize-none py-3 leading-6"
              value={intent ?? first?.intent ?? ''}
              onChange={(e) => setIntent(e.target.value)}
              placeholder="Exactly what you'll start with, so the morning has no decisions"
              rows={2}
            />
          </>
        )}
      </div>
    </Sheet>
  )
}

// ---------------------------------------------------------------------------
// The usual week

export function RhythmBlockSheet({
  open,
  onClose,
  block,
  draft,
  areas,
  variant,
}: {
  open: boolean
  onClose: () => void
  block: RhythmBlock | null
  draft?: { start: number; end: number; weekday: number }
  areas: Area[]
  variant: 'standard' | 'minimum'
}) {
  const me = useMe()
  const save = useMutation(api.planner.setRhythmBlock)
  const remove = useMutation(api.planner.removeRhythmBlock)
  const [title, setTitle] = useState('')
  const [areaId, setAreaId] = useState<Id<'areas'> | null>(null)
  const [start, setStart] = useState(0)
  const [end, setEnd] = useState(60)
  const [weekdays, setWeekdays] = useState<number[]>([])
  const [kind, setKind] = useState<'block' | 'workout' | 'ritual'>('block')
  const [fixed, setFixed] = useState(false)
  const [intent, setIntent] = useState('')
  const [remind, setRemind] = useState<number | null>(5)
  const [confirm, setConfirm] = useState(false)

  useEffect(() => {
    if (!open) return
    setConfirm(false)
    if (block) {
      setTitle(block.title)
      setAreaId(block.areaId)
      setStart(block.start)
      setEnd(block.end)
      setWeekdays(block.weekdays)
      setKind(block.kind)
      setFixed(block.fixed)
      setIntent(block.intent ?? '')
      setRemind(block.remindMin ?? null)
    } else if (draft) {
      setTitle('')
      setAreaId(areas.find((a) => !a.archived)?._id ?? null)
      setStart(draft.start)
      setEnd(draft.end)
      setWeekdays([draft.weekday])
      setKind('block')
      setFixed(false)
      setIntent('')
      setRemind(5)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, block?._id])

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="tall"
      title={
        block ? 'Usual week · block' : variant === 'minimum' ? 'Minimum day · new block' : 'Usual week · new block'
      }
      footer={
        <button
          className="btn btn-primary w-full"
          disabled={!areaId || !title.trim() || weekdays.length === 0}
          onClick={async () => {
            try {
              await save({
                id: block?._id,
                variant,
                weekdays,
                start,
                end,
                areaId: areaId!,
                title,
                kind,
                fixed,
                intent: intent || null,
                remindMin: remind,
              })
              tap('success')
              onClose()
            } catch {
              toast('Could not save.', { tone: 'error' })
            }
          }}
        >
          Save
        </button>
      }
    >
      <div className="pb-4">
        <Label htmlFor="r-title">Title</Label>
        <input
          id="r-title"
          className="field"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="DSA, Tessell, Gym…"
          autoFocus={!block}
        />
        <Label>Area</Label>
        <AreaPicker areas={areas} value={areaId} onChange={setAreaId} />
        <Label>Repeats on</Label>
        <WeekdayPicker value={weekdays} onChange={setWeekdays} weekStartsOn={me.profile?.weekStartsOn ?? 1} />
        <Label>Time</Label>
        <TimeRange
          start={start}
          end={end}
          onChange={(s, e) => {
            setStart(s)
            setEnd(e)
          }}
        />
        <Label>Kind</Label>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ['block', 'Focus block'],
              ['workout', 'Gym (training plan)'],
              ['ritual', 'Ritual'],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              className="chip h-auto min-h-11 justify-center whitespace-normal py-2 text-center leading-4"
              data-on={kind === k}
              onClick={() => setKind(k)}
            >
              {l}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[12px] leading-4 text-subtle">
          {kind === 'workout'
            ? 'Shows that day’s workout from your program, with exercises, live progress and results in Google Calendar.'
            : kind === 'ritual'
              ? 'Wake-up, closeout, weekly reset: small anchors that keep the day on rails.'
              : 'A block of focused time for one area.'}
        </p>
        <Label htmlFor="r-intent">Default “what exactly”</Label>
        <textarea
          id="r-intent"
          className="field h-auto min-h-[70px] resize-none py-3 leading-6"
          value={intent}
          onChange={(e) => setIntent(e.target.value)}
          placeholder="What this block is for when you haven't planned anything specific"
          rows={2}
        />
        <Label>Reminder before it starts</Label>
        <ReminderPicker value={remind} onChange={setRemind} />
        <div className="mt-3 border-y border-line">
          <Toggle
            on={fixed}
            onChange={setFixed}
            label="Fixed time"
            hint="Never pushed when you run late (work hours, standing calls)"
          />
        </div>
        {block && (
          <button
            className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 text-[14px] text-danger"
            onClick={async () => {
              if (!confirm) {
                setConfirm(true)
                return
              }
              await remove({ id: block._id })
              onClose()
              toast(`Removed ${block.title} from your usual week`)
            }}
          >
            <Trash2 className="size-4" /> {confirm ? 'Tap again to remove from every day' : 'Remove from usual week'}
          </button>
        )}
      </div>
    </Sheet>
  )
}

export function AreaSheet({
  open,
  onClose,
  area,
  count,
}: {
  open: boolean
  onClose: () => void
  area: Area | null
  count: number
}) {
  const save = useMutation(api.planner.setArea)
  const [name, setName] = useState('')
  const [colorId, setColorId] = useState('7')
  useEffect(() => {
    if (!open) return
    setName(area?.name ?? '')
    setColorId(area?.colorId ?? COLOR_IDS[count % COLOR_IDS.length])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, area?._id])
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={area ? 'Area' : 'New area'}
      footer={
        <div className="flex gap-2">
          {area && (
            <button
              className="btn btn-secondary"
              onClick={async () => {
                await save({ id: area._id, name: area.name, colorId: area.colorId, archived: !area.archived })
                onClose()
              }}
            >
              {area.archived ? 'Unarchive' : 'Archive'}
            </button>
          )}
          <button
            className="btn btn-primary flex-1"
            disabled={!name.trim()}
            onClick={async () => {
              await save({ id: area?._id, name, colorId })
              tap('success')
              onClose()
            }}
          >
            Save
          </button>
        </div>
      }
    >
      <div className="pb-4">
        <Label htmlFor="area-name">Name</Label>
        <input
          id="area-name"
          className="field"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Interview prep, Startup, Work, Health…"
          autoFocus={!area}
        />
        <Label>Colour (matches Google Calendar)</Label>
        <div className="grid grid-cols-6 gap-2">
          {COLOR_IDS.map((id) => (
            <button
              key={id}
              type="button"
              aria-label={GCAL_COLORS[id].name}
              aria-pressed={colorId === id}
              onClick={() => setColorId(id)}
              className="press grid aspect-square place-items-center rounded-2xl"
              style={{
                background: areaColor(id),
                boxShadow: colorId === id ? '0 0 0 2px #000, 0 0 0 4px #f5f5f5' : undefined,
              }}
            >
              {colorId === id && <Check className="size-5 text-black" strokeWidth={3} />}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[12px] text-subtle">{GCAL_COLORS[colorId]?.name} in Google Calendar</p>
      </div>
    </Sheet>
  )
}
