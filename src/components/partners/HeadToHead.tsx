import { Check, Circle, CircleDot, Lock, X } from 'lucide-react'
import { partnerLead } from '../../../shared/partners'
import { Initial, Streak, type Person } from './parts'
import { itemsOf, nowOf, sectionRows, SECTIONS, type Cell, type Item, type PairRow } from './pair'

function Value({ cell, leads, side, testId }: { cell: Cell; leads: boolean; side: 'left' | 'right'; testId: string }) {
  const align = side === 'left' ? 'justify-end text-right' : 'justify-start text-left'
  if (!cell)
    return (
      <span className={`flex min-w-0 items-center gap-1 text-caption text-subtle ${align}`} data-testid={testId}>
        <Lock aria-hidden className="size-3 shrink-0" />
        <span className="truncate">Not shared</span>
      </span>
    )
  return (
    <span className={`flex min-w-0 items-center ${align}`} data-testid={testId}>
      <span
        className={`num line-clamp-2 min-w-0 rounded-lg px-2 py-0.5 text-callout leading-tight font-[650] break-words ${
          leads ? 'bg-accent-dim text-accent' : cell.rank === null ? 'text-subtle' : 'text-ink'
        }`}
      >
        {cell.text}
      </span>
    </span>
  )
}

function Row({ row }: { row: PairRow }) {
  return (
    <li className="grid min-h-9 grid-cols-[minmax(0,1fr)_5.5rem_minmax(0,1fr)] items-center gap-1">
      <Value cell={row.left} leads={row.lead === 'left'} side="left" testId={`h2h-${row.id}-left`} />
      <span className="text-center text-caption text-muted">{row.label}</span>
      <Value cell={row.right} leads={row.lead === 'right'} side="right" testId={`h2h-${row.id}-right`} />
    </li>
  )
}

const MARK = { done: Check, now: CircleDot, next: Circle, open: Circle, missed: X }
const TONE = {
  done: 'text-accent',
  now: 'text-pr',
  next: 'text-subtle',
  open: 'text-subtle',
  missed: 'text-danger',
}

function Items({ items, testId }: { items: Item[] | null; testId: string }) {
  if (items === null)
    return (
      <div className="flex items-center gap-1.5 px-1 text-caption text-subtle" data-testid={testId}>
        <Lock aria-hidden className="size-3" />
        Not shared
      </div>
    )
  if (items.length === 0)
    return (
      <div className="px-1 text-caption text-subtle" data-testid={testId}>
        Nothing today
      </div>
    )
  return (
    <ul className="min-w-0 space-y-1.5" data-testid={testId}>
      {items.map((item, i) => {
        const Icon = MARK[item.state]
        return (
          <li key={i} className="flex min-w-0 items-start gap-1.5">
            <Icon aria-label={item.state} className={`mt-0.5 size-3.5 shrink-0 ${TONE[item.state]}`} />
            <span className="min-w-0">
              <span
                className={`block truncate text-caption font-[550] ${
                  item.state === 'missed' ? 'text-subtle line-through' : item.state === 'now' ? 'text-pr' : 'text-ink'
                }`}
              >
                {item.text}
              </span>
              {item.at && <span className="num block text-caption text-subtle">{item.at}</span>}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function Now({ text, testId }: { text: string | null | undefined; testId: string }) {
  return (
    <div className="min-w-0 rounded-2xl bg-raised px-3 py-2" data-testid={testId}>
      <div className="text-caption text-muted">Now</div>
      {text === undefined ? (
        <div className="flex items-center gap-1.5 text-caption text-subtle">
          <Lock aria-hidden className="size-3" />
          Not shared
        </div>
      ) : (
        <div className="text-callout font-[650] leading-snug text-ink">{text ?? 'Nothing planned'}</div>
      )}
    </div>
  )
}

function Head({
  person,
  side,
  onOpen,
  onScore,
  leads,
}: {
  person: Person
  side: 'left' | 'right'
  onOpen?: () => void
  onScore: () => void
  leads: boolean
}) {
  const who = (
    <span className={`flex min-w-0 items-center gap-2 ${side === 'left' ? '' : 'flex-row-reverse'}`}>
      <Initial person={person} size="size-9" />
      <span className={`min-w-0 ${side === 'left' ? 'text-left' : 'text-right'}`}>
        <span className="block truncate text-callout font-[650] text-ink" data-testid={`h2h-name-${side}`}>
          {person.me ? 'You' : person.name}
        </span>
        <span className={`flex items-center gap-1 text-caption text-muted ${side === 'left' ? '' : 'justify-end'}`}>
          <Streak days={person.streak} />
        </span>
      </span>
    </span>
  )
  return (
    <div className={`flex min-w-0 flex-1 items-center gap-2 ${side === 'left' ? '' : 'flex-row-reverse'}`}>
      {onOpen ? (
        <button type="button" className="press min-w-0 flex-1" onClick={onOpen} data-testid={`h2h-open-${side}`}>
          {who}
        </button>
      ) : (
        <span className="min-w-0 flex-1">{who}</span>
      )}
      <button
        type="button"
        onClick={onScore}
        aria-label={`Day score ${person.score ?? 'none'}: how scoring works`}
        className={`press num shrink-0 rounded-xl px-2 py-1 text-2xl font-[700] leading-none tracking-[-0.03em] ${
          leads ? 'bg-pr-dim text-pr' : 'bg-raised text-ink'
        }`}
        data-testid={`h2h-score-${side}`}
      >
        {person.score ?? '–'}
      </button>
    </div>
  )
}

export function HeadToHead({
  me,
  them,
  onOpenThem,
  onScore,
}: {
  me: Person
  them: Person
  onOpenThem: () => void
  onScore: () => void
}) {
  const ahead = partnerLead(me.score, them.score)
  return (
    <section data-testid="h2h">
      <div className="sticky top-14 z-20 -mx-5 flex items-center gap-2 border-b border-line bg-canvas/95 px-5 py-2.5 backdrop-blur lg:-mx-8 lg:px-8">
        <Head person={me} side="left" onScore={onScore} leads={ahead === 'left'} />
        <span className="shrink-0 text-caption text-subtle">vs</span>
        <Head person={them} side="right" onOpen={onOpenThem} onScore={onScore} leads={ahead === 'right'} />
      </div>
      {SECTIONS.map((section) => (
        <div key={section.id} className="mt-3 rounded-[20px] bg-surface p-3" data-testid={`h2h-${section.id}`}>
          <h3 className="mb-1 text-center text-caption font-[600] text-muted">{section.title}</h3>
          {section.now && (
            <div className="mb-2 grid grid-cols-2 gap-2">
              <Now text={nowOf(me)} testId="h2h-now-left" />
              <Now text={nowOf(them)} testId="h2h-now-right" />
            </div>
          )}
          <ul>
            {sectionRows(me, them, section).map((row) => (
              <Row key={row.id} row={row} />
            ))}
          </ul>
          {section.list && (
            <div className="mt-2 grid grid-cols-2 gap-3 border-t border-line pt-2.5">
              <Items items={itemsOf(me, section.list)} testId={`h2h-${section.list}-list-left`} />
              <Items items={itemsOf(them, section.list)} testId={`h2h-${section.list}-list-right`} />
            </div>
          )}
        </div>
      ))}
    </section>
  )
}
