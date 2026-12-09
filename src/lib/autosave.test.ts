import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Autosaver } from './autosave'

type Doc = { title: string; body: string }
const equal = (a: Doc, b: Doc) => a.title === b.title && a.body === b.body

function setup(save: (v: Doc) => Promise<number | void>) {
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

  test('a server copy is taken only when nothing local is unsaved, and a held one is dropped once ours is the newer write', async () => {
    let release = (_at: number) => {}
    const { saver } = setup(() => new Promise<number>((done) => (release = done)))
    saver.offer({ title: 'From the phone', body: 'x' }, 10)
    expect(saver.current.title).toBe('From the phone')
    expect(saver.adopted).toBe(1)
    saver.patch({ body: 'x and my edit' })
    saver.offer({ title: 'While I typed', body: 'x' }, 20)
    expect(saver.current).toEqual({ title: 'From the phone', body: 'x and my edit' })
    await vi.advanceTimersByTimeAsync(600)
    saver.offer({ title: 'Mid-save', body: 'x' }, 25)
    release(30)
    await vi.advanceTimersByTimeAsync(0)
    expect(saver.current).toEqual({ title: 'From the phone', body: 'x and my edit' })
    expect(saver.adopted).toBe(1)
    saver.offer({ title: 'From the phone', body: 'x and my edit' }, 30)
    saver.offer({ title: 'An older echo', body: 'x' }, 12)
    expect(saver.adopted).toBe(1)
    saver.offer({ title: 'Agent added', body: 'x and my edit\n\nmore' }, 40)
    expect(saver.current.title).toBe('Agent added')
    expect(saver.adopted).toBe(2)
  })

  test('a server copy that arrived over unsaved text is taken when the text is undone back to clean', async () => {
    const sent: Doc[] = []
    const { saver, states } = setup(async (v) => void sent.push(v))
    saver.offer({ title: 'Plan', body: 'one' }, 10)
    saver.patch({ body: 'one two' })
    saver.offer({ title: 'Plan, renamed on the laptop', body: 'one' }, 20)
    expect(saver.current.title).toBe('Plan')
    const told = states.length
    saver.patch({ body: 'one' })
    expect(saver.current).toEqual({ title: 'Plan, renamed on the laptop', body: 'one' })
    expect(saver.adopted).toBe(2)
    expect(states.length).toBeGreaterThan(told)
    await vi.advanceTimersByTimeAsync(1000)
    expect(sent).toEqual([])
    expect(saver.clean).toBe(true)
  })

  test('a newer server copy that arrived during a save is taken when the save lands', async () => {
    let release = (_at: number) => {}
    const { saver } = setup(() => new Promise<number>((done) => (release = done)))
    saver.patch({ body: 'mine' })
    await vi.advanceTimersByTimeAsync(600)
    saver.offer({ title: 'Theirs, written after mine', body: 'theirs' }, 50)
    expect(saver.current.body).toBe('mine')
    release(40)
    await vi.advanceTimersByTimeAsync(0)
    expect(saver.current).toEqual({ title: 'Theirs, written after mine', body: 'theirs' })
    expect(saver.clean).toBe(true)
  })

  test('every keystroke typed while a save is in flight reaches the field', async () => {
    let release = () => {}
    const { saver, states } = setup(() => new Promise<void>((done) => (release = done)))
    const shown: string[] = []
    saver.subscribe(() => shown.push(saver.current.title))
    saver.patch({ title: 'Le' })
    await vi.advanceTimersByTimeAsync(600)
    expect(saver.state).toBe('saving')
    saver.patch({ title: 'Leg' })
    saver.patch({ title: 'Legs' })
    expect(shown.slice(-2)).toEqual(['Leg', 'Legs'])
    expect(states.slice(-2)).toEqual(['saving', 'saving'])
    release()
    await vi.advanceTimersByTimeAsync(0)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(saver.saved.title).toBe('Legs')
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
