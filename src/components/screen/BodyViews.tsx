import type { ReactNode } from 'react'
import {
  Attribution,
  BAND_COLOR,
  BAND_WORD,
  Big,
  Delta,
  Ring,
  Spark,
  bandOf,
  fmtDate,
  hm,
  hours,
  mean,
  span,
  strainWord,
  type Box,
  type HealthData,
  type HealthDay,
  type TrainingData,
  type ViewData,
  type Zoned,
} from './parts'

const today = (h: HealthData, date: string) => h.days.find((d) => d.date === date) ?? null
const prior = (h: HealthData, date: string) => h.days.filter((d) => d.date < date)
const latest = (h: HealthData, date: string, pick: (d: HealthDay) => number | null) =>
  [...h.days].reverse().find((d) => d.date <= date && pick(d) !== null) ?? null

function NoWhoop({ h }: { h: HealthData }) {
  return (
    <div className="flex h-full flex-col justify-center">
      <div className="text-scr-title font-[600]">
        {h.status === 'disconnected' ? 'WHOOP isn’t connected' : 'Waiting for WHOOP'}
      </div>
      <div className="mt-6 text-scr-body text-scr-ink-2">
        {h.status === 'disconnected'
          ? 'Connect it in Lift, under Settings, to see recovery, sleep and strain here.'
          : (h.error ?? 'Today’s scores appear once WHOOP has them.')}
      </div>
    </div>
  )
}

function Rows({ children }: { children: ReactNode }) {
  return <div className="flex flex-col divide-y-2 divide-scr-rule">{children}</div>
}

function Row({ label, value, unit, delta }: { label: string; value: string; unit?: string; delta?: ReactNode }) {
  return (
    <div className="flex items-baseline gap-6 py-6">
      <span className="min-w-0 flex-1 text-scr-label text-scr-ink-2">{label}</span>
      <span className="num text-scr-body font-[600]">{value}</span>
      <span className="num w-[110px] text-scr-label text-scr-ink-2">{unit}</span>
      <span className="w-10 text-right text-scr-label">{delta}</span>
    </div>
  )
}

const fixed = (n: number | null, digits = 0) => (n === null ? '–' : n.toFixed(digits))

export function HealthView({ h, data, t, box }: { h: HealthData; data: ViewData; t: Zoned; box: Box }) {
  if (h.status === 'disconnected') return <NoWhoop h={h} />
  const d = latest(h, t.date, (x) => x.recovery)
  const rec = d?.recovery ?? null
  const sleep = latest(h, t.date, (x) => x.sleepPerformance)
  const day = today(h, t.date)
  const p = prior(h, d?.date ?? t.date)
  const hrv = mean(p.map((x) => x.hrvMs))
  const rhr = mean(p.map((x) => x.restingHr))
  const gym = data.day.blocks.find((b) => b.kind === 'workout' && b.status !== 'skipped')
  const ring = box.land ? 300 : 280
  const sentence = (() => {
    if (rec === null || !d) return 'Today’s recovery isn’t scored yet.'
    const parts = [`${BAND_WORD[bandOf(rec)]}.`]
    if (d.hrvMs !== null && hrv !== null)
      parts.push(
        `HRV ${d.hrvMs.toFixed(0)} ms is ${Math.abs(d.hrvMs - hrv) / hrv < 0.05 ? 'about usual' : d.hrvMs > hrv ? `above your usual ${hrv.toFixed(0)}` : `below your usual ${hrv.toFixed(0)}`}.`,
      )
    if (d.restingHr !== null && rhr !== null && Math.abs(d.restingHr - rhr) / rhr >= 0.05)
      parts.push(`Resting heart rate ${d.restingHr} is ${d.restingHr > rhr ? 'higher' : 'lower'} than usual.`)
    return parts.join(' ')
  })()
  return (
    <div className="flex h-full flex-col">
      <h1 className="text-scr-title font-[600] tracking-[-0.03em]">
        {fmtDate(t.date, { weekday: 'long', day: 'numeric', month: 'long' })}
      </h1>
      <div className="mt-20 flex justify-between">
        {[
          {
            label: 'Sleep',
            value: sleep?.sleepPerformance ?? null,
            text: sleep?.sleepPerformance != null ? `${sleep.sleepPerformance}%` : '–',
            color: 'var(--scr-sleep)',
            f: (sleep?.sleepPerformance ?? 0) / 100,
          },
          {
            label: 'Recovery',
            value: rec,
            text: rec !== null ? `${rec}%` : '–',
            color: rec !== null ? BAND_COLOR[bandOf(rec)] : 'var(--scr-rule)',
            f: (rec ?? 0) / 100,
          },
          {
            label: 'Strain',
            value: day?.strain ?? null,
            text: day?.strain != null ? day.strain.toFixed(1) : '–',
            color: 'var(--scr-strain)',
            f: (day?.strain ?? 0) / 21,
          },
        ].map((r) => (
          <div key={r.label} className="flex flex-col items-center gap-6">
            <Ring size={ring} stroke={22} value={r.f} color={r.color}>
              <span className="num text-scr-title font-[600] tracking-[-0.03em]">{r.text}</span>
            </Ring>
            <span className="text-scr-label text-scr-ink-2">{r.label}</span>
          </div>
        ))}
      </div>
      <p className="mt-20 text-scr-body leading-[1.3]">{sentence}</p>
      <div className="mt-16 flex flex-col gap-4 text-scr-label text-scr-ink-2">
        {sleep?.sleepHours != null && <div>{hours(sleep.sleepHours)} asleep last night</div>}
        {gym && (
          <div>
            Today: {gym.title} at {hm(gym.start)}
          </div>
        )}
      </div>
      <div className="mt-auto">
        <Attribution />
      </div>
    </div>
  )
}

