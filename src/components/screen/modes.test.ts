import { expect, test } from 'vitest'
import { HOST_FRESH_MS, screenShade } from './modes'

const now = 1_800_000_000_000
const control = { brightness: 40, hostSeenAt: now - 60_000 }

test("only the host's own browser leaves dimming to the backlight; a tablet on the same link still shades", () => {
  expect(screenShade(true, control, now)).toBe(0)
  expect(screenShade(false, control, now)).toBeCloseTo(0.54)
})

test('the host browser shades itself again once the host stops reporting, and nothing shades without a level', () => {
  expect(screenShade(true, { ...control, hostSeenAt: now - HOST_FRESH_MS - 1 }, now)).toBeCloseTo(0.54)
  expect(screenShade(true, { brightness: null, hostSeenAt: null }, now)).toBe(0)
  expect(screenShade(false, undefined, now)).toBe(0)
})
