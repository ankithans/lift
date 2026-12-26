import { destination } from './worlds'
import { Orbit, type OrbitStyle } from './Orbit'
import { useCourse } from '#/lib/hooks/flight'
import { areaColor, clock, duration } from '#/components/plan/colors'
import { flightPlan, type FlightPlan } from './flightPlan'
import { bandOf, type ViewData, type Zoned } from './parts'
import './flight.css'

function Pending({ plan }: { plan: FlightPlan }) {
  const { upcoming, tomorrow } = plan
  const items = upcoming.slice(0, 5)
  const more = upcoming.length - items.length
  if (!items.length && tomorrow) items.push(tomorrow)
  if (!items.length) return null
  return (
    <section className="flight-pending">
      <header>
        <h2>{upcoming.length ? 'Up next' : 'Tomorrow'}</h2>
        {more > 0 && <span>+{more} more</span>}
      </header>
      <ol>
        {items.map((b, i) => (
          <li key={b.key}>
            <time>{clock(b.start)}</time>
            <svg aria-hidden="true" viewBox="0 0 32 32" fill={areaColor(b.area?.colorId)}>
              {i === 0 ? (
                <path
                  d="M16 0 32 16 16 32 0 16Z M16 5 5 16 16 27 27 16Z M16 10 22 16 16 22 10 16Z"
                  fillRule="evenodd"
                />
              ) : (
                <circle cx="16" cy="16" r="7" />
              )}
            </svg>
            <span>{b.title}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

function Instruments({ plan, recovery }: { plan: FlightPlan; recovery: number | null }) {
  const { plannedMin, elapsedMin, dayProgress } = plan
  if (!plannedMin && recovery === null) return null
  return (
    <footer>
      {plannedMin > 0 && (
        <div className="flight-budget">
          <span>
            Today <strong>{duration(elapsedMin)}</strong> / {duration(plannedMin)}
          </span>
          <svg
            aria-hidden="true"
            viewBox="0 0 400 10"
            preserveAspectRatio="none"
            strokeDasharray="7 3"
            strokeWidth="10"
          >
            <path d="M0 5H400" stroke="var(--scale)" opacity=".32" />
            <path d={`M0 5H${400 * dayProgress}`} stroke="var(--color-accent)" />
          </svg>
        </div>
      )}
      {recovery !== null && (
        <div className="flight-recovery" data-band={bandOf(recovery)}>
          <svg aria-hidden="true" viewBox="0 0 48 48" fill="none" strokeWidth="5">
            <circle cx="24" cy="24" r="20" stroke="var(--scale)" opacity=".32" />
            <circle
              cx="24"
              cy="24"
              r="20"
              pathLength="100"
              stroke="currentColor"
              strokeDasharray={`${recovery} 100`}
              transform="rotate(-90 24 24)"
            />
            <path d="M10 24H18L22 16L26 32L30 24H38" strokeWidth="2.5" stroke="currentColor" strokeLinejoin="round" />
          </svg>
          <span>
            WHOOP recovery <strong>{Math.round(recovery)}%</strong>
          </span>
        </div>
      )}
    </footer>
  )
}

export function FlightView({ data, t, dial = 'raised' }: { data: ViewData; t: Zoned; dial?: OrbitStyle }) {
  const plan = flightPlan(data, t)
  const sky = destination(t, plan)
  const canvas = useCourse(sky, plan.remainingSec, dial !== 'flat')
  return (
    <div className="flight" data-phase={plan.phase} data-sky={sky.id}>
      <canvas aria-hidden="true" ref={canvas} />
      <Orbit dial={dial} data={data} t={t} plan={plan} />
      <div className="flight-hud">
        <Pending plan={plan} />
        <Instruments plan={plan} recovery={data.recovery} />
      </div>
    </div>
  )
}
