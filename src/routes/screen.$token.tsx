import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { Maximize, Minimize } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../convex/_generated/api'
import { isFace } from '#/components/plan/ClockFaces'
import { NoteBand, noteActive } from '#/components/plan/screenNotes'
import { FrameProvider } from '#/components/screen/body/kit'
import { TrainingView } from '#/components/screen/body/training'
import { TrendsView } from '#/components/screen/body/trends'
import { HealthView, RecoveryView, SleepView, StrainView } from '#/components/screen/body/whoop'
import { SCREEN_MODES, isScreenMode, screenShade, type ScreenMode } from '#/components/screen/modes'
import {
  addDays,
  weekdayOf,
  zoned,
  type HealthData,
  type TrainingData,
  type ViewData,
  type Zoned,
} from '#/components/screen/parts'
import type { OrbitStyle } from '#/components/screen/Orbit'
import { FlightView } from '#/components/screen/FlightView'
import { useLatest } from '#/lib/hooks/latest'
import { ClockView, DayView, WeekView } from '#/components/screen/ClassicViews'
import { FocusView, NightView, isNight } from '#/components/screen/PlanViews'
import {
  toggleFullscreen,
  useEvery,
  useFullscreen,
  useFullscreenOnRequest,
  useKeys,
  usePointerActive,
  useReloadAfter,
  useReloadOnDeploy,
  useViewport,
  useWakeLock,
} from '#/lib/hooks/screen'
import { SCREEN_BEAT_MS } from '#/components/screen/planAt'
import { useScreenPlan } from '#/lib/hooks/screenPlan'
import { useOnline } from '#/lib/convex'
import { useNow } from '#/lib/useNow'

declare const __BUILD_ID__: string

const BODY: ScreenMode[] = ['health', 'recovery', 'sleep', 'strain', 'trends']

export const Route = createFileRoute('/screen/$token')({
  head: () => ({ meta: [{ title: 'Lift · Screen' }, { name: 'robots', content: 'noindex' }] }),
  validateSearch: (
    s: Record<string, unknown>,
  ): { mode?: ScreenMode; host?: boolean; flight?: boolean; dial?: OrbitStyle } => ({
    dial: s.dial === 'titanium' || s.dial === 'flat' || s.dial === 'raised' ? s.dial : undefined,
    mode: isScreenMode(s.mode) ? s.mode : undefined,
    flight:
      s.flight === false || s.flight === 0 || s.flight === '0'
        ? false
        : s.flight === true || s.flight === 1 || s.flight === '1'
          ? true
          : undefined,
    host: s.host === 1 || s.host === '1' || s.host === true ? true : undefined,
  }),
  component: Wall,
})

function Wall() {
  const { token } = Route.useParams()
  return <Screen key={token} />
}

