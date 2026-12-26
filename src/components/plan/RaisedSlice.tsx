import { useId } from 'react'
import { sector } from './sector'

type Props = { block: { start: number; end: number }; nowMin: number; color: string; size: number }

export function RaisedSlice({ block, nowMin, color, size }: Props) {
  const id = useId()
  const { start, end } = block
  const body = sector(start, end, 353, 432)
  const cap = sector(start, end, 375, 441)
  const edge = Math.min(1.6, (end - start) * 0.28)
  return (
    <g transform={`scale(${size / 1000})`} color={color} className="dial-slice">
      <defs>
        <radialGradient id={id + '-side'} gradientUnits="userSpaceOnUse" cx="500" cy="500" r="375">
          <stop offset="0.94" stopColor="currentColor" stopOpacity=".27" />
          <stop offset=".978" stopColor="currentColor" stopOpacity=".49" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".76" />
        </radialGradient>
        <radialGradient id={id + '-light'} gradientUnits="userSpaceOnUse" cx="500" cy="500" r="441">
          <stop offset=".85" stopColor="white" stopOpacity=".43" />
          <stop offset=".86" stopColor="white" stopOpacity=".12" />
          <stop offset=".92" stopColor="white" stopOpacity="0" />
          <stop offset=".982" stopColor="white" stopOpacity=".16" />
          <stop offset="1" stopColor="white" stopOpacity=".48" />
        </radialGradient>
      </defs>
      <g className="dial-lift">
        <path
          d={body}
          fill="var(--slice-shadow)"
          stroke="var(--slice-shadow)"
          strokeWidth={edge * 2}
          strokeLinejoin="round"
        />
        <path d={body} fill={`url(#${id}-side)`} />
        <path d={cap} fill="var(--slice-shadow)" />
        <path d={cap} fill="currentColor" opacity=".7" />
        <path d={sector(start, end, 375, 441, nowMin)} fill="currentColor" />
        <path
          d={cap}
          fill={`url(#${id}-light)`}
          stroke="white"
          strokeOpacity=".5"
          strokeWidth={edge}
          strokeLinejoin="round"
        />
      </g>
    </g>
  )
}
