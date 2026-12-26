import { useEffect, useRef } from 'react'
import type { DialFrame } from '#/components/screen/orrery/scene'
import type { OrbitStyle } from '#/components/screen/Orbit'

type Model = ReturnType<typeof import('#/components/screen/orrery/scene').mountDial>

export function useDial(dial: OrbitStyle, state: DialFrame) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const model = useRef<Model | null>(null)
  const latest = useRef(state)
  useEffect(() => {
    latest.current = state
    model.current?.sync(state)
  }, [state])
  useEffect(() => {
    const node = canvas.current
    if (!node || dial === 'flat') return
    let closed = false
    const start = () =>
      void Promise.all([import('#/components/screen/orrery/scene'), document.fonts.ready])
        .then(([{ mountDial }]) => {
          if (closed) return
          node.hidden = false
          model.current = mountDial(node, dial === 'titanium', latest.current)
        })
        .catch(() => {
          if (!closed) node.hidden = true
        })
    function release(event?: Event) {
      event?.preventDefault()
      model.current?.dispose()
      model.current = null
      delete node?.dataset.ready
    }
    node.addEventListener('webglcontextlost', release)
    node.addEventListener('webglcontextrestored', start)
    start()
    return () => {
      closed = true
      node.removeEventListener('webglcontextlost', release)
      node.removeEventListener('webglcontextrestored', start)
      release()
    }
  }, [dial])
  return canvas
}
