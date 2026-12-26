import { expect, test } from 'vitest'
import { dialSurface, segment } from './relief'

test('hour marks sit above the raised enamel and clear the hand in the tilted view', () => {
  for (const metal of [false, true]) {
    const surface = dialSurface(metal)
    const { position, uv } = surface.attributes
    const radius = metal ? 5 : 5.2
    for (let i = 0; i < position.count; i++) {
      const r = Math.hypot(position.getX(i), position.getY(i))
      if (r > 4.4) expect(position.getZ(i)).toBeCloseTo(metal ? 0.325 : 0.68, 1)
      if (r < 4) expect(position.getZ(i)).toBe(0)
      expect((uv.getX(i) * 2 - 1) * radius).toBeCloseTo(position.getX(i), 5)
      expect((uv.getY(i) * 2 - 1) * radius).toBeCloseTo(position.getY(i), 5)
    }
    surface.dispose()
  }
})

test('a one-minute block has two distinct ends at every hour, including the end of the day', () => {
  for (let h = 1; h <= 24; h++) {
    const mesh = segment(h * 60 - 1, h * 60, 'skyblue', false, false)
    const { position } = mesh.geometry.attributes
    const last = position.count - 10
    const width = Math.hypot(position.getX(0) - position.getX(last), position.getY(0) - position.getY(last))
    expect(width).toBeGreaterThan(0.01)
    expect(width).toBeLessThan(0.015)
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
})
