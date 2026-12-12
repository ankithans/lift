import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ConvexError } from 'convex/values'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { api } from '../../convex/_generated/api'
import { workoutFixture } from '../../convex/workouts.fixture'
import { OfflineWorkout } from '../components/OfflineWorkout'
import { matchesSession } from './hooks/workoutSync'
import { afterSetsSynced, onRetry, pendingWorkout, replayOutbox, saveWorkout, track } from './outbox'

beforeEach(() => {
  vi.stubGlobal('navigator', {})
  const disk = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    get length() {
      return disk.size
    },
    key: (index: number) => [...disk.keys()][index] ?? null,
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => disk.set(key, value),
    removeItem: (key: string) => disk.delete(key),
  })
})
afterEach(() => vi.unstubAllGlobals())

async function setup() {
  const f = await workoutFixture()
  const workoutId = await f.user.mutation(api.workouts.start, { title: 'Private workout' })
  await f.user.mutation(api.workouts.addExercise, { workoutId, exerciseId: f.press, sets: 2 })
  const workout = (await f.user.query(api.workouts.active, {}))!
  const [first, second] = workout.exercises[0].sets
  return { ...f, workout, workoutId, first: { setId: first._id }, second: { setId: second._id } }
}

test('a stale profile cannot authorize replay after a token switch', () => {
  const token = (sub: string) => `e30.${btoa(JSON.stringify({ sub })).replace(/=+$/, '')}.x`
  expect(matchesSession('a', token('a|session'))).toBe(true)
  expect(matchesSession('a', token('b|session'))).toBe(false)
  expect(matchesSession(undefined, token('a|session'))).toBe(false)
  expect(matchesSession('a', null)).toBe(false)
  expect(matchesSession('a', 'invalid')).toBe(false)
})

test('an unknown account and a second account cannot see a legacy workout', async () => {
  const { workout, other } = await setup()
  localStorage.setItem('lift:last-workout', JSON.stringify(workout))
  for (const owner of [undefined, other]) {
    expect(renderToStaticMarkup(createElement(OfflineWorkout, { owner }))).not.toContain(workout.title)
  }
})

test('an offline snapshot is only shown to its owner, even during a stale query transition', async () => {
  const { workout, me, other } = await setup()
  const screen = (owner?: string) => renderToStaticMarkup(createElement(OfflineWorkout, { owner }))
  saveWorkout(me, workout)
  saveWorkout(other, workout)
  expect(screen()).not.toContain(workout.title)
  expect(screen(other)).not.toContain(workout.title)
  localStorage.setItem(`lift:last-workout:${other}`, JSON.stringify(workout))
  expect(screen(other)).not.toContain(workout.title)
  saveWorkout(other, null)
  expect(screen(me)).toContain(workout.title)
  saveWorkout(me, null)
  expect(screen(me)).not.toContain(workout.title)
})

const pending = () => new Promise<void>(() => {})
const signal = () => new AbortController().signal

test('after a reload B sends nothing, then A syncs in order once and History agrees with Progress', async () => {
  const { user, me, other, workoutId, first, second } = await setup()
  localStorage.setItem(
    'lift:outbox',
    JSON.stringify([{ id: 'legacy', name: 'updateSet', args: first, at: Date.now() }]),
  )
  vi.resetModules()
  const { track } = await import('./outbox')
  void track(me, 'completeSet', { ...first, weightKg: 65, reps: 5 }, pending)
  void track(me, 'updateSet', { ...first, reps: 6 }, pending)
  void track(me, 'completeSet', { ...second, weightKg: 55, reps: 8 }, pending)
  void track(me, 'uncompleteSet', second, pending)
  vi.resetModules()
  const { replayOutbox: replay } = await import('./outbox')
  const send = vi.fn<Parameters<typeof replay>[1]>((ref, args) => user.mutation(ref, args))
  const refused = vi.fn()
  await replay(other, send, signal(), refused)
  expect(send).not.toHaveBeenCalled()
  await Promise.all([replay(me, send, signal(), refused), replay(me, send, signal(), refused)])
  await replay(me, send, signal(), refused)
  expect(send).toHaveBeenCalledTimes(4)
  expect(refused).not.toHaveBeenCalled()
  await user.mutation(api.workouts.finish, { workoutId })
  const history = await user.query(api.workouts.get, { workoutId })
  const progress = await user.query(api.progress.summary, { weekEnd: Date.now() + 1000, weeks: 1 })
  expect(history.stats).toMatchObject({ sets: 1, reps: 6, volumeKg: 390 })
  expect(progress.weeks.at(-1)).toMatchObject({ sets: 1, volumeKg: 390 })
})

