import { ConvexProvider, ConvexReactClient } from 'convex/react'
import { act, createElement, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { NOTES_RECENT, notesJournalCut, type NotesKind } from '../../../shared/notes'
import { useNotesList } from './notesList'

const START = Date.parse('2026-12-01T15:00:00Z')
type Row = { _id: string; pinned: boolean; date: string | null; updatedAt: number }
type Args = { kind: NotesKind; part?: 'recent' | 'older'; cut?: number }
type Asked = { path: string; args: Args }
type Change = { type: 'Add'; queryId: number; udfPath: string; args: Args[] } | { type: 'Remove'; queryId: number }

class FakeSocket {
  static last: FakeSocket
  onopen: (() => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onmessage: ((m: { data: string }) => void) | null = null
  open = new Map<number, Asked>()
  added: Asked[] = []
  querySet = 0
  constructor() {
    FakeSocket.last = this
  }
  send(data: string) {
    const m: { type: string; newVersion: number; modifications: Change[] } = JSON.parse(data)
    if (m.type !== 'ModifyQuerySet') return
    this.querySet = m.newVersion
    for (const c of m.modifications)
      if (c.type === 'Add') {
        const asked = { path: c.udfPath, args: c.args[0] }
        this.open.set(c.queryId, asked)
        this.added.push(asked)
      } else this.open.delete(c.queryId)
  }
  close() {
    this.onclose?.({ code: 1000 })
  }
}

let ended: (() => Promise<void>)[] = []
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(START)
  const kept = new Map([['lift.notes.cut.note', String(START)]])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  })
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('HTMLIFrameElement', class {})
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})
afterEach(async () => {
  for (const end of ended) await end()
  ended = []
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const row = (_id: string, updatedAt: number, date: string | null = null): Row => ({
  _id,
  pinned: false,
  date,
  updatedAt,
})
const ids = (rows: Row[]) => rows.map((n) => n._id).join(' ')
const wireTs = (n: number) => btoa(String.fromCharCode(...new Uint8Array(new BigUint64Array([BigInt(n)]).buffer)))

function emptyPage() {
  const page = { nodeType: 9, addEventListener: () => {}, activeElement: null, defaultView: globalThis }
  const root = {
    nodeType: 1,
    nodeName: 'DIV',
    tagName: 'DIV',
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
  }
  return Object.assign(new EventTarget(), root, { textContent: '' })
}

async function screen(data: Record<NotesKind, Row[]>) {
  const client = new ConvexReactClient('https://made-up.convex.cloud', { unsavedChangesWarning: false, logger: false })
  let drawn: string[] = []
  const List = ({ kind, on }: { kind: NotesKind; on: boolean }) => {
    const rows: { _id: string }[] | undefined = useNotesList(kind, on)
    const text = rows?.map((n) => n._id).join(' ') ?? 'waiting'
    useLayoutEffect(() => void drawn.push(text))
    return null
  }
  const place = emptyPage()
  // @ts-expect-error React needs only these few parts of an element to draw a component that draws nothing.
  const root = createRoot(place)
  const show = (kind: NotesKind, on = true, key = 'first') =>
    act(async () =>
      root.render(createElement(ConvexProvider, { client, children: createElement(List, { kind, on, key }) })),
    )
  ended.push(async () => {
    await act(async () => root.unmount())
    await client.close()
  })

  await show('note')
  await vi.waitFor(() => expect(FakeSocket.last.onopen).toBeTruthy())
  const socket = FakeSocket.last
  await act(async () => socket.onopen?.())

  const whole = (kind: NotesKind) =>
    [...data[kind]].sort((a, b) =>
      kind === 'note' ? b.updatedAt - a.updatedAt : (b.date ?? '').localeCompare(a.date ?? ''),
    )
  const answerTo = ({ path, args: { kind, part, cut = 0 } }: Asked) => {
    if (path !== 'notes:listPart') return whole(kind)
    const isRecent = (n: Row) => (kind === 'note' ? n.updatedAt > cut : (n.date ?? '') > notesJournalCut(cut))
    const rows = whole(kind).filter((n) => isRecent(n) === (part === 'recent'))
    const newest = Math.max(0, ...rows.map((n) => n.updatedAt))
    return { rows, places: rows.map((_, i) => i), scanned: rows.length, pinnedScanned: 0, newest }
  }
  let version = { querySet: 0, identity: 0, ts: wireTs(0) }
  let clock = 0
  const sent = new Map<number, string>()
  const transition = async (fails: (q: Asked) => string | false = () => false, order = 1) => {
    const modifications = [...socket.open].flatMap(([queryId, asked]) => {
      const errorMessage = fails(asked)
      const m = errorMessage
        ? { type: 'QueryFailed', queryId, errorMessage, logLines: [], journal: null }
        : { type: 'QueryUpdated', queryId, value: answerTo(asked), logLines: [], journal: null }
      if (sent.get(queryId) === JSON.stringify(m)) return []
      sent.set(queryId, JSON.stringify(m))
      return [m]
    })
    const startVersion = version
    version = { ...version, querySet: socket.querySet, ts: wireTs(++clock) }
    const data = {
      type: 'Transition',
      startVersion,
      endVersion: version,
      modifications: order > 0 ? modifications : modifications.reverse(),
    }
    await act(async () => socket.onmessage?.({ data: JSON.stringify(data) }))
  }
  const since = () => {
    const seen = drawn
    drawn = []
    return seen
  }
  const asks = () => [...socket.open.values()].map(({ path, args }) => `${path} ${args.kind} ${args.part ?? 'all'}`)
  return { show, transition, since, asks, socket, whole }
}

const HALVES = ['notes:listPart note recent', 'notes:listPart note older']
const NOTES = () => [row('c', START - 1), row('b', START - 2), row('a', START - 3)]
const DAYS = () => [row('mon', START - 2, '2026-11-30'), row('old', START - 3, '2026-10-01')]
const isHalf = (which: string) => (q: Asked) =>
  q.args.part === which || (which === 'both' && !!q.args.part) ? 'Boom' : false
const only = (seen: string[], ...expected: string[]) => {
  expect(seen.filter((text, i) => text !== seen[i - 1])).toEqual(expected)
}

test.each([1, -1])('a save shows as one step, whichever half comes first in the transition (%i)', async (order) => {
  const data = { note: NOTES(), journal: DAYS() }
  const app = await screen(data)
  only(app.since(), 'waiting')
  await app.transition(undefined, order)
  only(app.since(), 'c b a')
  for (const [i, list] of [
    ['a', 'a c b'],
    ['b', 'b a c'],
    ['b', 'b a c'],
  ].entries()) {
    data.note = data.note.map((n) => (n._id === list[0] ? row(n._id, START + i + 1) : n))
    await app.transition(undefined, order)
    only(app.since(), list[1])
  }
  expect(app.asks()).toEqual(HALVES)
})

test('when the split moves, the list stays until both new halves are in, and then follows them', async () => {
  const data = { note: NOTES(), journal: DAYS() }
  const app = await screen(data)
  await app.transition()
  for (let i = 0; i <= NOTES_RECENT; i++) data.note.push(row(`n${i}`, START + 1 + i))
  app.since()
  await app.transition()
  only(app.since(), ids(app.whole('note')))
  expect(app.asks()).toHaveLength(4)
  await app.transition()
  only(app.since(), ids(app.whole('note')))
  expect(app.asks()).toEqual(HALVES)
  expect([...app.socket.open.values()].map((q) => q.args.cut)).toEqual([START + 21, START + 21])
  expect(localStorage.getItem('lift.notes.cut.note')).toBe(String(START + 21))
  data.note.push(row('later', START + 100))
  await app.transition()
  only(app.since(), ids(app.whole('note')))
})

test('changing between notes and journal shows each one’s own rows, and nothing old', async () => {
  const data = { note: NOTES(), journal: DAYS() }
  const app = await screen(data)
  await app.transition()
  app.since()
  await app.show('journal')
  await app.transition()
  only(app.since(), 'waiting', 'mon old')
  data.note = data.note.slice(1)
  await app.show('note')
  await app.transition()
  expect(app.since().at(-1)).toBe('b a')
  await app.show('note', false)
  only(app.since(), 'waiting')
  expect(app.asks()).toEqual([])
})

test.each(['recent', 'older', 'both'])(
  'when %s fails at opening, the whole list is asked for instead, and kept',
  async (which) => {
    const data = { note: NOTES(), journal: DAYS() }
    const app = await screen(data)
    await app.transition(isHalf(which))
    expect(app.asks()).toEqual(['notes:list note all'])
    expect([...app.socket.open.values()][0].args).toEqual({ kind: 'note', limit: 200 })
    await app.transition(isHalf(which))
    only(app.since(), 'waiting', 'c b a')
    for (let i = 0; i < 3; i++) {
      data.note.push(row(`n${i}`, START + 1 + i))
      await app.transition(isHalf(which))
      only(app.since(), ids(app.whole('note')))
    }
    await app.show('journal')
    await app.transition()
    await app.show('note')
    await app.transition()
    expect(app.since().at(-1)).toBe('n2 n1 n0 c b a')
    expect(app.socket.added.filter((q) => q.path === 'notes:listPart' && q.args.kind === 'note')).toHaveLength(2)
    expect(app.socket.added.filter((q) => q.path === 'notes:listPart' && q.args.kind === 'journal')).toHaveLength(2)
    await app.show('note', true, 'opened again')
    expect(app.asks()).toEqual(HALVES)
  },
)

test.each(['recent', 'older'])(
  'when %s fails under a list on screen, the list stays until the whole one is in',
  async (which) => {
    const data = { note: NOTES(), journal: DAYS() }
    const app = await screen(data)
    await app.transition()
    app.since()
    data.note.push(row('new', START + 1))
    await app.transition(isHalf(which))
    only(app.since(), 'c b a')
    await app.transition(isHalf(which))
    only(app.since(), 'new c b a')
    expect(app.asks()).toEqual(['notes:list note all'])
  },
)

test('when a half fails while the split moves, the list stays and goes over to the whole one', async () => {
  const data = { note: NOTES(), journal: DAYS() }
  const app = await screen(data)
  await app.transition()
  for (let i = 0; i <= NOTES_RECENT; i++) data.note.push(row(`n${i}`, START + 1 + i))
  await app.transition()
  app.since()
  const fails = (q: Asked) => (q.args.cut === START + 21 && q.args.part === 'older' ? 'Boom' : false)
  await app.transition(fails)
  await app.transition(fails)
  only(app.since(), ids(app.whole('note')))
  expect(app.asks()).toEqual(['notes:list note all'])
})

const grow = (data: { note: Row[] }) => {
  for (let i = 0; i <= NOTES_RECENT; i++) data.note.push(row(`n${i}`, START + 1 + i))
}
const failsAt = (next: boolean) => (q: Asked) =>
  q.args.part === 'older' && (q.args.cut === START + 21) === next ? 'Boom' : false

test.each([
  { failed: 'next', next: true },
  { failed: 'current', next: false },
])('when a $failed half fails in the transition that deletes a note, the note goes at once', async ({ next }) => {
  const data = { note: NOTES(), journal: DAYS() }
  const app = await screen(data)
  await app.transition()
  grow(data)
  await app.transition()
  app.since()
  data.note = data.note.filter((n) => n._id !== 'b').map((n) => (n._id === 'a' ? row('a', START - 4) : n))
  await app.transition(failsAt(next))
  only(app.since(), ids(app.whole('note')))
  expect(app.asks()).toEqual(['notes:list note all'])
  await app.transition()
  only(app.since(), ids(app.whole('note')))
})

test('back from a search, a failed next half does not hide the rows that came with it', async () => {
  const data = { note: NOTES(), journal: DAYS() }
  const app = await screen(data)
  await app.transition()
  grow(data)
  await app.transition()
  await app.show('note', false)
  await app.transition()
  await app.show('note')
  app.since()
  await app.transition(failsAt(true))
  only(app.since(), ids(app.whole('note')))
  await app.transition()
  only(app.since(), ids(app.whole('note')))
})

test('when the whole list fails too, its error is the one that shows', async () => {
  const app = await screen({ note: NOTES(), journal: DAYS() })
  const fails = (q: Asked) => (q.args.part ? 'Half broke' : 'Whole broke')
  await app.transition(fails)
  only(app.since(), 'waiting')
  await expect(app.transition(fails)).rejects.toThrow(/notes:list\)\] Whole broke/)
})

test('no answer yet is not a failure: it waits, and asks for nothing else', async () => {
  const app = await screen({ note: NOTES(), journal: DAYS() })
  await act(async () => app.socket.onclose?.({ code: 1006 }))
  only(app.since(), 'waiting')
  expect(app.asks()).toEqual(HALVES)
})
