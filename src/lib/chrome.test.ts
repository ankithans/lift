import { describe, expect, test } from 'vitest'
import { chromeFor } from './chrome'

const TABBED = [
  '/',
  '/plan',
  '/train',
  '/history',
  '/progress',
  '/library',
  '/habits',
  '/money',
  '/pair',
  '/pair/ABC123',
]
const PUSHED = [
  ...['/day/abc', '/program', '/history/abc', '/library/bench-press', '/settings'],
  ...['/money/accounts', '/activity', '/nutrition', '/medical'],
]

describe('the tab bar and the + button', () => {
  test.each(TABBED)('%s has both', (path) => {
    expect(chromeFor(path)).toEqual({ fullscreen: false, tabs: true, fab: true })
  })

  test.each(PUSHED)('%s is a pushed page with only the +', (path) => {
    expect(chromeFor(path)).toEqual({ fullscreen: false, tabs: false, fab: true })
  })

  test.each(['/workout', '/welcome'])('%s has neither', (path) => {
    expect(chromeFor(path)).toEqual({ fullscreen: true, tabs: false, fab: false })
  })

  test('the inbox has its own way to add', () => {
    expect(chromeFor('/inbox')).toEqual({ fullscreen: false, tabs: true, fab: false })
  })

  test.each(['/partners', '/partners/join/ABC123'])('%s is a pushed page whose scores the + would cover', (path) => {
    expect(chromeFor(path)).toEqual({ fullscreen: false, tabs: false, fab: false })
  })

  test.each(['/notes/new', '/notes/k57abc'])('%s, a note being written, hides both and nothing else', (path) => {
    expect(chromeFor(path)).toEqual({ fullscreen: false, tabs: false, fab: false })
  })
})
