import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ConvexError } from 'convex/values'
import { CalendarDays, Inbox, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../../convex/_generated/api'
import type { Id } from '../../../../convex/_generated/dataModel'
import { AgentChip } from '#/components/activity/AgentChip'
import { Empty } from '#/components/Empty'
import { PageHeader } from '#/components/PageHeader'
import { Sheet } from '#/components/Sheet'
import { BlockSkeleton } from '#/components/Skeletons'
import { ChipField, EnergyPicker } from '#/components/notes/JournalFields'
import { Markdown } from '#/components/notes/Markdown'
import { AreaPicker, Label } from '#/components/plan/fields'
import { BRAND } from '#/lib/brand'
import { fmtDate } from '#/lib/format'
import { tap } from '#/lib/haptics'
import { dateKey, fromDateKey } from '#/lib/time'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'

type Note = FunctionReturnType<typeof api.notes.get>

export const Route = createFileRoute('/_app/notes/$id')({
  validateSearch: (s: Record<string, unknown>): { date?: string } =>
    typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? { date: s.date } : {},
  head: () => ({ meta: [{ title: `Note · ${BRAND}` }] }),
  component: NotePage,
})

const isNoteId = (id: string): id is Id<'notes'> => id !== 'new' && id.length > 0

function errorMessage(e: unknown) {
  if (e instanceof ConvexError && typeof e.data === 'string') return e.data
  return 'Could not save. Try again.'
}

function NotePage() {
  const { id } = Route.useParams()
  const { date } = Route.useSearch()
  const note = useQuery(api.notes.get, isNoteId(id) ? { id } : 'skip')
  if (!isNoteId(id)) return <NoteEditor key="new" note={null} initialDate={date ?? null} />
  if (note === undefined)
    return (
      <main className="page">
        <PageHeader title="Note" back="/notes" />
        <BlockSkeleton h={320} />
      </main>
    )
  return <NoteEditor key={note._id} note={note} initialDate={null} />
}

function NoteEditor({ note, initialDate }: { note: Note | null; initialDate: string | null }) {
  const navigate = useNavigate()
  const rhythm = useQuery(api.planner.rhythm)
  const create = useMutation(api.notes.create)
  const update = useMutation(api.notes.update)
  const remove = useMutation(api.notes.remove)
  const journal = note?.kind === 'journal'
  const [title, setTitle] = useState(note?.title ?? '')
  const [body, setBody] = useState(note?.body ?? '')
  const [date, setDate] = useState<string | null>(note ? note.date : initialDate)
  const [areaId, setAreaId] = useState<Id<'areas'> | null>(note?.area?._id ?? null)
  const [energy, setEnergy] = useState<number | null>(note?.energy ?? null)
  const [win, setWin] = useState(note?.win ?? '')
  const [change, setChange] = useState(note?.change ?? '')
  const [reading, setReading] = useState(Boolean(note?.body))
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const areas = (rhythm?.areas ?? []).filter((a) => !a.archived)
  const today = dateKey(useNow(60_000))

  const save = async () => {
    setBusy(true)
    try {
      if (!note) {
        const made = await create({
          title: title || undefined,
          body: body || undefined,
          date: date ?? undefined,
          areaId: areaId ?? undefined,
        })
        tap('success')
        toast('Note saved')
        void navigate({ to: '/notes/$id', params: { id: made.id }, replace: true })
        return
      }
      const r = await update({
        id: note._id,
        title,
        body,
        ...(journal ? { energy, win, change } : { date, areaId }),
      })
      tap('success')
      toast(r.changed ? 'Saved' : 'Nothing to save')
      if (body) setReading(true)
    } catch (e) {
      toast(errorMessage(e), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const heading = note?.heading ?? 'New note'
  return (
    <main className="page">
      <PageHeader
        title={heading}
        compactTitle={heading}
        back="/notes"
        eyebrow={
          note ? (
            <span className="inline-flex items-center gap-2">
              {journal ? 'Journal' : 'Note'} · edited {fmtDate(note.updatedAt)} <AgentChip ids={[note._id]} />
            </span>
          ) : undefined
        }
        action={
          note ? (
            <button
              type="button"
              aria-label="Delete note"
              data-testid="note-delete"
              className="icon-btn"
              onClick={() => setConfirming(true)}
            >
              <Trash2 className="size-5" />
            </button>
          ) : undefined
        }
      />

      {journal && (
        <section className="mb-5 space-y-5 rounded-[24px] bg-surface p-4" data-testid="journal-fields">
          <EnergyPicker value={energy} onChange={setEnergy} label="Energy" />
          <ChipField
            id="note-win"
            label="One win"
            value={win}
            onChange={setWin}
            placeholder="What went well"
            ideas={[]}
            testid="win"
          />
          <ChipField
            id="note-change"
            label="One thing to change"
            value={change}
            onChange={setChange}
            placeholder="What you'll do differently"
            ideas={[]}
            testid="change"
          />
        </section>
      )}

      {!journal && (
        <input
          aria-label="Title"
          data-testid="note-title"
          className="field mb-3 text-lg font-[620]"
          placeholder="Title (optional)"
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      )}

      <div className="mb-2 flex items-center justify-between">
        <span className="text-caption font-[550] text-muted">{journal ? 'Notes' : 'Markdown'}</span>
        <div role="tablist" className="flex rounded-full bg-surface p-0.5">
          {(['Write', 'Read'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={(m === 'Read') === reading}
              onClick={() => setReading(m === 'Read')}
              className={`press h-8 rounded-full px-3 text-caption font-[580] ${
                (m === 'Read') === reading ? 'bg-raised text-ink' : 'text-muted'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>
      {reading ? (
        <button
          type="button"
          onClick={() => setReading(false)}
          className="flex min-h-[160px] w-full flex-col items-stretch justify-start rounded-2xl border border-line bg-surface p-4 text-left"
          data-testid="note-read"
        >
          {body.trim() ? (
            <Markdown source={body} />
          ) : (
            <span className="text-muted">Nothing written yet. Tap to write.</span>
          )}
        </button>
      ) : (
        <textarea
          aria-label="Note"
          data-testid="note-body"
          className="field h-auto min-h-[240px] resize-y py-3 font-[450] leading-6"
          placeholder={'Write in markdown: # heading, - list, **bold**'}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      )}

      {!journal && (
        <section className="mt-5">
          <Label>Day</Label>
          <div className="flex flex-wrap items-center gap-2">
            {date ? (
              <span className="chip h-9">
                <CalendarDays className="size-4" /> {fmtDate(fromDateKey(date))}
                <button type="button" aria-label="Unlink day" onClick={() => setDate(null)} className="text-muted">
                  <X className="size-3.5" />
                </button>
              </span>
            ) : (
              <button type="button" className="chip h-9" onClick={() => setDate(today)} data-testid="note-today">
                <CalendarDays className="size-4" /> Today
              </button>
            )}
            <input
              type="date"
              aria-label="Pick a day"
              className="field h-9 w-auto py-0 text-sm"
              value={date ?? ''}
              onChange={(e) => setDate(e.target.value || null)}
            />
          </div>
          {areas.length > 0 && (
            <>
              <Label>Area</Label>
              <AreaPicker areas={areas} value={areaId} onChange={(a) => setAreaId(a === areaId ? null : a)} />
            </>
          )}
        </section>
      )}

      {note && note.items.length > 0 && (
        <section className="mt-5">
          <Label>From your inbox</Label>
          <ul className="space-y-2">
            {note.items.map((i) => (
              <li key={i._id}>
                <Link to="/inbox" className="flex items-center gap-2 rounded-xl bg-surface px-3 py-2.5 text-sm">
                  <Inbox className="size-4 text-muted" />
                  <span className="flex-1 truncate">{i.title}</span>
                  <span className="text-xs text-subtle">{i.status}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <button
        type="button"
        data-testid="note-save"
        disabled={busy || (!note && !title.trim() && !body.trim())}
        onClick={() => void save()}
        className="btn btn-primary mt-6 w-full"
      >
        {note ? 'Save' : 'Save note'}
      </button>

      {note === null && !title && !body && (
        <Empty
          icon={CalendarDays}
          title="A blank page"
          body="Notes are sealed at rest. Agents you allow can add to them, never rewrite them."
        />
      )}

      <Sheet
        open={confirming}
        onClose={() => setConfirming(false)}
        title={journal ? 'Delete this journal entry?' : 'Delete this note?'}
        footer={
          <button
            type="button"
            data-testid="note-delete-confirm"
            className="btn w-full bg-danger/15 text-danger"
            onClick={async () => {
              if (!note) return
              await remove({ id: note._id })
              toast('Deleted')
              void navigate({ to: '/notes' })
            }}
          >
            Delete
          </button>
        }
      >
        <p className="pb-4 text-callout text-muted">It is removed from search too. This can't be undone.</p>
      </Sheet>
    </main>
  )
}
