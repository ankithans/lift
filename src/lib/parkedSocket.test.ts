import { BaseConvexClient } from 'convex/browser'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { PARK_AFTER_MS, parkedWhileHidden, type Page } from './parkedSocket'

const opened: FakeSocket[] = []
class FakeSocket {
  onopen: (() => void) | null = null
  onmessage: ((m: { data: string }) => void) | null = null
  sent: string[] = []
  closed = false
  constructor(readonly url: string | URL) {
    opened.push(this)
  }
  send(data: string) {
    this.sent.push(data)
  }
  close() {
    this.closed = true
  }
}

function page() {
  const target = new EventTarget()
  const p = {
    hidden: false,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  }
  const show = (visible: boolean) => {
    p.hidden = !visible
    target.dispatchEvent(new Event('visibilitychange'))
  }
  return { p, show }
}
const socketFor = (p: Page) => parkedWhileHidden(FakeSocket, p, () => {})

beforeEach(() => {
  opened.length = 0
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('an open page, and one hidden for a moment, connect at once', () => {
  const { p, show } = page()
  const Socket = socketFor(p)
  new Socket('wss://lift')
  show(false)
  vi.advanceTimersByTime(PARK_AFTER_MS - 1)
  new Socket('wss://lift')
  expect(opened).toHaveLength(2)
})

test('a page hidden for a while connects once, when it is looked at, and then works as usual', () => {
  const { p, show } = page()
  const Socket = socketFor(p)
  show(false)
  vi.advanceTimersByTime(8 * 3600_000)
  const got: string[] = []
  const ws = new Socket('wss://lift')
  ws.onopen = () => {
    got.push('open')
    ws.send('hello')
  }
  ws.onmessage = (m) => got.push(String(m.data))
  expect(opened).toHaveLength(0)

  show(true)
  expect(opened).toHaveLength(1)
  opened[0].onopen?.()
  opened[0].onmessage?.({ data: 'plan' })
  expect(got).toEqual(['open', 'plan'])
  expect(opened[0].sent).toEqual(['hello'])
  ws.close()
  expect(opened[0].closed).toBe(true)

  show(false)
  show(true)
  expect(opened).toHaveLength(1)
})

test('a waiting socket that is closed never opens', () => {
  const { p, show } = page()
  const Socket = socketFor(p)
  show(false)
  vi.advanceTimersByTime(PARK_AFTER_MS)
  new Socket('wss://lift').close()
  show(true)
  expect(opened).toHaveLength(0)
})

const waits = Array.from({ length: 12 }, (_, i) => 8 * 3600_000 + i * 7_000)

test.each(waits)('Convex’s client, hidden for %i ms, opens one connection the moment it is looked at', async (wait) => {
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('window', new EventTarget())
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  const { p, show } = page()
  const client = new BaseConvexClient('https://lift.example', () => {}, {
    webSocketConstructor: parkedWhileHidden(WebSocket, p, () => window.dispatchEvent(new Event('online'))),
    logger: false,
  })
  client.subscribe('plan:today', {})
  expect(opened).toHaveLength(1)
  opened[0].onopen?.()
  expect(opened[0].sent.length).toBeGreaterThan(0)

  show(false)
  await vi.advanceTimersByTimeAsync(PARK_AFTER_MS)
  const before = opened.length
  await vi.advanceTimersByTimeAsync(wait)
  expect(opened.length).toBeLessThanOrEqual(before + 1)

  const settled = opened.length
  show(true)
  expect(opened).toHaveLength(settled + 1)
  opened[settled].onopen?.()
  expect(opened[settled].sent.join()).toContain('plan:today')
  expect(opened[settled].closed).toBe(false)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(opened).toHaveLength(settled + 1)
  void client.close()
})
