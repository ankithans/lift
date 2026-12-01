import type { ReactNode } from 'react'
import { AreaChart, Backdrop, Card, Label, Num, useFrame } from './kit'

export const kcal = (kj: number | null) => (kj === null ? null : Math.round(kj / 4.184))
export const one = (n: number) => n.toFixed(1)
export const whole = (n: number) => String(Math.round(n))

export function Shell({ children, glow }: { children: ReactNode; glow?: string }) {
  return (
    <div className="relative h-full">
      {glow && <Backdrop color={glow} />}
      <div className="relative flex h-full flex-col">{children}</div>
    </div>
  )
}

export function Header({ title, right }: { title: string; right?: ReactNode }) {
  const { u } = useFrame()
  return (
    <div className="flex items-end justify-between" style={{ gap: u * 2, marginBottom: u * 3 }}>
      <div
        className="min-w-0 truncate font-[700]"
        style={{ fontSize: u * 4.6, letterSpacing: '-0.03em', lineHeight: 1.05 }}
      >
        {title}
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  )
}

export function Tile({
  label,
  value,
  unit,
  delta,
  sub,
  spark,
  w,
  color = 'var(--color-ink)',
}: {
  label: string
  value: string
  unit?: string
  delta?: ReactNode
  sub?: string
  spark?: { values: (number | null)[]; labels: string[]; avg: number | null }
  w: number
  color?: string
}) {
  const { u } = useFrame()
  const inner = w - u * 5.2
  const valueEms = value.length * 0.62 + (unit ? 0.24 + unit.length * 0.3 : 0)
  return (
    <Card style={{ width: w }}>
      <Label>{label}</Label>
      <div style={{ marginTop: u * 1.4 }}>
        <Num value={value} unit={unit} size={Math.min(u * 5.6, inner / valueEms)} />
      </div>
      <div style={{ marginTop: u * 0.9, minHeight: u * 2.4 }}>{delta}</div>
      {sub && (
        <div className="truncate text-muted" style={{ fontSize: u * 1.9, marginTop: u * 0.4 }}>
          {sub}
        </div>
      )}
      {spark && (
        <div style={{ marginTop: u * 1.6 }}>
          <AreaChart
            values={spark.values}
            labels={spark.labels.map(() => '')}
            w={inner}
            h={u * 7}
            color={color}
            avg={spark.avg}
          />
        </div>
      )}
    </Card>
  )
}

export function Grid({
  cols,
  gap,
  w,
  children,
}: {
  cols: number
  gap: number
  w: number
  children: (tileW: number) => ReactNode
}) {
  const tileW = (w - gap * (cols - 1)) / cols
  return (
    <div className="grid" style={{ gridTemplateColumns: `repeat(${cols}, ${tileW}px)`, gap }}>
      {children(tileW)}
    </div>
  )
}
