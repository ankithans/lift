import type { FunctionReturnType } from 'convex/server'
import { ConvexError } from 'convex/values'
import { Flame, Lock, Trophy } from 'lucide-react'
import type { api } from '../../../convex/_generated/api'
import { PARTNER_CATEGORY_INFO, partnerCategoryInfo, type PartnerCategory } from '../../../shared/partners'

export type Board = FunctionReturnType<typeof api.partners.scoreboard>
export type Person = Board['people'][number]
export type Category = Person['categories'][number]
export type Overview = FunctionReturnType<typeof api.partners.overview>
export type Partner = Overview['partners'][number]

export const BOARD_EVERY_MS = 5 * 60_000

export function errorText(e: unknown) {
  if (e instanceof ConvexError && typeof e.data === 'string') return e.data
  return 'Something went wrong. Try again.'
}

export const categoryLabel = (key: PartnerCategory) => partnerCategoryInfo(key).label

export const labelsOf = (keys: readonly PartnerCategory[]) =>
  PARTNER_CATEGORY_INFO.filter((c) => keys.includes(c.key))
    .map((c) => c.label)
    .join(', ')

const MEDAL = ['bg-pr-dim text-pr', 'bg-raised text-ink', 'bg-raised text-warning']

export function Medal({ rank, className = '' }: { rank: number | null; className?: string }) {
  if (rank === null)
    return (
      <span
        aria-label="Not ranked"
        className={`grid size-7 shrink-0 place-items-center rounded-full bg-raised text-caption text-subtle ${className}`}
      >
        –
      </span>
    )
  return (
    <span
      aria-label={`Rank ${rank}`}
      className={`num grid size-7 shrink-0 place-items-center rounded-full text-caption font-[700] ${MEDAL[rank - 1] ?? 'bg-raised text-muted'} ${className}`}
    >
      {rank}
    </span>
  )
}

export function Initial({ person, size = 'size-10' }: { person: { initial: string; me?: boolean }; size?: string }) {
  return (
    <span
      aria-hidden
      className={`grid ${size} shrink-0 place-items-center rounded-full text-callout font-[650] ${
        person.me ? 'bg-accent-dim text-accent' : 'bg-raised text-ink'
      }`}
    >
      {person.initial}
    </span>
  )
}

export function Streak({ days }: { days: number | null }) {
  if (days === null || days <= 0) return null
  return (
    <span className="num inline-flex items-center gap-0.5 text-caption font-[600] text-pr" title="Habit streak">
      <Flame aria-hidden className="size-3.5" />
      {days}
    </span>
  )
}

export function Wins({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <span className="num inline-flex items-center gap-1 text-caption font-[600] text-pr">
      <Trophy aria-hidden className="size-3.5" />
      {count}
    </span>
  )
}

export function CategoryRow({ category }: { category: Category }) {
  const label = categoryLabel(category.key)
  if (!category.shared)
    return (
      <li className="flex h-7 items-center gap-3" data-testid={`partner-cat-${category.key}`}>
        <span className="w-[72px] shrink-0 text-caption text-subtle">{label}</span>
        <span className="flex flex-1 items-center gap-1.5 text-caption text-subtle">
          <Lock aria-hidden className="size-3" />
          Not shared
        </span>
      </li>
    )
  const width = category.score === null ? 0 : Math.max(3, category.score)
  return (
    <li className="flex h-7 items-center gap-3" data-testid={`partner-cat-${category.key}`} title={category.detail}>
      <span className="w-[72px] shrink-0 text-caption text-muted">{label}</span>
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised">
        <span
          className={`block h-full rounded-full ${category.counted ? 'bg-accent' : 'bg-edge'}`}
          style={{ width: `${width}%` }}
        />
      </span>
      <span className="num w-16 shrink-0 text-right text-caption font-[600] text-ink">{category.value}</span>
    </li>
  )
}

