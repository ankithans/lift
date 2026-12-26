import { approach, cameraPose, liftAt } from './orrery/motion'
import { flightPlan } from './flightPlan'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { DayView, ClockView, WeekView } from './ClassicViews'
import { FlightView } from './FlightView'
import { FocusView, isNight } from './PlanViews'
import { NoWhoop } from './body/whoop'
import { zoned, type HealthData, type ViewData } from './parts'

const t = zoned(Date.parse('2026-07-14T08:32:03Z'), 'UTC')
const vp = { w: 1280, h: 720 }

function block(title: string, start: number, end: number) {
  return {
    title,
    key: title,
    start,
    end,
    status: 'planned' as const,
    area: null,
    kind: 'block' as const,
    fixed: false,
    areaId: 'area' as ViewData['day']['blocks'][number]['areaId'],
    workout: null,
  }
}
function plan(blocks: ViewData['day']['blocks'] = [], busy: ViewData['day']['busy'] = []): ViewData {
  return {
    day: {
      date: t.date,
      blocks,
      busy,
      mode: 'normal',
      energy: null,
      custom: false,
      note: null,
      closedAt: null,
      nowKey: null,
      nextKey: null,
    },
    week: { start: t.date, days: [], scoreboard: [] },
    recovery: null,
  }
}

