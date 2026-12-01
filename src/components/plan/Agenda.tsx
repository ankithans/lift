import { CalendarDays, Check, ChevronDown, Dumbbell, Lock, Plus, SkipForward, Trash2, Undo2 } from 'lucide-react'
import { AgentChip } from '#/components/activity/AgentChip'
import { useState, type ReactNode } from 'react'
import { alpha, areaColor, clock, duration } from './colors'

export type AgendaBlock = {
  key: string
  start: number
  end: number
  title: string
  intent?: string | null
  todos?: { text: string; done: boolean }[]
  status: 'planned' | 'done' | 'skipped'
  kind: 'block' | 'workout' | 'ritual'
  fixed: boolean
  area: { name: string; colorId: string } | null
}
type Busy = { start: number; end: number; title: string }
export type AgendaActions = {
  done: (b: AgendaBlock) => void
  skip: (b: AgendaBlock) => void
  remove: (b: AgendaBlock) => void
}
const ACTION_WIDTH = 76

type Row =
  | { t: 'block'; b: AgendaBlock; start: number }
  | { t: 'busy'; x: Busy; start: number }
  | { t: 'gap'; start: number; end: number }

/**
 * One tight row per block, in order, with free gaps written out ("45m free")
 * and other calendar events woven in. Blocks that already ended fold into one
 * line. Size `lg` is for the wall screen.
 */
