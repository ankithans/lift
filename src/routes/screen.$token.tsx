import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { Clock3, LayoutList, Maximize, Minimize, Rows3 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../convex/_generated/api'
import { Agenda, type AgendaBlock } from '#/components/plan/Agenda'
import { ClockFace, isFace, type FaceBlock, type FaceId } from '#/components/plan/ClockFaces'
import { alpha, areaColor, clock, duration } from '#/components/plan/colors'
import { NoteBand, noteActive } from '#/components/plan/screenNotes'
import { useNow } from '#/lib/useNow'

declare const __BUILD_ID__: string

type Mode = 'clock' | 'day' | 'week'
const MODES: { id: Mode; label: string; icon: typeof Clock3 }[] = [
  { id: 'clock', label: 'Clock', icon: Clock3 },
  { id: 'day', label: 'Day', icon: LayoutList },
  { id: 'week', label: 'Week', icon: Rows3 },
]

export const Route = createFileRoute('/screen/$token')({
  head: () => ({ meta: [{ title: 'Lift · Screen' }, { name: 'robots', content: 'noindex' }] }),
  validateSearch: (s: Record<string, unknown>): { mode?: Mode; cycle?: number } => ({
    mode: s.mode === 'clock' || s.mode === 'day' || s.mode === 'week' ? s.mode : undefined,
    cycle:
      typeof s.cycle === 'number' && s.cycle >= 10
        ? s.cycle
        : typeof s.cycle === 'string' && Number(s.cycle) >= 10
          ? Number(s.cycle)
          : undefined,
  }),
  component: Screen,
})

// ---------------------------------------------------------------------------
// Time in the owner's time zone (the screen may be a TV set to UTC).

const formatters = new Map<string, Intl.DateTimeFormat>()
function zoned(at: number, timeZone: string) {
  let f = formatters.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    formatters.set(timeZone, f)
  }
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]))
  const h = Number(p.hour) % 24
  const m = Number(p.minute)
  const s = Number(p.second)
  return { date: `${p.year}-${p.month}-${p.day}`, h, m, s, minutes: h * 60 + m + s / 60 }
}
const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10)
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()
const fmtDate = (date: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(undefined, { ...o, timeZone: 'UTC' }).format(Date.parse(`${date}T12:00:00Z`))

function useViewport() {
  const [vp, setVp] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }))
  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  return vp
}

/** Keep the display awake while the page is visible (where the browser allows it). */
function useWakeLock() {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null
    const nav = navigator as Navigator & {
      wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> }
    }
    const grab = () => {
      if (document.visibilityState === 'visible' && nav.wakeLock)
        nav.wakeLock.request('screen').then(
          (l) => (lock = l),
          () => {},
        )
    }
    grab()
    document.addEventListener('visibilitychange', grab)
    return () => {
      document.removeEventListener('visibilitychange', grab)
      void lock?.release().catch(() => {})
    }
  }, [])
}

