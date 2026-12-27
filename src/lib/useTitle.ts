import { useEffect } from 'react'

export function useTitle(title: string | null | undefined) {
  useEffect(() => {
    if (!title) return
    document.title = `${title} · Lift`
  }, [title])
}
