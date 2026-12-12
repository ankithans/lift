import { BAND_COLOR, bandOf, hours, mean, type HealthData, type Zoned } from '../parts'
import { AreaChart, BarChart, Card, Delta, Fill, Label, Num, useFrame } from './kit'
import { Header, Shell, kcal, one, whole } from './layout'
import { NoWhoop, Synced, dayNum, upTo, type Pick } from './whoop'

export function TrendsView({ h, t }: { h: HealthData; t: Zoned }) {
  const f = useFrame()
  const { u, w, wide, ultra } = f
  if (h.status === 'disconnected' || !h.days.length) return <NoWhoop h={h} />
  const days = upTo(h, t.date)
  const labels = days.map((d) => dayNum(d.date))
  const cols = ultra ? 3 : wide ? 3 : 2
  const rows = Math.ceil(6 / cols)
  const gap = u * 2.2
  const tileW = (w - gap * (cols - 1)) / cols
  const charts: {
    label: string
    pick: Pick
    fmt: (n: number) => string
    unit: string
    kind: 'area' | 'bars'
    color: string
    tone?: (v: number) => string
    better: 'up' | 'down' | null
  }[] = [
    {
      label: 'Recovery',
      pick: (d) => d.recovery,
      fmt: whole,
      unit: '%',
      kind: 'bars',
      color: 'var(--scr-high)',
      tone: (v) => BAND_COLOR[bandOf(v)],
      better: 'up',
    },
    {
      label: 'HRV',
      pick: (d) => d.hrvMs,
      fmt: whole,
      unit: 'ms',
      kind: 'area',
      color: 'var(--scr-better)',
      better: 'up',
    },
    {
      label: 'Resting HR',
      pick: (d) => d.restingHr,
      fmt: whole,
      unit: 'bpm',
      kind: 'area',
      color: 'var(--scr-low)',
      better: 'down',
    },
    {
      label: 'Sleep',
      pick: (d) => d.sleepHours,
      fmt: (n) => hours(n),
      unit: '',
      kind: 'bars',
      color: 'var(--scr-sleep)',
      better: 'up',
    },
    {
      label: 'Day strain',
      pick: (d) => d.strain,
      fmt: one,
      unit: '',
      kind: 'bars',
      color: 'var(--scr-strain)',
      better: null,
    },
    {
      label: 'Calories',
      pick: (d) => kcal(d.kilojoule),
      fmt: (n) => Math.round(n).toLocaleString('en-GB'),
      unit: 'kcal',
      kind: 'area',
      color: 'var(--scr-worse)',
      better: null,
    },
  ]
  return (
    <Shell>
      <Header title="Last 30 days" right={<Synced h={h} t={t} />} />
      <div
        className="grid min-h-0 flex-1"
        style={{
          gridTemplateColumns: `repeat(${cols}, ${tileW}px)`,
          gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
          gap,
        }}
      >
        {charts.map((c) => {
          const vals = days.map(c.pick)
          const lastAt = vals.map((v) => v !== null).lastIndexOf(true)
          const last = lastAt < 0 ? null : vals[lastAt]
          const avg = mean(vals.slice(0, Math.max(lastAt, 0)))
          return (
            <Card key={c.label} className="flex min-h-0 flex-col">
              <div className="flex items-baseline justify-between" style={{ gap: u }}>
                <Label>{c.label}</Label>
                <Delta now={last} base={avg} better={c.better} fmt={c.fmt} />
              </div>
              <div style={{ marginTop: u * 0.8 }}>
                <Num
                  value={last === null ? '–' : c.fmt(last)}
                  unit={c.unit}
                  size={u * 5}
                  color={c.tone && last !== null ? c.tone(last) : undefined}
                />
              </div>
              <div className="flex min-h-0 flex-1 flex-col" style={{ marginTop: u * 1.4 }}>
                <Fill>
                  {(cw, ch) =>
                    c.kind === 'area' ? (
                      <AreaChart values={vals} labels={labels} w={cw} h={ch} color={c.color} avg={avg} />
                    ) : (
                      <BarChart
                        values={vals}
                        labels={labels}
                        w={cw}
                        h={ch}
                        color={c.tone ?? (() => c.color)}
                        avg={avg}
                      />
                    )
                  }
                </Fill>
              </div>
            </Card>
          )
        })}
      </div>
    </Shell>
  )
}