export function Agenda({
  blocks,
  busy = [],
  nowMin,
  onOpen,
  onAdd,
  actions,
  size = 'md',
  foldPast = true,
  showTodos = false,
}: {
  blocks: AgendaBlock[]
  busy?: Busy[]
  /** Minutes since midnight when the date is today, otherwise null. */
  nowMin: number | null
  onOpen?: (key: string) => void
  onAdd?: (start: number) => void
  actions?: AgendaActions
  size?: 'md' | 'lg'
  foldPast?: boolean
  showTodos?: boolean
}) {
  const [showPast, setShowPast] = useState(false)
  const live = blocks.filter((b) => b.status !== 'skipped').sort((a, b) => a.start - b.start)
  const past = nowMin === null ? [] : live.filter((b) => b.end <= nowMin)
  const hidePast = foldPast && !showPast && past.length > 0
  const shown = hidePast ? live.filter((b) => !past.includes(b)) : live
  const shownBusy = busy
    .filter((x) => !(hidePast && nowMin !== null && x.end <= nowMin))
    .sort((a, b) => a.start - b.start)

  const rows: Row[] = [
    ...shown.map((b) => ({ t: 'block' as const, b, start: b.start })),
    ...shownBusy.map((x) => ({ t: 'busy' as const, x, start: x.start })),
  ].sort((a, b) => a.start - b.start)
  // Free time between consecutive items (15 minutes or more).
  const withGaps: Row[] = []
  let cursor =
    hidePast && nowMin !== null ? Math.max(nowMin, past.length ? Math.max(...past.map((b) => b.end)) : 0) : null
  for (const r of rows) {
    const end = r.t === 'block' ? r.b.end : r.t === 'busy' ? r.x.end : r.end
    if (cursor !== null && r.start - cursor >= 15) withGaps.push({ t: 'gap', start: cursor, end: r.start })
    withGaps.push(r)
    cursor = cursor === null ? end : Math.max(cursor, end)
  }

  const lg = size === 'lg'
  const done = past.filter((b) => b.status === 'done' || b.end <= (nowMin ?? 0))

  return (
    <div className={lg ? 'space-y-1' : ''}>
      {foldPast && past.length > 0 && (
        <button
          onClick={() => setShowPast((v) => !v)}
          className={`press flex w-full items-center gap-2 text-left text-subtle hover:text-muted ${lg ? 'h-12 pl-[131px] text-[20px]' : 'h-9 pl-[61px] text-[12.5px]'}`}
        >
          <Check className={lg ? 'size-5' : 'size-3.5'} strokeWidth={2.6} />
          {showPast
            ? 'Hide earlier'
            : `${done.length} done · ${past
                .map((b) => b.title)
                .slice(0, 2)
                .join(', ')}${past.length > 2 ? '…' : ''}`}
          <ChevronDown
            className={`${lg ? 'size-5' : 'size-3.5'} transition-transform ${showPast ? 'rotate-180' : ''}`}
          />
        </button>
      )}
      {withGaps.map((r) => {
        if (r.t === 'gap') {
          return (
            <button
              key={`g${r.start}`}
              disabled={!onAdd}
              onClick={() => onAdd?.(Math.ceil(r.start / 5) * 5)}
              className={`group flex w-full items-center gap-2 text-left text-subtle ${lg ? 'h-10 pl-[131px] text-[18px]' : 'h-8 pl-[61px] pr-1.5 text-[12px]'} ${onAdd ? 'hover:text-ink' : ''}`}
            >
              <span>{duration(r.end - r.start)} free</span>
              <span className="h-px flex-1 border-t border-dashed border-line-strong" />
              {onAdd && <Plus className="size-3.5 opacity-60 group-hover:opacity-100" />}
            </button>
          )
        }
        if (r.t === 'busy') {
          return (
            <div
              key={`x${r.x.start}${r.x.title}`}
              className={`grid w-full items-center ${
                lg
                  ? 'min-h-[64px] grid-cols-[96px_6px_1fr_auto] gap-4 px-3 py-2'
                  : 'min-h-[40px] grid-cols-[42px_3px_1fr_auto] gap-[10px] px-1.5 py-1'
              } ${nowMin !== null && r.x.end <= nowMin ? 'opacity-50' : ''}`}
              title="From Google Calendar"
            >
              <span
                className={`num text-right text-subtle ${lg ? 'text-[22px] font-[600]' : 'text-[12.5px] font-[550]'}`}
              >
                {clock(r.x.start)}
              </span>
              <span
                className="self-stretch rounded-full bg-[repeating-linear-gradient(180deg,var(--color-edge)_0_3px,transparent_3px_6px)]"
                style={{ marginBlock: lg ? 8 : 4 }}
              />
              <span className={`flex min-w-0 items-center gap-1.5 text-muted ${lg ? 'text-[24px]' : 'text-[14px]'}`}>
                <CalendarDays className={`${lg ? 'size-5' : 'size-3.5'} shrink-0 text-subtle`} />
                <span className="truncate">{r.x.title}</span>
              </span>
              <span className={`num text-right text-subtle ${lg ? 'text-[18px]' : 'text-[11.5px]'}`}>
                {duration(r.x.end - r.x.start)}
              </span>
            </div>
          )
        }
        const b = r.b
        const color = areaColor(b.area?.colorId)
        const isNow = nowMin !== null && b.start <= nowMin && b.end > nowMin
        const isPast = nowMin !== null && b.end <= nowMin
        const progress = isNow ? (nowMin! - b.start) / (b.end - b.start) : 0
        const todosLeft = (b.todos ?? []).filter((t) => !t.done).length
        const Row = onOpen ? 'button' : 'div'
        const row = (
          <Row
            key={b.key}
            data-testid={`agenda-${b.key}`}
            {...(onOpen ? { onClick: () => onOpen(b.key) } : {})}
            className={`relative grid w-full items-center overflow-hidden text-left ${onOpen ? 'press' : ''} ${
              lg
                ? 'min-h-[84px] grid-cols-[96px_6px_1fr_auto] gap-4 rounded-[20px] px-3 py-2'
                : 'min-h-[48px] grid-cols-[42px_3px_1fr_auto] gap-[10px] rounded-[14px] px-1.5 py-1.5'
            } ${isPast ? 'opacity-50' : ''}`}
            style={
              isNow ? { background: `linear-gradient(90deg, ${alpha(color, 0.2)}, ${alpha(color, 0.06)})` } : undefined
            }
          >
            <span
              className={`num text-right ${isNow ? 'text-ink' : 'text-muted'} ${lg ? 'text-[22px] font-[600]' : 'text-[12.5px] font-[550]'}`}
            >
              {clock(b.start)}
            </span>
            <span className="self-stretch rounded-full" style={{ background: color, marginBlock: lg ? 8 : 4 }} />
            <span className="min-w-0">
              <span
                className={`flex items-center gap-1.5 font-[620] leading-tight ${lg ? 'text-[28px] tracking-[-0.02em]' : 'text-[15px]'}`}
              >
                {b.status === 'done' && (
                  <Check className={lg ? 'size-6' : 'size-4'} style={{ color }} strokeWidth={3} />
                )}
                {b.kind === 'workout' && b.status !== 'done' && (
                  <Dumbbell className={`${lg ? 'size-6' : 'size-4'} shrink-0`} style={{ color }} />
                )}
                <span className="truncate">{b.title}</span>
                {!lg && <AgentChip ids={[b.key]} />}
                {b.fixed && <Lock className={`${lg ? 'size-4' : 'size-3'} shrink-0 text-subtle`} />}
                {isNow && (
                  <span
                    className={`shrink-0 rounded-md bg-accent font-[700] text-accent-ink ${lg ? 'px-2 py-0.5 text-[14px]' : 'px-1.5 text-[10px]'}`}
                  >
                    NOW
                  </span>
                )}
              </span>
              {(b.intent || (todosLeft > 0 && !showTodos)) && (
                <span className={`block truncate text-muted ${lg ? 'mt-1 text-[19px]' : 'mt-0.5 text-[12.5px]'}`}>
                  {b.intent ?? ''}
                  {todosLeft > 0 && !showTodos
                    ? `${b.intent ? ' · ' : ''}${todosLeft} step${todosLeft > 1 ? 's' : ''} left`
                    : ''}
                </span>
              )}
              {showTodos && b.todos && b.todos.length > 0 && (
                <span className={`mt-1 flex flex-wrap gap-x-4 gap-y-1 ${lg ? 'text-[17px]' : 'text-[12px]'}`}>
                  {b.todos.map((t, i) => (
                    <span key={i} className={t.done ? 'text-subtle line-through' : 'text-ink/85'}>
                      {t.done ? '☑' : '☐'} {t.text}
                    </span>
                  ))}
                </span>
              )}
            </span>
            <span
              className={`num text-right ${lg ? 'text-[18px]' : 'text-[11.5px]'} ${isNow ? 'text-ink' : 'text-subtle'}`}
            >
              {isNow ? `${duration(b.end - nowMin!)} left` : duration(b.end - b.start)}
            </span>
            {isNow && (
              <span
                className="absolute bottom-0 left-0 h-[2px]"
                style={{ width: `${progress * 100}%`, background: color }}
              />
            )}
          </Row>
        )
        return actions && onOpen && !lg ? (
          <SwipeRow key={b.key} block={b} actions={actions}>
            {row}
          </SwipeRow>
        ) : (
          row
        )
      })}
      {live.length === 0 && busy.length === 0 && (
        <p className={`text-subtle ${lg ? 'py-6 text-[22px]' : 'py-4 text-center text-[13px]'}`}>Nothing planned.</p>
      )}
    </div>
  )
}

