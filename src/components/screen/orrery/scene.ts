import {
  AmbientLight,
  BoxGeometry,
  type BufferGeometry,
  DirectionalLight,
  CanvasTexture,
  CircleGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  WebGLRenderer,
  type Texture,
} from 'three'
import { areaColor } from '#/components/plan/colors'
import type { FlightPlan } from '../flightPlan'
import type { Zoned } from '../parts'
import { approach, cameraPose, liftAt } from './motion'
import { dialSurface, turned, segment } from './relief'
import { engraving } from './printing'
import face from './face.webp'
import markers from './markers.webp'

export type DialFrame = { plan: FlightPlan; t: Zoned; busy: { start: number; end: number }[]; title: string }

function clear(group: Group) {
  for (const obj of group.children) {
    if (obj instanceof Mesh) {
      obj.geometry.dispose()
      obj.material.map?.dispose()
      obj.material.dispose()
    }
  }
  group.clear()
}

function plate(map: Texture, width: number, height: number, z: number, geometry?: BufferGeometry) {
  map.colorSpace = SRGBColorSpace
  const item = new Mesh(
    geometry ?? new PlaneGeometry(width, height),
    new MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
  )
  item.position.z = z
  item.renderOrder = Math.round(100 * z)
  return item
}

function print(width: number, height: number, z: number, geometry?: BufferGeometry) {
  const resolution = 2
  const c = document.createElement('canvas')
  c.width = width * resolution
  c.height = height * resolution
  const p = c.getContext('2d')!
  const item = plate(new CanvasTexture(c), width / 100, height / 100, z, geometry)
  function draw(paint: (pen: CanvasRenderingContext2D) => void) {
    p.save()
    p.clearRect(0, 0, c.width, c.height)
    p.translate(c.width / 2, c.height / 2)
    p.scale(resolution, resolution)
    paint(p)
    p.restore()
    item.material.map!.needsUpdate = true
  }
  return { item, draw }
}