test('reconnect leaves a live optimistic mutation alone and retries a transport failure', async () => {
  const { me, first } = await setup()
  const send = vi.fn().mockResolvedValue(null)
  const refused = vi.fn()
  const retry = vi.fn()
  const unsubscribe = onRetry(me, retry)
  let reject = (_error: Error) => {}
  const live = track(me, 'updateSet', first, () => new Promise((_resolve, fail) => (reject = fail)))
  await replayOutbox(me, send, signal(), refused)
  expect(send).not.toHaveBeenCalled()
  reject(new Error('closed'))
  await expect(live).rejects.toThrow('closed')
  expect(retry).toHaveBeenCalledOnce()
  unsubscribe()
  send.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new ConvexError('Not signed in'))
  await replayOutbox(me, send, signal(), refused)
  await replayOutbox(me, send, signal(), refused)
  await replayOutbox(me, send, signal(), refused)
  await replayOutbox(me, send, signal(), refused)
  expect(send).toHaveBeenCalledTimes(3)
  expect(refused).not.toHaveBeenCalled()
})

test('a switch during replay stops the next send and keeps any refusal for the owner', async () => {
  const { me, other, first, second } = await setup()
  const disconnected = vi.fn().mockRejectedValue(new Error('offline'))
  await expect(track(me, 'uncompleteSet', first, disconnected)).rejects.toThrow()
  await track(me, 'uncompleteSet', second, disconnected)
  expect(disconnected).toHaveBeenCalledOnce()
  const session = new AbortController()
  const send = vi
    .fn()
    .mockImplementationOnce(async () => {
      session.abort()
      throw new ConvexError('sets not found')
    })
    .mockRejectedValueOnce(new ConvexError('sets not found'))
    .mockResolvedValue(null)
  const refused = vi.fn()
  await replayOutbox(me, send, session.signal, refused)
  await replayOutbox(other, send, signal(), refused)
  expect(send).toHaveBeenCalledTimes(1)
  expect(refused).not.toHaveBeenCalled()
  await replayOutbox(me, send, signal(), refused)
  await replayOutbox(me, send, signal(), refused)
  expect(send.mock.calls.map(([, args]) => args)).toEqual([first, first, second])
  expect(refused).toHaveBeenCalledTimes(1)
})

test('a delayed acknowledgement removes only its own entry after switching accounts', async () => {
  const { me, other, first, stranger, squat } = await setup()
  const workoutId = await stranger.mutation(api.workouts.start, {})
  await stranger.mutation(api.workouts.addExercise, { workoutId, exerciseId: squat, sets: 1 })
  const workout = (await stranger.query(api.workouts.active, {}))!
  const second = { setId: workout.exercises[0].sets[0]._id }
  let release = () => {}
  const live = track(me, 'updateSet', first, () => new Promise<void>((resolve) => (release = resolve)))
  await expect(
    track(other, 'uncompleteSet', second, async () => {
      throw new Error('offline')
    }),
  ).rejects.toThrow()
  release()
  await live
  const send = vi.fn().mockResolvedValue(null)
  const refused = vi.fn()
  await replayOutbox(me, send, signal(), refused)
  expect(send).not.toHaveBeenCalled()
  await replayOutbox(other, send, signal(), refused)
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.anything(), second)
})

test('a live server refusal is reported to the caller and is not retried', async () => {
  const { me, first } = await setup()
  const retry = vi.fn()
  const unsubscribe = onRetry(me, retry)
  await expect(
    track(me, 'completeSet', first, async () => {
      throw new ConvexError('sets not found')
    }),
  ).rejects.toThrow('sets not found')
  expect(retry).not.toHaveBeenCalled()
  unsubscribe()
  const send = vi.fn()
  await replayOutbox(me, send, signal(), vi.fn())
  expect(send).not.toHaveBeenCalled()
})