function SwipeRow({ block, actions, children }: { block: AgendaBlock; actions: AgendaActions; children: ReactNode }) {
  const rest = (el: HTMLDivElement | null) => {
    if (!el || el.dataset.rested) return
    el.dataset.rested = 'true'
    el.scrollLeft = ACTION_WIDTH
  }
  const act = (run: (b: AgendaBlock) => void) => (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.closest('[data-swipe]')?.scrollTo({ left: ACTION_WIDTH, behavior: 'smooth' })
    run(block)
  }
  const action = 'press flex shrink-0 flex-col items-center justify-center gap-0.5 text-xs font-[650]'
  return (
    <div
      ref={rest}
      data-swipe
      data-testid={`agenda-swipe-${block.key}`}
      className="no-scrollbar flex snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain rounded-[14px]"
    >
      <button
        type="button"
        aria-label={block.status === 'done' ? `Mark ${block.title} not done` : `Mark ${block.title} done`}
        onClick={act(actions.done)}
        style={{ width: ACTION_WIDTH }}
        className={`${action} snap-start bg-accent text-accent-ink`}
      >
        {block.status === 'done' ? <Undo2 className="size-4" /> : <Check className="size-4" strokeWidth={2.6} />}
        {block.status === 'done' ? 'Undo' : 'Done'}
      </button>
      <div className="w-full shrink-0 snap-start">{children}</div>
      <div className="flex shrink-0 snap-start">
        <button
          type="button"
          aria-label={`Skip ${block.title} today`}
          onClick={act(actions.skip)}
          style={{ width: ACTION_WIDTH }}
          className={`${action} bg-raised text-ink`}
        >
          <SkipForward className="size-4" />
          Skip
        </button>
        <button
          type="button"
          aria-label={`Delete ${block.title} from today`}
          onClick={act(actions.remove)}
          style={{ width: ACTION_WIDTH }}
          className={`${action} bg-danger text-canvas`}
        >
          <Trash2 className="size-4" />
          Delete
        </button>
      </div>
    </div>
  )
}
