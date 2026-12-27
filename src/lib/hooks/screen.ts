import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react'

const warn = (what: string) => (e: unknown) => console.warn(`screen: ${what}:`, e)

function subscribeResize(on: () => void) {
  window.addEventListener('resize', on)
  return () => window.removeEventListener('resize', on)
}
let lastSize = { w: 0, h: 0 }
function readSize() {
  if (lastSize.w !== window.innerWidth || lastSize.h !== window.innerHeight)
    lastSize = { w: window.innerWidth, h: window.innerHeight }
  return lastSize
}
const defaultViewport = { w: 1080, h: 1920 }
export const useViewport = () => useSyncExternalStore(subscribeResize, readSize, () => defaultViewport)

function subscribeFullscreen(on: () => void) {
  document.addEventListener('fullscreenchange', on)
  return () => document.removeEventListener('fullscreenchange', on)
}
export const useFullscreen = () =>
  useSyncExternalStore(
    subscribeFullscreen,
    () => Boolean(document.fullscreenElement),
    () => false,
  )

export function toggleFullscreen() {
  const go = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  go.catch(warn('full screen'))
}

type Lock = { release: () => Promise<void> }
type WakeNavigator = Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Lock> } }

export function useWakeLock(enabled = true) {
  useEffect(() => {
    if (!enabled) return
    let lock: Lock | null = null
    let disposed = false
    const nav = navigator as WakeNavigator
    const grab = () => {
      if (document.visibilityState === 'visible' && nav.wakeLock)
        nav.wakeLock.request('screen').then(
          (l) => {
            if (disposed) void l.release().catch(warn('wake lock release'))
            else lock = l
          },
          (e: unknown) => {
            // Low power mode and browser policy can deny this. Retry on the next visibility change.
            if (!(e instanceof DOMException && e.name === 'NotAllowedError')) warn('wake lock')(e)
          },
        )
    }
    grab()
    document.addEventListener('visibilitychange', grab)
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', grab)
      lock?.release().catch(warn('wake lock release'))
    }
  }, [enabled])
}

export function usePointerActive(ms: number) {
  const [active, setActive] = useState(true)
  useEffect(() => {
    let timer = setTimeout(() => setActive(false), ms)
    const poke = () => {
      setActive(true)
      clearTimeout(timer)
      timer = setTimeout(() => setActive(false), ms)
    }
    window.addEventListener('pointermove', poke)
    window.addEventListener('pointerdown', poke)
    window.addEventListener('keydown', poke)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointermove', poke)
      window.removeEventListener('pointerdown', poke)
      window.removeEventListener('keydown', poke)
    }
  }, [ms])
  return active
}

export function useKeys(onKey: (key: string) => void) {
  const handle = useEffectEvent(onKey)
  useEffect(() => {
    const on = (e: KeyboardEvent) => handle(e.key.toLowerCase())
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
}

export function useEvery(ms: number, run: () => void, key: unknown) {
  const tick = useEffectEvent(run)
  useEffect(() => {
    tick()
    const t = setInterval(() => tick(), ms)
    return () => clearInterval(t)
  }, [ms, key])
}

export function useReloadAfter(requestedAt: number | undefined) {
  const loadedAt = useRef(Date.now())
  useEffect(() => {
    if (requestedAt && requestedAt > loadedAt.current) location.reload()
  }, [requestedAt])
}

export function useReloadOnDeploy(buildId: string) {
  useEffect(() => {
    if (buildId === 'dev') return
    const check = async () => {
      const res = await fetch('/version.json', { cache: 'no-store' })
      const { id } = (await res.json()) as { id?: string }
      if (id && id !== buildId) location.reload()
    }
    const t = setInterval(() => void check().catch(warn('version check')), 5 * 60_000)
    return () => clearInterval(t)
  }, [buildId])
}

export function useFullscreenOnRequest(want: boolean, full: boolean) {
  const wanted = useRef(want)
  useEffect(() => {
    if (wanted.current && !want && document.fullscreenElement) document.exitFullscreen().catch(warn('exit full screen'))
    wanted.current = want
  }, [want])
  useEffect(() => {
    if (!want || full) return
    const go = (e: Event) => {
      if (e.target instanceof Element && e.target.closest('nav')) return
      cleanup()
      document.documentElement.requestFullscreen().catch(warn('full screen'))
    }
    const cleanup = () => {
      window.removeEventListener('pointerdown', go)
      window.removeEventListener('keydown', go)
    }
    window.addEventListener('pointerdown', go)
    window.addEventListener('keydown', go)
    return cleanup
  }, [want, full])
}

export function useElementSize<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return [setEl, size] as const
}
