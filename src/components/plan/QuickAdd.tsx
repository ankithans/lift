import { useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import {
  CalendarClock,
  CalendarDays,
  Clock3,
  Inbox,
  Minus,
  Plus,
  RotateCcw,
  Timer,
  type LucideIcon,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { api } from '../../../convex/_generated/api'
import {
  parseQuickAdd,
  planQuickAdd,
  quickChips,
  quickDays,
  quickLength,
  quickSummary,
  quickTaskDue,
  QUICK_LENGTHS,
  type QuickChip,
  type QuickFix,
  type QuickKind,
} from '../../../shared/quickadd'
import { captureErrorText } from '#/components/inbox/CaptureSheet'
import { Sheet } from '#/components/Sheet'
import { tap } from '#/lib/haptics'
import { dateKey } from '#/lib/time'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'
import { areaColor, fromHHMM, hhmm } from './colors'
import { minutesNow } from './parts'

type ChipKind = QuickChip['kind']

const DRAFT_PERSONAL = 'draft-personal'

const CHIP_ICONS: Record<Exclude<ChipKind, 'what' | 'area'>, LucideIcon> = {
  date: CalendarDays,
  time: Clock3,
  duration: Timer,
}

function dueEpoch(date: string, minutes: number) {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60).getTime()
}

export function QuickAddSheet({
  open,
  onClose,
  onMore,
}: {
  open: boolean
  onClose: () => void
  onMore: (text: string) => void
}) {
  return (
    <Sheet open={open} onClose={onClose} label="New" aboveKeyboard>
      <QuickAddForm key={open ? 'open' : 'closed'} onClose={onClose} onMore={onMore} />
    </Sheet>
  )
}

function QuickAddForm({ onClose, onMore }: { onClose: () => void; onMore: (text: string) => void }) {
  const navigate = useNavigate()
  const rhythm = useQuery(api.planner.rhythm)
  const addBlock = useMutation(api.planner.addBlock)
  const setup = useMutation(api.planner.setup)
  const addArea = useMutation(api.planner.setArea)
  const capture = useMutation(api.inbox.capture)
  const now = useNow(30_000)
  const [text, setText] = useState('')
  const [ignore, setIgnore] = useState<QuickKind[]>([])
  const [fix, setFix] = useState<QuickFix>({})
  const [picker, setPicker] = useState<ChipKind | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const today = dateKey(now)
  const areas = rhythm?.areas ?? []
  const emptyPlanner = rhythm?.areas.length === 0
  const ctx = {
    today,
    nowMin: minutesNow(now),
    areas: emptyPlanner
      ? [{ id: DRAFT_PERSONAL, name: 'Personal' }]
      : areas.map((a) => ({ id: a._id, name: a.name, archived: a.archived })),
    ignore,
  }
  const parsed = parseQuickAdd(text, ctx)
  const plan = planQuickAdd(parsed, ctx, fix)
  const chips = quickChips(parsed, plan, ctx, fix)
  const block = plan.kind === 'block'
  const area = areas.find((a) => a._id === plan.areaId)
  const createPersonal = emptyPlanner && plan.areaId === DRAFT_PERSONAL
  const canSave =
    plan.title.trim() !== '' && !busy && (!block || createPersonal || (area !== undefined && !area.archived))
  const startPlanner = async (mode: 'starter' | (typeof areas)[number]) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (mode === 'starter') {
        await setup({})
        setFix({ ...fix, areaId: undefined })
      } else await addArea({ id: mode._id, name: mode.name, colorId: mode.colorId, archived: false })
      setPicker(null)
    } catch (e) {
      setError(captureErrorText(e))
    } finally {
      setBusy(false)
    }
  }
  const read = new Set(parsed.tokens.map((t) => t.kind))

  const patch = (next: QuickFix) => {
    setFix({ ...fix, ...next })
    setError('')
  }
  const at = plan.kind === 'task' && plan.dueMin !== null ? plan.dueMin : plan.start
  const setStart = (minutes: number) =>
    patch({ start: Math.max(0, Math.min(1435, minutes)), ...(block ? {} : { kind: 'task' as const }) })
  const choose = (next: QuickFix) => {
    patch(next)
    setPicker(null)
  }
  const keepAsText = (kind: QuickKind) => {
    setIgnore([...ignore, kind])
    const cleared = { ...fix }
    if (kind === 'date') delete cleared.date
    if (kind === 'time') delete cleared.start
    if (kind === 'duration') delete cleared.minutes
    if (kind === 'area') delete cleared.areaId
    setFix(cleared)
    setPicker(null)
  }

  const save = async () => {
    if (!canSave) return
    setBusy(true)
    setError('')
    try {
      if (block) {
        if (!createPersonal && !area) return
        await addBlock({
          date: plan.date,
          areaId: area?._id ?? null,
          title: plan.title,
          start: plan.start,
          end: plan.end,
          remindMin: 5,
        })
        tap('success')
        onClose()
        toast(quickSummary(plan, today), {
          action: { label: 'View', run: () => void navigate({ to: '/plan', search: { date: plan.date } }) },
          ms: 4500,
        })
      } else {
        const res = await capture({
          text: plan.title,
          kind: 'task',
          ...(plan.dueMin === null
            ? {}
            : {
                dueAt: quickTaskDue(dueEpoch(plan.date, plan.dueMin), now, (ms) => -new Date(ms).getTimezoneOffset()),
              }),
        })
        tap('success')
        onClose()
        toast(res.duplicate ? 'Already in your inbox' : quickSummary(plan, today), {
          action: { label: 'Open', run: () => void navigate({ to: '/inbox' }) },
          ms: 4500,
        })
      }
    } catch (e) {
      setError(captureErrorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      data-testid="quick-add"
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="flex items-center gap-2">
        <label htmlFor="quick-text" className="sr-only">
          What and when
        </label>
        <input
          id="quick-text"
          data-testid="quick-text"
          data-autofocus
          autoFocus
          autoComplete="off"
          enterKeyHint="done"
          readOnly={busy}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            if (!e.target.value.trim()) {
              setFix({})
              setIgnore([])
              setPicker(null)
            }
            setError('')
          }}
          placeholder="Walk tomorrow at 7am"
          className="h-12 min-w-0 flex-1 rounded-2xl bg-raised px-4 text-base text-ink placeholder:text-subtle focus:outline-none focus:ring-1 focus:ring-accent"
        />
        <button
          type="submit"
          data-testid="quick-save"
          disabled={!canSave}
          className="btn btn-primary h-12 shrink-0 px-5 text-callout"
        >
          {busy ? 'Adding…' : 'Add'}
        </button>
      </div>

      {text.trim() === '' ? (
        <p data-testid="quick-hint" className="text-caption text-muted">
          Include a time to add a block. Leave it out to save a task in your Inbox.
        </p>
      ) : (
        <div data-testid="quick-chips" role="group" aria-label="What Lift understood" className="flex flex-wrap gap-2">
          {chips.map((c) => {
            const Icon =
              c.kind === 'what' ? (block ? CalendarClock : Inbox) : c.kind === 'area' ? null : CHIP_ICONS[c.kind]
            const tone = c.warn
              ? 'bg-warning/15 text-warning'
              : c.parsed
                ? 'bg-accent-dim text-accent'
                : 'bg-raised text-ink'
            return (
              <button
                key={c.kind}
                type="button"
                data-testid={`quick-chip-${c.kind}`}
                aria-expanded={picker === c.kind}
                onClick={() => setPicker(picker === c.kind ? null : c.kind)}
                className={`press num relative inline-flex min-h-10 max-w-full items-center before:absolute before:inset-x-0 before:-inset-y-1.5 gap-1.5 rounded-full px-3 text-caption font-[600] ${tone} ${
                  picker === c.kind ? 'ring-1 ring-ink' : ''
                }`}
              >
                {Icon ? (
                  <Icon className={`size-3.5 ${c.warn || c.parsed ? '' : 'text-muted'}`} />
                ) : (
                  <span
                    className={`size-2.5 rounded-full ${c.warn ? 'bg-warning' : ''}`}
                    style={c.warn ? undefined : { background: areaColor(area?.colorId) }}
                  />
                )}
                <span className="wrap-anywhere" data-testid={`quick-chip-${c.kind}-label`}>
                  {c.label}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {text.trim() !== '' && !plan.title.trim() && (
        <p role="status" data-testid="quick-name-hint" className="text-caption text-muted">
          Add a name, like Walk or Call Dad.
        </p>
      )}

      {block && createPersonal && plan.title.trim() && !picker && (
        <p className="text-caption text-muted">
          Add will create your Personal area. Tap Personal for calendar options.
        </p>
      )}

      {picker && text.trim() !== '' && chips.some((c) => c.kind === picker) && (
        <div data-testid="quick-picker" className="space-y-2 rounded-2xl bg-raised/60 p-3">
          {picker === 'what' && (
            <Options>
              <Option on={block} testId="quick-kind-block" onClick={() => choose({ kind: 'block' })}>
                Time block
              </Option>
              <Option on={!block} testId="quick-kind-task" onClick={() => choose({ kind: 'task' })}>
                Task in Inbox
              </Option>
            </Options>
          )}
          {picker === 'date' && (
            <Options>
              {quickDays(today).map((d) => (
                <Option
                  key={d.date}
                  on={d.date === plan.date && (block || plan.dueMin !== null)}
                  testId={`quick-date-${d.date}`}
                  onClick={() => choose({ date: d.date })}
                >
                  {d.label}
                </Option>
              ))}
              {!block && (
                <Option on={plan.dueMin === null} testId="quick-date-none" onClick={() => choose({ date: null })}>
                  No date
                </Option>
              )}
              <input
                type="date"
                aria-label="Another date"
                min={today}
                value={plan.date}
                onChange={(e) => e.target.value && choose({ date: e.target.value })}
                className="num h-9 rounded-full bg-raised px-3 text-caption text-ink"
              />
            </Options>
          )}
          {picker === 'time' && (
            <div className="flex items-center justify-center gap-2">
              <Step label="15 minutes earlier" testId="quick-earlier" onClick={() => setStart(at - 15)}>
                <Minus className="size-4" />
              </Step>
              <input
                type="time"
                step={300}
                data-testid="quick-time"
                aria-label={block ? 'Start time' : 'Due time'}
                value={hhmm(Math.min(at, 1439))}
                onChange={(e) => e.target.value && setStart(fromHHMM(e.target.value))}
                className="num h-10 w-[136px] rounded-2xl bg-raised px-3 text-center text-base font-[600] text-ink"
              />
              <Step label="15 minutes later" testId="quick-later" onClick={() => setStart(at + 15)}>
                <Plus className="size-4" />
              </Step>
            </div>
          )}
          {picker === 'duration' && (
            <Options>
              {QUICK_LENGTHS.map((m) => (
                <Option
                  key={m}
                  on={plan.end - plan.start === m}
                  testId={`quick-len-${m}`}
                  onClick={() => choose({ minutes: m })}
                >
                  {quickLength(m)}
                </Option>
              ))}
            </Options>
          )}
          {picker === 'area' && emptyPlanner && (
            <div data-testid="quick-setup-card" className="space-y-2">
              <p className="text-caption text-muted">
                Start blank with Personal, or add six areas and a weekday Gym block at 18:00.
              </p>
              <Options>
                <button
                  type="button"
                  disabled={busy}
                  data-testid="quick-blank"
                  onClick={() => choose({ areaId: DRAFT_PERSONAL })}
                  className="btn min-h-11 bg-raised px-4 text-caption"
                >
                  Start blank
                </button>
                <button
                  type="button"
                  disabled={busy}
                  data-testid="quick-setup"
                  onClick={() => void startPlanner('starter')}
                  className="btn min-h-11 bg-raised px-4 text-caption"
                >
                  Use starter week
                </button>
              </Options>
            </div>
          )}
          {picker === 'area' && !emptyPlanner && (
            <Options>
              {areas
                .filter((a) => !a.archived)
                .map((a) => (
                  <Option
                    key={a._id}
                    on={a._id === plan.areaId}
                    testId={`quick-area-${a._id}`}
                    onClick={() => choose({ areaId: a._id })}
                  >
                    <span className="size-2.5 rounded-full" style={{ background: areaColor(a.colorId) }} />
                    {a.name}
                  </Option>
                ))}
            </Options>
          )}
          {picker !== 'what' && read.has(picker) && (
            <button
              type="button"
              data-testid="quick-keep-text"
              onClick={() => keepAsText(picker)}
              className="flex min-h-12 items-center gap-1.5 text-caption text-muted hover:text-ink"
            >
              <RotateCcw className="size-3.5" /> Keep those words in the title
            </button>
          )}
        </div>
      )}

      {block && areas.length > 0 && areas.every((a) => a.archived) && (
        <div data-testid="quick-restore" className="space-y-2 rounded-2xl bg-raised/60 p-3">
          <p className="text-caption text-muted">All your areas are archived. Restore one to schedule this block.</p>
          <Options>
            {areas.map((a) => (
              <button
                key={a._id}
                type="button"
                disabled={busy}
                data-testid={`quick-restore-${a._id}`}
                onClick={() => void startPlanner(a)}
                className="btn min-h-12 max-w-full bg-raised px-4 text-caption wrap-anywhere"
              >
                Restore {a.name}
              </button>
            ))}
          </Options>
        </div>
      )}
      {error && (
        <p role="alert" data-testid="quick-error" className="text-caption text-danger">
          {error}
        </p>
      )}
      <button
        type="button"
        data-testid="quick-more"
        disabled={busy}
        onClick={() => onMore(text)}
        className="flex min-h-11 items-center text-caption font-semibold text-accent hover:text-ink"
      >
        Save a note, link or reminder
      </button>
    </form>
  )
}

function Options({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>
}

function Option({
  on,
  testId,
  onClick,
  children,
}: {
  on: boolean
  testId: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={on}
      onClick={onClick}
      className={`press relative inline-flex h-9 items-center before:absolute before:inset-x-0 before:-inset-y-1.5 gap-1.5 rounded-full px-3 text-caption font-[600] ${
        on ? 'bg-ink text-canvas' : 'bg-raised text-ink'
      }`}
    >
      {children}
    </button>
  )
}

function Step({
  label,
  testId,
  onClick,
  children,
}: {
  label: string
  testId: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      data-testid={testId}
      onClick={onClick}
      className="press grid size-10 place-items-center rounded-full bg-raised text-ink"
    >
      {children}
    </button>
  )
}
