import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { getFunctionName, type FunctionReference } from 'convex/server'
import { expect, test, vi } from 'vitest'
import { CloseoutSheet, type DayData } from './sheets'

const notes = vi.hoisted(() => vi.fn())
vi.mock('convex/react', () => ({
  useQuery: (ref: FunctionReference<'query'>) => (getFunctionName(ref) === 'notes:forDay' ? notes() : undefined),
  useMutation: () => vi.fn(),
}))
vi.mock('#/components/Sheet', () => ({
  Sheet: ({ children, footer }: { children: ReactNode; footer: ReactNode }) =>
    createElement('section', null, children, footer),
}))

function plan(date: string): DayData {
  return {
    date,
    mode: 'normal',
    custom: false,
    energy: null,
    closedAt: null,
    note: null,
    blocks: [],
    busy: [],
    nowKey: null,
    nextKey: null,
    snapshot: { mode: 'normal', blocks: [] },
  }
}

test('Close the day waits for this date’s journal and tomorrow’s plan, even when there is no journal', () => {
  const day = plan('2026-11-30')
  const tomorrow = plan('2026-12-01')
  const render = (next: DayData | undefined) =>
    renderToStaticMarkup(
      createElement(CloseoutSheet, {
        open: true,
        onClose: vi.fn(),
        date: day.date,
        day,
        tomorrow: next,
      }),
    )
  const disabled = /<button[^>]*data-testid="close-day"[^>]*disabled/
  expect(render(tomorrow)).toMatch(disabled)
  notes.mockReturnValue({ date: day.date, journal: { energy: 4, win: 'A walk' } })
  expect(render(undefined)).toMatch(disabled)
  const loaded = render(tomorrow)
  expect(loaded).not.toMatch(disabled)
  expect(loaded).toContain('value="A walk"')
  notes.mockReturnValue({ date: day.date, journal: null })
  expect(render(tomorrow)).not.toMatch(disabled)
})
