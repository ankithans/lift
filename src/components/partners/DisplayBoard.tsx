import type { FunctionReturnType } from 'convex/server'
import { Flame, Lock } from 'lucide-react'
import type { api } from '../../../convex/_generated/api'
import { partnerLead } from '../../../shared/partners'
import { type Person } from './parts'
import { nowOf, pairOf, sectionRows, SECTIONS, type Cell, type PairRow } from './pair'

export type DisplayView = NonNullable<FunctionReturnType<typeof api.partnersDisplay.view>>

export const STAGE = { w: 1920, h: 1080 }
export const PAIR_EVERY_MS = 30_000

const MEDAL = ['bg-pr text-black', 'bg-scr-ink-2 text-scr-bg', 'bg-scr-worse text-scr-bg']
const COLUMNS = [
  ['plan.blocks', 'tasks.done', 'plan.focus', 'recovery.percent', 'recovery.hrv', 'recovery.rhr', 'strain.day'],
  [
    'sleep.hours',
    'sleep.performance',
    'workouts.session',
    'workouts.volume',
    'habits.done',
    'nutrition.protein',
    'nutrition.calories',
  ],
]
const LOCKED = ['plan', 'tasks', 'recovery', 'sleep', 'strain', 'workouts', 'habits', 'nutrition']

function Rank({ rank, small = false }: { rank: number | null; small?: boolean }) {
  return (
    <span
      className={`num grid shrink-0 place-items-center rounded-full font-[750] ${small ? 'size-10 text-2xl' : 'size-14 text-scr-fine'} ${
        rank === null ? 'border-2 border-scr-rule text-scr-ink-3' : (MEDAL[rank - 1] ?? 'bg-scr-rule text-scr-ink-2')
      }`}
    >
      {rank ?? '–'}
    </span>
  )
}

function Value({ cell, leads, side }: { cell: Cell; leads: boolean; side: 'left' | 'right' }) {
  const align = side === 'left' ? 'justify-end text-right' : 'justify-start text-left'
  if (!cell)
    return (
      <span className={`flex min-w-0 items-center gap-2 text-2xl text-scr-ink-3 ${align}`}>
        <Lock aria-hidden className="size-5 shrink-0" />
        <span className="truncate">Not shared</span>
      </span>
    )
  return (
    <span className={`flex min-w-0 items-center ${align}`}>
      <span
        className={`num truncate text-4xl font-[700] ${
          leads ? 'text-scr-better' : cell.rank === null ? 'text-scr-ink-3' : 'text-scr-ink'
        }`}
      >
        {cell.text}
      </span>
    </span>
  )
}

function Row({ row }: { row: PairRow }) {
  return (
    <li
      className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_250px_minmax(0,1fr)] items-center gap-4 border-b border-scr-rule last:border-b-0"
      data-testid={`display-row-${row.id}`}
    >
      <Value cell={row.left} leads={row.lead === 'left'} side="left" />
      <span className="truncate text-center text-2xl text-scr-ink-2">{row.label}</span>
      <Value cell={row.right} leads={row.lead === 'right'} side="right" />
    </li>
  )
}

function Hero({ person, side, leads }: { person: Person; side: 'left' | 'right'; leads: boolean }) {
  const now = nowOf(person)
  const flip = side === 'right'
  return (
    <section
      className={`flex min-w-0 items-center gap-8 rounded-[36px] border-2 bg-[var(--scr-card)] px-10 py-7 ${
        flip ? 'flex-row-reverse text-right' : ''
      } ${leads ? 'border-pr' : 'border-[var(--scr-card-edge)]'}`}
      data-testid={`display-hero-${side}`}
    >
      <div className="min-w-0 flex-1">
        <div className={`flex items-center gap-4 ${flip ? 'flex-row-reverse' : ''}`}>
          <Rank rank={person.rank} />
          <h2 className="min-w-0 truncate text-scr-body font-[700] tracking-[-0.03em]">{person.name}</h2>
          {person.streak !== null && person.streak > 0 && (
            <span className="num flex shrink-0 items-center gap-1 text-scr-fine font-[650] text-pr">
              <Flame aria-hidden className="size-8" />
              {person.streak}
            </span>
          )}
        </div>
        <div className="mt-4 text-2xl font-[600] uppercase tracking-[0.12em] text-scr-ink-3">Now</div>
        {now === undefined ? (
          <div className={`flex items-center gap-3 text-scr-fine text-scr-ink-3 ${flip ? 'justify-end' : ''}`}>
            <Lock aria-hidden className="size-7 shrink-0" />
            Schedule not shared
          </div>
        ) : (
          <div className="truncate text-scr-label font-[650] tracking-[-0.02em]">{now ?? 'Nothing planned'}</div>
        )}
      </div>
      <div
        className={`num shrink-0 text-scr-display font-[750] leading-none tracking-[-0.05em] ${
          person.score === null ? 'text-scr-ink-3' : leads ? 'text-pr' : 'text-scr-ink'
        }`}
        data-testid={`display-score-${side}`}
      >
        {person.score ?? '–'}
      </div>
    </section>
  )
}

