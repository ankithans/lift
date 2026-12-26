import { ConvexReactClient } from 'convex/react'
import { makeFunctionReference } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { KEEP_MAX, KEEP_MS, KeptQueries, UNSEEN_CHANGES, queryKey } from './kept'

type Asked = { type: 'Add' | 'Remove'; queryId: number; udfPath: string; args: { date?: string }[] }
type Sent = { type: string; newVersion: number; modifications: Asked[] }

class Server {
  static now: Server
  static adds = 0
  onopen: (() => void) | null = null
  onmessage: ((m: { data: string }) => void) | null = null
  onclose: ((e: object) => void) | null = null
  readyState = 1
  live = new Map<number, Asked>()
  private ping: ReturnType<typeof setInterval>
  private at = { querySet: 0, identity: 0, ts: 0 }
  constructor() {
    Server.now = this
    setTimeout(() => this.onopen?.(), 0)
    this.ping = setInterval(() => this.onmessage?.({ data: '{"type":"Ping"}' }), 10_000)
  }
  send(data: string) {
    const sent = JSON.parse(data) as Sent
    if (sent.type !== 'ModifyQuerySet') return
    for (const asked of sent.modifications) {
      if (asked.type === 'Remove') this.live.delete(asked.queryId)
      else {
        Server.adds++
        this.live.set(asked.queryId, asked)
      }
    }
    this.say(
      sent.modifications.filter((m) => m.type === 'Add').map((m) => m.queryId),
      'first',
      sent.newVersion,
    )
  }
  close(code = 1000) {
    this.readyState = 3
    clearInterval(this.ping)
    queueMicrotask(() => this.onclose?.({ code, reason: '', wasClean: code === 1000 }))
  }
  change(value: string) {
    this.say([...this.live.keys()], value)
  }
  fail() {
    this.say([...this.live.keys()], null)
  }
  get dates() {
    return [...this.live.values()].map((asked) => asked.args[0].date)
  }
  private say(ids: number[], value: string | null, querySet = this.at.querySet) {
    const version = ({ ts, ...rest }: typeof this.at) => ({
      ...rest,
      ts: btoa(String.fromCharCode(ts & 255, ts >> 8, 0, 0, 0, 0, 0, 0)),
    })
    const next = { ...this.at, querySet, ts: this.at.ts + 1 }
    const modifications = ids.map((queryId) =>
      value === null
        ? { type: 'QueryFailed', queryId, errorMessage: 'broken', logLines: [], journal: null }
        : { type: 'QueryUpdated', queryId, value, logLines: [], journal: null },
    )
    const data = { type: 'Transition', startVersion: version(this.at), endVersion: version(next), modifications }
    this.at = next
    this.onmessage?.({ data: JSON.stringify(data) })
  }
}

