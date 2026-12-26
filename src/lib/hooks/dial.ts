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
    let run = 0
    const start = () => {
      const id = ++run
      void Promise.all([import('#/components/screen/orrery/scene'), document.fonts.ready])
        .then(([{ mountDial }]) => {
          if (id !== run) return
          node.hidden = false
          model.current = mountDial(node, dial === 'titanium', latest.current)
        })
        .catch(() => {
          if (id === run) node.hidden = true
        })
    }
    function release(event?: Event) {
      event?.preventDefault()
      run++
      model.current?.dispose()
      model.current = null
      delete node?.dataset.ready
    }
    node.addEventListener('webglcontextlost', release)
    node.addEventListener('webglcontextrestored', start)
    start()
    return () => {
      node.removeEventListener('webglcontextlost', release)
      node.removeEventListener('webglcontextrestored', start)
      release()
    }
  }, [dial])
  return canvas
}
