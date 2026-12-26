import { useQueries } from 'convex/react'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { notesCutAt, notesFirstCut, notesListed, type NotesCut, type NotesKind } from '../../../shared/notes'

type Half = FunctionReturnType<typeof api.notes.listPart>
type Args = FunctionArgs<typeof api.notes.listPart>

const keyOf = (kind: NotesKind) => `lift.notes.cut.${kind}`

function savedCut(kind: NotesKind): NotesCut {
  try {
    const at = Number(localStorage.getItem(keyOf(kind)))
    if (at > 0) return notesCutAt(at)
  } catch (e) {
    console.warn('The notes list starts from a new split', e)
  }
  return notesFirstCut(Date.now())
}

const ask = (args: Args) => ({ query: api.notes.listPart, args })
const partsOf = (kind: NotesKind, at: number, next: number | null) => ({
  recent: ask({ kind, part: 'recent', cut: at }),
  older: ask({ kind, part: 'older', cut: at }),
  ...(next === null
    ? {}
    : {
        nextRecent: ask({ kind, part: 'recent', cut: next }),
        nextOlder: ask({ kind, part: 'older', cut: next }),
      }),
})

export function useNotesList(kind: NotesKind, on: boolean): Half['rows'] | undefined {
  const [cuts, setCuts] = useState(() => ({ note: savedCut('note'), journal: savedCut('journal') }))
  const was = cuts[kind]
  const { at, next } = was
  // Protocol: Convex applies a whole Transition before it tells anyone, so useQueries reads both halves at one moment.
  const got: Record<string, Half | Error | undefined> = useQueries(
    useMemo(() => (on ? partsOf(kind, at, next) : {}), [on, kind, at, next]),
  )
  const answer = (part: string) => {
    const half = got[part]
    if (!(half instanceof Error)) return half
    if (part.startsWith('next')) return undefined
    throw half
  }
  const { rows, cut } = notesListed(kind, was, {
    recent: answer('recent'),
    older: answer('older'),
    nextRecent: answer('nextRecent'),
    nextOlder: answer('nextOlder'),
  })
  if (cut !== was) setCuts({ ...cuts, [kind]: cut })
  useEffect(() => {
    try {
      localStorage.setItem(keyOf(kind), String(at))
    } catch (e) {
      console.warn('The split of the notes list was not remembered', e)
    }
  }, [kind, at])
  return rows
}
