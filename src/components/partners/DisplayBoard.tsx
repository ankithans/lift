import type { FunctionReturnType } from 'convex/server'
import { Flame, Lock, Trophy } from 'lucide-react'
import type { api } from '../../../convex/_generated/api'
import { categoryLabel, type Board, type Category, type Person } from './parts'

export type DisplayView = NonNullable<FunctionReturnType<typeof api.partnersDisplay.view>>

export const STAGE = { w: 1920, h: 1080 }

const MEDAL = ['bg-pr text-black', 'bg-scr-ink-2 text-scr-bg', 'bg-scr-worse text-scr-bg']

function Rank({ rank }: { rank: number | null }) {
  return (
    <span
      className={`num grid size-14 shrink-0 place-items-center rounded-full text-scr-fine font-[750] ${
        rank === null ? 'border-2 border-scr-rule text-scr-ink-3' : (MEDAL[rank - 1] ?? 'bg-scr-rule text-scr-ink-2')
      }`}
    >
      {rank ?? '–'}
    </span>
  )
}

function Row({ category }: { category: Category }) {
  const label = categoryLabel(category.key)
  if (!category.shared)
    return (
      <li className="flex h-[48px] items-center gap-4 text-3xl text-scr-ink-3">
        <span className="w-[136px] shrink-0 truncate">{label}</span>
        <Lock aria-hidden className="size-6 shrink-0" />
        <span className="truncate">Not shared</span>
      </li>
    )
  return (
    <li className="flex h-[48px] items-center gap-4 text-3xl">
      <span className="w-[136px] shrink-0 truncate text-scr-ink-2">{label}</span>
      <span className="h-3 min-w-0 flex-1 overflow-hidden rounded-full bg-scr-rule">
        <span
          className={`block h-full rounded-full ${category.counted ? 'bg-scr-better' : 'bg-scr-ink-3'}`}
          style={{ width: `${category.score === null ? 0 : Math.max(3, category.score)}%` }}
        />
      </span>
      <span className="num w-[108px] shrink-0 truncate text-right font-[650] text-scr-ink">{category.value}</span>
    </li>
  )
}

function Column({ person }: { person: Person }) {
  const leads = person.rank === 1 && person.score !== null
  return (
    <section
      className={`flex min-w-0 flex-col rounded-[36px] border-2 bg-[var(--scr-card)] p-9 ${
        leads ? 'border-pr' : 'border-[var(--scr-card-edge)]'
      }`}
    >
      <div className="flex items-center gap-4">
        <Rank rank={person.rank} />
        <h2 className="min-w-0 flex-1 truncate text-scr-label font-[650] tracking-[-0.02em]">{person.name}</h2>
        {person.streak !== null && person.streak > 0 && (
          <span className="num flex shrink-0 items-center gap-1 text-scr-fine font-[650] text-pr">
            <Flame aria-hidden className="size-8" />
            {person.streak}
          </span>
        )}
      </div>
      <div
        className={`num mt-3 text-scr-display font-[750] tracking-[-0.05em] ${
          person.score === null ? 'text-scr-ink-3' : leads ? 'text-pr' : 'text-scr-ink'
        }`}
      >
        {person.score ?? '–'}
      </div>
      <div className="mt-2 flex items-center gap-4 text-3xl text-scr-ink-2">
        <span>
          Week <span className="num font-[650] text-scr-ink">{person.week.average ?? '–'}</span>
        </span>
        {person.week.wins > 0 && (
          <span className="num flex items-center gap-1.5 font-[650] text-pr">
            <Trophy aria-hidden className="size-7" />
            {person.week.wins}
          </span>
        )}
      </div>
      <ul className="mt-auto pt-4">
        {person.categories.map((c) => (
          <Row key={c.key} category={c} />
        ))}
      </ul>
    </section>
  )
}

function Week({ board }: { board: Board }) {
  return (
    <ol className="grid min-w-0 flex-1 grid-cols-7 gap-3">
      {board.days.map((d) => {
        const winner = d.winners.length === 1 ? board.people.find((p) => p.id === d.winners[0]) : undefined
        return (
          <li
            key={d.date}
            className={`flex h-[96px] min-w-0 flex-col justify-center rounded-3xl px-4 ${
              d.state === 'today' ? 'border-2 border-scr-ink-3' : 'bg-[var(--scr-card)]'
            }`}
          >
            <span className="text-2xl font-[600] text-scr-ink-3">{d.letter}</span>
            <span
              className={`truncate text-3xl font-[650] ${
                d.state === 'future' || !winner ? 'text-scr-ink-3' : d.state === 'today' ? 'text-scr-ink' : 'text-pr'
              }`}
            >
              {d.state === 'future' ? '·' : winner ? winner.name : d.winners.length > 1 ? 'Tie' : '–'}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

const formatter = (timeZone: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, ...options })

export function DisplayBoard({ view, now, online }: { view: DisplayView; now: number; online: boolean }) {
  const { board } = view
  const clock = formatter(view.timezone, { hour: '2-digit', minute: '2-digit', hour12: false })
  const day = formatter(view.timezone, { weekday: 'long', day: 'numeric', month: 'long' })
  const alone = board.people.length < 2
  return (
    <div className="flex h-full flex-col px-16 py-14" data-testid="display-board">
      <header className="flex items-end justify-between gap-8">
        <div className="min-w-0">
          <div className="truncate text-scr-fine font-[600] text-scr-ink-2">{view.name}</div>
          <div className="truncate text-scr-body font-[700] tracking-[-0.03em]">{day.format(now)}</div>
        </div>
        <div className="num shrink-0 text-scr-title font-[700] tracking-[-0.04em]" data-testid="display-clock">
          {clock.format(now)}
        </div>
      </header>

      {alone ? (
        <div className="grid flex-1 place-items-center text-center">
          <div>
            <p className="text-scr-body font-[650]">No scoreboard yet</p>
            <p className="mx-auto mt-4 max-w-[1100px] text-scr-fine text-scr-ink-2">
              {board.hint ?? 'Share at least one category both ways with a partner on this screen.'}
            </p>
          </div>
        </div>
      ) : (
        <div
          className="mt-8 grid min-h-0 flex-1 gap-8"
          style={{ gridTemplateColumns: `repeat(${board.people.length}, minmax(0, 1fr))` }}
        >
          {board.people.map((p) => (
            <Column key={p.id} person={p} />
          ))}
        </div>
      )}

      <footer className="mt-8 flex items-center gap-8">
        <Week board={board} />
        <div className="w-[300px] shrink-0 text-right text-2xl text-scr-ink-3">
          <div className={online ? '' : 'text-scr-worse'} data-testid="display-updated">
            {online ? `Updated ${clock.format(view.updatedAt)}` : 'Reconnecting…'}
          </div>
          <div className="mt-1 truncate">
            {board.counted.length
              ? `Scored on ${board.counted.length} of ${board.people[0]?.categories.length ?? 7}`
              : 'Nothing to compare yet'}
          </div>
        </div>
      </footer>
    </div>
  )
}
