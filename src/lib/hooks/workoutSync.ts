import { useAuthToken } from '@convex-dev/auth/react'
import { ConvexHttpClient } from 'convex/browser'
import { decodeJwt } from 'jose'
import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { getConvex } from '../convex'
import { onRetry, replayOutbox, outboxRevision, pendingWorkout, subscribeOutbox } from '../outbox'
import type { ActiveWorkout } from '../workout'
import { toast } from '../toast'

export function matchesSession(owner: string | undefined, token: string | null) {
  if (!owner || !token) return false
  try {
    // Protocol: Convex Auth subjects are userId|sessionId. A cached profile may lag a token change in another tab.
    return decodeJwt(token).sub?.split('|')[0] === owner
  } catch {
    return false
  }
}

export function useWorkoutSync(owner: string | undefined, online: boolean) {
  const token = useAuthToken()
  const matches = useMemo(() => matchesSession(owner, token), [owner, token])
  useEffect(() => {
    if (!owner || !token || !matches || !online) return
    const session = new AbortController()
    let client: ConvexHttpClient | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let delay = 2000
    function retry() {
      if (session.signal.aborted || timer) return
      timer = setTimeout(sync, delay)
      delay = Math.min(delay * 2, 60_000)
    }
    const sync = async () => {
      timer = undefined
      const synced = await replayOutbox(
        owner,
        (ref, args) => {
          client ??= new ConvexHttpClient(getConvex().url, { auth: token })
          return client.mutation(ref, args)
        },
        session.signal,
        (why) => toast(`A set change didn’t save. ${why}`, { tone: 'error', owner, ms: 8000 }),
      )
      if (synced) delay = 2000
      else retry()
    }
    const unsubscribe = onRetry(owner, retry)
    void sync()
    return () => {
      session.abort()
      unsubscribe()
      clearTimeout(timer)
    }
  }, [matches, owner, online, token])
  return matches
}

export function usePendingWorkout(owner: string, active: ActiveWorkout | null | undefined) {
  const version = useSyncExternalStore(subscribeOutbox, outboxRevision, outboxRevision)
  return useMemo(() => {
    void version
    return active && pendingWorkout(owner, active)
  }, [owner, active, version])
}

export function useWorkoutCurrent(key: unknown) {
  const active = useRef<unknown>(null)
  useLayoutEffect(() => {
    active.current = key
    return () => {
      active.current = null
    }
  }, [key])
  return () => key !== null && active.current === key
}