function Screen() {
  const { token } = Route.useParams()
  const search = Route.useSearch()
  const meta = useQuery(api.screenView.meta, { token })
  const now = useNow(1000)
  const vp = useViewport()
  useWakeLock()

  const [mode, setModeState] = useState<Mode>(() => {
    if (search.mode) return search.mode
    try {
      const m = localStorage.getItem('lift:screen:mode')
      if (m === 'clock' || m === 'day' || m === 'week') return m
    } catch {
      /* optional */
    }
    return 'clock'
  })
  const setMode = useCallback((m: Mode) => {
    setModeState(m)
    try {
      localStorage.setItem('lift:screen:mode', m)
    } catch {
      /* optional */
    }
  }, [])

  // Controls show on pointer movement and fade after a few seconds; the cursor hides with them.
  const [chrome, setChrome] = useState(true)
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const poke = useCallback(() => {
    setChrome(true)
    if (idle.current) clearTimeout(idle.current)
    idle.current = setTimeout(() => setChrome(false), 3500)
  }, [])
  useEffect(() => {
    poke()
    window.addEventListener('pointermove', poke)
    window.addEventListener('pointerdown', poke)
    return () => {
      window.removeEventListener('pointermove', poke)
      window.removeEventListener('pointerdown', poke)
    }
  }, [poke])

  const [full, setFull] = useState(false)
  useEffect(() => {
    const on = () => setFull(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  const toggleFull = () =>
    (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(
      () => {},
    )

  // Keys: 1/2/3 or c/d/w pick a view, ←/→ cycle, f fullscreen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const order: Mode[] = ['clock', 'day', 'week']
      const k = e.key.toLowerCase()
      if (k === '1' || k === 'c') setMode('clock')
      else if (k === '2' || k === 'd') setMode('day')
      else if (k === '3' || k === 'w') setMode('week')
      else if (k === 'arrowright' || k === 'arrowleft')
        setMode(order[(order.indexOf(mode) + (k === 'arrowright' ? 1 : 2)) % 3])
      else if (k === 'f') void toggleFull()
      else return
      poke()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Remote control from the app: a new change (by its timestamp) switches the view here.
  const control = meta?.control
  const applied = useRef(0)
  useEffect(() => {
    if (!control || !control.at || control.at === applied.current) return
    applied.current = control.at
    if (control.mode === 'clock' || control.mode === 'day' || control.mode === 'week') setMode(control.mode)
  }, [control, setMode])

  // Rotation for a wall: from the remote, or ?cycle=60 in the link.
  const cycle = control?.cycleSec ?? search.cycle
  useEffect(() => {
    if (!cycle) return
    const order: Mode[] = ['clock', 'day', 'week']
    const t = setInterval(() => setModeState((m) => order[(order.indexOf(m) + 1) % 3]), cycle * 1000)
    return () => clearInterval(t)
  }, [cycle])

  // Check in so the remote can show the screen is live and what it's showing.
  const heartbeat = useMutation(api.screenView.heartbeat)
  useEffect(() => {
    if (!meta) return
    const beat = () => void heartbeat({ token, mode, fullscreen: Boolean(document.fullscreenElement) }).catch(() => {})
    beat()
    const t = setInterval(beat, 60_000)
    return () => clearInterval(t)
  }, [meta === undefined || meta === null, mode, full, token, heartbeat])

  // Reload when the remote asks (a link opened before the request), and on its own
  // when a new version of Lift is deployed: a wall screen is never hidden or
  // navigated, so the app's usual update-on-navigation would never reach it.
  const loadedAt = useRef(Date.now())
  useEffect(() => {
    if (control?.reloadAt && control.reloadAt > loadedAt.current) location.reload()
  }, [control?.reloadAt])
  useEffect(() => {
    if (__BUILD_ID__ === 'dev') return
    const check = async () => {
      try {
        const res = await fetch('/version.json', { cache: 'no-store' })
        const { id } = (await res.json()) as { id?: string }
        if (id && id !== __BUILD_ID__) location.reload()
      } catch {
        /* offline: try again later */
      }
    }
    const t = setInterval(() => void check(), 5 * 60_000)
    return () => clearInterval(t)
  }, [])

  // Full screen from the remote. Browsers only enter full screen from a gesture on
  // this device, so ask for one tap or keypress and use it; leaving works remotely.
  const wantFull = Boolean(control?.fullscreen)
  // Leave full screen only when the remote turns it off (true → false), never
  // because the remote simply didn't ask: going full screen here by hand must stick.
  const wantedFull = useRef(wantFull)
  useEffect(() => {
    if (wantedFull.current && !wantFull && document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    wantedFull.current = wantFull
  }, [wantFull])
  useEffect(() => {
    if (!wantFull || full) return
    const go = (e: Event) => {
      // The on-screen controls handle their own clicks (the full screen button would toggle it straight back).
      if ((e.target as Element | null)?.closest?.('nav')) return
      cleanup()
      void document.documentElement.requestFullscreen().catch(() => {})
    }
    const cleanup = () => {
      window.removeEventListener('pointerdown', go)
      window.removeEventListener('keydown', go)
    }
    window.addEventListener('pointerdown', go)
    window.addEventListener('keydown', go)
    return cleanup
  }, [wantFull, full])

  const tz = meta?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const t = zoned(now, tz)
  const weekStart = addDays(t.date, -((weekdayOf(t.date) - (meta?.weekStartsOn ?? 1) + 7) % 7))
  const data = useQuery(
    api.screenView.view,
    meta
      ? {
          token,
          date: t.date,
          weekStart,
          nowMin: Math.floor(t.minutes / 15) * 15,
          at: Math.floor(now / 900_000) * 900_000,
        }
      : 'skip',
  )

  // A note from the remote sits in a band across the top; the views get the rest of the height.
  const noteOn = noteActive(control, now)
  const bandH = Math.round(Math.max(84, Math.min(150, vp.h * 0.12)))
  const area = { w: vp.w, h: vp.h - (noteOn ? bandH : 0) }

  // A slow few-pixel drift so a static layout doesn't burn into an OLED or plasma panel.
  const minute = Math.floor(now / 60_000)
  const drift = { x: ((minute * 7) % 9) - 4, y: ((minute * 5) % 7) - 3 }

  if (meta === null) {
    return (
      <main className="grid h-dvh place-items-center bg-black p-8 text-center text-ink">
        <div>
          <p className="text-[28px] font-[640]">This screen link no longer works.</p>
          <p className="mt-3 text-[18px] text-muted">Make a new one in Lift → Settings → Display screen.</p>
        </div>
      </main>
    )
  }

  return (
    <main className={`relative h-dvh overflow-hidden bg-black text-ink ${chrome ? '' : 'cursor-none'}`}>
      {wantFull && !full && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[12vh] z-30 flex justify-center">
          <div className="animate-pulse rounded-full border border-line-strong bg-surface/90 px-6 py-3 text-[max(16px,2.2vh)] font-[600] text-ink backdrop-blur">
            Tap or press any key for full screen
          </div>
        </div>
      )}
      <div
        className="flex h-full flex-col transition-opacity duration-[2000ms]"
        style={{ opacity: control?.brightness == null ? 1 : Math.max(0.15, control.brightness / 100) }}
      >
        {noteOn && <NoteBand note={control!} now={now} timeZone={tz} height={bandH} />}
        <div
          className="min-h-0 w-full flex-1 transition-transform duration-[2000ms]"
          style={{ transform: `translate(${drift.x}px, ${drift.y}px)` }}
        >
          {!data ? (
            <div className="grid h-full place-items-center">
              <div className="num text-[12vh] font-[640] tracking-[-0.04em]">
                {t.h}:{String(t.m).padStart(2, '0')}
              </div>
            </div>
          ) : mode === 'clock' ? (
            <ClockView
              data={data}
              t={t}
              vp={area}
              name={meta?.name ?? null}
              face={isFace(meta?.face) ? meta.face : 'classic'}
            />
          ) : mode === 'day' ? (
            <DayView data={data} t={t} vp={area} face={isFace(meta?.face) ? meta.face : 'classic'} />
          ) : (
            <WeekView data={data} t={t} vp={area} />
          )}
        </div>
      </div>

      <nav
        aria-label="Screen view"
        className={`absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-line bg-surface/90 p-1.5 backdrop-blur transition-opacity duration-500 ${chrome ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      >
        {MODES.map(({ id, label, icon: Icon }, i) => (
          <button
            key={id}
            onClick={() => setMode(id)}
            aria-pressed={mode === id}
            className={`flex h-11 items-center gap-2 rounded-full px-5 text-[15px] font-[600] ${mode === id ? 'bg-ink text-black' : 'text-muted hover:text-ink'}`}
          >
            <Icon className="size-4" /> {label} <span className="text-[11px] opacity-50">{i + 1}</span>
          </button>
        ))}
        <span className="mx-1 h-6 w-px bg-line" />
        <button
          onClick={() => void toggleFull()}
          className="grid size-11 place-items-center rounded-full text-muted hover:text-ink"
          aria-label={full ? 'Exit full screen' : 'Full screen'}
        >
          {full ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
        </button>
      </nav>
    </main>
  )
}

// ---------------------------------------------------------------------------

type ScreenData = NonNullable<ReturnType<typeof useQuery<typeof api.screenView.view>>>
type Zoned = ReturnType<typeof zoned>
type VP = { w: number; h: number }

const toFace = (blocks: AgendaBlock[]): FaceBlock[] =>
  blocks.map((b) => ({
    key: b.key,
    start: b.start,
    end: b.end,
    title: b.title,
    intent: b.intent ?? null,
    color: areaColor(b.area?.colorId),
    area: b.area?.name ?? null,
    status: b.status,
  }))
/** Tomorrow's first block for the "day done" state, when this week has it. */
function afterText(data: ScreenData) {
  const i = data.week.days.findIndex((d) => d.date === data.day.date)
  const tomorrow = i >= 0 ? data.week.days[i + 1] : undefined
  const first = tomorrow?.blocks.filter((b) => b.status !== 'skipped').sort((a, b) => a.start - b.start)[0]
  return first ? `Tomorrow ${clock(first.start)} · ${first.title}` : null
}

function nowNext(blocks: AgendaBlock[], m: number) {
  const live = blocks.filter((b) => b.status !== 'skipped').sort((a, b) => a.start - b.start)
  const now = live.find((b) => b.start <= m && b.end > m) ?? null
  const upcoming = live.filter((b) => b.start > m)
  return { now, upcoming }
}

function Recovery({ value, size = 18 }: { value: number | null; size?: number }) {
  if (value === null) return null
  const color = value >= 67 ? '#3fae6e' : value >= 34 ? '#f6c945' : '#ff5a5a'
  return (
    <span className="inline-flex items-center gap-2 text-muted" style={{ fontSize: size }}>
      <span className="rounded-full" style={{ width: size * 0.55, height: size * 0.55, background: color }} />
      WHOOP recovery <span className="num font-[650] text-ink">{Math.round(value)}%</span>
    </span>
  )
}

function ClockView({
  data,
  t,
  vp,
  name,
  face,
}: {
  data: ScreenData
  t: Zoned
  vp: VP
  name: string | null
  face: FaceId
}) {
  const side = vp.w > vp.h * 1.25
  const size = Math.floor(side ? Math.min(vp.h * 0.88, vp.w * 0.54) : Math.min(vp.w * 0.9, vp.h * 0.58))
  const { now, upcoming } = nowNext(data.day.blocks, t.minutes)
  const color = areaColor(now?.area?.colorId)
  const live = data.day.blocks.filter((b) => b.status !== 'skipped')
  const doneMin = live
    .filter((b) => b.end <= t.minutes || b.status === 'done')
    .reduce((n, b) => n + (b.end - b.start), 0)
  const planMin = live.reduce((n, b) => n + (b.end - b.start), 0)
  const u = Math.max(14, Math.min(vp.w, vp.h * 1.6) / 70) // base type unit

  return (
    <div
      className={`flex h-full items-center justify-center ${side ? 'flex-row gap-[5vw] px-[4vw]' : 'flex-col gap-8 px-6 py-8'}`}
    >
      <ClockFace
        face={face}
        blocks={toFace(data.day.blocks)}
        busy={data.day.busy}
        nowMin={t.minutes}
        size={size}
        dateLabel={fmtDate(t.date, { weekday: 'long', day: 'numeric', month: 'long' })}
        after={afterText(data)}
      />
      <div className="flex min-w-0 flex-col gap-[3.2vh]" style={{ width: side ? Math.min(vp.w * 0.34, 720) : '100%' }}>
        {name && (
          <div className="text-muted" style={{ fontSize: u * 1.1 }}>
            {greeting(t.h)}, {name}
          </div>
        )}
        {now ? (
          <section
            className="rounded-[28px] p-[2.4vh]"
            style={{ background: `linear-gradient(160deg, ${alpha(color, 0.24)}, ${alpha(color, 0.06)} 75%)` }}
          >
            <div className="font-[650] uppercase tracking-[0.1em]" style={{ color, fontSize: u * 0.85 }}>
              Now · {now.area?.name}
            </div>
            <div className="mt-2 font-[660] leading-[1.05] tracking-[-0.03em]" style={{ fontSize: u * 2.7 }}>
              {now.title}
            </div>
            {now.intent && (
              <div className="mt-3 leading-snug text-ink/85" style={{ fontSize: u * 1.25 }}>
                → {now.intent}
              </div>
            )}
            {now.todos && now.todos.length > 0 && (
              <ul className="mt-3 space-y-1.5" style={{ fontSize: u * 1.1 }}>
                {now.todos.map((td, i) => (
                  <li key={i} className={td.done ? 'text-subtle line-through' : ''}>
                    {td.done ? '☑' : '☐'} {td.text}
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-black/40">
              <div
                className="h-full rounded-full"
                style={{ width: `${((t.minutes - now.start) / (now.end - now.start)) * 100}%`, background: color }}
              />
            </div>
            <div className="num mt-2 flex justify-between text-muted" style={{ fontSize: u * 0.95 }}>
              <span>
                {clock(now.start)}–{clock(now.end)}
              </span>
              <span className="text-ink">{duration(Math.ceil(now.end - t.minutes))} left</span>
            </div>
          </section>
        ) : (
          <section className="rounded-[28px] bg-surface p-[2.4vh]">
            <div className="font-[650] uppercase tracking-[0.1em] text-subtle" style={{ fontSize: u * 0.85 }}>
              Now
            </div>
            <div className="mt-2 font-[660] tracking-[-0.03em]" style={{ fontSize: u * 2.4 }}>
              {upcoming.length ? 'Free time' : t.h >= 20 ? 'Wind down' : 'Nothing planned'}
            </div>
            {upcoming[0] && (
              <div className="mt-2 text-muted" style={{ fontSize: u * 1.15 }}>
                {upcoming[0].title} starts in {duration(Math.ceil(upcoming[0].start - t.minutes))}
              </div>
            )}
          </section>
        )}
        {upcoming.length > 0 && (
          <section>
            <div className="mb-2 font-[650] uppercase tracking-[0.1em] text-subtle" style={{ fontSize: u * 0.8 }}>
              Up next
            </div>
            <div className="divide-y divide-line">
              {upcoming.slice(0, 4).map((b) => (
                <div key={b.key} className="flex items-center gap-4 py-[1.1vh]">
                  <span className="num w-[4.2em] text-right text-muted" style={{ fontSize: u * 1.05 }}>
                    {clock(b.start)}
                  </span>
                  <span
                    className="w-1.5 self-stretch rounded-full"
                    style={{ background: areaColor(b.area?.colorId) }}
                  />
                  <span className="min-w-0 flex-1 truncate font-[600]" style={{ fontSize: u * 1.3 }}>
                    {b.title}
                  </span>
                  <span className="num text-subtle" style={{ fontSize: u * 0.95 }}>
                    in {duration(Math.ceil(b.start - t.minutes))}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
        <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
          <span className="num text-muted" style={{ fontSize: u }}>
            <span className="font-[650] text-ink">{duration(doneMin)}</span> of {duration(planMin)} today
          </span>
          <Recovery value={data.recovery} size={u} />
        </div>
      </div>
    </div>
  )
}

function greeting(h: number) {
  return h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

function DayView({ data, t, vp, face }: { data: ScreenData; t: Zoned; vp: VP; face: FaceId }) {
  const side = vp.w > vp.h * 1.2
  const size = Math.floor(side ? Math.min(vp.h * 0.7, vp.w * 0.36) : Math.min(vp.w * 0.7, vp.h * 0.38))
  return (
    <div className={`flex h-full ${side ? 'flex-row items-center gap-[4vw] px-[4vw]' : 'flex-col gap-6 px-6 py-8'}`}>
      <div className="flex shrink-0 flex-col items-center">
        <ClockFace
          face={face}
          blocks={toFace(data.day.blocks)}
          busy={data.day.busy}
          nowMin={t.minutes}
          size={size}
          dateLabel={fmtDate(t.date, { weekday: 'long', day: 'numeric', month: 'long' })}
          after={afterText(data)}
        />
        <div className="mt-6 text-center">
          <div className="text-[3.4vh] font-[650] tracking-[-0.02em]">
            {fmtDate(t.date, { weekday: 'long', day: 'numeric', month: 'long' })}
          </div>
          <div className="mt-2">
            <Recovery value={data.recovery} size={Math.max(14, vp.h / 50)} />
          </div>
        </div>
      </div>
      <div className="no-scrollbar min-w-0 flex-1 overflow-y-auto py-[6vh]" style={{ maxHeight: '100%' }}>
        <Agenda blocks={data.day.blocks} busy={data.day.busy} nowMin={t.minutes} size="lg" showTodos foldPast={false} />
      </div>
    </div>
  )
}

function WeekView({ data, t, vp }: { data: ScreenData; t: Zoned; vp: VP }) {
  const narrow = vp.w < 900
  const u = Math.max(13, Math.min(vp.w / 110, vp.h / 60))
  const rows = data.week.scoreboard.filter((r) => r.plannedMin > 0)
  const max = Math.max(1, ...rows.map((r) => r.plannedMin))
  const days = narrow ? data.week.days.filter((d) => d.date >= t.date).slice(0, 3) : data.week.days
  const all = days.flatMap((d) => [...d.blocks.filter((b) => b.status !== 'skipped'), ...d.busy])
  const from = all.length ? Math.floor(Math.min(...all.map((b) => b.start)) / 60) * 60 : 7 * 60
  const to = all.length ? Math.ceil(Math.max(...all.map((b) => b.end)) / 60) * 60 : 22 * 60
  const gridH = vp.h * (rows.length ? 0.7 : 0.8)
  const ppm = gridH / Math.max(60, to - from)
  const y = (m: number) => (m - from) * ppm
  const hours: number[] = []
  for (let m = from; m <= to; m += 60) hours.push(m)
  return (
    <div className="flex h-full flex-col px-[3vw] py-[3vh]">
      <div className="flex items-baseline justify-between">
        <h1 className="font-[660] tracking-[-0.03em]" style={{ fontSize: u * 2.2 }}>
          Week of {fmtDate(data.week.start, { day: 'numeric', month: 'long' })}
        </h1>
        <span className="num text-muted" style={{ fontSize: u * 1.3 }}>
          {t.h}:{String(t.m).padStart(2, '0')}
        </span>
      </div>
      <div className="mt-[2vh] flex" style={{ paddingLeft: u * 3.2 }}>
        {days.map((d) => {
          const isToday = d.date === t.date
          const planned = d.blocks.filter((b) => b.status !== 'skipped').reduce((n, b) => n + (b.end - b.start), 0)
          return (
            <div key={d.date} className="min-w-0 flex-1 text-center">
              <div
                className={`font-[650] uppercase tracking-[0.08em] ${isToday ? 'text-accent' : 'text-subtle'}`}
                style={{ fontSize: u * 0.85 }}
              >
                {fmtDate(d.date, { weekday: 'short' })}
              </div>
              <div
                className={`num font-[640] ${isToday ? 'text-accent' : d.date < t.date ? 'text-subtle' : ''}`}
                style={{ fontSize: u * 1.8, lineHeight: 1.1 }}
              >
                {Number(d.date.slice(8))}
              </div>
              <div className="num text-subtle" style={{ fontSize: u * 0.75 }}>
                {d.mode === 'off' ? 'day off' : duration(planned)}
              </div>
            </div>
          )
        })}
      </div>
      <div className="relative mt-[1.5vh] flex" style={{ height: gridH }}>
        <div className="relative shrink-0" style={{ width: u * 3.2 }}>
          {hours.map((m) => (
            <div
              key={m}
              className="num absolute right-3 -translate-y-1/2 text-subtle"
              style={{ top: y(m), fontSize: u * 0.75 }}
            >
              {m > from && m < to ? clock(m).replace(':00', '') : ''}
            </div>
          ))}
        </div>
        <div className="relative flex flex-1">
          {hours.map((m) => (
            <div
              key={m}
              className="pointer-events-none absolute inset-x-0 border-t border-line/60"
              style={{ top: y(m) }}
            />
          ))}
          {days.map((d, i) => {
            const isToday = d.date === t.date
            return (
              <div
                key={d.date}
                className={`relative min-w-0 flex-1 ${i ? 'border-l border-line/60' : ''} ${isToday ? 'bg-white/[0.035]' : ''} ${d.date < t.date ? 'opacity-50' : ''}`}
              >
                {d.busy.map((x, j) => (
                  <div
                    key={`x${j}`}
                    className="absolute right-1 overflow-hidden rounded-lg border border-dashed border-edge px-1.5 text-subtle"
                    style={{
                      top: y(x.start) + 1,
                      height: Math.max(10, (x.end - x.start) * ppm - 2),
                      width: '38%',
                      fontSize: u * 0.7,
                    }}
                  >
                    <div className="truncate">{x.title}</div>
                  </div>
                ))}
                {d.blocks
                  .filter((b) => b.status !== 'skipped')
                  .map((b) => {
                    const color = areaColor(b.area?.colorId)
                    const h = Math.max(10, (b.end - b.start) * ppm - 3)
                    const isNow = isToday && b.start <= t.minutes && b.end > t.minutes
                    const past = d.date < t.date || (isToday && b.end <= t.minutes)
                    return (
                      <div
                        key={b.key}
                        className="absolute inset-x-1 overflow-hidden rounded-[10px]"
                        style={{
                          top: y(b.start) + 1.5,
                          height: h,
                          background: alpha(color, isNow ? 0.38 : past ? 0.16 : 0.26),
                          boxShadow: isNow ? `inset 0 0 0 2px ${color}` : undefined,
                        }}
                      >
                        <div className="absolute inset-y-0 left-0 w-[4px]" style={{ background: color }} />
                        <div
                          className="pl-3 pr-1.5"
                          style={{
                            paddingTop: h > u * 2.4 ? u * 0.3 : 0,
                            display: h > u * 2.4 ? 'block' : 'flex',
                            alignItems: 'center',
                            height: h > u * 2.4 ? undefined : '100%',
                          }}
                        >
                          <div
                            className={`truncate font-[620] leading-tight ${b.status === 'done' ? 'text-ink/70' : ''}`}
                            style={{ fontSize: u * (h > u * 1.4 ? 0.95 : 0.75) }}
                          >
                            {b.status === 'done' ? '✓ ' : ''}
                            {b.title}
                          </div>
                          {h > u * 2.4 && (
                            <div className="num truncate text-ink/60" style={{ fontSize: u * 0.72 }}>
                              {clock(b.start)}–{clock(b.end)}
                            </div>
                          )}
                          {h > u * 4.2 && b.intent && (
                            <div className="mt-0.5 line-clamp-2 text-ink/75" style={{ fontSize: u * 0.72 }}>
                              {b.intent}
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })}
                {isToday && t.minutes >= from && t.minutes <= to && (
                  <div className="pointer-events-none absolute inset-x-0 z-10" style={{ top: y(t.minutes) }}>
                    <div className="absolute -left-[6px] -top-[5px] size-[11px] rounded-full bg-accent" />
                    <div className="h-[2px] bg-accent" />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
      {rows.length > 0 && (
        <div
          className="mt-auto grid gap-x-10 gap-y-4 pt-[2.5vh]"
          style={{ gridTemplateColumns: `repeat(${Math.min(rows.length, narrow ? 2 : 6)}, minmax(0, 1fr))` }}
        >
          {rows.map((r) => (
            <div key={r.areaId}>
              <div className="flex items-baseline justify-between" style={{ fontSize: u }}>
                <span className="font-[600]">{r.name}</span>
                <span className="num text-muted">
                  {(r.doneMin / 60).toFixed(1)} / {(r.plannedMin / 60).toFixed(1)} h
                </span>
              </div>
              <div
                className="mt-2 h-2.5 overflow-hidden rounded-full bg-raised"
                style={{ width: `${Math.max(25, (r.plannedMin / max) * 100)}%` }}
              >
                <div
                  className="h-full rounded-full"
                  style={{ width: `${(r.doneMin / r.plannedMin) * 100}%`, background: areaColor(r.colorId) }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