test('a failed older change cannot overwrite a newer rep count on reconnect', async () => {
  const { me, first, user } = await setup()
  await expect(
    track(me, 'updateSet', { ...first, reps: 5 }, async () => {
      throw new Error('offline')
    }),
  ).rejects.toThrow()
  const latest = { ...first, reps: 8 }
  await track(me, 'updateSet', latest, () => user.mutation(api.workouts.updateSet, latest))
  await replayOutbox(me, (ref, args) => user.mutation(ref, args), signal(), vi.fn())
  expect((await user.query(api.workouts.active, {}))?.exercises[0].sets[0].reps).toBe(8)
})

test('another tab cannot replay an in-flight set or lose its own edit on acknowledgement', async () => {
  const { me, first, second } = await setup()
  let tail = Promise.resolve<unknown>(null)
  vi.stubGlobal('navigator', {
    locks: {
      request: (_key: string, callback: () => Promise<unknown>) => {
        const next = tail.then(callback)
        tail = Promise.allSettled([next])
        return next
      },
    },
  })
  vi.resetModules()
  const tab = await import('./outbox')
  let release = () => {}
  const live = track(me, 'completeSet', first, () => new Promise<void>((resolve) => (release = resolve)))
  await Promise.resolve()
  const send = vi.fn().mockResolvedValue(null)
  const recovery = tab.replayOutbox(me, send, signal(), vi.fn())
  const next = tab.track(me, 'updateSet', second, async () => {})
  release()
  await Promise.all([live, recovery, next])
  expect(send.mock.calls.map(([, args]) => args)).not.toContainEqual(first)
  await replayOutbox(me, send, signal(), vi.fn())
  expect(send).not.toHaveBeenCalled()
})

test('Finish cannot overtake an in-flight set or a failed recovery', async () => {
  const { me, user, first, workoutId } = await setup()
  const finish = vi.fn(() => user.mutation(api.workouts.finish, { workoutId }))
  let release = () => {}
  const firstArgs = { ...first, reps: 8, weightKg: 10 }
  const live = track(me, 'completeSet', firstArgs, async () => {
    await new Promise<void>((resolve) => (release = resolve))
    return user.mutation(api.workouts.completeSet, firstArgs)
  })
  const ending = afterSetsSynced(me, () => true, finish)
  expect(finish).not.toHaveBeenCalled()
  release()
  await Promise.all([live, ending])
  const history = await user.query(api.workouts.get, { workoutId })
  expect(history.stats).toMatchObject({ sets: 1, reps: 8 })
  await expect(
    track(me, 'updateSet', first, async () => {
      throw new Error('offline')
    }),
  ).rejects.toThrow()
  await expect(afterSetsSynced(me, () => true, finish)).rejects.toThrow('still syncing')
  expect(finish).toHaveBeenCalledOnce()
})

test('queued set edits render in order, survive unmount, and never run through a replacement session', async () => {
  const { me, other, first, second, workout } = await setup()
  let release = () => {}
  let current = true
  const live = track(me, 'updateSet', first, () => new Promise<void>((resolve) => (release = resolve)))
  const send = vi.fn()
  const args = { ...second, reps: 5 }
  const queued = track(me, 'completeSet', args, send, () => current)
  const newer = track(me, 'updateSet', { ...second, reps: 8 }, send, () => current)
  const pendingView = pendingWorkout(me, workout)!
  expect(pendingView.exercises[0].sets[1]).toMatchObject({ done: true, reps: 8 })
  expect(workout.exercises[0].sets[1].done).toBe(false)
  expect(pendingWorkout(other, workout)).toBeUndefined()
  current = false
  release()
  await Promise.all([live, queued, newer])
  await expect(afterSetsSynced(me, () => current, send)).rejects.toThrow('closed')
  await replayOutbox(other, send, signal(), vi.fn())
  expect(send).not.toHaveBeenCalled()
  await replayOutbox(me, send, signal(), vi.fn())
  expect(send.mock.calls.map(([, a]) => a)).toEqual([args, { ...second, reps: 8 }])
})

test('closing a confirmation while waiting for recovery cancels Finish and Discard', async () => {
  const { me, first } = await setup()
  await expect(
    track(me, 'updateSet', first, async () => {
      throw new Error('offline')
    }),
  ).rejects.toThrow()
  let release = () => {}
  const recovery = replayOutbox(me, () => new Promise<void>((resolve) => (release = resolve)), signal(), vi.fn())
  const action = vi.fn()
  let open = true
  const end = afterSetsSynced(me, () => open, action)
  open = false
  release()
  await recovery
  await expect(end).rejects.toThrow('closed')
  expect(action).not.toHaveBeenCalled()
})
