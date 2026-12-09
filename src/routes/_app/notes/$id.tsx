import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { api } from '../../../../convex/_generated/api'
import type { Id } from '../../../../convex/_generated/dataModel'
import { BlockSkeleton } from '#/components/Skeletons'
import { NoteEditor } from '#/components/notes/NoteEditor'
import { BRAND } from '#/lib/brand'

export const Route = createFileRoute('/_app/notes/$id')({
  validateSearch: (s: Record<string, unknown>): { date?: string } =>
    typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? { date: s.date } : {},
  head: () => ({ meta: [{ title: `Note · ${BRAND}` }] }),
  component: NotePage,
})

const isNoteId = (id: string): id is Id<'notes'> => id !== 'new' && id.length > 0

const drafts = { seq: 0, open: new Map<string, string>() }
const draftKey = () => `draft-${drafts.seq}`
const closed = (key: string) => {
  for (const [id, k] of drafts.open) if (k === key) drafts.open.delete(id)
}

function NotePage() {
  const { id } = Route.useParams()
  const { date } = Route.useSearch()
  const navigate = useNavigate()
  const note = useQuery(api.notes.get, isNoteId(id) ? { id } : 'skip')
  const stillOpen = drafts.open.get(id)
  const onCreated = (made: Id<'notes'>) => {
    drafts.open.set(made, draftKey())
    drafts.seq++
    void navigate({ to: '/notes/$id', params: { id: made }, replace: true })
  }
  if (!isNoteId(id)) {
    const key = draftKey()
    return (
      <NoteEditor
        key={key}
        note={null}
        routeId={null}
        draftDate={date ?? null}
        onCreated={onCreated}
        onClosed={() => closed(key)}
      />
    )
  }
  if (note === undefined && !stillOpen)
    return (
      <div className="mx-auto max-w-[720px] px-5 pt-20 lg:px-10">
        <BlockSkeleton h={48} />
        <div className="mt-6">
          <BlockSkeleton h={280} />
        </div>
      </div>
    )
  const key = stillOpen ?? id
  return (
    <NoteEditor
      key={key}
      note={note}
      routeId={id}
      draftDate={null}
      onCreated={onCreated}
      onClosed={() => closed(key)}
    />
  )
}