export function RecoveryView({ h, t, box }: { h: HealthData; t: Zoned; box: Box }) {
  if (h.status === 'disconnected') return <NoWhoop h={h} />
  const d = latest(h, t.date, (x) => x.recovery)
  if (!d || d.recovery === null) return <NoWhoop h={h} />
  const p = prior(h, d.date)
  const band = bandOf(d.recovery)
  const size = box.land ? Math.min(box.h * 0.8, 640) : 640
  return (
    <div className={`flex h-full ${box.land ? 'flex-row items-center gap-24' : 'flex-col'}`}>
      <div className="flex flex-col items-center self-center">
        <Ring size={size} stroke={Math.round(size * 0.045)} value={d.recovery / 100} color={BAND_COLOR[band]}>
          <Big value={String(d.recovery)} unit="%" />
          <span className="mt-2 text-scr-body text-scr-ink-2">{BAND_WORD[band]}</span>
        </Ring>
        {d.date !== t.date && (
          <div className="mt-6 text-scr-label text-scr-ink-2">From {fmtDate(d.date, { weekday: 'long' })}</div>
        )}
      </div>
      <div className={box.land ? 'min-w-0 flex-1' : 'mt-16'}>
        <Rows>
          <Row
            label="HRV"
            value={fixed(d.hrvMs)}
            unit="ms"
            delta={<Delta now={d.hrvMs} prior={mean(p.map((x) => x.hrvMs))} better="up" />}
          />
          <Row
            label="Resting heart rate"
            value={fixed(d.restingHr)}
            unit="bpm"
            delta={<Delta now={d.restingHr} prior={mean(p.map((x) => x.restingHr))} better="down" />}
          />
          <Row
            label="Respiratory rate"
            value={fixed(d.respiratoryRate, 1)}
            unit="rpm"
            delta={<Delta now={d.respiratoryRate} prior={mean(p.map((x) => x.respiratoryRate))} better={null} />}
          />
          <Row
            label="Blood oxygen"
            value={fixed(d.spo2, 1)}
            unit="%"
            delta={<Delta now={d.spo2} prior={mean(p.map((x) => x.spo2))} better="up" />}
          />
          <Row
            label="Skin temperature"
            value={fixed(d.skinTempC, 1)}
            unit="°C"
            delta={<Delta now={d.skinTempC} prior={mean(p.map((x) => x.skinTempC))} better={null} />}
          />
        </Rows>
        <div className="mt-8 flex justify-between text-scr-fine text-scr-ink-2">
          <span>Today vs. the prior 30 days</span>
          <Attribution />
        </div>
      </div>
    </div>
  )
}

