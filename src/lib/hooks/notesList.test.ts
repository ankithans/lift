import { ConvexProvider, ConvexReactClient } from 'convex/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import { api } from '../../../convex/_generated/api'
import { useNotesList } from './notesList'

const START = Date.parse('2026-12-01T15:00:00Z')
type Row = { _id: string; pinned: boolean; date: null; updatedAt: number }
type Add = { queryId: number; args: { part: 'recent' | 'older'; cut: number }[] }

class FakeSocket {
  static last: FakeSocket
  onopen: (() => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onmessage: ((m: { data: string }) => void) | null = null
  adds: Add[] = []
  querySet = 0
  constructor() {
    FakeSocket.last = this
  }
  send(data: string) {
    const m: { type: string; newVersion: number; modifications: Add[] } = JSON.parse(data)
    if (m.type !== 'ModifyQuerySet') return
    this.querySet = m.newVersion
    this.adds.push(...m.modifications)
  }
  close() {
    this.onclose?.({ code: 1000 })
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const row = (id: string, updatedAt: number): Row => ({ _id: id, pinned: false, date: null, updatedAt })
const half = (rows: Row[]) => ({
  rows,
  places: rows.map((_, i) => i),
  scanned: rows.length,
  pinnedScanned: 0,
  newest: Math.max(0, ...rows.map((n) => n.updatedAt)),
})
const wireTs = (n: number) => btoa(String.fromCharCode(...new Uint8Array(new BigUint64Array([BigInt(n)]).buffer)))

test.each([['older', 'recent'] as const, ['recent', 'older'] as const])(
  'the first thing drawn after a save already has both halves, with %s first in the transition',
  { timeout: 60_000 },
  async (...order) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(START)
    vi.stubGlobal('localStorage', { getItem: () => String(START), setItem: () => {} })
    vi.stubGlobal('WebSocket', FakeSocket)
    const client = new ConvexReactClient('https://made-up.convex.cloud', { unsavedChangesWarning: false })
    const drawn = () => {
      const List = () =>
        createElement(
          'p',
          null,
          useNotesList('note', true)
            ?.map((n) => n._id)
            .join(' ') ?? 'waiting',
        )
      return renderToStaticMarkup(createElement(ConvexProvider, { client, children: createElement(List) }))
    }
    const seen: string[] = []
    for (const part of ['recent', 'older'] as const)
      client.watchQuery(api.notes.listPart, { kind: 'note', part, cut: START }).onUpdate(() => seen.push(drawn()))
    const socket = FakeSocket.last
    socket.onopen?.()
    await vi.waitFor(() => expect(socket.adds).toHaveLength(2))

    let version = { querySet: 0, identity: 0, ts: wireTs(0) }
    const transition = (ts: number, halves: Record<'recent' | 'older', Row[]>) => {
      const startVersion = version
      version = { ...version, querySet: socket.querySet, ts: wireTs(ts) }
      const modifications = order.map((part) => ({
        type: 'QueryUpdated',
        queryId: socket.adds.find((a) => a.args[0].part === part)?.queryId,
        value: half(halves[part]),
        logLines: [],
        journal: null,
      }))
      socket.onmessage?.({
        data: JSON.stringify({ type: 'Transition', startVersion, endVersion: version, modifications }),
      })
    }
    expect(drawn()).toBe('<p>waiting</p>')
    transition(1, { recent: [], older: [row('b', START - 1), row('a', START - 2)] })
    await vi.waitFor(() => expect(seen).toEqual(['<p>b a</p>', '<p>b a</p>']))
    transition(2, { recent: [row('a', START + 1)], older: [row('b', START - 1)] })
    await vi.waitFor(() => expect(seen.slice(2)).toEqual(['<p>a b</p>', '<p>a b</p>']))
    await client.close()
  },
)
