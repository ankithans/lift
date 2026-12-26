import {
  Color,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  TextureLoader,
  WebGLRenderer,
  type Texture,
} from 'three'
import { bestEffort } from '#/lib/effort'
import { fragmentShader, vertexShader } from './planet'
import { worlds, type World } from './worlds'
import basin from './basin.webp?inline'
import stone from './stone.webp?inline'
import dust from './dust.webp?inline'
import summit from './summit.webp'
import valley from './valley.webp'
import maelstrom from './maelstrom.webp'
import cirrus from './cirrus.webp'

const maps = { basin, summit, valley, maelstrom, cirrus, stone, dust }

type State = { world: World; remainingSec: number | null; movingDial: boolean }

export function mountCourse(canvas: HTMLCanvasElement, initial: State) {
  const context = canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true, alpha: false, antialias: false })
  if (!context) throw new Error('No accelerated WebGL context')
  const renderer = new WebGLRenderer({ canvas, context })
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const geometry = new PlaneGeometry(2, 2)
  const texture = () => ({ value: null as Texture | null })
  const uniforms = {
    surface: texture(),
    land: texture(),
    sky: texture(),
    ringed: { value: false },
    hasLand: { value: false },
    offsetX: { value: 0 },
    offsetY: { value: 0 },
    tint: { value: new Color() },
    time: { value: 0 },
    aspect: { value: 1 },
    visibility: { value: 0 },
    radius: { value: 1 },
    angle: { value: 0 },
    longitude: { value: 0 },
    tilt: { value: 0 },
    sunlight: { value: 0 },
  }
  const material = new ShaderMaterial({ vertexShader, fragmentShader, uniforms, depthTest: false, depthWrite: false })
  const scene = new Scene()
  scene.add(new Mesh(geometry, material))
  const loader = new TextureLoader()
  const anisotropy = initial.movingDial ? 1 : Math.min(renderer.capabilities.getMaxAnisotropy(), 4)
  const pending = new Map<string, Promise<Texture>>()
  let disposed = false
  let state = initial
  let active: World | undefined
  type View = { world: World; map: Texture; sky: Texture; land: Texture | null }
  let queued: View | undefined
  let frame = 0
  let last = 0
  async function loadMap(url: string) {
    if (url.startsWith('data:')) return loader.loadAsync(url)
    const response = await fetch(url, { signal: AbortSignal.timeout(120000) })
    if (!response.ok) throw new Error(`Landscape request failed (${response.status})`)
    const src = URL.createObjectURL(await response.blob())
    try {
      return await loader.loadAsync(src)
    } finally {
      URL.revokeObjectURL(src)
    }
  }
  function fetchMap(name: keyof typeof maps) {
    const prev = pending.get(name)
    if (prev) return prev
    const result = loadMap(maps[name])
      .then((map) => {
        map.wrapS = RepeatWrapping
        map.anisotropy = anisotropy
        if (disposed) map.dispose()
        return map
      })
      .catch((err: unknown) => {
        pending.delete(name)
        throw err
      })
    pending.set(name, result)
    return result
  }
  function lightWorld({ world, map, sky, land }: View) {
    uniforms.surface.value = map
    uniforms.sky.value = sky
    uniforms.land.value = land
    uniforms.hasLand.value = Boolean(land)
    uniforms.ringed.value = world.rings
    uniforms.offsetX.value = world.x
    uniforms.offsetY.value = world.y
    uniforms.tint.value.setHex(world.tint).convertLinearToSRGB()
    uniforms.radius.value = world.radius
    uniforms.angle.value = world.angle
    uniforms.sunlight.value = world.light
    uniforms.tilt.value = world.tilt
    uniforms.longitude.value = world.spin
  }
  async function orbitOnLocalMapsWhileFetching(world: World) {
    const first = await bestEffort(mapsFor(world, true), 'Opening the lunar landscape')
    if (!first || disposed || active === world || queued || state.world !== world) return
    queued = first
    resume()
  }
  function switchWorld(view: View) {
    const { world } = view
    lightWorld(view)
    active = world
    queued = undefined
    canvas.dataset.clock = 'ready'
    canvas.dataset.world = world.id
    const next = worlds[(worlds.indexOf(world) + 1) % worlds.length]
    void bestEffort(mapsFor(next), 'Prefetching the next landscape')
  }
  function draw(now: number) {
    const delta = Math.max(0, Math.min(0.12, (now - last) / 1000))
    last = now
    const still = motion.matches
    const level = uniforms.visibility
    if (queued) {
      level.value = still ? 0 : Math.max(0, level.value - delta * 1.6)
      if (level.value === 0) switchWorld(queued)
    }
    if (!queued && active) level.value = still ? 1 : Math.min(1, level.value + delta * 0.98)
    const boost = state.remainingSec === null ? 0 : Math.max(0, 1 - state.remainingSec / 15)
    if (!still) uniforms.time.value += delta * (1 + boost * 1.6)
    if (uniforms.surface.value) renderer.render(scene, camera)
  }
  function tick(now: number) {
    if (!motion.matches) frame = requestAnimationFrame(tick)
    const fading = queued || uniforms.visibility.value < 1
    const interval = state.movingDial ? (fading ? 65 : 98) : 32
    if (now - last >= interval || motion.matches) draw(now)
  }
  function resume() {
    cancelAnimationFrame(frame)
    if (!document.hidden && !disposed) frame = requestAnimationFrame(tick)
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) return
    const pixels = state.movingDial ? 1120 * 630 : 1920 * 1080
    const scale = Math.min(1, Math.sqrt(pixels / (w * h)))
    renderer.setSize(Math.round(w * scale), Math.round(h * scale), false)
    uniforms.aspect.value = w / h
    draw(performance.now())
  }
  async function mapsFor(world: World, local = false) {
    const [map, sky, land] = await Promise.all([
      fetchMap(local ? 'stone' : world.map),
      fetchMap('dust'),
      world.land ? fetchMap(local ? 'basin' : world.land) : null,
    ])
    return { world, map, sky, land }
  }
  let retry: number | undefined
  let fallback: number | undefined
  async function prepare(world: World) {
    const maps = await bestEffort(mapsFor(world), 'Loading planetary maps')
    if (disposed || state.world !== world) return
    if (!maps) {
      retry = window.setTimeout(() => void prepare(world), 15000)
      return
    }
    window.clearTimeout(fallback)
    queued = maps
    resume()
  }
  function travel(world: World) {
    window.clearTimeout(retry)
    window.clearTimeout(fallback)
    queued = undefined
    fallback = window.setTimeout(() => void orbitOnLocalMapsWhileFetching(world), active ? 1500 : 120)
    void prepare(world)
  }
  function sync(next: State) {
    const change = next.world !== state.world
    const resizeSky = next.movingDial !== state.movingDial
    state = next
    if (resizeSky) resize()
    if (change) travel(next.world)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  document.addEventListener('visibilitychange', resume)
  motion.addEventListener('change', resume)
  canvas.addEventListener('webglcontextrestored', resume)
  resize()
  travel(initial.world)
  return {
    sync,
    dispose() {
      disposed = true
      window.clearTimeout(retry)
      window.clearTimeout(fallback)
      observer.disconnect()
      document.removeEventListener('visibilitychange', resume)
      motion.removeEventListener('change', resume)
      canvas.removeEventListener('webglcontextrestored', resume)
      cancelAnimationFrame(frame)
      for (const promise of pending.values())
        void promise.then(
          (item) => item.dispose(),
          () => {},
        )
      geometry.dispose()
      material.dispose()
      renderer.dispose()
    },
  }
}