function Screen() {
  const { token } = Route.useParams()
  const search = Route.useSearch()
  const meta = useQuery(api.screenView.meta, { token })
  const now = useNow(1000)
  const online = useOnline()
  const vp = useViewport()
  const full = useFullscreen()
  const pointer = usePointerActive(3500)
  useWakeLock()

  const [local, setLocal] = useState<{ mode: ScreenMode; at: number } | null>(() =>
    search.mode ? { mode: search.mode, at: Date.now() } : null,
  )
  const control = meta?.control
  const remote: ScreenMode = (() => {
    if (!control) return 'clock'
    if (control.cycleSec && control.cycleModes.length) {
      const i = Math.max(0, Math.floor((now - control.at) / (control.cycleSec * 1000)))
      const start = Math.max(0, control.cycleModes.indexOf(control.mode ?? control.cycleModes[0]))
      return control.cycleModes[(start + i) % control.cycleModes.length]
    }
    return control.mode ?? 'clock'
  })()
  const mode = local && local.at > (control?.at ?? 0) ? local.mode : remote
  const pick = (m: ScreenMode) => setLocal({ mode: m, at: Date.now() })

  useKeys((k) => {
    const order = SCREEN_MODES.map((m) => m.id)
    const n = k === '0' ? 9 : Number(k) - 1
    if (n >= 0 && n < order.length) pick(order[n])
    else if (k === 'arrowright' || k === 'arrowleft')
      pick(order[(order.indexOf(mode) + (k === 'arrowright' ? 1 : order.length - 1)) % order.length])
    else if (k === 'f') toggleFullscreen()
  })

  const heartbeat = useMutation(api.screenView.heartbeat)
  useEvery(
    SCREEN_BEAT_MS,
    () => {
      if (meta) heartbeat({ token, mode, fullscreen: full }).catch((e) => console.warn('screen: heartbeat:', e))
    },
    `${Boolean(meta)}|${mode}|${full}`,
  )
  useReloadAfter(control?.reloadAt)
  useReloadOnDeploy(__BUILD_ID__)
  useFullscreenOnRequest(Boolean(control?.fullscreen), full)

  const tz = meta?.timezone ?? 'UTC'
  const t = zoned(now, tz)
  const flight = mode === 'clock' && (search.flight ?? search.host === true)
  const weekStart = flight ? t.date : addDays(t.date, -((weekdayOf(t.date) - (meta?.weekStartsOn ?? 1) + 7) % 7))
  const quarter = Math.floor(now / 900_000) * 900_000
  const view = useScreenPlan(meta ? token : null, t, weekStart, now)
  const previous = useLatest(view)
  const data = flight && view === undefined && previous?.day.date === t.date ? previous : view
  const health = useQuery(api.screenView.health, meta && BODY.includes(mode) ? { token, date: t.date } : 'skip')
  const training = useQuery(api.screenView.training, meta && mode === 'training' ? { token, at: quarter } : 'skip')

  if (meta === undefined) {
    return (
      <main className="screen-dark grid h-dvh place-items-center bg-black text-[3vmin] text-scr-ink-2" role="status">
        {online ? 'Connecting…' : 'Waiting for a connection…'}
      </main>
    )
  }
  if (meta === null || data === null || training === null || health === null) {
    return (
      <main className="screen-dark grid h-dvh place-items-center bg-scr-bg p-8 text-center text-scr-ink">
        <div>
          <p className="text-3xl font-[600]">This screen link no longer works.</p>
          <p className="mt-3 text-lg text-scr-ink-2">Make a new one in Lift, under Settings, Display screen.</p>
        </div>
      </main>
    )
  }

  const theme = control?.theme ?? 'dark'
  const night = theme === 'auto' && isNight(t, data)
  const light = theme === 'light' || (theme === 'auto' && t.h >= 7 && t.h < 19)
  const note = control && noteActive(control, now) ? control : null
  const minute = Math.floor(now / 60_000)
  const drift = { x: ((minute * 7) % 9) - 4, y: ((minute * 5) % 7) - 3 }
  const shade = screenShade(search.host === true, control, now)
  const classic = !night && (mode === 'clock' || mode === 'day' || mode === 'week')
  const bandH = Math.round(Math.max(84, Math.min(150, vp.h * 0.12)))
  const area = { w: vp.w, h: vp.h - (note && !night ? bandH : 0) }
  const pad = Math.round(Math.min(vp.w, vp.h) * 0.05)
  const face = isFace(meta?.face) ? meta.face : 'classic'

  return (
    <main
      className={`${night ? 'screen-night' : light ? 'screen-light' : 'screen-dark'} relative h-dvh overflow-hidden ${light ? 'bg-scr-bg' : 'bg-black'} text-scr-ink transition-colors duration-1000 ${pointer ? '' : 'cursor-none'}`}
    >
      {classic && data ? (
        <div className="flex h-full flex-col text-ink">
          {note && <NoteBand note={note} now={now} timeZone={tz} height={bandH} />}
          <div
            key={mode}
            className="scr-in min-h-0 w-full flex-1 transition-transform duration-[2000ms]"
            style={flight ? undefined : { transform: `translate(${drift.x}px, ${drift.y}px)` }}
          >
            {flight ? (
              <FlightView data={data} t={t} dial={search.dial} />
            ) : mode === 'clock' ? (
              <ClockView data={data} t={t} vp={area} name={meta?.name ?? null} face={face} />
            ) : mode === 'day' ? (
              <DayView data={data} t={t} vp={area} face={face} />
            ) : (
              <WeekView data={data} t={t} vp={area} />
            )}
          </div>
        </div>
      ) : (
        <div className="flex h-full flex-col text-ink" style={night ? undefined : { background: 'var(--scr-body-bg)' }}>
          {note && !night && <NoteBand note={note} now={now} timeZone={tz} height={bandH} />}
          <div
            key={night ? 'night' : mode}
            className="scr-in min-h-0 flex-1 transition-transform duration-[2000ms]"
            style={{ padding: pad, transform: `translate(${drift.x}px, ${drift.y}px)` }}
          >
            <FrameProvider w={area.w - 2 * pad} h={area.h - 2 * pad}>
              {!data || night ? (
                <NightView data={data ?? undefined} t={t} />
              ) : (
                <View mode={mode} data={data} health={health} training={training} t={t} />
              )}
            </FrameProvider>
          </div>
        </div>
      )}
      {!online && !night && (
        <div role="status" className="absolute inset-x-0 bottom-0 text-center text-[2.2vmin] text-scr-ink-2">
          Offline · reconnecting…
        </div>
      )}
      {shade > 0 && <div className="pointer-events-none absolute inset-0 bg-black" style={{ opacity: shade }} />}
      {control?.fullscreen && !full && pointer && (
        <div className="pointer-events-none absolute inset-x-0 top-[10vh] flex justify-center">
          <div className="rounded-xl bg-scr-bg px-4 py-2 text-[2.5vmin] text-scr-ink-2">
            Tap or press any key for full screen
          </div>
        </div>
      )}
      <nav
        aria-label="Screen view"
        className={`absolute bottom-6 left-1/2 flex w-max max-w-[96vw] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-2xl bg-scr-bg p-1.5 transition-opacity duration-500 has-[:focus-visible]:opacity-100 ${pointer ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      >
        {SCREEN_MODES.map(({ id, label }) => (
          <button
            key={id}
            onClick={() => pick(id)}
            aria-pressed={mode === id}
            className={`h-11 rounded-xl px-3 text-sm font-[600] ${mode === id ? 'bg-scr-rule text-scr-ink' : 'text-scr-ink-2 hover:text-scr-ink'}`}
          >
            {label}
          </button>
        ))}
        <button
          onClick={toggleFullscreen}
          className="grid size-11 place-items-center text-scr-ink-2 hover:text-scr-ink"
          aria-label={full ? 'Exit full screen' : 'Full screen'}
        >
          {full ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
        </button>
      </nav>
    </main>
  )
}

function View({
  mode,
  data,
  health,
  training,
  t,
}: {
  mode: ScreenMode
  data: ViewData
  health: HealthData | null | undefined
  training: TrainingData | null | undefined
  t: Zoned
}) {
  if (mode === 'focus') return <FocusView data={data} t={t} />
  if (mode === 'training')
    return training ? <TrainingView tr={training} data={data} t={t} /> : <NightView t={t} data={undefined} />
  if (!health) return <NightView t={t} data={undefined} />
  if (mode === 'recovery') return <RecoveryView h={health} t={t} />
  if (mode === 'sleep') return <SleepView h={health} t={t} />
  if (mode === 'strain') return <StrainView h={health} t={t} />
  if (mode === 'trends') return <TrendsView h={health} t={t} />
  return <HealthView h={health} data={data} t={t} />
}
