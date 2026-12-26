import { useEffect, useRef } from 'react'
import type { World } from '#/components/screen/worlds'

type Course = ReturnType<typeof import('#/components/screen/course').mountCourse>

export function useCourse(world: World, remainingSec: number | null, movingDial: boolean) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const course = useRef<Course | null>(null)
  const state = useRef({ world, remainingSec, movingDial })
  useEffect(() => {
    state.current = { world, remainingSec, movingDial }
    course.current?.sync(state.current)
  }, [world, remainingSec, movingDial])
  useEffect(() => {
    const node = canvas.current
    if (!node) return
    let disposed = false
    void import('#/components/screen/course')
      .then(({ mountCourse }) => {
        if (!disposed) course.current = mountCourse(node, state.current)
      })
      .catch(() => {
        node.hidden = true
      })
    return () => {
      disposed = true
      course.current?.dispose()
      course.current = null
    }
  }, [])
  return canvas
}
