import { useQueries, useQuery } from 'convex/react'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import {
  notesCutAt,
  notesFirstCut,
  notesListed,
  notesMerged,
  type NotesCut,
  type NotesKind,
} from '../../../shared/notes'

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

type Rows = Half['rows']
type Listing = {
  cut: NotesCut
  last: { recent: Half; older: Half } | null
  whole: { until: Rows | undefined } | null
}
const opened = (kind: NotesKind): Listing => ({ cut: savedCut(kind), last: null, whole: null })

export function useNotesList(kind: NotesKind, on: boolean): Rows | undefined {
  const [listings, setListings] = useState(() => ({ note: opened('note'), journal: opened('journal') }))
  const was = listings[kind]
  const { last, whole } = was
  const { at, next } = was.cut
  // Protocol: Convex applies a whole Transition before it tells anyone, so useQueries reads both halves at one moment.
  const got: Record<string, Half | Error | undefined> = useQueries(
    useMemo(() => (on && !whole ? partsOf(kind, at, next) : {}), [on, whole, kind, at, next]),
  )
  const list = useQuery(api.notes.list, on && whole ? { kind, limit: 200 } : 'skip')
  useEffect(() => {
    try {
      localStorage.setItem(keyOf(kind), String(at))
    } catch (e) {
      console.warn('The split of the notes list was not remembered', e)
    }
  }, [kind, at])

  const become = (now: Partial<Listing>) => setListings({ ...listings, [kind]: { ...was, ...now } })
  if (whole) {
    if (whole.until && (list || !on)) become({ whole: { until: undefined } })
    return list ?? whole.until
  }
  const answer = (part: string) => (got[part] instanceof Error ? undefined : got[part])
  const [recent, older] = [answer('recent'), answer('older')]
  const { rows, cut } = notesListed(kind, was.cut, {
    recent,
    older,
    nextRecent: answer('nextRecent'),
    nextOlder: answer('nextOlder'),
  })
  const both = recent && older ? { recent, older } : null
  if (Object.values(got).some((half) => half instanceof Error)) {
    const until = rows ?? (last ? notesMerged(kind, last.recent, last.older) : undefined)
    become({ whole: { until }, last: null })
  } else if (cut !== was.cut || both?.recent !== last?.recent || both?.older !== last?.older)
    become({ cut, last: both })
  return rows
}
