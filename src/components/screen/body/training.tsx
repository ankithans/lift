import { fmtDate, hm, span, type TrainingData, type ViewData, type Zoned } from '../parts'
import { BarChart, Card, Fill, Label, tint, useFrame } from './kit'
import { Header, Shell, one } from './layout'

export function TrainingView({ tr, data, t }: { tr: TrainingData; data: ViewData; t: Zoned }) {
  const f = useFrame()
  const { u, w, wide } = f
  const gap = u * 2.2
  const leftW = wide ? w * 0.5 : w
  const rightW = wide ? w - leftW - gap * 1.6 : w
  const days = tr.program.days
  const nextDay = days.find(
    (d) => d.planned && (d.status === 'today' || d.status === 'active' || d.status === 'upcoming'),
  )
  const gym =
    nextDay?.date === t.date ? data.day.blocks.find((b) => b.kind === 'workout' && b.status !== 'skipped') : undefined
  const groups = [...tr.muscles.groups]
    .filter((g) => g.sets > 0)
    .sort((a, b) => b.sets - a.sets)
    .slice(0, wide ? 8 : 6)
  const top = Math.max(10, ...groups.map((g) => g.sets))
  const weeks = tr.weeks.weeks
  const recordRows = Math.min(3, tr.records.length)
  const recordsCardU = recordRows ? 9.5 + recordRows * 5 + (recordRows - 1) * 1.4 + gap / u : 0
  const headerU = 7.8
  const nextCardU = 20.7
  const exerciseRowU = 6.75
  const exerciseGapU = 1.5
  const exerciseRows = wide
    ? Math.max(
        1,
        Math.min(
          7,
          Math.floor((f.h / u - headerU - nextCardU - recordsCardU + exerciseGapU) / (exerciseRowU + exerciseGapU)),
        ),
      )
    : 6
  const accent = 'var(--color-accent)'
  const thumb = (url: string | null, size: number) =>
    url ? (
      <img
        src={url}
        alt=""
        className="shrink-0 object-cover"
        style={{ width: size, height: size, borderRadius: size * 0.22 }}
      />
    ) : (
      <span
        className="shrink-0"
        style={{ width: size, height: size, borderRadius: size * 0.22, background: 'var(--scr-card)' }}
      />
    )
  const next = (
    <Card accent={accent}>
      <Label color={accent}>
        {nextDay
          ? nextDay.date === t.date
            ? `Today${gym ? ` · ${hm(gym.start)}` : ''}`
            : fmtDate(nextDay.date, { weekday: 'long' })
          : 'This week'}
      </Label>
      <div
        className="font-[700]"
        style={{ fontSize: u * 5.4, letterSpacing: '-0.03em', marginTop: u * 0.8, lineHeight: 1.05 }}
      >
        {tr.next?.title ?? 'No more sessions this week'}
      </div>
      {tr.next && (
        <div className="num text-muted" style={{ fontSize: u * 2.2, marginTop: u * 0.8 }}>
          {tr.next.exercises.length} exercises · {tr.next.totalSets} sets · about {span(tr.next.estimatedMinutes)}
        </div>
      )}
      {tr.next && (
        <div className="flex flex-col" style={{ gap: u * 1.5, marginTop: u * 2.4 }}>
          {tr.next.exercises.slice(0, exerciseRows).map((e) => {
            const last = e.last?.sets.find((s) => s.weightKg !== undefined)
            return (
              <div key={e._id} className="flex items-center" style={{ gap: u * 1.6 }}>
                {thumb(e.exercise.thumbnailUrl, u * 5.6)}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-[600]" style={{ fontSize: u * 2.6 }}>
                    {e.exercise.name}
                  </div>
                  <div className="num text-muted" style={{ fontSize: u * 1.9 }}>
                    {e.sets} × {e.repLow === e.repHigh ? e.repLow : `${e.repLow}–${e.repHigh}`}
                    {e.targetRir !== undefined ? ` · RIR ${e.targetRir}` : ''}
                  </div>
                </div>
                {last?.weightKg !== undefined && (
                  <span className="num font-[650]" style={{ fontSize: u * 2.4 }}>
                    {last.weightKg} kg
                  </span>
                )}
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
  const week = (
    <Card>
      <Label>{tr.program.program?.name ?? 'This week'}</Label>
      <div className="flex justify-between" style={{ marginTop: u * 2 }}>
        {days.map((d) => {
          const done = d.status === 'done'
          const rest = d.status === 'rest'
          const ring = done
            ? accent
            : d.status === 'missed'
              ? 'var(--scr-worse)'
              : d.isToday
                ? 'var(--color-ink)'
                : 'var(--scr-tick)'
          return (
            <div
              key={d.date}
              className="flex flex-col items-center"
              style={{ gap: u * 0.9, width: (rightW - u * 5.2) / 7 }}
            >
              <span className={d.isToday ? 'font-[700]' : 'text-subtle'} style={{ fontSize: u * 1.9 }}>
                {fmtDate(d.date, { weekday: 'short' })}
              </span>
              <span
                className="grid place-items-center rounded-full font-[700]"
                style={{
                  width: u * 5.2,
                  height: u * 5.2,
                  fontSize: u * 2.2,
                  background: done ? accent : 'transparent',
                  color: done ? 'var(--color-accent-ink)' : 'var(--color-muted)',
                  boxShadow: rest ? undefined : `inset 0 0 0 ${u * 0.3}px ${ring}`,
                }}
              >
                {done ? '✓' : rest ? '–' : ''}
              </span>
              <span className="w-full truncate text-center text-subtle" style={{ fontSize: u * 1.6 }}>
                {rest ? 'Rest' : (d.planned?.title ?? d.usual?.title ?? '')}
              </span>
            </div>
          )
        })}
      </div>
    </Card>
  )
  const muscles = (
    <Card>
      <div className="flex items-baseline justify-between">
        <Label>Sets this week</Label>
        <span className="num text-muted" style={{ fontSize: u * 1.9 }}>
          {tr.muscles.sets} sets · {tr.muscles.workouts} {tr.muscles.workouts === 1 ? 'session' : 'sessions'}
        </span>
      </div>
      {groups.length ? (
        <div className="flex flex-col" style={{ gap: u * 1.3, marginTop: u * 2 }}>
          {groups.map((g) => (
            <div key={g.group} className="flex items-center" style={{ gap: u * 1.6 }}>
              <span className="shrink-0 truncate" style={{ fontSize: u * 2.2, width: u * 14 }}>
                {g.group}
              </span>
              <div className="relative flex-1 rounded-full" style={{ height: u * 1.5, background: 'var(--scr-tick)' }}>
                <div
                  className="absolute inset-y-0 left-0 rounded-full"
                  style={{
                    width: `${(g.sets / top) * 100}%`,
                    background: accent,
                    boxShadow: `0 0 ${u}px ${tint(accent, 45)}`,
                  }}
                />
              </div>
              <span className="num shrink-0 text-right font-[650]" style={{ fontSize: u * 2.2, width: u * 4 }}>
                {g.sets}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-muted" style={{ fontSize: u * 2.4, marginTop: u * 1.4 }}>
          Nothing logged yet this week.
        </div>
      )}
    </Card>
  )
  const volume = (
    <Card className="flex min-h-0 flex-1 flex-col" style={{ minHeight: u * 18 }}>
      <Label>Volume · 8 weeks</Label>
      <div className="flex min-h-0 flex-1 flex-col" style={{ marginTop: u * 1.6 }}>
        <Fill>
          {(cw, ch) => (
            <BarChart
              values={weeks.map((x) => (x.volumeKg ? x.volumeKg / 1000 : null))}
              labels={weeks.map((_, i) => (i === weeks.length - 1 ? 'now' : `${weeks.length - 1 - i}w`))}
              w={cw}
              h={ch}
              color={() => accent}
              tops={(v) => `${one(v)}t`}
            />
          )}
        </Fill>
      </div>
    </Card>
  )
  const records = tr.records.length > 0 && (
    <Card>
      <Label color="var(--color-pr)">Recent records</Label>
      <div className="flex flex-col" style={{ gap: u * 1.4, marginTop: u * 1.8 }}>
        {tr.records.slice(0, 3).map((r) => (
          <div key={r.exerciseId} className="flex items-center" style={{ gap: u * 1.6 }}>
            {thumb(r.thumbnailUrl, u * 5)}
            <span className="min-w-0 flex-1 truncate" style={{ fontSize: u * 2.5 }}>
              {r.name}
            </span>
            <span className="num font-[700]" style={{ fontSize: u * 2.6, color: 'var(--color-pr)' }}>
              {r.weightKg !== null ? `${r.weightKg} kg` : ''}
              {r.reps !== null ? ` × ${r.reps}` : ''}
            </span>
          </div>
        ))}
      </div>
    </Card>
  )
  return (
    <Shell glow={accent}>
      <Header
        title="Training"
        right={<Label>{fmtDate(t.date, { weekday: 'long', day: 'numeric', month: 'short' })}</Label>}
      />
      {wide ? (
        <div className="flex min-h-0 flex-1" style={{ gap: gap * 1.6 }}>
          <div className="flex flex-col" style={{ width: leftW, gap }}>
            {next}
            {records}
          </div>
          <div className="flex min-h-0 flex-col" style={{ width: rightW, gap }}>
            {week}
            {muscles}
            {volume}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col" style={{ gap: gap * 1.1 }}>
          {next}
          {week}
          {muscles}
          {records}
          {volume}
        </div>
      )}
    </Shell>
  )
}
