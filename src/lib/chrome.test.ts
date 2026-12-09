import { describe, expect, test } from 'vitest'
import { chromeFor } from './chrome'

const before = (pathname: string) => {
  const fullscreen = ['/workout', '/welcome'].some((p) => pathname.startsWith(p))
  const pushed = [
    /^\/day\//,
    /^\/history\/.+/,
    /^\/library\/.+/,
    /^\/money\/.+/,
    /^\/program/,
    /^\/settings/,
    /^\/activity/,
    /^\/nutrition/,
    /^\/medical/,
  ].some((r) => r.test(pathname))
  return { fullscreen, tabs: !fullscreen && !pushed, fab: !fullscreen && !pathname.startsWith('/inbox') }
}

const ELSEWHERE = [
  '/',
  '/plan',
  '/train',
  '/day/abc',
  '/program',
  '/workout',
  '/welcome',
  '/history',
  '/history/abc',
  '/progress',
  '/library',
  '/library/bench-press',
  '/settings',
  '/habits',
  '/inbox',
  '/money',
  '/money/accounts',
  '/activity',
  '/nutrition',
  '/medical',
  '/pair',
  '/pair/ABC123',
  '/notes',
]

describe('the tab bar and the + button', () => {
  test.each(ELSEWHERE)('%s shows what it showed before notes had a page', (path) => {
    expect(chromeFor(path)).toEqual(before(path))
  })

  test('the notes list and the journal keep both', () => {
    expect(chromeFor('/notes')).toEqual({ fullscreen: false, tabs: true, fab: true })
  })

  test.each(['/partners', '/partners/join/ABC123'])('%s is a pushed page whose scores the + would cover', (path) => {
    expect(chromeFor(path)).toEqual({ fullscreen: false, tabs: false, fab: false })
  })

  test.each(['/notes/new', '/notes/k57abc'])('%s, a note being written, hides both and nothing else', (path) => {
    expect(chromeFor(path)).toEqual({ fullscreen: false, tabs: false, fab: false })
  })
})
