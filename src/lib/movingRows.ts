import { useLayoutEffect, useRef } from 'react'

const EASE = 'cubic-bezier(0.25, 0.1, 0.35, 1)'
const BOUNCE = 'cubic-bezier(0.34, 1.56, 0.64, 1)'
const STEPS = 32

export function spring(stiffness: number, damping: number) {
  const decay = damping / 2
  const turn = Math.sqrt(stiffness - decay * decay)
  const seconds = Math.log(200) / decay
  const at = (t: number) => 1 - Math.exp(-decay * t) * (Math.cos(turn * t) + (decay / turn) * Math.sin(turn * t))
  const points = Array.from({ length: STEPS }, (_, i) => at((i / STEPS) * seconds).toFixed(3))
  const linear = `linear(${points.join(', ')}, 1)`
  const known = typeof CSS !== 'undefined' && CSS.supports('transition-timing-function', linear)
  return { duration: Math.round(seconds * 1000), easing: known ? linear : BOUNCE }
}

type Timing = { duration: number; easing: string }
type Look = { opacity: number; transform?: string }
type Moves = { enter: Look; exit: Look; timing?: Timing }
type Place = Record<'top' | 'left' | 'width' | 'height', number>

export const QUICK: Timing = { duration: 220, easing: EASE }

const placeOf = (el: HTMLElement): Place => ({
  top: el.offsetTop,
  left: el.offsetLeft,
  width: el.offsetWidth,
  height: el.offsetHeight,
})

function lookNow(ghost: HTMLElement, running: Animation[]): Look {
  const copies = running.flatMap(({ effect, currentTime }) => {
    if (!(effect instanceof KeyframeEffect)) return []
    const same = new KeyframeEffect(effect)
    same.target = ghost
    const copy = new Animation(same)
    copy.pause()
    copy.currentTime = currentTime
    return [copy]
  })
  const { opacity, transform } = getComputedStyle(ghost)
  const look = { opacity: Number(opacity), transform }
  for (const copy of copies) copy.cancel()
  return look
}

function leave(box: HTMLElement, row: HTMLElement, at: Place, exit: Look, running: Animation[]) {
  const ghost = row.cloneNode(true) as HTMLElement
  for (const el of [ghost, ...ghost.querySelectorAll('[data-testid]')]) el.removeAttribute('data-testid')
  ghost.removeAttribute('data-row')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  Object.assign(ghost.style, { position: 'absolute', margin: '0', pointerEvents: 'none' })
  for (const [side, px] of Object.entries(at)) ghost.style.setProperty(side, `${px}px`)
  box.appendChild(ghost)
  const gone = ghost.animate([lookNow(ghost, running), exit], QUICK)
  gone.onfinish = gone.oncancel = () => ghost.remove()
}

export function useMovingRows<E extends HTMLElement>({ enter, exit, timing = QUICK }: Moves) {
  const ref = useRef<E>(null)
  const seen = useRef<Map<HTMLElement, Place> | null>(null)
  const running = useRef(new WeakMap<HTMLElement, Animation[]>())
  useLayoutEffect(() => {
    const box = ref.current
    const before = seen.current
    if (!box) {
      seen.current = null
      return
    }
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const calm = (look: Look): Look => (still ? { opacity: look.opacity } : look)
    const movesOf = (row: HTMLElement) =>
      (running.current.get(row) ?? []).filter(({ playState }) => playState === 'running' || playState === 'paused')
    const start = (row: HTMLElement, frames: Keyframe[], how: KeyframeAnimationOptions) =>
      running.current.set(row, [...movesOf(row), row.animate(frames, how)])
    const rows = [...box.querySelectorAll<HTMLElement>('[data-row]')]
    const now = new Map(rows.map((row) => [row, placeOf(row)]))
    seen.current = now
    for (const [row, at] of before ?? []) if (!now.has(row)) leave(box, row, at, calm(exit), movesOf(row))
    for (const [row, at] of now) {
      const was = before?.get(row)
      if (!was && (before || row.dataset.row === 'enter')) start(row, [calm(enter), {}], still ? QUICK : timing)
      if (was && was.top !== at.top && !still)
        start(row, [{ transform: `translateY(${was.top - at.top}px)` }, { transform: 'none' }], {
          ...QUICK,
          composite: 'add',
        })
    }
  })
  return ref
}
