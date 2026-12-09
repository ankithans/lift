import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react'
import { Autosaver } from '#/lib/autosave'

export function useAutosave<T>(opts: {
  initial: T
  save: (value: T) => Promise<number | void>
  equal: (a: T, b: T) => boolean
  onLeave?: (saver: Autosaver<T>) => void
}) {
  const leave = useEffectEvent((s: Autosaver<T>) => opts.onLeave?.(s))
  const [saver] = useState(() => new Autosaver<T>({ initial: opts.initial, equal: opts.equal, save: opts.save }))
  useEffect(() => {
    saver.via(opts.save)
  })
  const version = useSyncExternalStore(saver.subscribe, () => `${saver.state}:${JSON.stringify(saver.current)}`)
  useEffect(() => {
    const flush = () => void saver.flush()
    const hidden = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', flush)
    window.addEventListener('online', flush)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('online', flush)
      void saver.flush().then(() => leave(saver))
    }
  }, [saver])
  return { saver, state: saver.state, value: saver.current, adopted: saver.adopted, version }
}

export function useOnChange(key: unknown, run: () => void) {
  const fire = useEffectEvent(run)
  useEffect(() => {
    fire()
  }, [key])
}

export function useModKey(key: string, run: () => void) {
  const fire = useEffectEvent(run)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== key) return
      e.preventDefault()
      fire()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [key])
}

export function useOnUnmount(run: () => void) {
  const fire = useEffectEvent(run)
  useEffect(() => () => fire(), [])
}
