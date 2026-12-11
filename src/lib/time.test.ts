import { describe, expect, test } from 'vitest'
import { wholeSeconds } from './time'

describe('wholeSeconds', () => {
  test('every second of a day reads as itself, where a bare floor of min * 60 is off by one', () => {
    const wrong: number[] = []
    for (let t = 0; t < 86_400; t++) if (wholeSeconds(t / 60) !== t) wrong.push(t)
    expect(wrong).toEqual([])
    expect(Math.floor(((8 * 3600 + 32 * 60 + 3) / 60) * 60)).toBe(30722)
    expect(wholeSeconds((8 * 3600 + 32 * 60 + 3) / 60)).toBe(30723)
  })

  test('a fraction of a second still floors', () => {
    expect(wholeSeconds(1 / 60 + 0.999 / 60)).toBe(1)
    expect(wholeSeconds(0.5 / 60)).toBe(0)
  })
})
