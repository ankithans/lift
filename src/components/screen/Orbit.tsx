import { useDial } from '#/lib/hooks/dial'
import { useId } from 'react'
import { DayDial } from '#/components/plan/DayDial'
import { bearing, sector } from '#/components/plan/sector'
import { DialReadout } from '#/components/plan/DialReadout'
import { areaColor } from '#/components/plan/colors'
import type { FlightPlan } from './flightPlan'
import { fmtDate, type ViewData, type Zoned } from './parts'
import face from './orrery/face.webp'
import lens from './orrery/lens.webp'
import markers from './orrery/markers.webp'

export type OrbitStyle = 'raised' | 'titanium' | 'flat'
type Props = { plan: FlightPlan; data: ViewData; t: Zoned }

export function Orbit({ plan, data, t, dial }: Props & { dial: OrbitStyle }) {
  const { current, phase, countdown, remainingSec, progress } = plan
  const focus = current ?? plan.next
  const title =
    current?.title ?? (phase === 'finished' ? 'Day done' : data.day.mode === 'off' ? 'Day off' : 'Free time')
  const canvas = useDial(dial, { plan, t, title, busy: data.day.busy.map(({ start, end }) => ({ start, end })) })
  return (
    <div className="flight-orbit" data-dial={dial}>
      {dial !== 'flat' && <canvas ref={canvas} key={dial} className="orbit-model" aria-hidden="true" />}
      {dial === 'titanium' ? (
        <Titanium data={data} plan={plan} t={t} />
      ) : (
        <DayDial
          size={1000}
          raisedKey={dial === 'raised' ? current?.key : undefined}
          nowMin={t.minutes}
          blocks={plan.blocks.map((b) => ({ ...b, color: areaColor(b.area?.colorId) }))}
          busy={data.day.busy.map(({ start, end }) => ({ start, end, title: 'Busy' }))}
        />
      )}
      <DialReadout
        nowMin={t.minutes}
        date={<time dateTime={t.date}>{fmtDate(t.date, { weekday: 'short', day: 'numeric', month: 'short' })}</time>}
        title={title}
        color={focus ? areaColor(focus.area?.colorId) : undefined}
        timer={
          countdown
            ? { text: countdown, progress, next: !current, urgent: remainingSec !== null && remainingSec <= 60 }
            : undefined
        }
      />
    </div>
  )
}

function Titanium({ plan, data, t }: Props) {
  const { current, countdown } = plan
  const clip = useId()
  const blocks = plan.blocks.map((block) => ({
    block,
    path: sector(block.start, block.end, 350, 405),
  }))
  return (
    <>
      <img src={face} alt="" />
      <svg viewBox="0 0 1000 1000" role="img" aria-label="Your day as a 24-hour clock">
        <defs>
          <clipPath id={clip}>
            {blocks.map(({ block, path }) => (
              <path key={block.key} d={path} />
            ))}
          </clipPath>
        </defs>
        {data.day.busy.map(({ start, end }, i) => (
          <path key={i} d={sector(start, end, 326, 335)} fill="var(--scale)" opacity=".72" />
        ))}
        <g className="orbit-enamel">
          {blocks.map(({ block, path }) => {
            const past = block.status === 'done' || block.end <= t.minutes
            return (
              <path
                key={block.key}
                d={path}
                fill={areaColor(block.area?.colorId)}
                opacity={past ? 0.41 : current === block ? 1 : 0.84}
                stroke="white"
                strokeOpacity={current === block ? 0.85 : 0.39}
                strokeWidth={current === block ? 2.5 : 1.5}
              />
            )
          })}
          <image href={lens} width="1000" height="1000" clipPath={`url(#${clip})`} />
        </g>
        <g transform={`rotate(${bearing(t.minutes)} 500 500)`}>
          <svg
            x="425"
            y="50"
            width="150"
            height="150"
            viewBox={`${t.h % 6} ${Math.floor(t.h / 6)} 1 1`}
            overflow="hidden"
          >
            <image href={markers} width="6" height="4" />
          </svg>
        </g>
        {!countdown && (
          <path fill="var(--orbit-gold)" d="M500 627 508 673 555 682 508 691 500 737 492 691 445 682 492 673Z" />
        )}
      </svg>
    </>
  )
}
