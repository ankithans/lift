import { DayDial } from '#/components/plan/DayDial'
import { areaColor, hhmm } from '#/components/plan/colors'
import type { FlightPlan } from './flightPlan'
import { fmtDate, type ViewData, type Zoned } from './parts'

export function Orbit({ plan, data, t }: { plan: FlightPlan; data: ViewData; t: Zoned }) {
  const { current, phase, countdown, remainingSec } = plan
  const seconds = String(Math.floor(t.at / 1000) % 60).padStart(2, '0')
  const time = hhmm(t.h * 60 + t.m)
  return (
    <div className="flight-orbit">
      <DayDial
        size={1000}
        nowMin={t.minutes}
        blocks={plan.blocks.map((b) => ({ ...b, color: areaColor(b.area?.colorId) }))}
        busy={data.day.busy.map(({ start, end }) => ({ start, end, title: 'Busy' }))}
      />
      <div className="flight-center">
        <time className="flight-date" dateTime={t.date}>
          {fmtDate(t.date, { weekday: 'short', day: 'numeric', month: 'short' })}
        </time>
        <time className="flight-time num" dateTime={time + ':' + seconds}>
          {t.h}:{time.slice(-2)}
          <small>:{seconds}</small>
        </time>
        <div
          className="flight-focus"
          style={{ color: current ? `color-mix(in srgb, ${areaColor(current.area?.colorId)} 74%, white)` : undefined }}
        >
          {current?.title ?? (phase === 'finished' ? 'Day done' : data.day.mode === 'off' ? 'Day off' : 'Free time')}
        </div>
        {countdown && (
          <div className="flight-caption" data-urgent={remainingSec !== null && remainingSec <= 60}>
            {current ? countdown + ' left' : 'Next in ' + countdown}
          </div>
        )}
      </div>
    </div>
  )
}
