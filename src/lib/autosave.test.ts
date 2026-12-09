import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Autosaver } from './autosave'

type Doc = { title: string; body: string }
const equal = (a: Doc, b: Doc) => a.title === b.title && a.body === b.body

function setup(save: (v: Doc) => Promise<void>) {
  const states: string[] = []
  const saver = new Autosaver<Doc>({ initial: { title: '', body: '' }, save, equal })
  saver.subscribe(() => states.push(saver.state))
  return { saver, states }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('autosave', () => {
  test('typing saves once, 600 ms after the last keystroke', async () => {
    const sent: Doc[] = []
    const { saver } = setup(async (v) => void sent.push(v))
    for (const body of ['h', 'he', 'hey']) {
      saver.patch({ body })
      await vi.advanceTimersByTimeAsync(300)
    }
    expect(sent).toEqual([])
    expect(saver.state).toBe('dirty')
    await vi.advanceTimersByTimeAsync(300)
    expect(sent).toEqual([{ title: '', body: 'hey' }])
    expect(saver.state).toBe('saved')
    expect(saver.clean).toBe(true)
  })

  test('keystrokes typed while a save is in flight are sent right after it, never dropped', async () => {
    const sent: Doc[] = []
    let release = () => {}
    const { saver } = setup(
      (v) =>
        new Promise<void>((done) => {
          sent.push(v)
          release = done
        }),
    )
    saver.patch({ body: 'one' })
    await vi.advanceTimersByTimeAsync(600)
    saver.patch({ body: 'one two' })
    saver.patch({ title: 'T' })
    expect(saver.state).toBe('saving')
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toEqual([
      { title: '', body: 'one' },
      { title: 'T', body: 'one two' },
    ])
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(saver.state).toBe('saved')
    expect(saver.saved).toEqual({ title: 'T', body: 'one two' })
  })

  test('flush saves now (blur, leaving the page), and waits for a save already in flight', async () => {
    const sent: Doc[] = []
    const { saver } = setup(async (v) => void sent.push(v))
    saver.patch({ body: 'draft' })
    await saver.flush()
    expect(sent).toEqual([{ title: '', body: 'draft' }])
    await vi.advanceTimersByTimeAsync(5000)
    expect(sent).toHaveLength(1)
  })

  test('offline: a failed save keeps the text, says so, and retries until it lands', async () => {
    let online = false
    const sent: Doc[] = []
    const { saver, states } = setup(async (v) => {
      if (!online) throw new Error('offline')
      sent.push(v)
    })
    saver.patch({ body: 'written on the train' })
    await vi.advanceTimersByTimeAsync(600)
    expect(saver.state).toBe('error')
    saver.patch({ body: 'written on the train, more' })
    await vi.advanceTimersByTimeAsync(2000)
    expect(saver.state).toBe('error')
    expect(saver.current.body).toBe('written on the train, more')
    online = true
    await vi.advanceTimersByTimeAsync(5000)
    expect(sent).toEqual([{ title: '', body: 'written on the train, more' }])
    expect(states.at(-1)).toBe('saved')
  })

  test('a server copy is adopted only when nothing local is unsaved', async () => {
    let release = () => {}
    const { saver } = setup(() => new Promise<void>((done) => (release = done)))
    expect(saver.adopt({ title: 'From the phone', body: 'x' })).toBe(true)
    expect(saver.current.title).toBe('From the phone')
    saver.patch({ body: 'x and my edit' })
    expect(saver.adopt({ title: 'Older echo', body: 'x' })).toBe(false)
    await vi.advanceTimersByTimeAsync(600)
    expect(saver.adopt({ title: 'Echo mid-save', body: 'x' })).toBe(false)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(saver.current).toEqual({ title: 'From the phone', body: 'x and my edit' })
    expect(saver.adopt({ title: 'Agent added', body: 'x and my edit\n\nmore' })).toBe(true)
  })

  test('undoing back to the saved text cancels the save', async () => {
    const sent: Doc[] = []
    const { saver } = setup(async (v) => void sent.push(v))
    saver.patch({ body: 'a' })
    saver.patch({ body: '' })
    await vi.advanceTimersByTimeAsync(1000)
    expect(sent).toEqual([])
    expect(saver.state).toBe('idle')
  })
})
