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

const drafts = { seq: 0, adopted: new Map<string, string>() }
const draftKey = () => `draft-${drafts.seq}`

function NotePage() {
  const { id } = Route.useParams()
  const { date } = Route.useSearch()
  const navigate = useNavigate()
  const note = useQuery(api.notes.get, isNoteId(id) ? { id } : 'skip')
  const adopted = drafts.adopted.get(id)
  const onCreated = (made: Id<'notes'>) => {
    drafts.adopted.set(made, draftKey())
    drafts.seq++
    void navigate({ to: '/notes/$id', params: { id: made }, replace: true })
  }
  if (!isNoteId(id)) return <NoteEditor key={draftKey()} note={null} draftDate={date ?? null} onCreated={onCreated} />
  if (note === undefined && !adopted)
    return (
      <div className="mx-auto max-w-[720px] px-5 pt-20 lg:px-10">
        <BlockSkeleton h={48} />
        <div className="mt-6">
          <BlockSkeleton h={280} />
        </div>
      </div>
    )
  return <NoteEditor key={adopted ?? id} note={note} draftDate={null} onCreated={onCreated} />
}