const formatter = (timeZone: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, ...options })

export function DisplayBoard({ view, now, online }: { view: DisplayView; now: number; online: boolean }) {
  const { board } = view
  const clock = formatter(view.timezone, { hour: '2-digit', minute: '2-digit', hour12: false })
  const day = formatter(view.timezone, { weekday: 'long', day: 'numeric', month: 'long' })
  const pair = pairOf(board.people, Math.floor(now / PAIR_EVERY_MS))
  const rows = pair?.them
    ? SECTIONS.flatMap((s) => sectionRows(pair.me, pair.them ?? pair.me, s)).filter(
        (r, i, all) => all.findIndex((x) => x.id === r.id) === i,
      )
    : []
  const ahead = partnerLead(pair?.me.score, pair?.them?.score)
  const column = (ids: string[]) =>
    ids
      .flatMap((id) => rows.filter((r) => r.id === id || (LOCKED.includes(r.id) && id.startsWith(`${r.id}.`))))
      .filter((r, i, all) => all.indexOf(r) === i)
  return (
    <div className="flex h-full flex-col px-16 py-11" data-testid="display-board">
      <header className="flex items-end justify-between gap-8">
        <div className="min-w-0">
          <div className="truncate text-scr-fine font-[600] text-scr-ink-2">{view.name}</div>
          <div className="truncate text-scr-body font-[700] tracking-[-0.03em]">{day.format(now)}</div>
        </div>
        <div className="num shrink-0 text-scr-title font-[700] tracking-[-0.04em]" data-testid="display-clock">
          {clock.format(now)}
        </div>
      </header>

      {!pair?.them ? (
        <div className="grid flex-1 place-items-center text-center">
          <div>
            <p className="text-scr-body font-[650]">No scoreboard yet</p>
            <p className="mx-auto mt-4 max-w-[1100px] text-scr-fine text-scr-ink-2">
              {board.hint ?? 'Share at least one category both ways with a partner on this screen.'}
            </p>
          </div>
        </div>
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-8">
            <Hero person={pair.me} side="left" leads={ahead === 'left'} />
            <Hero person={pair.them} side="right" leads={ahead === 'right'} />
          </div>
          <div className="mt-6 grid min-h-0 flex-1 grid-cols-2 gap-8">
            {COLUMNS.map((ids, i) => (
              <ul key={i} className="flex min-h-0 flex-col rounded-[36px] bg-[var(--scr-card)] px-8 py-2">
                {column(ids).map((row) => (
                  <Row key={row.id} row={row} />
                ))}
              </ul>
            ))}
          </div>
        </>
      )}

      <footer className="mt-6 flex h-[72px] items-center gap-4">
        <ol className="flex min-w-0 flex-1 items-center gap-4" data-testid="display-leaderboard">
          {board.people.map((p) => {
            const on = p.id === pair?.me.id || p.id === pair?.them?.id
            return (
              <li
                key={p.id}
                className={`flex h-[72px] min-w-0 items-center gap-3 rounded-3xl px-5 ${
                  on ? 'border-2 border-scr-ink-3' : 'bg-[var(--scr-card)]'
                }`}
              >
                <Rank rank={p.rank} small />
                <span className={`truncate text-3xl font-[650] ${on ? 'text-scr-ink' : 'text-scr-ink-2'}`}>
                  {p.name}
                </span>
                <span className="num text-3xl font-[750] text-scr-ink">{p.score ?? '–'}</span>
              </li>
            )
          })}
        </ol>
        <div className="shrink-0 text-right text-2xl text-scr-ink-3">
          <div className={online ? '' : 'text-scr-worse'} data-testid="display-updated">
            {online ? `Updated ${clock.format(view.updatedAt)}` : 'Reconnecting…'}
          </div>
          <div className="mt-1">
            {(pair?.others.length ?? 0) > 1
              ? 'A new pair every 30 seconds'
              : board.counted.length
                ? `Scored on ${board.counted.length} categories`
                : 'Nothing to compare yet'}
          </div>
        </div>
      </footer>
    </div>
  )
}
