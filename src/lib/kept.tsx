import { useConvex, useQuery_experimental, type ConvexReactClient } from 'convex/react'
import { getFunctionName, makeFunctionReference, type FunctionArgs, type FunctionReference } from 'convex/server'
import { convexToJson, jsonToConvex, type JSONValue, type Value } from 'convex/values'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

export const KEEP_MS = 5 * 60_000
export const KEEP_MAX = 24
export const UNSEEN_CHANGES = 1

type Watcher = Pick<ConvexReactClient, 'watchQuery' | 'connectionState' | 'subscribeToConnectionState'>
type Held = {
  screens: number
  unseen: number
  end: () => void
  failed: () => boolean
  answer: () => unknown
  timer?: ReturnType<typeof setTimeout>
}

export const queryKey = (query: FunctionReference<'query'>, args: Record<string, Value>) =>
  JSON.stringify([getFunctionName(query), convexToJson(args)])

export class KeptQueries {
  private readonly held = new Map<string, Held>()
  private readonly failedBefore = new Set<string>()
  private readonly leftOffline = new Map<string, WeakRef<object> | null>()
  constructor(private readonly client: Watcher) {}

  hold(key: string) {
    const held = this.held.get(key) ?? this.start(key)
    clearTimeout(held.timer)
    held.screens++
    held.unseen = 0
    if (!this.isFromBeforeTheCut(key, held.answer())) this.leftOffline.delete(key)
    return (screenLeft: boolean) => {
      if (--held.screens > 0 || this.held.get(key) !== held) return
      if (!screenLeft || held.failed() || !this.connected()) return this.drop(key)
      this.held.delete(key)
      this.held.set(key, held)
      held.timer = setTimeout(() => this.drop(key), KEEP_MS)
      const left = [...this.held].filter(([, h]) => h.screens === 0)
      for (const [oldest] of left.slice(0, -KEEP_MAX)) this.drop(oldest)
    }
  }

  waitsForNewAnswer(key: string) {
    return this.failedBefore.has(key)
  }

  isFromBeforeTheCut(key: string, answer: unknown) {
    if (!this.leftOffline.has(key)) return false
    return !this.connected() || (answer instanceof Object && answer === this.leftOffline.get(key)?.deref())
  }

  forget(name: string) {
    for (const [key, held] of [...this.held])
      if (held.screens === 0 && (JSON.parse(key) as [string])[0] === name) this.drop(key)
  }

  followConnection() {
    return this.client.subscribeToConnectionState(({ isWebSocketConnected }) => {
      if (isWebSocketConnected) return
      for (const [key, held] of [...this.held]) if (held.screens === 0) this.drop(key)
    })
  }

  endAll() {
    for (const key of [...this.held.keys()]) this.drop(key)
    this.failedBefore.clear()
    this.leftOffline.clear()
  }

  private connected() {
    return this.client.connectionState().isWebSocketConnected
  }

  private start(key: string) {
    const [name, args] = JSON.parse(key) as [string, JSONValue]
    const watch = this.client.watchQuery(
      makeFunctionReference<'query'>(name),
      jsonToConvex(args) as Record<string, Value>,
    )
    const failed = () => {
      try {
        watch.localQueryResult()
        return false
      } catch {
        return true
      }
    }
    const answer = () => (failed() ? undefined : watch.localQueryResult())
    const end = watch.onUpdate(() => {
      this.failedBefore.delete(key)
      if (this.connected()) this.leftOffline.delete(key)
      if (held.screens === 0 && (failed() || ++held.unseen > UNSEEN_CHANGES)) this.drop(key)
    })
    const held: Held = { screens: 0, unseen: 0, end, failed, answer }
    this.held.set(key, held)
    return held
  }

  private drop(key: string) {
    const held = this.held.get(key)
    if (!held) return
    if (held.failed()) this.failedBefore.add(key)
    else if (!this.connected()) {
      const left = held.answer()
      if (left !== undefined) this.leftOffline.set(key, left instanceof Object ? new WeakRef(left) : null)
    }
    this.held.delete(key)
    clearTimeout(held.timer)
    held.end()
  }
}

const KeptContext = createContext<KeptQueries | null>(null)

export function KeptQueriesProvider({ children }: { children: ReactNode }) {
  const client = useConvex()
  const [kept] = useState(() => new KeptQueries(client))
  useEffect(() => {
    const stopFollowing = kept.followConnection()
    return () => {
      stopFollowing()
      kept.endAll()
    }
  }, [kept])
  return <KeptContext.Provider value={kept}>{children}</KeptContext.Provider>
}

export function useKeptQuery<Query extends FunctionReference<'query'>>(
  query: Query,
  args: FunctionArgs<Query> | 'skip',
) {
  const kept = useContext(KeptContext)
  const key = args === 'skip' ? null : queryKey(query, args)
  const screenLeft = useRef(false)
  useEffect(() => {
    screenLeft.current = false
    return () => {
      screenLeft.current = true
    }
  }, [])
  useEffect(() => {
    if (!kept || key === null) return
    const release = kept.hold(key)
    return () => release(screenLeft.current)
  }, [kept, key])
  const answer = useQuery_experimental({ query, args })
  if (answer.status === 'error' && !(key !== null && kept?.waitsForNewAnswer(key))) throw answer.error
  if (answer.status !== 'success' || (key !== null && kept?.isFromBeforeTheCut(key, answer.data))) return undefined
  return answer.data
}

export function useForgetKept(query: FunctionReference<'query'>) {
  const kept = useContext(KeptContext)
  const name = getFunctionName(query)
  useEffect(() => kept?.forget(name), [kept, name])
}
