import { RingGeometry, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Mesh, MeshPhongMaterial } from 'three'
import { bearing, edgeGap } from '#/components/plan/sector'

type Profile = [radius: number, height: number, shade: number][]
export function turned(profile: Profile, tint: string | number, start = 0, end = 1440, gap = 0) {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  const steps = Math.max(4, Math.ceil((end - start) / 4))
  const base = new Color(tint)
  const width = profile.length
  for (let i = 0; i <= steps; i++) {
    const a = (bearing(start + gap + ((end - start - 2 * gap) * i) / steps) * Math.PI) / 180
    const light = 0.8 + 0.2 * Math.cos(a + 0.72) + 0.22 * Math.pow(Math.cos(2 * a + 0.6), 12)
    for (const [radius, z, shade] of profile) {
      positions.push(radius * Math.sin(a), radius * Math.cos(a), z)
      const c = base.clone().multiplyScalar(Math.min(1, shade) * light)
      if (shade > 1) c.lerp(new Color(0xffffff), (shade - 1) * light)
      colors.push(c.r, c.g, c.b)
    }
    if (i === 0) continue
    for (let j = 0; j < width; j++) {
      const k = (i - 1) * width + j,
        l = (i - 1) * width + ((j + 1) % width)
      indices.push(k, k + width, l, l, k + width, l + width)
    }
  }
  for (let j = 1; j < width - 1; j++) {
    const k = steps * width
    indices.push(0, j, j + 1, k, k + j + 1, k + j)
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return new Mesh(
    geo,
    new MeshPhongMaterial({ vertexColors: true, side: DoubleSide, shininess: 36, specular: 0x424d5c }),
  )
}

export function segment(start: number, end: number, color: string, metal: boolean, past: boolean) {
  const ri = metal ? 3.49 : 3.66,
    ro = metal ? 4.05 : 4.25
  const mesh = turned(
    [
      [ri, 0, 0.08],
      [ri, 0.88, 0.21],
      [ri + 0.012, 0.95, 0.62],
      [ri + 0.036, 0.985, 1.43],
      [ri + 0.1, 1, 1.12],
      [ro - 0.14, 1.006, 1],
      [ro - 0.051, 0.991, 1.17],
      [ro - 0.018, 0.95, 1.52],
      [ro, 0.85, 0.68],
      [ro, 0, 0.055],
    ],
    color,
    start,
    end,
    edgeGap(start, end),
  )
  mesh.material.color.setScalar(past ? 0.32 : 1)
  if (past) mesh.material.specular.multiplyScalar(0.42)
  return mesh
}

export function dialSurface(metal: boolean) {
  const radius = metal ? 5 : 5.2
  const profile = metal
    ? [
        [0, 0],
        [4.06, 0],
        [4.13, 0.305],
        [radius, 0.305],
      ]
    : [
        [0, 0],
        [4.27, 0],
        [4.41, 0.675],
        [radius, 0.675],
      ]
  const steps = 192
  const geometry = new RingGeometry(0, radius, steps, profile.length - 1)
  const { position, uv } = geometry.attributes
  for (const [ring, [r, z]] of profile.entries()) {
    for (let i = 0; i <= steps; i++) {
      const a = (2 * Math.PI * i) / steps
      const index = ring * (steps + 1) + i
      const x = Math.cos(a) * r,
        y = Math.sin(a) * r
      position.setXYZ(index, x, y, z)
      uv.setXY(index, 0.5 + x / (2 * radius), 0.5 + y / (2 * radius))
    }
  }
  return geometry
}