const STAGES = [
  { key: 'deep', label: 'Deep', o: 1 },
  { key: 'rem', label: 'REM', o: 0.75 },
  { key: 'light', label: 'Light', o: 0.5 },
  { key: 'awake', label: 'Awake', o: 0.22 },
] as const

export function SleepView({ h, t, box }: { h: HealthData; t: Zoned; box: Box }) {
  if (h.status === 'disconnected') return <NoWhoop h={h} />
  const d = latest(h, t.date, (x) => x.sleepHours)
  if (!d || d.sleepHours === null) return <NoWhoop h={h} />
  const stages = d.sleepStagesHours
  const most = stages ? Math.max(...STAGES.map((s) => stages[s.key] ?? 0), 0.1) : 1
  const week = h.days.filter((x) => x.date <= d.date).slice(-7)
  const avg = mean(week.map((x) => x.sleepHours))
  const barW = box.w - 150 - 240 - 48
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-16">
        <Ring size={300} stroke={22} value={(d.sleepPerformance ?? 0) / 100} color="var(--scr-sleep)">
          <span className="num text-scr-title font-[600]">{d.sleepPerformance ?? '–'}%</span>
        </Ring>
        <div>
          <div className="num whitespace-nowrap text-scr-display font-[600] tracking-[-0.04em]">
            {hours(d.sleepHours)}
          </div>
          <div className="mt-2 text-scr-label text-scr-ink-2">
            asleep{d.date !== t.date ? `, ${fmtDate(d.date, { weekday: 'long' })}` : ' last night'}
          </div>
        </div>
      </div>
      {stages && (
        <div className="mt-20 flex flex-col gap-8">
          {STAGES.map((s) => {
            const v = stages[s.key] ?? 0
            return (
              <div key={s.key} className="flex items-center gap-6">
                <span className="w-[150px] shrink-0 text-scr-label text-scr-ink-2">{s.label}</span>
                <span
                  className="h-12 shrink-0 bg-scr-sleep"
                  style={{ width: Math.max(6, (v / most) * barW), opacity: s.o }}
                />
                <span className="num ml-auto w-[240px] whitespace-nowrap text-right text-scr-body font-[600]">
                  {hours(v)}
                </span>
              </div>
            )
          })}
        </div>
      )}
      <div className="mt-auto">
        <div className="mb-6 flex items-baseline justify-between text-scr-label text-scr-ink-2">
          <span>Last 7 nights</span>
          {avg !== null && <span className="num">{hours(avg)} average</span>}
        </div>
        <Spark values={week.map((x) => x.sleepHours)} w={box.w} h={200} kind="bars" color="var(--scr-sleep)" />
        <div className="mt-8 flex justify-between text-scr-fine text-scr-ink-3">
          <span>{d.respiratoryRate !== null ? `${d.respiratoryRate.toFixed(1)} breaths a minute` : ''}</span>
          <Attribution />
        </div>
      </div>
    </div>
  )
}

