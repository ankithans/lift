import {
  BAND_COLOR,
  BAND_WORD,
  bandOf,
  fmtDate,
  hm,
  hours,
  mean,
  span,
  strainWord,
  type HealthData,
  type HealthDay,
  type ViewData,
  type Zoned,
} from '../parts'
import { BarChart, Card, Delta, Fill, Label, Num, Ring, StackBar, ZONE_COLORS, tint, useFrame } from './kit'
import { Grid, Header, Shell, Tile, kcal, one, whole } from './layout'

export type Pick = (d: HealthDay) => number | null

export const upTo = (h: HealthData, date: string) => h.days.filter((d) => d.date <= date)
const latest = (h: HealthData, date: string, pick: Pick) =>
  [...upTo(h, date)].reverse().find((d) => pick(d) !== null) ?? null
const baseline = (h: HealthData, before: string, pick: Pick) => mean(h.days.filter((d) => d.date < before).map(pick))
const narrow = (date: string) => fmtDate(date, { weekday: 'narrow' })
export const dayNum = (date: string) => String(Number(date.slice(8)))
const STRAIN_TARGET: Record<'high' | 'mid' | 'low', [number, number]> = {
  high: [14, 18],
  mid: [10, 14],
  low: [0, 10],
}

export function Synced({ h, t }: { h: HealthData; t: Zoned }) {
  const ago = h.lastSyncedAt === null ? null : Math.max(0, Math.round((t.at - h.lastSyncedAt) / 60_000))
  if (h.status === 'reconnect') return <Label>Reconnect WHOOP in Settings</Label>
  if (h.status === 'error') return <Label>WHOOP sync paused</Label>
  return <Label>WHOOP{ago !== null ? ` · ${ago < 1 ? 'just now' : `${span(ago)} ago`}` : ''}</Label>
}

export function NoWhoop({ h }: { h: HealthData }) {
  const { u } = useFrame()
  const disconnected = h.status === 'disconnected' || h.status === 'disconnecting'
  const failed = h.status === 'error' || h.status === 'reconnect'
  return (
    <div className="flex h-full flex-col justify-center" style={{ gap: u * 2 }}>
      <div className="font-[700]" style={{ fontSize: u * 6, letterSpacing: '-0.03em' }}>
        {disconnected ? 'WHOOP isn’t connected' : failed ? 'WHOOP sync paused' : 'Waiting for WHOOP'}
      </div>
      <div className="text-muted" style={{ fontSize: u * 3 }}>
        {disconnected
          ? 'Connect WHOOP in Lift Settings to see your scores.'
          : failed
            ? 'Check the WHOOP connection in Lift Settings.'
            : 'Today’s scores appear here when they’re ready.'}
      </div>
    </div>
  )
}

function insight(h: HealthData, d: HealthDay) {
  if (d.recovery === null) return 'Today’s recovery isn’t scored yet.'
  const band = bandOf(d.recovery)
  const hrv = baseline(h, d.date, (x) => x.hrvMs)
  const rhr = baseline(h, d.date, (x) => x.restingHr)
  const parts: string[] = []
  if (d.hrvMs !== null && hrv !== null) {
    const r = (d.hrvMs - hrv) / hrv
    parts.push(
      Math.abs(r) < 0.05
        ? 'HRV is in your usual range'
        : `HRV is ${r > 0 ? 'up' : 'down'} ${Math.round(Math.abs(r) * 100)}% on your 30-day norm`,
    )
  }
  if (d.restingHr !== null && rhr !== null && Math.abs(d.restingHr - rhr) >= 3)
    parts.push(`resting heart rate is ${d.restingHr > rhr ? 'higher' : 'lower'} than usual`)
  const [lo, hi] = STRAIN_TARGET[band]
  const advice =
    band === 'high'
      ? `Your body is ready for load: aim for a day strain of ${lo}–${hi}.`
      : band === 'mid'
        ? `Train, but keep it controlled: a strain of ${lo}–${hi} fits today.`
        : 'Prioritise recovery today: keep strain under 10 and sleep early.'
  return `${parts.length ? `${parts.join(', and ')}. `.replace(/^./, (c) => c.toUpperCase()) : ''}${advice}`
}

