import { useEffect, useEffectEvent, useSyncExternalStore } from 'react'

export type ViewportBox = { innerHeight: number; height: number; offsetTop: number }

export function keyboardInset(box: ViewportBox | null) {
  if (!box) return 0
  const covered = Math.round(box.innerHeight - box.height - box.offsetTop)
  return covered > 60 ? covered : 0
}

function subscribeViewport(on: () => void) {
  const vv = window.visualViewport
  if (!vv) return () => undefined
  vv.addEventListener('resize', on)
  vv.addEventListener('scroll', on)
  return () => {
    vv.removeEventListener('resize', on)
    vv.removeEventListener('scroll', on)
  }
}

function readInset() {
  const vv = window.visualViewport
  return keyboardInset(vv ? { innerHeight: window.innerHeight, height: vv.height, offsetTop: vv.offsetTop } : null)
}

export const useKeyboardInset = () => useSyncExternalStore(subscribeViewport, readInset, () => 0)

export type KeyPress = {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  target: { tagName?: string; isContentEditable?: boolean } | null
}

export function isBareKey(e: KeyPress, key: string) {
  if (e.metaKey || e.ctrlKey || e.altKey) return false
  if (e.key.toLowerCase() !== key) return false
  const tag = e.target?.tagName ?? ''
  return !e.target?.isContentEditable && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)
}

export function useHotkey(key: string, enabled: boolean, run: () => void) {
  const fire = useEffectEvent(run)
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null
      if (!isBareKey({ key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, target }, key)) return
      e.preventDefault()
      fire()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [key, enabled])
}