export function StrainView({ h, t, box }: { h: HealthData; t: Zoned; box: Box }) {
  if (h.status === 'disconnected') return <NoWhoop h={h} />
  const d = today(h, t.date) ?? latest(h, t.date, (x) => x.strain)
  const strain = d?.strain ?? 0
  const zones = [0, 1, 2, 3, 4, 5].map((i) => (d?.activities ?? []).reduce((n, a) => n + (a.zonesMin?.[i] ?? 0), 0))
  const zoneMax = Math.max(1, ...zones)
  const kcal = d?.kilojoule ? Math.round(d.kilojoule / 4.184) : null
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-col items-center">
        <Ring size={600} stroke={28} value={strain / 21} color="var(--scr-strain)" mark={14 / 21}>
          <Big value={strain.toFixed(1)} />
          <span className="mt-2 text-scr-body text-scr-ink-2">{strainWord(strain)}</span>
        </Ring>
        {kcal !== null && (
          <div className="num mt-6 text-scr-label text-scr-ink-2">{kcal.toLocaleString('en-GB')} kcal</div>
        )}
      </div>
      <div className="mt-16">
        {d && d.activities.length > 0 ? (
          <Rows>
            {d.activities.map((a, i) => (
              <div key={i} className="flex items-baseline gap-6 py-6">
                <span className="num w-[150px] text-scr-label text-scr-ink-2">{a.start.slice(11)}</span>
                <span className="min-w-0 flex-1 truncate text-scr-body capitalize">{a.sport.replace(/-/g, ' ')}</span>
                <span className="num text-scr-label text-scr-ink-2">{a.minutes !== null ? span(a.minutes) : ''}</span>
                <span className="num w-[110px] text-right text-scr-body font-[600]">{a.strain?.toFixed(1) ?? '–'}</span>
              </div>
            ))}
          </Rows>
        ) : (
          <div className="text-scr-body text-scr-ink-2">No activities yet today.</div>
        )}
      </div>
      {zones.some((z) => z > 0) && (
        <div className="mt-12 flex flex-col gap-4">
          {zones.slice(1).map((z, i) => (
            <div key={i} className="flex items-center gap-6">
              <span className="w-[150px] text-scr-label text-scr-ink-2">Zone {i + 1}</span>
              <span
                className="h-8 bg-scr-strain"
                style={{ width: Math.max(4, (z / zoneMax) * (box.w - 400)), opacity: 0.35 + i * 0.16 }}
              />
              <span className="num ml-auto text-scr-label">{z} min</span>
            </div>
          ))}
        </div>
      )}
      <div className="mt-auto">
        <Attribution />
      </div>
    </div>
  )
}

export function TrendsView({ h, t, box }: { h: HealthData; t: Zoned; box: Box }) {
  if (h.status === 'disconnected') return <NoWhoop h={h} />
  const days = h.days.filter((d) => d.date <= t.date)
  const rows: {
    label: string
    pick: (d: HealthDay) => number | null
    fmt: (v: number) => string
    kind: 'line' | 'bars'
    color: string | ((v: number) => string)
  }[] = [
    {
      label: 'Recovery',
      pick: (d) => d.recovery,
      fmt: (v) => `${Math.round(v)}%`,
      kind: 'bars',
      color: (v) => BAND_COLOR[bandOf(v)],
    },
    { label: 'HRV', pick: (d) => d.hrvMs, fmt: (v) => `${v.toFixed(0)} ms`, kind: 'line', color: 'var(--scr-ink)' },
    {
      label: 'Resting heart rate',
      pick: (d) => d.restingHr,
      fmt: (v) => `${Math.round(v)} bpm`,
      kind: 'line',
      color: 'var(--scr-ink)',
    },
    { label: 'Sleep', pick: (d) => d.sleepHours, fmt: (v) => hours(v), kind: 'bars', color: 'var(--scr-sleep)' },
    { label: 'Strain', pick: (d) => d.strain, fmt: (v) => v.toFixed(1), kind: 'bars', color: 'var(--scr-strain)' },
  ]
  const chartH = Math.max(110, (box.h - 230 - rows.length * 120) / rows.length)
  return (
    <div className="flex h-full flex-col">
      <h1 className="text-scr-title font-[600] tracking-[-0.03em]">Last 30 days</h1>
      <div className="mt-12 flex flex-1 flex-col justify-between">
        {rows.map((r) => {
          const vals = days.map(r.pick)
          const last = [...vals].reverse().find((v) => v !== null) ?? null
          const avg = mean(vals)
          return (
            <div key={r.label}>
              <div className="flex items-baseline gap-6">
                <span className="min-w-0 flex-1 text-scr-label text-scr-ink-2">{r.label}</span>
                {avg !== null && <span className="num text-scr-fine text-scr-ink-2">avg {r.fmt(avg)}</span>}
                <span className="num text-scr-body font-[600]">{last !== null ? r.fmt(last) : '–'}</span>
              </div>
              <div className="mt-3">
                <Spark values={vals} w={box.w} h={chartH} kind={r.kind} color={r.color} />
              </div>
            </div>
          )
        })}
      </div>
      <div className="mt-8">
        <Attribution />
      </div>
    </div>
  )
}

