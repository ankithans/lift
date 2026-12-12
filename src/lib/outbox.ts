import type { FunctionArgs } from 'convex/server'
import { ConvexError } from 'convex/values'
import { api } from '../../convex/_generated/api'
import { applySetEdit, type ActiveWorkout } from './workout'
import { toast } from './toast'

const refs = {
  completeSet: api.workouts.completeSet,
  updateSet: api.workouts.updateSet,
  uncompleteSet: api.workouts.uncompleteSet,
}
type Name = keyof typeof refs
type Args = FunctionArgs<typeof refs.updateSet>
type Entry = { id: string; name: Name; args: Args; at: number }
type Send = (ref: (typeof refs)[Name], args: Args) => Promise<unknown>

const snapshotKey = (owner: string) => `lift:last-workout:${owner}`
const queueKey = (owner: string) => `lift:outbox:${owner}`

export function saveWorkout(owner: string, workout: ActiveWorkout | null | undefined) {
  try {
    if (workout === null) localStorage.removeItem(snapshotKey(owner))
    else if (workout?.userId === owner) localStorage.setItem(snapshotKey(owner), JSON.stringify(workout))
  } catch {
    return
  }
}

export function readWorkout(owner?: string) {
  if (!owner) return null
  try {
    const saved = JSON.parse(localStorage.getItem(snapshotKey(owner)) ?? 'null') as ActiveWorkout | null
    return saved?.userId === owner && Array.isArray(saved.exercises) ? saved : null
  } catch {
    return null
  }
}

// Platform: localStorage updates are atomic per key, never across a read, append and write.
const entryKey = (owner: string, id: string) => `${queueKey(owner)}:${id}`
const listeners = new Set<() => void>()
let revision = 0

function changed() {
  revision++
  listeners.forEach((fn) => fn())
}

function storageChanged(event: StorageEvent) {
  if (!event.key || event.key.startsWith('lift:outbox:')) changed()
}

export function subscribeOutbox(fn: () => void) {
  if (!listeners.size) window.addEventListener('storage', storageChanged)
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
    if (!listeners.size) window.removeEventListener('storage', storageChanged)
  }
}
export const outboxRevision = () => revision

function read(owner: string): Entry[] {
  const entries: Entry[] = []
  try {
    const prefix = entryKey(owner, '')
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(prefix)) continue
      try {
        const e = JSON.parse(localStorage.getItem(key) ?? 'null') as Entry | null
        if (e?.args?.setId && key === entryKey(owner, e.id) && Number.isFinite(e.at) && Object.hasOwn(refs, e.name))
          entries.push(e)
      } catch {
        continue
      }
    }
  } catch {
    return []
  }
  return entries.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
}

function store(owner: string, entry: Entry) {
  try {
    localStorage.setItem(entryKey(owner, entry.id), JSON.stringify(entry))
    changed()
    return true
  } catch {
    toast('Can’t save a copy on this device. Keep Lift open until the set syncs.', { tone: 'error', owner })
    return false
  }
}

function drop(owner: string, id: string) {
  try {
    localStorage.removeItem(entryKey(owner, id))
    changed()
    return true
  } catch {
    return false
  }
}

const sending = new Set<string>()
export function pendingWorkout(owner: string, workout: ActiveWorkout) {
  if (workout.userId !== owner) return undefined
  return read(owner).reduce((w, e) => (sending.has(e.id) ? w : applySetEdit(w, e.name, e.args, e.at)), workout)
}

function refusal(error: unknown) {
  if (!(error instanceof ConvexError) || typeof error.data !== 'string' || error.data === 'Not signed in') return null
  return error.data === 'sets not found' ? 'That set was deleted.' : error.data
}

const live = new Set<string>()
const retries = new Map<string, () => void>()

export function onRetry(owner: string, retry: () => void) {
  retries.set(owner, retry)
  return () => retries.delete(owner)
}

// Platform: Web Locks serialize requests across tabs. Older browsers can only serialize this tab.
const local = new Map<string, Promise<void>>()
async function exclusive<T>(owner: string, work: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(queueKey(owner), work)
  const previous = local.get(owner)
  const next = previous ? previous.then(work) : work()
  const settled = next.then(
    () => {},
    () => {},
  )
  local.set(owner, settled)
  try {
    return await next
  } finally {
    if (local.get(owner) === settled) local.delete(owner)
  }
}

export async function track<T>(
  owner: string,
  name: Name,
  args: Args,
  send: () => Promise<T>,
  current = () => true,
): Promise<T | undefined> {
  const id = crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-')
  const at = Math.max(Date.now(), (read(owner).at(-1)?.at ?? 0) + 1)
  const stored = store(owner, { id, name, args, at })
  live.add(id)
  try {
    return await exclusive(owner, async () => {
      const queue = read(owner)
      if (stored && !queue.some((e) => e.id === id)) return
      if (!current() || (queue.length && queue[0].id !== id)) {
        if (!stored) throw new Error('Unable to queue this set')
        retries.get(owner)?.()
        return
      }
      sending.add(id)
      try {
        const mutation = send()
        changed()
        const result = await mutation
        if (stored && !drop(owner, id)) retries.get(owner)?.()
        return result
      } catch (error) {
        if (stored && current() && retries.has(owner) && refusal(error)) drop(owner, id)
        throw error
      } finally {
        sending.delete(id)
      }
    })
  } catch (error) {
    if (stored && read(owner).some((e) => e.id === id)) retries.get(owner)?.()
    throw error
  } finally {
    live.delete(id)
    changed()
  }
}

export function afterSetsSynced<T>(owner: string, current: () => boolean, send: () => Promise<T>) {
  return exclusive(owner, async () => {
    if (!current()) throw new Error('Workout closed')
    if (read(owner).length) {
      retries.get(owner)?.()
      throw new ConvexError('Your sets are still syncing. Try again in a moment.')
    }
    return send()
  })
}

export async function replayOutbox(owner: string, send: Send, signal: AbortSignal, refused: (why: string) => void) {
  if (!owner || signal.aborted || !read(owner).some((e) => !live.has(e.id))) return true
  try {
    return await exclusive(owner, async () => {
      for (const { id, name, args } of read(owner)) {
        if (signal.aborted) break
        if (live.has(id)) return false
        try {
          await send(refs[name], args)
        } catch (error) {
          if (signal.aborted) break
          const reason = refusal(error)
          if (!reason) return false
          refused(reason)
        }
        if (!drop(owner, id)) return false
      }
      return true
    })
  } catch {
    return false
  }
}