export function HealthView({ h, data, t }: { h: HealthData; data: ViewData; t: Zoned }) {
  const f = useFrame()
  const { u, w, wide } = f
  if (h.status === 'disconnected' || !h.days.length) return <NoWhoop h={h} />
  const rec = latest(h, t.date, (x) => x.recovery)
  const sleep = latest(h, t.date, (x) => x.sleepPerformance)
  const today = h.days.find((d) => d.date === t.date) ?? null
  if (!rec && !sleep && today?.strain == null && today?.kilojoule == null) return <NoWhoop h={h} />
  const band = rec?.recovery != null ? bandOf(rec.recovery) : null
  const color = band ? BAND_COLOR[band] : 'var(--color-muted)'
  const scoredToday = rec?.date === t.date
  const gym = data.day.blocks.find((b) => b.kind === 'workout' && b.status !== 'skipped')
  const gap = u * 2.2
  const leftW = wide ? w * 0.56 : w
  const rightW = wide ? w - leftW - gap * 1.6 : w
  const ringSize = Math.min((leftW - gap * 2) / 3, f.h * (wide ? 0.34 : 0.19))
  const week = upTo(h, t.date).slice(-7)
  const weekRecovery = mean(week.map((d) => d.recovery))
  const rings = (
    <div className="flex justify-between" style={{ gap }}>
      {[
        {
          label: 'Sleep',
          v: sleep?.sleepPerformance ?? null,
          text: sleep?.sleepPerformance != null ? `${sleep.sleepPerformance}` : '–',
          unit: '%',
          c: 'var(--scr-sleep)',
          frac: (sleep?.sleepPerformance ?? 0) / 100,
        },
        {
          label: 'Recovery',
          v: rec?.recovery ?? null,
          text: rec?.recovery != null ? `${rec.recovery}` : '–',
          unit: '%',
          c: color,
          frac: (rec?.recovery ?? 0) / 100,
        },
        {
          label: 'Strain',
          v: today?.strain ?? null,
          text: today?.strain != null ? one(today.strain) : '–',
          unit: '',
          c: 'var(--scr-strain)',
          frac: (today?.strain ?? 0) / 21,
        },
      ].map((r) => (
        <Ring key={r.label} size={ringSize} value={r.frac} color={r.c} thickness={0.075}>
          <Num value={r.text} unit={r.unit} size={ringSize * 0.25} />
          <div style={{ marginTop: ringSize * 0.04 }}>
            <Label size={ringSize / (u * 26)}>{r.label}</Label>
          </div>
        </Ring>
      ))}
    </div>
  )
  const coach = rec && (
    <Card accent={scoredToday ? color : undefined}>
      <Label color={scoredToday ? color : undefined}>{scoredToday && band ? BAND_WORD[band] : 'Today'}</Label>
      <div style={{ fontSize: u * 3, lineHeight: 1.35, marginTop: u * 1.2 }}>
        {scoredToday
          ? insight(h, rec)
          : `Today's recovery isn't scored yet. The ${rec.recovery}% is from ${fmtDate(rec.date, { weekday: 'long' })}.`}
      </div>
      {gym && (
        <div className="text-muted" style={{ fontSize: u * 2.2, marginTop: u * 1.4 }}>
          {gym.title} at {hm(gym.start)}
        </div>
      )}
    </Card>
  )
  const hrvBase = baseline(h, rec?.date ?? t.date, (x) => x.hrvMs)
  const rhrBase = baseline(h, rec?.date ?? t.date, (x) => x.restingHr)
  const sleepBase = baseline(h, sleep?.date ?? t.date, (x) => x.sleepHours)
  const tiles = (
    <Grid cols={2} gap={gap} w={rightW}>
      {(tw) => (
        <>
          <Tile
            w={tw}
            label="HRV"
            value={rec?.hrvMs != null ? whole(rec.hrvMs) : '–'}
            unit="ms"
            delta={<Delta now={rec?.hrvMs ?? null} base={hrvBase} better="up" fmt={whole} />}
          />
          <Tile
            w={tw}
            label="Resting HR"
            value={rec?.restingHr != null ? whole(rec.restingHr) : '–'}
            unit="bpm"
            delta={<Delta now={rec?.restingHr ?? null} base={rhrBase} better="down" fmt={whole} />}
          />
          <Tile
            w={tw}
            label="Asleep"
            value={sleep?.sleepHours != null ? hours(sleep.sleepHours) : '–'}
            delta={<Delta now={sleep?.sleepHours ?? null} base={sleepBase} better="up" fmt={(x) => hours(x)} />}
            sub={sleep?.bedtime && sleep.wakeTime ? `${sleep.bedtime} → ${sleep.wakeTime}` : undefined}
          />
          <Tile
            w={tw}
            label="Calories"
            value={kcal(today?.kilojoule ?? null)?.toLocaleString('en-GB') ?? '–'}
            unit="kcal"
            sub={
              today?.activities.length
                ? `${today.activities.length} activit${today.activities.length === 1 ? 'y' : 'ies'}`
                : 'No activities yet'
            }
          />
        </>
      )}
    </Grid>
  )
  const weekCard = (
    <Card className="flex min-h-0 flex-1 flex-col" style={{ minHeight: u * 20 }}>
      <div className="flex items-baseline justify-between">
        <Label>Recovery · 7 days</Label>
        <span className="num text-muted" style={{ fontSize: u * 1.9 }}>
          {weekRecovery === null ? 'avg –' : `avg ${whole(weekRecovery)}%`}
        </span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col" style={{ marginTop: u * 1.6 }}>
        <Fill>
          {(cw, ch) => (
            <BarChart
              values={week.map((d) => d.recovery)}
              labels={week.map((d) => narrow(d.date))}
              w={cw}
              h={ch}
              color={(v) => BAND_COLOR[bandOf(v)]}
              tops={whole}
            />
          )}
        </Fill>
      </div>
    </Card>
  )
  return (
    <Shell glow={color}>
      <Header
        title={fmtDate(t.date, { weekday: 'long', day: 'numeric', month: 'long' })}
        right={<Synced h={h} t={t} />}
      />
      {wide ? (
        <div className="flex min-h-0 flex-1" style={{ gap: gap * 1.6 }}>
          <div className="flex flex-col justify-center" style={{ width: leftW, gap: gap * 1.4 }}>
            {rings}
            {coach}
          </div>
          <div className="flex min-h-0 flex-col" style={{ width: rightW, gap }}>
            {tiles}
            {weekCard}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col" style={{ gap: gap * 1.2 }}>
          <div style={{ marginTop: u, marginBottom: u }}>{rings}</div>
          {coach}
          {tiles}
          {weekCard}
        </div>
      )}
    </Shell>
  )
}

