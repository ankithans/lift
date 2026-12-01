import { Link, createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ConvexError } from 'convex/values'
import { Bot, Eye, Sparkles, Undo2, User } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { Empty } from '#/components/Empty'
import { PageHeader } from '#/components/PageHeader'
import { ListSkeleton } from '#/components/Skeletons'
import { fmtDate, fmtRelativeDay } from '#/lib/format'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'

export const Route = createFileRoute('/_app/activity')({
  head: () => ({ meta: [{ title: 'What your AI did · Lift' }] }),
  component: Activity,
})

type Only = 'agents' | 'all'
const PAGE = 60

function Activity() {
  const [only, setOnly] = useState<Only>('agents')
  const [limit, setLimit] = useState(PAGE)
  const feed = useQuery(api.activity.feed, { only, limit })

  return (
    <main className="page">
      <PageHeader
        title="What your AI did"
        compactTitle="Activity"
        back="/settings"
        subtitle="Every change an AI made through Lift, in plain words. Undo any of them for 24 hours."
      />
      <div role="tablist" aria-label="Show" className="mb-5 flex w-fit rounded-full bg-surface p-1">
        {(['agents', 'all'] as const).map((v) => (
          <button
            key={v}
            role="tab"
            aria-selected={only === v}
            onClick={() => {
              setOnly(v)
              setLimit(PAGE)
            }}
            className={`press h-9 rounded-full px-4 text-sm font-[580] ${only === v ? 'bg-raised text-ink' : 'text-muted hover:text-ink'}`}
          >
            {v === 'agents' ? 'AI' : 'Everything'}
          </button>
        ))}
      </div>
      {feed === undefined ? (
        <ListSkeleton rows={6} />
      ) : feed.items.length === 0 ? (
        <Empty
          icon={Sparkles}
          title={only === 'agents' ? 'Nothing from an AI yet' : 'Nothing yet'}
          body="When Claude, ChatGPT or another AI changes your plan or training through Lift's MCP connection, it shows up here, and you can undo it for 24 hours."
          action={
            <Link to="/settings" className="btn btn-secondary">
              Set up AI access
            </Link>
          }
        />
      ) : (
        <Feed items={feed.items} />
      )}
      {feed?.next != null && (
        <button className="btn btn-secondary mt-4 w-full" onClick={() => setLimit((n) => n + PAGE)}>
          Show older
        </button>
      )}
    </main>
  )
}

type Item = FunctionReturnType<typeof api.activity.feed>['items'][number]

function Feed({ items }: { items: Item[] }) {
  const now = useNow(60_000)
  const groups: { label: string; items: Item[] }[] = []
  for (const it of items) {
    const label = fmtRelativeDay(it.at, now)
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push(it)
    else groups.push({ label, items: [it] })
  }
  return (
    <div className="space-y-6">
      {groups.map((g) => (
        <section key={g.label} aria-label={g.label} className="animate-fade">
          <h2 className="mb-1 t-small text-muted">{g.label}</h2>
          <ul>
            {g.items.map((it) => (
              <Row key={it._id} item={it} now={now} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function messageOf(e: unknown) {
  if (e instanceof ConvexError && typeof e.data === 'string') return e.data
  if (e instanceof Error && e.message.includes('ConvexError: '))
    return e.message.split('ConvexError: ')[1]?.split('\n')[0] ?? 'Could not undo.'
  return 'Could not undo. Try again.'
}

function Row({ item, now }: { item: Item; now: number }) {
  const undo = useMutation(api.activity.undo)
  const [busy, setBusy] = useState(false)
  const Icon = item.kind === 'undo' ? Undo2 : item.kind === 'read' ? Eye : item.agent ? Bot : User
  const ready = item.undo === 'ready' && (item.undoUntil ?? 0) > now
  const run = async (id: Id<'activity'>) => {
    setBusy(true)
    try {
      const { sentence } = await undo({ id })
      toast(sentence)
    } catch (e) {
      toast(messageOf(e), { tone: 'error', ms: 6000 })
    } finally {
      setBusy(false)
    }
  }
  return (
    <li data-testid="activity-row" className="flex items-start gap-3 border-b border-line py-3.5">
      <span
        className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-full ${item.agent ? 'bg-accent-dim text-accent' : 'bg-surface text-muted'}`}
      >
        <Icon aria-hidden className="size-4" strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        <p className={`t-body ${item.kind === 'read' || item.undo === 'done' ? 'text-muted' : 'text-ink'}`}>
          {item.sentence}
        </p>
        <p className="num mt-0.5 t-small text-subtle">
          {fmtDate(item.at, { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' })}
          {item.undo === 'done' && ' · Undone'}
          {!ready && item.reason && item.undo !== 'done' && ` · ${item.reason}`}
        </p>
      </div>
      {ready && (
        <button
          className="btn btn-secondary btn-sm shrink-0"
          disabled={busy}
          aria-label={`Undo: ${item.sentence}`}
          onClick={() => void run(item._id)}
        >
          Undo
        </button>
      )}
    </li>
  )
}