export function mountDial(canvas: HTMLCanvasElement, metal: boolean, initial: DialFrame) {
  const { openFace, legend, instruments } = engraving(getComputedStyle(canvas))
  const context = canvas.getContext('webgl2', { alpha: true, antialias: false, failIfMajorPerformanceCaveat: true })
  if (!context || context.isContextLost()) throw new Error('No accelerated WebGL context')
  const renderer = new WebGLRenderer({ canvas, context, alpha: true })
  const scene = new Scene(),
    camera = new PerspectiveCamera(35, 1, 1, 50)
  const base = new Group(),
    blocks = new Group(),
    pointer = new Group()
  const softbox = new DirectionalLight(0xf1f8ff, 1.65)
  softbox.position.set(-3, 4, 6)
  const strip = new DirectionalLight(0xffe5c7, 1.09)
  strip.position.set(3, -5, 4)
  scene.add(base, blocks, pointer, new AmbientLight(0xe8f3ff, 1.9), softbox, strip)
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const loader = new TextureLoader()
  let loaded = metal ? 0 : 2
  let disposed = false
  function texture(url: string) {
    return loader.load(
      url,
      () => {
        loaded++
        resume()
      },
      undefined,
      () => {
        if (disposed) return
        canvas.hidden = true
        dispose()
      },
    )
  }
  const title = print(630, 330, 0.21)
  title.item.position.y = 1.65
  const clock = print(560, 424, metal ? 0.01 : 0.12)
  clock.item.position.y = -0.94
  base.add(title.item, clock.item)
  let sprite: Texture | undefined
  let needle: Mesh | undefined
  if (metal) {
    const rim = turned(
      [
        [4.71, -0.27, 0.21],
        [4.928, -0.23, 0.38],
        [4.956, -0.187, 1.27],
        [4.935, -0.158, 0.35],
        [4.935, -0.051, 0.72],
        [4.95, -0.03, 1.23],
        [4.923, -0.004, 0.85],
      ],
      0x778899,
    )
    rim.position.z = 0.305
    base.add(rim)
    base.add(plate(texture(face), 10, 10, 0, dialSurface(true)))
    sprite = texture(markers)
    sprite.repeat.set(1 / 6, 1 / 4)
    const marker = plate(sprite, 1.5, 1.5, 0.325)
    marker.position.y = 3.75
    const seat = turned(
      [
        [0.31, 0, 0.28],
        [0.31, 0.188, 0.68],
        [0.35, 0.209, 1.21],
        [0.352, 0.179, 0.35],
        [0.355, 0.12, 0.72],
        [0.355, 0.108, 1.22],
        [0.352, 0.066, 0.27],
        [0.345, 0, 0.12],
      ],
      0xa77744,
    )
    seat.position.set(0, 3.634, 0.113)
    pointer.add(marker, seat)
  } else {
    const surface = print(1040, 1040, 0, dialSurface(false))
    surface.draw(openFace)
    base.add(surface.item)
    const pin = new Mesh(new BoxGeometry(0.065, 1.33, 0.035), new MeshBasicMaterial({ color: 0x99fff2 }))
    pin.position.set(0, 3.9, 0.68)
    pointer.add(pin)
    needle = pin
    for (const [r, z, color] of [
      [0.14, 0.685, 0x1c777a],
      [0.127, 0.7, 0x96fff1],
      [0.07, 0.704, 0xd6fff8],
    ]) {
      const stud = new Mesh(new CircleGeometry(r, 48), new MeshBasicMaterial({ color }))
      stud.position.set(0, 4.565, z)
      pointer.add(stud)
    }
  }
  const shadow = print(metal ? 110 : 45, 165, 0.23)
  shadow.item.position.set(0.035, 3.8, 0.23)
  shadow.draw((p) => {
    p.shadowBlur = 14
    p.shadowColor = 'black'
    p.fillStyle = 'black'
    p.globalAlpha = 0.2
    p.fillRect(-3, -67, 6, 138)
    if (metal) {
      p.beginPath()
      p.arc(0, 13, 34, 0, Math.PI * 2)
      p.fill()
    }
  })
  pointer.add(shadow.item)
  let strength = 0
  let state = initial,
    signature = '',
    frame = 0,
    prev = -Infinity,
    stamp = -Infinity
  let raised: ReturnType<typeof segment> | undefined
  const tangent = new Vector3()
  function sync(next: DialFrame) {
    if (disposed) return
    const { plan, t, busy } = next
    if (stamp < 0 || t.at !== state.t.at) {
      const now = performance.now()
      const predicted = stamp + t.at - state.t.at
      stamp = Math.abs(now - predicted) > 50 ? now : predicted
    }
    state = next
    strength = approach(t.minutes, plan)
    if (sprite) sprite.offset.set((t.h % 6) / 6, (3 - Math.floor(t.h / 6)) / 4)
    clock.draw((p) => {
      p.translate(0, -94)
      instruments(p, t, plan, metal)
    })
    const key = JSON.stringify([
      next.title,
      t.date,
      plan.current?.key,
      plan.next?.key,
      plan.blocks.map((b) => [b.key, b.start, b.end, b.area?.colorId, b.status === 'done' || b.end <= t.minutes]),
      busy,
    ])
    if (signature !== key) {
      signature = key
      clear(blocks)
      raised = undefined
      if (needle) {
        const short = plan.current && plan.current.end - plan.current.start < 9
        needle.scale.y = short ? 0.3 : 1
        needle.position.y = short ? 3.43 : 3.9
        shadow.item.visible = !short
      }
      const focus = plan.current ?? plan.next
      const color = new Color(focus ? areaColor(focus.area?.colorId) : 0xbce3ff).lerp(new Color(0xffffff), 0.27)
      title.draw((p) => {
        p.translate(0, 165)
        legend(p, next.title, color.getStyle(), t.date)
      })
      for (const [index, b] of plan.blocks.entries()) {
        const slice = segment(
          b.start,
          b.end,
          areaColor(b.area?.colorId),
          metal,
          b.status === 'done' || b.end <= t.minutes,
        )
        slice.scale.z = (metal ? 0.133 : 0.076) + (index / plan.blocks.length) * 0.006
        if (b === plan.current) {
          raised = slice
          if (metal) slice.scale.z = 0.197
        }
        blocks.add(slice)
      }
      for (const b of busy) {
        const r = metal ? 3.26 : 3.39
        blocks.add(
          turned(
            [
              [r, 0.055, 1],
              [r + 0.082, 0.055, 1],
              [r + 0.082, 0.009, 0.3],
            ],
            0x95afc2,
            b.start,
            b.end,
          ),
        )
      }
    }
    if (still.matches) resume()
  }
  function tick(now: number) {
    if (disposed || document.hidden || loaded !== 2) return
    if (!still.matches) frame = requestAnimationFrame(tick)
    const { plan, t } = state
    const elapsed = Math.min(999, Math.max(0, now - stamp + (t.at % 1000)))
    const min = t.minutes + (still.matches ? 0 : elapsed / 60000)
    const pose = cameraPose(min, still.matches, strength)
    if (!still.matches && now - prev < (pose.close > 0 ? 15 : 32)) return
    prev = now
    const { angle, focus, direction, tilt, width } = pose
    if (raised && !metal && plan.current) {
      const lift = liftAt(min, plan.current.start, plan.current.end, still.matches)
      raised.scale.set(1 + 0.036 * lift, 1 + 0.036 * lift, 0.076 + 0.432 * lift)
    }
    shadow.item.position.z = metal ? 0.216 : (raised?.scale.z ?? 0.08) + 0.012
    pointer.rotation.z = -angle
    const distance = 22
    tangent.set(Math.cos(direction), -Math.sin(direction), 0)
    camera.quaternion.setFromAxisAngle(tangent, tilt)
    camera.position.set(0, 0, distance).applyQuaternion(camera.quaternion)
    camera.position.x += Math.sin(angle) * focus
    camera.position.y += Math.cos(angle) * focus
    camera.position.z += 0.12
    camera.fov = (360 / Math.PI) * Math.atan(width / (2 * distance))
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
    if (!canvas.dataset.ready && !renderer.getContext().isContextLost()) canvas.dataset.ready = 'true'
  }
  function resume() {
    cancelAnimationFrame(frame)
    if (!document.hidden && !disposed) frame = requestAnimationFrame(tick)
  }
  function resize() {
    const size = Math.min(1200, Math.round(canvas.clientWidth * devicePixelRatio))
    if (size && size !== canvas.width) renderer.setSize(size, size, false)
    resume()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  document.addEventListener('visibilitychange', resume)
  still.addEventListener('change', resume)
  sync(initial)
  resize()
  function dispose() {
    if (disposed) return
    disposed = true
    cancelAnimationFrame(frame)
    document.removeEventListener('visibilitychange', resume)
    still.removeEventListener('change', resume)
    observer.disconnect()
    for (const group of [base, blocks, pointer]) clear(group)
    renderer.dispose()
  }
  return { sync, dispose }
}