export function TrainingView({ tr, data, t, box }: { tr: TrainingData; data: ViewData; t: Zoned; box: Box }) {
  const days = tr.program.days
  const next = days.find(
    (d) => d.date >= t.date && d.planned && (d.status === 'today' || d.status === 'upcoming' || d.status === 'active'),
  )
  const gym = next?.date === t.date ? data.day.blocks.find((b) => b.kind === 'workout') : undefined
  const groups = [...tr.muscles.groups]
    .filter((g) => g.sets > 0)
    .sort((a, b) => b.sets - a.sets)
    .slice(0, 8)
  const top = Math.max(1, ...groups.map((g) => g.sets))
  const thisWeek = tr.weeks.weeks.at(-1)
  return (
    <div className="flex h-full flex-col">
      <div className="text-scr-label text-scr-ink-2">{tr.program.program?.name ?? 'Training'}</div>
      {next?.planned ? (
        <>
          <div className="mt-4 text-scr-title font-[600] tracking-[-0.03em]">
            {next.date === t.date ? 'Today' : fmtDate(next.date, { weekday: 'long' })}: {next.planned.title}
          </div>
          <div className="num mt-4 text-scr-label text-scr-ink-2">
            {[
              gym ? hm(gym.start) : null,
              `${next.planned.exerciseCount} exercises`,
              `about ${span(next.planned.estimatedMinutes)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </>
      ) : (
        <div className="mt-4 text-scr-title font-[600]">No more sessions this week</div>
      )}
      <div className="mt-16 flex justify-between">
        {days.map((d) => {
          const done = d.status === 'done'
          const rest = d.status === 'rest'
          return (
            <div key={d.date} className="flex flex-col items-center gap-4">
              <span className={`text-scr-fine ${d.isToday ? 'text-scr-ink' : 'text-scr-ink-3'}`}>
                {fmtDate(d.date, { weekday: 'narrow' })}
              </span>
              <span
                className="grid size-[88px] place-items-center rounded-full border-4"
                style={{
                  borderColor: done
                    ? 'var(--scr-ink)'
                    : rest
                      ? 'transparent'
                      : d.status === 'missed'
                        ? 'var(--scr-worse)'
                        : d.isToday
                          ? 'var(--scr-ink)'
                          : 'var(--scr-ink-3)',
                  background: done ? 'var(--scr-ink)' : 'transparent',
                }}
              >
                {rest && <span className="h-1 w-8 bg-scr-ink-3" />}
              </span>
            </div>
          )
        })}
      </div>
      <div className="mt-16 flex items-baseline justify-between text-scr-label text-scr-ink-2">
        <span>Sets this week</span>
        <span className="num">
          {tr.muscles.sets} sets · {thisWeek ? `${Math.round(thisWeek.volumeKg).toLocaleString('en-GB')} kg` : ''}
        </span>
      </div>
      <div className="mt-6 flex flex-col gap-4">
        {groups.length ? (
          groups.map((g) => (
            <div key={g.group} className="flex items-center gap-6">
              <span className="w-[220px] shrink-0 text-scr-label">{g.group}</span>
              <span
                className="h-8 bg-scr-ink"
                style={{ width: Math.max(6, (g.sets / top) * (box.w - 360)), opacity: 0.8 }}
              />
              <span className="num ml-auto text-scr-label text-scr-ink-2">{g.sets}</span>
            </div>
          ))
        ) : (
          <div className="text-scr-body text-scr-ink-2">Nothing logged yet this week.</div>
        )}
      </div>
      {tr.records.length > 0 && (
        <div className="mt-auto">
          <div className="mb-4 text-scr-label text-scr-ink-2">Recent records</div>
          <Rows>
            {tr.records.slice(0, 3).map((r) => (
              <div key={r.exerciseId} className="flex items-baseline gap-6 py-5">
                <span className="min-w-0 flex-1 truncate text-scr-body">{r.name}</span>
                <span className="num text-scr-body font-[600]">
                  {r.weightKg !== null ? `${r.weightKg} kg` : ''}
                  {r.reps !== null ? ` × ${r.reps}` : ''}
                </span>
                <span className="num w-[160px] whitespace-nowrap text-right text-scr-label text-scr-ink-2">
                  {fmtDate(new Date(r.at).toISOString().slice(0, 10), { day: 'numeric', month: 'short' })}
                </span>
              </div>
            ))}
          </Rows>
        </div>
      )}
    </div>
  )
}