export function RecoveryView({ h, t }: { h: HealthData; t: Zoned }) {
  const f = useFrame()
  const { u, w, wide } = f
  if (h.status === 'disconnected' || !h.days.length) return <NoWhoop h={h} />
  const d = latest(h, t.date, (x) => x.recovery)
  if (!d || d.recovery === null) return <NoWhoop h={h} />
  const band = bandOf(d.recovery)
  const color = BAND_COLOR[band]
  const gap = u * 2.2
  const leftW = wide ? w * 0.42 : w
  const rightW = wide ? w - leftW - gap * 1.6 : w
  const size = wide ? Math.min(leftW, f.h * 0.62) : Math.min(w * 0.7, f.h * 0.34)
  const days = upTo(h, t.date).slice(-14)
  const avg = baseline(h, d.date, (x) => x.recovery)
  const spark = (pick: Pick) => ({
    values: days.map(pick),
    labels: days.map((x) => x.date),
    avg: baseline(h, d.date, pick),
  })
  const vitals: {
    label: string
    pick: Pick
    unit: string
    better: 'up' | 'down' | null
    fmt: (n: number) => string
  }[] = [
    { label: 'HRV', pick: (x) => x.hrvMs, unit: 'ms', better: 'up', fmt: whole },
    { label: 'Resting HR', pick: (x) => x.restingHr, unit: 'bpm', better: 'down', fmt: whole },
    { label: 'Respiratory', pick: (x) => x.respiratoryRate, unit: 'rpm', better: null, fmt: one },
    { label: 'Blood oxygen', pick: (x) => x.spo2, unit: '%', better: 'up', fmt: one },
    { label: 'Skin temp', pick: (x) => x.skinTempC, unit: '°C', better: null, fmt: one },
    { label: 'Sleep', pick: (x) => x.sleepPerformance, unit: '%', better: 'up', fmt: whole },
  ]
  const hero = (
    <div className="flex flex-col items-center">
      <Ring size={size} value={d.recovery / 100} color={color} thickness={0.06}>
        <Num value={String(d.recovery)} unit="%" size={size * 0.27} />
        <div style={{ marginTop: size * 0.03 }}>
          <Label size={size / (u * 30)}>
            {d.date === t.date ? 'Recovery' : fmtDate(d.date, { day: 'numeric', month: 'short' })}
          </Label>
        </div>
      </Ring>
      <div className="font-[700]" style={{ fontSize: u * 4, color, marginTop: u * 2, letterSpacing: '-0.02em' }}>
        {BAND_WORD[band]}
      </div>
      <div className="text-muted" style={{ fontSize: u * 2.2, marginTop: u * 0.6 }}>
        {d.date !== t.date ? 'Latest score · today pending' : avg !== null ? `30-day average ${whole(avg)}%` : ''}
      </div>
    </div>
  )
  const tiles = (
    <Grid cols={rightW >= u * 175 ? 6 : 3} gap={gap} w={rightW}>
      {(tw) =>
        vitals.map((v) => {
          const now = v.pick(d)
          const base = baseline(h, d.date, v.pick)
          return (
            <Tile
              key={v.label}
              w={tw}
              label={v.label}
              value={now === null ? '–' : v.fmt(now)}
              unit={v.unit}
              delta={<Delta now={now} base={base} better={v.better} fmt={v.fmt} />}
              spark={spark(v.pick)}
              color={color}
            />
          )
        })
      }
    </Grid>
  )
  const bars = (
    <Card className="flex min-h-0 flex-1 flex-col" style={{ minHeight: u * 20 }}>
      <Label>Recovery · 14 days</Label>
      <div className="flex min-h-0 flex-1 flex-col" style={{ marginTop: u * 1.6 }}>
        <Fill>
          {(cw, ch) => (
            <BarChart
              values={days.map((x) => x.recovery)}
              labels={days.map((x) => narrow(x.date))}
              w={cw}
              h={ch}
              color={(v) => BAND_COLOR[bandOf(v)]}
              avg={avg}
              tops={whole}
            />
          )}
        </Fill>
      </div>
    </Card>
  )
  return (
    <Shell glow={color}>
      <Header title="Recovery" right={<Synced h={h} t={t} />} />
      {wide ? (
        <div className="flex min-h-0 flex-1" style={{ gap: gap * 1.6 }}>
          <div className="flex flex-col items-center justify-center" style={{ width: leftW }}>
            {hero}
          </div>
          <div className="flex min-h-0 flex-col" style={{ width: rightW, gap }}>
            {tiles}
            {bars}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col" style={{ gap: gap * 1.3 }}>
          {hero}
          {tiles}
          {bars}
        </div>
      )}
    </Shell>
  )
}

