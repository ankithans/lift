import { useSyncExternalStore } from 'react'

const DAY_MS = 86_400_000
export const utcDay = () => Math.floor(Date.now() / DAY_MS)

function subscribe(changed: () => void) {
  let timer: ReturnType<typeof setTimeout>
  const wait = () => {
    timer = setTimeout(turn, DAY_MS - (Date.now() % DAY_MS) + 5)
  }
  const turn = () => {
    changed()
    wait()
  }
  wait()
  document.addEventListener('visibilitychange', changed)
  return () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', changed)
  }
}

export const useUtcDay = () => useSyncExternalStore(subscribe, utcDay, utcDay)
