import { expect, test } from 'vitest'
import { destination } from './worlds'
import { flightPlan } from './flightPlan'
import { zoned, type ViewData } from './parts'

const date = '2026-07-14'
const at = (time: string) => zoned(Date.parse(`${date}T${time}Z`), 'UTC')
type Block = ViewData['day']['blocks'][number]

function block(title: string, start: number, end: number, status: Block['status'] = 'planned'): Block {
  return {
    title,
    key: title,
    start,
    end,
    status,
    area: null,
    kind: 'block',
    fixed: false,
    areaId: 'area' as Block['areaId'],
    workout: null,
  }
}

function plan(blocks: Block[], tomorrow: Block[] = []): ViewData {
  const day: ViewData['day'] = {
    date,
    blocks,
    busy: [{ start: 480, end: 570, title: 'Private meeting' }],
    mode: 'normal',
    custom: false,
    energy: null,
    closedAt: null,
    note: null,
    nowKey: null,
    nextKey: null,
  }
  return {
    day,
    week: { start: date, days: [day, { ...day, date: '2026-07-15', blocks: tomorrow }], scoreboard: [] },
    recovery: null,
  }
}

test('the same second drives the current block, next start, countdown, and progress', () => {
  const design = block('Design', 480, 540)
  const build = block('Build', 540, 630)
  const data = plan([build, design])
  expect(flightPlan(data, at('08:59:59'))).toMatchObject({
    phase: 'active',
    current: design,
    next: build,
    remainingSec: 1,
    countdown: '0:01',
  })
  expect(flightPlan(data, at('09:00:00'))).toMatchObject({
    phase: 'active',
    current: build,
    next: null,
    progress: 0,
    remainingSec: 5400,
    countdown: '1:30:00',
    elapsedMin: 60,
    plannedMin: 150,
    dayProgress: 0.4,
    doneCount: 0,
  })
  expect(data.day.blocks).toEqual([build, design])
})

test('gaps count to the next unfinished block and skip early completions', () => {
  const next = block('Run', 570, 600)
  const data = plan([
    block('Done', 480, 510, 'done'),
    block('Skipped', 535, 545, 'skipped'),
    block('Already finished', 555, 565, 'done'),
    next,
  ])
  expect(flightPlan(data, at('09:00:00'))).toMatchObject({
    phase: 'ready',
    current: null,
    next,
    upcoming: [next],
    progress: 0.5,
    countdown: '30:00',
    plannedMin: 70,
    elapsedMin: 40,
    doneCount: 2,
  })
})

test('the first unfinished step stays visible during an overlap and planned time advances continuously', () => {
  const current = {
    ...block('Deep work', 480, 600),
    todos: [
      { text: 'Outline', done: true },
      { text: 'Draft', done: false },
    ],
  }
  const data = plan([block('Briefing', 510, 525), current])
  expect(flightPlan(data, at('08:45:00'))).toMatchObject({
    current,
    step: 'Draft',
    elapsedMin: 60,
    plannedMin: 135,
    progress: 0.375,
  })
  expect(flightPlan(data, at('08:44:00')).current).toBe(current)
})

test('a finished schedule previews tomorrow without claiming any blocks were checked off', () => {
  const wake = block('Wake up', 390, 400)
  const data = plan([block('Read', 1200, 1260)], [block('Skip', 360, 370, 'skipped'), wake])
  expect(flightPlan(data, at('22:03:52'))).toMatchObject({
    phase: 'finished',
    tomorrow: wake,
    remainingSec: null,
    countdown: null,
    doneCount: 0,
    dayProgress: 1,
  })
})

test('an empty day shows no phantom countdown, completion, or private calendar details', () => {
  const data = plan([block('Cancelled', 480, 500, 'skipped')])
  data.week.days = [data.day]
  const display = flightPlan(data, at('08:15:00'))
  expect(display).toMatchObject({
    phase: 'empty',
    blocks: [],
    current: null,
    next: null,
    tomorrow: null,
    countdown: null,
    remainingSec: null,
    progress: 0,
    dayProgress: 0,
  })
  expect(JSON.stringify(display)).not.toContain('Private meeting')
})

test('worlds stay put while the seconds tick and change on a handoff away from the three-minute mark', () => {
  const data = plan([block('Briefing', 480, 490), block('Build', 490, 530)])
  const world = (time: string) => {
    const t = at(time)
    return destination(t, flightPlan(data, t)).id
  }
  expect(world('08:09:58')).toBe(world('08:09:59'))
  expect(world('08:10:00')).not.toBe(world('08:09:59'))
  const tour = new Set(Array.from({ length: 9 }, (_, i) => world('08:' + String(12 + 3 * i).padStart(2, '0') + ':00')))
  expect(tour.size).toBe(9)
})