const STAGES = [
  { key: 'awake', label: 'Awake', color: 'var(--scr-z1)' },
  { key: 'light', label: 'Light', color: 'color-mix(in srgb, var(--scr-sleep) 70%, white)' },
  { key: 'deep', label: 'Deep (SWS)', color: 'var(--scr-strain)' },
  { key: 'rem', label: 'REM', color: 'var(--scr-rem)' },
] as const

export function SleepView({ h, t }: { h: HealthData; t: Zoned }) {
  const f = useFrame()
  const { u, w, wide } = f
  if (h.status === 'disconnected' || !h.days.length) return <NoWhoop h={h} />
  const d = latest(h, t.date, (x) => x.sleepHours)
  if (!d || d.sleepHours === null) return <NoWhoop h={h} />
  const color = 'var(--scr-sleep)'
  const gap = u * 2.2
  const leftW = wide ? w * 0.42 : w
  const rightW = wide ? w - leftW - gap * 1.6 : w
  const size = wide ? Math.min(leftW * 0.8, f.h * 0.5) : Math.min(w * 0.5, f.h * 0.26)
  const stages = d.sleepStagesHours
  const total = stages ? STAGES.reduce((n, s) => n + (stages[s.key] ?? 0), 0) : 0
  const week = upTo(h, t.date).slice(-7)
  const avg = mean(week.map((x) => x.sleepHours))
  const base = baseline(h, d.date, (x) => x.sleepHours)
  const hero = (
    <div className={`flex items-center ${wide ? 'flex-col' : 'flex-row'}`} style={{ gap: u * 3.4 }}>
      <Ring size={size} value={(d.sleepPerformance ?? 0) / 100} color={color} thickness={0.07}>
        <Num value={String(d.sleepPerformance ?? '–')} unit="%" size={size * 0.26} />
        <div style={{ marginTop: size * 0.03 }}>
          <Label size={size / (u * 32)}>Performance</Label>
        </div>
      </Ring>
      <div className={wide ? 'text-center' : ''}>
        <Num value={hours(d.sleepHours)} size={u * 9} />
        <div className="text-muted" style={{ fontSize: u * 2.4, marginTop: u * 0.8 }}>
          asleep{d.date !== t.date ? `, ${fmtDate(d.date, { weekday: 'long' })}` : ' last night'}
        </div>
        {d.bedtime && d.wakeTime && (
          <div className="num font-[600]" style={{ fontSize: u * 3.4, marginTop: u * 1.6 }}>
            {d.bedtime}
            <span className="text-muted" style={{ margin: `0 ${u}px` }}>
              →
            </span>
            {d.wakeTime}
          </div>
        )}
        <div style={{ marginTop: u * 1 }}>
          <Delta now={d.sleepHours} base={base} better="up" fmt={(x) => hours(x)} />
        </div>
      </div>
    </div>
  )
  const stageCard = stages && (
    <Card>
      <Label>Stages</Label>
      <div style={{ marginTop: u * 2 }}>
        <StackBar
          parts={STAGES.map((s) => ({ value: stages[s.key] ?? 0, color: s.color }))}
          w={rightW - u * 5.2}
          h={u * 3.4}
        />
      </div>
      <div
        className="grid"
        style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: `${u * 1.6}px ${u * 3}px`, marginTop: u * 2.4 }}
      >
        {STAGES.map((s) => {
          const v = stages[s.key] ?? 0
          return (
            <div key={s.key} className="flex items-center" style={{ gap: u * 1.2 }}>
              <span
                className="shrink-0 rounded-full"
                style={{ width: u * 1.4, height: u * 1.4, background: s.color }}
              />
              <span className="min-w-0 flex-1 truncate text-muted" style={{ fontSize: u * 2.2 }}>
                {s.label}
              </span>
              <span className="num font-[650]" style={{ fontSize: u * 2.6 }}>
                {hours(v)}
              </span>
              <span className="num text-subtle" style={{ fontSize: u * 1.9, width: u * 5, textAlign: 'right' }}>
                {total ? Math.round((v / total) * 100) : 0}%
              </span>
            </div>
          )
        })}
      </div>
    </Card>
  )
  const weekCard = (
    <Card className="flex min-h-0 flex-1 flex-col" style={{ minHeight: u * 20 }}>
      <div className="flex items-baseline justify-between">
        <Label>Last 7 nights</Label>
        {avg !== null && (
          <span className="num text-muted" style={{ fontSize: u * 1.9 }}>
            avg {hours(avg)}
          </span>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col" style={{ marginTop: u * 1.6 }}>
        <Fill>
          {(cw, ch) => (
            <BarChart
              values={week.map((x) => x.sleepHours)}
              labels={week.map((x) => narrow(x.date))}
              w={cw}
              h={ch}
              color={() => color}
              avg={avg}
              tops={(v) => one(v)}
            />
          )}
        </Fill>
      </div>
      {d.respiratoryRate !== null && (
        <div className="text-muted" style={{ fontSize: u * 1.9, marginTop: u * 1.2 }}>
          {one(d.respiratoryRate)} breaths a minute while asleep
        </div>
      )}
    </Card>
  )
  return (
    <Shell glow={color}>
      <Header title="Sleep" right={<Synced h={h} t={t} />} />
      {wide ? (
        <div className="flex min-h-0 flex-1" style={{ gap: gap * 1.6 }}>
          <div className="flex flex-col items-center justify-center" style={{ width: leftW }}>
            {hero}
          </div>
          <div className="flex min-h-0 flex-col" style={{ width: rightW, gap }}>
            {stageCard}
            {weekCard}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col" style={{ gap: gap * 1.3 }}>
          {hero}
          {stageCard}
          {weekCard}
        </div>
      )}
    </Shell>
  )
}

export function StrainView({ h, t }: { h: HealthData; t: Zoned }) {
  const f = useFrame()
  const { u, w, wide } = f
  if (h.status === 'disconnected' || !h.days.length) return <NoWhoop h={h} />
  const d = h.days.find((x) => x.date === t.date) ?? latest(h, t.date, (x) => x.strain)
  const strain = d?.strain ?? null
  const rec = latest(h, t.date, (x) => x.recovery)
  const band = rec?.date === t.date && rec.recovery != null ? bandOf(rec.recovery) : null
  const target = band ? STRAIN_TARGET[band] : null
  const color = 'var(--scr-strain)'
  const gap = u * 2.2
  const leftW = wide ? w * 0.42 : w
  const rightW = wide ? w - leftW - gap * 1.6 : w
  const size = wide ? Math.min(leftW, f.h * 0.6) : Math.min(w * 0.66, f.h * 0.32)
  const week = upTo(h, t.date).slice(-7)
  const acts = d?.activities ?? []
  const maxHr = Math.max(0, ...acts.map((a) => a.maxHr ?? 0))
  const hero = (
    <div className="flex flex-col items-center">
      <Ring
        size={size}
        value={(strain ?? 0) / 21}
        color={color}
        thickness={0.06}
        target={target ? [target[0] / 21, target[1] / 21] : undefined}
      >
        <Num value={strain === null ? '–' : one(strain)} size={size * 0.27} />
        <div style={{ marginTop: size * 0.03 }}>
          <Label size={size / (u * 30)}>Day strain</Label>
        </div>
      </Ring>
      <div className="font-[700]" style={{ fontSize: u * 4, color, marginTop: u * 2, letterSpacing: '-0.02em' }}>
        {strain === null ? 'Not scored yet' : strainWord(strain)}
      </div>
      {d && d.date !== t.date && (
        <div className="text-muted" style={{ fontSize: u * 2.2, marginTop: u * 0.6 }}>
          From {fmtDate(d.date, { weekday: 'long' })}
        </div>
      )}
      {target && band && (
        <div className="text-center text-muted" style={{ fontSize: u * 2.2, marginTop: u * 0.6 }}>
          Target {target[0]}–{target[1]} for a {band === 'high' ? 'green' : band === 'mid' ? 'yellow' : 'red'} recovery
        </div>
      )}
    </div>
  )
  const tiles = (
    <Grid cols={3} gap={gap} w={rightW}>
      {(tw) => (
        <>
          <Tile
            w={tw}
            label="Calories"
            value={kcal(d?.kilojoule ?? null)?.toLocaleString('en-GB') ?? '–'}
            unit="kcal"
          />
          <Tile
            w={tw}
            label="Activities"
            value={String(acts.length)}
            sub={acts.length ? span(acts.reduce((n, a) => n + (a.minutes ?? 0), 0)) : 'none yet'}
          />
          <Tile w={tw} label="Max HR" value={maxHr ? String(maxHr) : '–'} unit={maxHr ? 'bpm' : undefined} />
        </>
      )}
    </Grid>
  )
  const activities = (
    <Card>
      <Label>Activities</Label>
      {acts.length ? (
        <div className="flex flex-col" style={{ gap: u * 2.2, marginTop: u * 2 }}>
          {acts.slice(0, 4).map((a, i) => {
            const zones = (a.zonesMin ?? []).slice(1)
            return (
              <div key={i}>
                <div className="flex items-center" style={{ gap: u * 1.6 }}>
                  <span
                    className="num grid shrink-0 place-items-center rounded-full font-[700]"
                    style={{
                      width: u * 6.2,
                      height: u * 6.2,
                      fontSize: u * 2.3,
                      color,
                      background: tint(color, 14),
                      boxShadow: `inset 0 0 0 ${u * 0.25}px ${tint(color, 45)}`,
                    }}
                  >
                    {a.strain !== null ? one(a.strain) : '–'}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-[650] capitalize" style={{ fontSize: u * 2.8 }}>
                      {a.sport.replace(/-/g, ' ')}
                    </div>
                    <div className="num text-muted" style={{ fontSize: u * 1.9 }}>
                      {a.start.slice(11)}
                      {a.minutes !== null ? ` · ${span(a.minutes)}` : ''}
                      {a.avgHr !== null ? ` · avg ${a.avgHr} bpm` : ''}
                    </div>
                  </div>
                </div>
                {zones.some((z) => z > 0) && (
                  <div style={{ marginTop: u * 1.2, marginLeft: u * 7.8 }}>
                    <StackBar
                      parts={zones.map((z, j) => ({ value: z, color: ZONE_COLORS[j] }))}
                      w={rightW - u * 5.2 - u * 7.8}
                      h={u * 1.4}
                    />
                  </div>
                )}
              </div>
            )
          })}
          <div className="flex flex-wrap" style={{ gap: `${u * 0.6}px ${u * 2}px` }}>
            {ZONE_COLORS.map((c, j) => (
              <span
                key={j}
                className="inline-flex items-center text-subtle"
                style={{ gap: u * 0.6, fontSize: u * 1.7 }}
              >
                <span className="rounded-full" style={{ width: u * 1.1, height: u * 1.1, background: c }} />
                Zone {j + 1}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <div className="text-muted" style={{ fontSize: u * 2.6, marginTop: u * 1.4 }}>
          Nothing logged by WHOOP yet today.
        </div>
      )}
    </Card>
  )
  const weekCard = (
    <Card className="flex min-h-0 flex-1 flex-col" style={{ minHeight: u * 20 }}>
      <Label>Strain · 7 days</Label>
      <div className="flex min-h-0 flex-1 flex-col" style={{ marginTop: u * 1.6 }}>
        <Fill>
          {(cw, ch) => (
            <BarChart
              values={week.map((x) => x.strain)}
              labels={week.map((x) => narrow(x.date))}
              w={cw}
              h={ch}
              color={() => color}
              avg={mean(week.map((x) => x.strain))}
              tops={one}
            />
          )}
        </Fill>
      </div>
    </Card>
  )
  return (
    <Shell glow={color}>
      <Header title="Strain" right={<Synced h={h} t={t} />} />
      {wide ? (
        <div className="flex min-h-0 flex-1" style={{ gap: gap * 1.6 }}>
          <div className="flex flex-col items-center justify-center" style={{ width: leftW }}>
            {hero}
          </div>
          <div className="flex min-h-0 flex-col" style={{ width: rightW, gap }}>
            {tiles}
            {activities}
            {weekCard}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col" style={{ gap: gap * 1.2 }}>
          {hero}
          {tiles}
          {activities}
          {weekCard}
        </div>
      )}
    </Shell>
  )
}