const current = block('Write proposal', 480, 540)
const next = block('Review notes', 540, 570)
const text = (html: string) =>
  html
    .replace(/<svg[\s\S]*?<\/svg>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

test('Day keeps current and next visible after many earlier blocks, events and steps', () => {
  const earlier = Array.from({ length: 24 }, (_, i) => block('Earlier ' + i, i * 15, i * 15 + 10))
  const todos = Array.from({ length: 16 }, (_, i) => ({ text: 'Step ' + i, done: i < 10 }))
  const data = plan([...earlier, next, { ...current, todos }], [{ title: 'Old meeting', start: 0, end: 350 }])
  const day = text(renderToStaticMarkup(createElement(DayView, { data, t, vp, face: 'classic' })))
  expect(day).not.toMatch(/Old meeting|Step 0/)
  expect(day).toMatch(/Now .*Write proposal .*Step 10 .*Next .*Review notes/i)
})

test('Focus counts seconds to the boundary, then switches blocks immediately', () => {
  const data = plan([next, { ...block('Skip', 520, 530), status: 'skipped' }, current])
  const focus = (at: number) => text(renderToStaticMarkup(createElement(FocusView, { data, t: zoned(at, 'UTC') })))
  expect(focus(t.at)).toMatch(/27:57 .*Write proposal .*Review notes/)
  expect(focus(t.at)).not.toContain('Skip')
  const boundary = Date.parse('2026-07-14T09:00:00Z')
  expect(focus(boundary - 1000)).toContain('0:01')
  expect(focus(boundary)).toMatch(/30:00 .*Review notes/)
  expect(focus(boundary)).not.toContain('Write proposal')
})

test('empty views show time without a zero budget or a hollow countdown', () => {
  const data = plan()
  expect(
    text(renderToStaticMarkup(createElement(ClockView, { data, t, vp, face: 'classic', name: null }))),
  ).not.toContain('0m of 0m')
  const focus = renderToStaticMarkup(createElement(FocusView, { data, t }))
  expect(text(focus)).toContain('8:32')
  expect(focus).not.toContain('<svg')
})

test('WHOOP failures never display raw sync details on the wall', () => {
  const h: HealthData = {
    status: 'error',
    timezone: 'UTC',
    lastSyncedAt: null,
    error: 'private sync details',
    days: [],
  }
  const view = text(renderToStaticMarkup(createElement(NoWhoop, { h })))
  expect(view).not.toContain(h.error)
  expect(view).toContain('Settings')
})

test('Day weaves in calendar events while Clock and Focus keep them out of the text', () => {
  const data = plan(
    [next, current],
    [
      { title: 'Calendar now', start: 460, end: 530 },
      { title: 'Calendar soon', start: 535, end: 550 },
    ],
  )
  const day = text(renderToStaticMarkup(createElement(DayView, { data, t, vp, face: 'classic' })))
  expect(day).toMatch(/Now .*Write proposal .*Also now · Calendar now .*Next in 23m .*Calendar soon .*Review notes/)
  const clock = renderToStaticMarkup(createElement(ClockView, { data, t, vp, face: 'classic', name: null }))
  expect(clock).not.toContain('Calendar')
  const flight = renderToStaticMarkup(createElement(FlightView, { data, t }))
  expect(flight).not.toContain('Calendar')
  expect(flight).toContain('Your day as a 24-hour clock')
  expect(flight).toContain('08:32:03')
  expect(text(flight)).toMatch(/Write proposal .*27:57 left .*Up next .*Review notes/)
  expect(text(renderToStaticMarkup(createElement(FocusView, { data, t })))).not.toContain('Calendar')
})

test('Focus distinguishes hours in a long gap from minutes at the hour boundary', () => {
  const data = plan([block('Late start', 630, 660)])
  const focus = (time: string) =>
    text(renderToStaticMarkup(createElement(FocusView, { data, t: zoned(Date.parse(`2026-07-14T${time}Z`), 'UTC') })))
  expect(focus('09:30:00')).toContain('HR · MIN · SEC 1:00:00 until 10:30')
  expect(focus('09:30:01')).toContain('MIN · SEC 59:59 until 10:30')
  expect(focus('10:29:59')).toContain('0:01 until 10:30')
})

test('a shorter overlapping block cannot send a still active evening plan to night mode', () => {
  const data = plan([block('Evening', 1200, 1435), block('Short', 1220, 1280)])
  expect(isNight(zoned(Date.parse('2026-07-14T23:00:00Z'), 'UTC'), data)).toBe(false)
})

test('the week reserves a bounded footer and retains totals for the remaining areas', () => {
  const data = plan()
  data.week.days = [data.day]
  data.week.scoreboard = Array.from({ length: 30 }, (_, i) => ({
    areaId: String(i) as ViewData['week']['scoreboard'][number]['areaId'],
    name: 'Area ' + i,
    colorId: '9',
    plannedMin: 120,
    doneMin: 30,
  }))
  const week = text(renderToStaticMarkup(createElement(WeekView, { data, t, vp })))
  expect(week).toContain('Other (21) 10.5 / 42.0 h')
  expect(data.week.scoreboard).toHaveLength(30)
})

test('the Day dial agrees with the list during a calendar-only meeting', () => {
  const data = plan([], [{ title: 'Standup', start: 500, end: 540 }])
  const day = text(renderToStaticMarkup(createElement(DayView, { data, t, vp, face: 'classic' })))
  expect(day).toMatch(/Standup 28m left .*Now .*Standup/)
  expect(day).not.toMatch(/Free|Day done/)
})

test('a packed portrait schedule keeps the next start and a count of later blocks', () => {
  const future = Array.from({ length: 28 }, (_, i) => block('Later ' + i, 600 + i * 15, 615 + i * 15))
  const data = plan([current, ...future, next])
  const day = text(renderToStaticMarkup(createElement(DayView, { data, t, vp: { w: 1080, h: 1770 }, face: 'classic' })))
  expect(day).toMatch(/Next in 28m \+\d+ later 9:00 Review notes/)
  expect(day).not.toContain('Later 27')
})

test('early completion clears the countdown and leaves the next unfinished item', () => {
  const data = plan([{ ...current, status: 'done' }, { ...block('Already finished', 535, 538), status: 'done' }, next])
  for (const view of [
    createElement(DayView, { data, t, vp, face: 'classic' }),
    createElement(FocusView, { data, t }),
  ]) {
    const labels = text(renderToStaticMarkup(view))
    expect(labels).not.toMatch(/Write proposal|Already finished/)
    expect(labels).toContain('Review notes')
  }
})

test('an empty day has no completion claim', () => {
  const labels = text(renderToStaticMarkup(createElement(DayView, { data: plan(), t, vp, face: 'classic' })))
  expect(labels).not.toContain('Day done')
})

test('the wall clock keeps tomorrow and recovery readable after the last block', () => {
  const data = plan([current])
  data.recovery = 24
  data.week.days = [data.day, { ...data.day, date: '2026-07-15', blocks: [block('Wake up', 390, 420)] }]
  const html = renderToStaticMarkup(
    createElement(FlightView, { data, t: zoned(Date.parse('2026-07-14T22:03:52Z'), 'UTC') }),
  )
  expect(html.match(/24-hour clock/g)).toHaveLength(1)
  expect(html).toContain('22:03:52')
  expect(text(html)).toMatch(/Day done .*Tomorrow 6:30 .*Wake up .*WHOOP recovery 24%/)
  expect(text(html)).not.toContain('All done')
})

test('the clock gives the active block one countdown and reserves the list for pending starts', () => {
  const active = { ...current, intent: 'Private explanation', todos: [{ text: 'Long step description', done: false }] }
  const data = plan([
    block('Evening', 1200, 1220),
    active,
    { ...block('Cancelled', 550, 560), status: 'skipped' },
    block('Breakfast', 420, 440),
    next,
    { ...block('Early finish', 580, 600), status: 'done' },
    block('Draft', 600, 640),
    block('Lunch', 720, 770),
    block('Training', 840, 900),
    block('Wind down', 1300, 1330),
  ])
  const labels = text(renderToStaticMarkup(createElement(FlightView, { data, t })))
  expect(labels.match(/27:57/g)).toHaveLength(1)
  expect(labels.match(/Write proposal/g)).toHaveLength(1)
  expect(labels).not.toMatch(/Private explanation|Long step description|Breakfast|Early finish|Cancelled|Wind down/)
  expect(labels).toMatch(/Up next .*1 more .*Review notes .*Draft .*Lunch .*Training .*Evening/)
})

test('between blocks the next title appears only in the list with one countdown in the dial', () => {
  const labels = text(renderToStaticMarkup(createElement(FlightView, { data: plan([next]), t })))
  expect(labels.match(/Review notes/g)).toHaveLength(1)
  expect(labels.match(/27:57/g)).toHaveLength(1)
  expect(labels).toMatch(/Free time .*27:57 .*Up next .*Review notes/)
})

test('only the current slice lifts, including at a handoff, for each hour of the day', () => {
  const data = plan(Array.from({ length: 24 }, (_, h) => block('Slot ' + h, h * 60, h * 60 + 30)))
  for (let h = 0; h < 24; h++) {
    const start = Date.parse('2026-07-14T00:00:00Z') + h * 3600000
    const render = (at: number) => renderToStaticMarkup(createElement(FlightView, { data, t: zoned(at, 'UTC') }))
    const active = render(start)
    expect(active.match(/class="dial-slice"/g)).toHaveLength(1)
    expect(text(active)).toContain('Slot ' + h + ' 30:00 left')
    expect(render(start + 1800000)).not.toContain('dial-slice')
  }
  const overlap = plan([block('First', 480, 540), block('Second', 490, 545)])
  const render = (dial: 'raised' | 'flat' | 'titanium') =>
    renderToStaticMarkup(createElement(FlightView, { data: overlap, t, dial }))
  expect(render('raised').match(/class="dial-slice"/g)).toHaveLength(1)
  for (const dial of ['flat', 'titanium'] as const) {
    const html = render(dial)
    expect(html).not.toContain('dial-slice')
    expect(text(html)).toContain('First 27:57 left')
  }
})

test('the camera anticipates a handoff, follows its bearing, and returns to the day', () => {
  const data = plan(Array.from({ length: 24 }, (_, h) => block('Hour ' + h, 60 * h, 60 * h + 35)))
  const pose = (seconds: number, still = false) => {
    const local = zoned(Date.parse('2026-07-14T00:00:00Z') + seconds * 1000, 'UTC')
    return cameraPose(local.minutes, still, approach(local.minutes, flightPlan(data, local)))
  }
  for (let h = 0; h < 24; h++) {
    const start = 3600 * h
    const close = pose(start)
    expect(close.close).toBe(1)
    expect(close.angle).toBeCloseTo(((h - 12) * Math.PI) / 12)
    expect(close.direction).toBeCloseTo(close.angle)
    expect(pose(start + 60).close).toBeLessThan(close.close)
    expect(pose(start + 10).close).toBeCloseTo(0, 10)
    expect(pose(start + 35 * 60 - 1).close).toBeGreaterThan(0.98)
    expect(pose(start + 35 * 60).close).toBe(1)
    expect(pose(start + 36 * 60).close).toBeLessThan(pose(start + 60).close)
    expect(pose(start, true)).toMatchObject({ tilt: 0, focus: 0, close: 0 })
  }
  expect(liftAt(615, 615, 705, false)).toBe(0)
  expect(liftAt(615 + 0.5 / 60, 615, 705, false)).toBeGreaterThan(0.5)
  expect(liftAt(615 + 1 / 60, 615, 705, false)).toBe(1)
  expect(liftAt(705 - 0.43 / 60, 615, 705, false)).toBeCloseTo(0.5)
  expect(liftAt(705, 615, 705, false)).toBe(0)
  expect(pose(86399).close).toBeCloseTo(pose(3599).close, 9)
  expect(liftAt(615, 615, 705, true)).toBe(1)
})
