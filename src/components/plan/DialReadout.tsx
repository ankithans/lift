import { useId, type ReactNode } from 'react'
import { wholeSeconds } from '#/lib/time'
import { hhmm } from './colors'
import './dial.css'

type Timer = {
  text: string
  progress: number
  next: boolean
  urgent?: boolean
}

export function DialReadout({
  nowMin,
  title,
  color,
  date,
  timer,
  after,
}: {
  nowMin: number
  title: string
  color?: string
  date?: ReactNode
  timer?: Timer
  after?: string | null
}) {
  const arc = useId()
  const time = hhmm(Math.floor(nowMin))
  const seconds = String(wholeSeconds(nowMin) % 60).padStart(2, '0')
  // A long title would wrap around the sides of the dial. Keep it horizontal instead.
  const curved = title.length <= 16
  return (
    <div className="dial-readout num" data-timed={!!timer}>
      {date && <div className="dial-date">{date}</div>}
      <time className="dial-time" dateTime={time + ':' + seconds}>
        {Number(time.slice(0, 2))}:{time.slice(-2)}
        <small>:{seconds}</small>
      </time>
      <div className="dial-title" style={{ color: color && `color-mix(in srgb, ${color} 72%, var(--color-ink))` }}>
        {curved ? (
          <>
            <span className="sr-only">{title}</span>
            <svg aria-hidden="true" viewBox="0 0 1000 1000">
              <defs>
                <path id={arc} d="M240 500 A260 260 0 0 1 760 500" />
              </defs>
              <text fill="currentColor" textAnchor="middle" fontSize={title.length > 13 ? 39 : 45}>
                <textPath href={`#${arc}`} startOffset="50%">
                  {title}
                </textPath>
              </text>
            </svg>
          </>
        ) : (
          <span className="dial-long">{title}</span>
        )}
      </div>
      {timer ? (
        <div className="dial-timer" data-urgent={timer.urgent}>
          <svg aria-hidden="true" viewBox="0 0 100 100" fill="none" strokeWidth="5">
            <circle cx="50" cy="50" r="47" stroke="currentColor" opacity=".17" />
            <circle
              cx="50"
              cy="50"
              r="47"
              stroke={color ?? 'var(--color-accent)'}
              pathLength="100"
              strokeDasharray={`${(1 - timer.progress) * 100} 100`}
              strokeLinecap="round"
              transform="rotate(-90 50 50)"
            />
          </svg>
          {timer.next && <span>Next in</span>}
          <strong data-long={timer.text.length > 5}>{timer.text}</strong>
          {!timer.next && <span>left</span>}
        </div>
      ) : after ? (
        <div className="dial-after">{after}</div>
      ) : null}
    </div>
  )
}
