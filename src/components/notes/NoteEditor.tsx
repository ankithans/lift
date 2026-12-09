import { Link, useNavigate } from '@tanstack/react-router'
import { EditorContent, useEditor } from '@tiptap/react'
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import {
  CalendarDays,
  ChevronLeft,
  CircleDot,
  CircleOff,
  Ellipsis,
  Inbox,
  Pin,
  PinOff,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { AgentChip } from '#/components/activity/AgentChip'
import { areaColor } from '#/components/plan/colors'
import { fmtDate } from '#/lib/format'
import { useAutosave, useOnChange, useOnUnmount } from '#/lib/hooks/autosave'
import { dateKey, fromDateKey } from '#/lib/time'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'
import { KeyboardBar, SelectionBubble, SlashMenu } from './EditorChrome'
import { createSlashStore, noteExtensions, normalBody } from './editorKit'
import { ENERGY } from './JournalFields'
import { Menu, type MenuItem } from './Menu'
import { fmtAgo } from './when'

export type Note = FunctionReturnType<typeof api.notes.get>

type Snap = {
  title: string
  body: string
  date: string | null
  areaId: Id<'areas'> | null
  energy: number | null
  win: string
  change: string
}

const snapOf = (note: Note | null | undefined, date: string | null): Snap => ({
  title: note?.title ?? '',
  body: note?.body ?? '',
  date: note ? note.date : date,
  areaId: note?.area?._id ?? null,
  energy: note?.energy ?? null,
  win: note?.win ?? '',
  change: note?.change ?? '',
})

const line = (s: string) => s.replace(/\s+/g, ' ').trim()
const same = (a: Snap, b: Snap) =>
  line(a.title) === line(b.title) &&
  normalBody(a.body) === normalBody(b.body) &&
  a.date === b.date &&
  a.areaId === b.areaId &&
  a.energy === b.energy &&
  line(a.win) === line(b.win) &&
  line(a.change) === line(b.change)
const blank = (s: Snap) => !line(s.title) && !normalBody(s.body)

const STATUS = {
  dirty: 'Saving…',
  saving: 'Saving…',
  saved: 'Saved · Edited just now',
  error: 'Not saved yet · retrying',
}

export function NoteEditor({
  note,
  routeId,
  draftDate,
  onCreated,
  onClosed,
}: {
  note: Note | null | undefined
  routeId: Id<'notes'> | null
  draftDate: string | null
  onCreated: (id: Id<'notes'>) => void
  onClosed: () => void
}) {
  const navigate = useNavigate()
  const now = useNow(30_000)
  const rhythm = useQuery(api.planner.rhythm)
  const create = useMutation(api.notes.create)
  const update = useMutation(api.notes.update)
  const remove = useMutation(api.notes.remove)
  const restore = useMutation(api.notes.restore)
  const pin = useMutation(api.notes.pin)
  const [fresh] = useState(!note && !routeId)
  const id = useRef<Id<'notes'> | null>(routeId ?? note?._id ?? null)
  useOnUnmount(onClosed)
  const session = useRef({ touched: false, gone: false })
  const journal = note?.kind === 'journal'
  const deleted = Boolean(note?.deletedAt)
  const [focused, setFocused] = useState(false)
  const [store] = useState(createSlashStore)
  const [initial] = useState(() => snapOf(note, draftDate))

  const {
    saver,
    state,
    value: snap,
    adopted,
  } = useAutosave<Snap>({
    initial,
    equal: same,
    save: async (v) => {
      if (session.current.gone) return
      if (!id.current) {
        if (blank(v)) return
        const made = await create({
          title: line(v.title) || undefined,
          body: normalBody(v.body) || undefined,
          date: v.date ?? undefined,
          areaId: v.areaId ?? undefined,
        })
        id.current = made.id
        session.current.touched = true
        onCreated(made.id)
        return made.updatedAt
      }
      const done = await update({
        id: id.current,
        title: v.title,
        body: v.body,
        ...(journal ? { energy: v.energy, win: v.win, change: v.change } : { date: v.date, areaId: v.areaId }),
      })
      session.current.touched = true
      return done.updatedAt
    },
    onLeave: (s) => {
      const s0 = session.current
      if (id.current && s0.touched && !s0.gone && !journal && blank(s.current))
        void remove({ id: id.current, forever: true })
    },
  })

  const editor = useEditor({
    extensions: noteExtensions(store, journal ? 'Anything else about the day…' : "Write, or press '/' for blocks"),
    content: initial.body,
    contentType: 'markdown',
    editable: !deleted,
    immediatelyRender: false,
    editorProps: {
      attributes: { class: 'note-doc', 'aria-label': 'Note', 'data-testid': 'note-body', spellcheck: 'true' },
    },
    onUpdate: ({ editor: e }) => saver.patch({ body: e.getMarkdown() }),
    onFocus: () => setFocused(true),
    onBlur: () => {
      setFocused(false)
      void saver.flush()
    },
  })

  useOnChange(note?.updatedAt, () => {
    if (note) saver.offer(snapOf(note, null), note.updatedAt)
  })
  useOnChange(`${adopted}:${Boolean(editor)}`, () => {
    if (editor && adopted)
      editor.commands.setContent(saver.current.body, { contentType: 'markdown', emitUpdate: false })
  })
  useOnChange(deleted, () => editor?.setEditable(!deleted))

  const areas = (rhythm?.areas ?? []).filter((a) => !a.archived)
  const area = areas.find((a) => a._id === snap.areaId) ?? null
  const today = dateKey(now)
  const status = state === 'idle' ? (note ? `Edited ${fmtAgo(note.updatedAt, now)}` : 'New note') : STATUS[state]

  const trash = async () => {
    if (!id.current) return void navigate({ to: '/notes' })
    const gone = id.current
    await saver.flush()
    session.current.gone = true
    await remove({ id: gone })
    toast('Moved to Recently deleted', { action: { label: 'Undo', run: () => void restore({ id: gone }) } })
    void navigate({ to: '/notes' })
  }

  const items: MenuItem[] = [
    ...(note && !journal
      ? [
          {
            label: note.pinned ? 'Unpin' : 'Pin to top',
            icon: note.pinned ? PinOff : Pin,
            run: () => void pin({ id: note._id, pinned: !note.pinned }),
            testid: 'note-pin',
          },
        ]
      : []),
    ...(journal
      ? []
      : [
          snap.date
            ? { label: 'Unlink from day', icon: CalendarDays, run: () => saver.patch({ date: null }) }
            : {
                label: 'Link to today',
                icon: CalendarDays,
                run: () => saver.patch({ date: today }),
                testid: 'note-today',
              },
          ...areas.map((a) => ({
            label: a._id === snap.areaId ? `Remove from ${a.name}` : `Area: ${a.name}`,
            icon: a._id === snap.areaId ? CircleOff : CircleDot,
            run: () => saver.patch({ areaId: a._id === snap.areaId ? null : a._id }),
          })),
        ]),
    { label: 'Delete', icon: Trash2, run: () => void trash(), danger: true, testid: 'note-delete' },
  ]

  return (
    <section
      data-testid="note-editor"
      className="flex min-h-dvh flex-col bg-black lg:h-dvh lg:min-h-0 lg:overflow-y-auto"
    >
      <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-1 bg-black/90 px-2 pt-[var(--safe-top)] backdrop-blur lg:px-5">
        <Link to="/notes" aria-label="All notes" className="icon-btn lg:hidden" data-testid="note-back">
          <ChevronLeft className="size-6" />
        </Link>
        <span
          role="status"
          aria-live="polite"
          data-testid="note-status"
          className={`min-w-0 flex-1 truncate px-1 text-xs ${state === 'error' ? 'text-warning' : 'text-subtle'}`}
        >
          {deleted ? 'In Recently deleted' : status}
        </span>
        {note && <AgentChip ids={[note._id]} />}
        {!deleted && (
          <Menu label="Note options" items={items} testid="note-menu">
            <Ellipsis className="size-5" />
          </Menu>
        )}
      </header>

      <div className="mx-auto w-full max-w-[720px] flex-1 px-5 pb-48 pt-2 lg:px-10 lg:pt-10">
        {deleted && note && (
          <div
            data-testid="note-deleted"
            className="mb-6 flex flex-wrap items-center gap-2 rounded-2xl bg-surface px-4 py-3 text-sm text-muted"
          >
            <span className="min-w-0 flex-1">
              This note is in Recently deleted. It is removed for good after 30 days.
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="note-restore"
              onClick={() => void restore({ id: note._id }).then(() => toast('Restored'))}
            >
              <RotateCcw className="size-4" /> Restore
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm text-danger"
              data-testid="note-purge"
              onClick={() => {
                session.current.gone = true
                void remove({ id: note._id, forever: true }).then(() => navigate({ to: '/notes' }))
              }}
            >
              Delete forever
            </button>
          </div>
        )}

        {journal && note?.date ? (
          <h1 className="note-title text-ink" data-testid="note-heading">
            {fmtDate(fromDateKey(note.date), { weekday: 'long', month: 'long', day: 'numeric' })}
          </h1>
        ) : (
          <div className="note-title-grow" data-value={`${snap.title} `}>
            <textarea
              rows={1}
              aria-label="Title"
              data-testid="note-title"
              placeholder="Untitled"
              maxLength={200}
              autoFocus={fresh && !note}
              readOnly={deleted}
              className="note-title"
              value={snap.title}
              onChange={(e) => saver.patch({ title: e.target.value.replace(/\n/g, ' ') })}
              onBlur={() => void saver.flush()}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== 'ArrowDown') return
                e.preventDefault()
                editor?.commands.focus('start')
              }}
            />
          </div>
        )}

        {(snap.date || area) && !journal && (
          <div
            className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-subtle"
            data-testid="note-meta"
          >
            {snap.date && (
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="size-3.5" /> {fmtDate(fromDateKey(snap.date))}
                <button
                  type="button"
                  aria-label="Unlink day"
                  className="hover:text-ink"
                  onClick={() => saver.patch({ date: null })}
                >
                  <X className="size-3" />
                </button>
              </span>
            )}
            {area && (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: areaColor(area.colorId) }} />
                {area.name}
                <button
                  type="button"
                  aria-label={`Remove from ${area.name}`}
                  className="hover:text-ink"
                  onClick={() => saver.patch({ areaId: null })}
                >
                  <X className="size-3" />
                </button>
              </span>
            )}
          </div>
        )}

        {journal && (
          <div className="mt-5 space-y-3 border-y border-line py-4" data-testid="journal-fields">
            <div className="flex items-center gap-3">
              <span className="w-16 shrink-0 text-caption text-subtle">Energy</span>
              <div role="radiogroup" aria-label="Energy" className="flex gap-1.5">
                {ENERGY.map((e) => (
                  <button
                    key={e.value}
                    type="button"
                    role="radio"
                    aria-checked={snap.energy === e.value}
                    aria-label={`${e.value}, ${e.label}`}
                    data-testid={`energy-${e.value}`}
                    disabled={deleted}
                    onClick={() => saver.patch({ energy: snap.energy === e.value ? null : e.value })}
                    className={`press num grid size-8 place-items-center rounded-full text-sm font-[650] ${
                      snap.energy === e.value ? 'bg-accent text-accent-ink' : 'bg-surface text-muted hover:text-ink'
                    }`}
                  >
                    {e.value}
                  </button>
                ))}
              </div>
              <span className="text-caption text-muted">{ENERGY.find((e) => e.value === snap.energy)?.label}</span>
            </div>
            {(
              [
                ['win', 'Win', 'What went well'],
                ['change', 'Change', "What you'll do differently"],
              ] as const
            ).map(([key, label, hint]) => (
              <label key={key} className="flex items-center gap-3">
                <span className="w-16 shrink-0 text-caption text-subtle">{label}</span>
                <input
                  data-testid={`journal-${key}`}
                  className="min-w-0 flex-1 bg-transparent text-callout text-ink outline-none placeholder:text-faint"
                  placeholder={hint}
                  maxLength={280}
                  readOnly={deleted}
                  value={snap[key]}
                  onChange={(e) => saver.patch({ [key]: e.target.value })}
                  onBlur={() => void saver.flush()}
                />
              </label>
            ))}
          </div>
        )}

        <EditorContent editor={editor} className="mt-4" />

        {note && note.items.length > 0 && (
          <div className="mt-10 border-t border-line pt-4">
            <span className="text-xs font-[600] text-subtle">From your inbox</span>
            <ul className="mt-2">
              {note.items.map((i) => (
                <li key={i._id}>
                  <Link to="/inbox" className="flex h-10 items-center gap-2.5 text-sm text-muted hover:text-ink">
                    <Inbox className="size-4" />
                    <span className="flex-1 truncate">{i.title}</span>
                    <span className="text-xs text-subtle">{i.status}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {editor && !deleted && (
        <>
          <SelectionBubble editor={editor} />
          <KeyboardBar editor={editor} store={store} show={focused} />
        </>
      )}
      <SlashMenu store={store} />
    </section>
  )
}