const day = makeFunctionReference<'query', { date: string }, string>('planner:day')
const dayKey = (date: string) => queryKey(day, { date })
let client: ConvexReactClient
let kept: KeptQueries
const shown = (date: string) => client.watchQuery(day, { date }).localQueryResult()
const settle = () => vi.advanceTimersByTimeAsync(1)
async function visit(date: string) {
  const leave = kept.hold(dayKey(date))
  await settle()
  return () => leave(true)
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('WebSocket', Server)
  Server.adds = 0
  client = new ConvexReactClient('https://lift.example', {
    webSocketConstructor: WebSocket,
    logger: false,
  })
  kept = new KeptQueries(client)
})
afterEach(async () => {
  await client.close()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('a tab left a moment ago still has its live answer, and going back asks nothing', async () => {
  ;(await visit('mon'))()
  await vi.advanceTimersByTimeAsync(KEEP_MS - 1000)
  Server.now.change('second')
  expect(shown('mon')).toBe('second')
  await visit('mon')
  await vi.advanceTimersByTimeAsync(2 * KEEP_MS)
  expect(shown('mon')).toBe('second')
  expect(Server.adds).toBe(1)
})

test('a tab nobody goes back to is let go after five minutes', async () => {
  ;(await visit('mon'))()
  await vi.advanceTimersByTimeAsync(KEEP_MS + 1)
  expect(Server.now.live.size).toBe(0)
  expect(shown('mon')).toBeUndefined()
})

test('two screens with the same question share it, and it goes five minutes after the last one', async () => {
  const today = await visit('mon')
  const plan = await visit('mon')
  today()
  await vi.advanceTimersByTimeAsync(2 * KEEP_MS)
  expect(Server.now.live.size).toBe(1)
  plan()
  await vi.advanceTimersByTimeAsync(KEEP_MS + 1)
  expect(Server.now.live.size).toBe(0)
})

test('leaving and returning 200 times holds one subscription, and wandering through 200 days holds the newest few', async () => {
  for (let i = 0; i < 200; i++) (await visit('mon'))()
  expect([Server.adds, Server.now.live.size]).toEqual([1, 1])
  for (let i = 0; i < 200; i++) (await visit(`day ${i}`))()
  expect(Server.now.dates).toEqual(Array.from({ length: KEEP_MAX }, (_, i) => `day ${200 - KEEP_MAX + i}`))
  await vi.advanceTimersByTimeAsync(KEEP_MS + 1)
  expect(Server.now.live.size).toBe(0)
  expect(vi.getTimerCount()).toBeLessThan(5)
})

test('a question the screen stopped asking while it was open is not kept', async () => {
  const leave = kept.hold(dayKey('mon'))
  await settle()
  leave(false)
  await settle()
  expect(Server.now.live.size).toBe(0)
})

test('an answer that keeps changing while nobody looks is let go', async () => {
  ;(await visit('mon'))()
  for (let i = 0; i < UNSEEN_CHANGES; i++) Server.now.change(`set ${i}`)
  expect(Server.now.live.size).toBe(1)
  Server.now.change('one too many')
  await settle()
  expect(Server.now.live.size).toBe(0)
  await visit('mon')
  for (let i = 0; i < 20; i++) Server.now.change(`seen ${i}`)
  expect(shown('mon')).toBe('seen 19')
})

test('a question that failed is asked again on return, whether it failed on screen or after', async () => {
  const leave = await visit('mon')
  Server.now.fail()
  leave()
  await settle()
  expect(Server.now.live.size).toBe(0)
  ;(await visit('mon'))()
  Server.now.fail()
  await settle()
  expect(Server.now.live.size).toBe(0)
  await visit('mon')
  expect(shown('mon')).toBe('first')
})

test('a cut connection lets go of every tab that was left, and never the one on screen', async () => {
  kept.followConnection()
  ;(await visit('mon'))()
  const leave = await visit('tue')
  Server.now.change('before the cut')
  const cut = Server.now
  cut.close(1006)
  await settle()
  const isOld = (date: string) => kept.isFromBeforeTheCut(dayKey(date), shown(date))
  expect([isOld('mon'), isOld('tue')]).toEqual([true, false])
  leave()
  expect(isOld('tue')).toBe(true)
  await visit('mon')
  expect([shown('mon'), isOld('mon')]).toEqual(['before the cut', true])
  await vi.advanceTimersByTimeAsync(30_000)
  expect(Server.now).not.toBe(cut)
  expect(Server.now.dates).toEqual(['mon'])
  expect([shown('mon'), isOld('mon')]).toEqual(['first', false])
})

test('back online, a tab does not wait for an answer that another part of the page already has', async () => {
  kept.followConnection()
  const elsewhere = client.watchQuery(day, { date: 'mon' }).onUpdate(() => {})
  ;(await visit('mon'))()
  Server.now.close(1006)
  await vi.advanceTimersByTimeAsync(30_000)
  await visit('mon')
  expect(kept.isFromBeforeTheCut(dayKey('mon'), shown('mon'))).toBe(false)
  Server.now.close(1006)
  await settle()
  expect(kept.isFromBeforeTheCut(dayKey('mon'), shown('mon'))).toBe(false)
  elsewhere()
})

test('forgetting a query ends it where it was left, not where it is on screen', async () => {
  ;(await visit('mon'))()
  await visit('tue')
  kept.forget('planner:day')
  await settle()
  expect(Server.now.dates).toEqual(['tue'])
})

test('when the person goes, every subscription goes, and a screen that closes late changes nothing', async () => {
  ;(await visit('mon'))()
  const late = await visit('tue')
  kept.endAll()
  await settle()
  expect(Server.now.live.size).toBe(0)
  late()
  await settle()
  expect(Server.now.live.size).toBe(0)
  expect(shown('mon')).toBeUndefined()
})