export function PersonCard({ person, onOpen, index }: { person: Person; onOpen?: () => void; index: number }) {
  const first = person.rank === 1 && person.score !== null
  const body = (
    <>
      <div className="flex items-center gap-3">
        <Medal rank={person.rank} />
        <Initial person={person} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-callout font-[650] text-ink" data-testid={`partner-name-${index}`}>
              {person.name}
            </span>
            {person.me && <span className="rounded-full bg-raised px-2 text-caption text-muted">You</span>}
            <Streak days={person.streak} />
          </div>
          <div className="text-caption text-muted">
            {person.score === null
              ? person.ranked
                ? 'No score yet today'
                : 'Nothing shared both ways'
              : `${person.categories.filter((c) => c.shared && c.counted).length} categories counted`}
          </div>
        </div>
        <div className="text-right">
          <div
            className={`num text-4xl font-[700] leading-none tracking-[-0.04em] ${first ? 'text-pr' : 'text-ink'}`}
            data-testid={`partner-score-${index}`}
          >
            {person.score ?? '–'}
          </div>
        </div>
      </div>
      <ul className="mt-4 space-y-0.5">
        {person.categories.map((c) => (
          <CategoryRow key={c.key} category={c} />
        ))}
      </ul>
    </>
  )
  const frame = `block w-full rounded-[20px] bg-surface p-4 text-left ${first ? 'ring-1 ring-pr-dim' : ''}`
  return onOpen ? (
    <button type="button" className={`press ${frame}`} onClick={onOpen} data-testid={`partner-card-${index}`}>
      {body}
    </button>
  ) : (
    <div className={frame} data-testid={`partner-card-${index}`}>
      {body}
    </div>
  )
}

export function WeekStrip({ board }: { board: Board }) {
  const nameOf = (id: Person['id']) => board.people.find((p) => p.id === id)
  return (
    <ol className="grid grid-cols-7 gap-1.5" data-testid="partners-week-strip">
      {board.days.map((d) => {
        const winner = d.winners.length === 1 ? nameOf(d.winners[0]) : undefined
        return (
          <li
            key={d.date}
            className={`flex flex-col items-center gap-1.5 rounded-2xl py-2.5 ${
              d.state === 'today' ? 'bg-raised' : 'bg-surface'
            }`}
          >
            <span className={`text-caption font-[600] ${d.state === 'today' ? 'text-ink' : 'text-muted'}`}>
              {d.letter}
            </span>
            {d.state === 'future' ? (
              <span aria-label="Not yet" className="size-8 rounded-full border border-dashed border-line-strong" />
            ) : winner ? (
              <span
                title={`${winner.name}${d.state === 'today' ? ' leads' : ' won'}`}
                className={`grid size-8 place-items-center rounded-full text-caption font-[700] ${
                  d.state === 'today' ? 'bg-accent-dim text-accent' : 'bg-pr-dim text-pr'
                }`}
              >
                {winner.initial}
              </span>
            ) : (
              <span
                title={d.winners.length > 1 ? 'A tie' : 'No score'}
                className="grid size-8 place-items-center rounded-full bg-raised text-caption text-subtle"
              >
                {d.winners.length > 1 ? '=' : '–'}
              </span>
            )}
          </li>
        )
      })}
    </ol>
  )
}

export function WeekRows({ board }: { board: Board }) {
  const ranked = board.people
    .filter((p) => p.ranked)
    .sort((a, b) => (a.week.rank ?? 99) - (b.week.rank ?? 99) || Number(b.me) - Number(a.me))
  return (
    <ul className="overflow-hidden rounded-[20px] bg-surface" data-testid="partners-week-rows">
      {ranked.map((p, i) => (
        <li key={p.id} className={`flex items-center gap-3 px-4 py-3 ${i === 0 ? '' : 'border-t border-line'}`}>
          <Medal rank={p.week.rank} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-callout font-[650] text-ink">{p.name}</span>
              {p.me && <span className="rounded-full bg-raised px-2 text-caption text-muted">You</span>}
              <Wins count={p.week.wins} />
            </div>
            <div className="mt-2 flex h-8 items-end gap-1" aria-hidden>
              {board.days.map((d) => {
                const score = d.scores.find((s) => s.id === p.id)?.score ?? null
                const won = d.state === 'done' && d.winners.includes(p.id)
                return (
                  <span key={d.date} className="flex h-full flex-1 items-end rounded-sm bg-raised">
                    <span
                      className={`block w-full rounded-sm ${won ? 'bg-pr' : d.state === 'today' ? 'bg-accent' : 'bg-edge'}`}
                      style={{ height: score === null ? 0 : `${Math.max(6, score)}%` }}
                    />
                  </span>
                )
              })}
            </div>
          </div>
          <div className="text-right">
            <div className="num text-2xl font-[700] leading-none tracking-[-0.03em] text-ink">
              {p.week.average ?? '–'}
            </div>
            <div className="mt-1 text-caption text-muted">avg</div>
          </div>
        </li>
      ))}
    </ul>
  )
}
