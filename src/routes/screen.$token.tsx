import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { Maximize, Minimize } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../convex/_generated/api'
import { isFace } from '#/components/plan/ClockFaces'
import { NOTE_TONES, NoteBand, noteActive } from '#/components/plan/screenNotes'
import {
  HealthView,
  RecoveryView,
  SleepView,
  StrainView,
  TrainingView,
  TrendsView,
} from '#/components/screen/BodyViews'
import { HOST_FRESH_MS, SCREEN_MODES, isScreenMode, type ScreenMode } from '#/components/screen/modes'
import {
  addDays,
  hm,
  weekdayOf,
  zoned,
  type Box,
  type HealthData,
  type TrainingData,
  type ViewData,
  type Zoned,
} from '#/components/screen/parts'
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
import { useNow } from '#/lib/useNow'

declare const __BUILD_ID__: string

const BODY: ScreenMode[] = ['health', 'recovery', 'sleep', 'strain', 'trends']

export const Route = createFileRoute('/screen/$token')({
  head: () => ({ meta: [{ title: 'Lift · Screen' }, { name: 'robots', content: 'noindex' }] }),
  validateSearch: (s: Record<string, unknown>): { mode?: ScreenMode } => ({
    mode: isScreenMode(s.mode) ? s.mode : undefined,
  }),
  component: Screen,
})

function Screen() {
  const { token } = Route.useParams()
  const search = Route.useSearch()
  const meta = useQuery(api.screenView.meta, { token })
  const now = useNow(2000)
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
    60_000,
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
  const weekStart = addDays(t.date, -((weekdayOf(t.date) - (meta?.weekStartsOn ?? 1) + 7) % 7))
  const quarter = Math.floor(now / 900_000) * 900_000
  const data = useQuery(
    api.screenView.view,
    meta ? { token, date: t.date, weekStart, nowMin: Math.floor(t.minutes / 15) * 15, at: quarter } : 'skip',
  )
  const health = useQuery(api.screenView.health, meta && BODY.includes(mode) ? { token, date: t.date } : 'skip')
  const training = useQuery(api.screenView.training, meta && mode === 'training' ? { token, at: quarter } : 'skip')

  if (meta === null) {
    return (
      <main className="screen-dark grid h-dvh place-items-center bg-scr-bg p-8 text-center text-scr-ink">
        <div>
          <p className="text-3xl font-[600]">This screen link no longer works.</p>
          <p className="mt-3 text-lg text-scr-ink-2">Make a new one in Lift, under Settings, Display screen.</p>
        </div>
      </main>
    )
  }

  const theme = control?.theme ?? 'auto'
  const night = theme === 'auto' && meta !== undefined && isNight(t, data)
  const light = meta !== undefined && (theme === 'light' || (theme === 'auto' && t.h >= 7 && t.h < 19))
  const land = vp.w > vp.h * 1.1
  const W = land ? 1920 : 1080
  const H = land ? 1080 : 1920
  const scale = Math.min(vp.w / W, vp.h / H)
  const note = control && noteActive(control, now) ? control : null
  const box: Box = { w: W - (land ? 192 : 144), h: H - (land ? 144 : 192) - (note ? 136 : 0), land }
  const minute = Math.floor(now / 60_000)
  const drift = { x: ((minute * 7) % 9) - 4, y: ((minute * 5) % 7) - 3 }
  const hosted = control?.hostSeenAt != null && now - control.hostSeenAt < HOST_FRESH_MS
  const shade = !hosted && control?.brightness != null ? (1 - control.brightness / 100) * 0.9 : 0
  const classic = !night && (mode === 'clock' || mode === 'day' || mode === 'week')
  const bandH = Math.round(Math.max(84, Math.min(150, vp.h * 0.12)))
  const area = { w: vp.w, h: vp.h - (note ? bandH : 0) }
  const face = isFace(meta?.face) ? meta.face : 'classic'

  return (
    <main
      className={`${night ? 'screen-night' : light ? 'screen-light' : 'screen-dark'} relative h-dvh overflow-hidden ${classic && !light ? 'bg-black' : 'bg-scr-bg'} text-scr-ink transition-colors duration-1000 ${pointer ? '' : 'cursor-none'}`}
    >
      {classic && data ? (
        <div className="flex h-full flex-col text-ink">
          {note && <NoteBand note={note} now={now} timeZone={tz} height={bandH} />}
          <div
            key={mode}
            className="scr-in min-h-0 w-full flex-1 transition-transform duration-[2000ms]"
            style={{ transform: `translate(${drift.x}px, ${drift.y}px)` }}
          >
            {mode === 'clock' ? (
              <ClockView data={data} t={t} vp={area} name={meta?.name ?? null} face={face} />
            ) : mode === 'day' ? (
              <DayView data={data} t={t} vp={area} face={face} />
            ) : (
              <WeekView data={data} t={t} vp={area} />
            )}
          </div>
        </div>
      ) : (
        <div
          className="absolute left-1/2 top-1/2 flex flex-col"
          style={{
            width: W,
            height: H,
            padding: land ? '72px 96px' : '96px 72px',
            transform: `translate(-50%, -50%) scale(${scale}) translate(${drift.x}px, ${drift.y}px)`,
          }}
        >
          {note && !night && <NoteLine note={note} tz={tz} />}
          <div key={night ? 'night' : mode} className="scr-in min-h-0 flex-1">
            {!data ? (
              <div className="grid h-full place-items-center">
                <div className="num text-scr-dial font-[600] tracking-[-0.045em]">{hm(t.minutes)}</div>
              </div>
            ) : night ? (
              <NightView data={data} t={t} />
            ) : (
              <View mode={mode} data={data} health={health} training={training} t={t} box={box} />
            )}
          </div>
        </div>
      )}
      {shade > 0 && <div className="pointer-events-none absolute inset-0 bg-black" style={{ opacity: shade }} />}
      {control?.fullscreen && !full && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[10vh] flex justify-center">
          <div className="text-xl text-scr-ink-2">Tap or press any key for full screen</div>
        </div>
      )}
      <nav
        aria-label="Screen view"
        className={`absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-1 bg-scr-bg p-1.5 transition-opacity duration-500 ${pointer ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      >
        {SCREEN_MODES.map(({ id, label }) => (
          <button
            key={id}
            onClick={() => pick(id)}
            aria-pressed={mode === id}
            className={`h-11 px-4 text-sm font-[600] ${mode === id ? 'text-scr-ink' : 'text-scr-ink-3 hover:text-scr-ink-2'}`}
          >
            {label}
          </button>
        ))}
        <button
          onClick={toggleFullscreen}
          className="grid size-11 place-items-center text-scr-ink-3 hover:text-scr-ink"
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
  box,
}: {
  mode: ScreenMode
  data: ViewData
  health: HealthData | null | undefined
  training: TrainingData | null | undefined
  t: Zoned
  box: Box
}) {
  if (mode === 'focus') return <FocusView data={data} t={t} box={box} />
  if (mode === 'training') return training ? <TrainingView tr={training} data={data} t={t} box={box} /> : null
  if (!health) return null
  if (mode === 'recovery') return <RecoveryView h={health} t={t} box={box} />
  if (mode === 'sleep') return <SleepView h={health} t={t} box={box} />
  if (mode === 'strain') return <StrainView h={health} t={t} box={box} />
  if (mode === 'trends') return <TrendsView h={health} t={t} box={box} />
  return <HealthView h={health} data={data} t={t} box={box} />
}

function NoteLine({
  note,
  tz,
}: {
  note: { note: string | null; noteTone: keyof typeof NOTE_TONES | null; noteUntil: number | null }
  tz: string
}) {
  const tone = NOTE_TONES[note.noteTone ?? 'custom']
  return (
    <div className="mb-10 flex h-[96px] items-center gap-8">
      <span className="h-16 w-2 shrink-0" style={{ background: tone.color }} />
      <span className="min-w-0 flex-1 truncate text-scr-body font-[600]">{note.note}</span>
      {note.noteUntil && (
        <span className="num text-scr-label text-scr-ink-2">until {hm(zoned(note.noteUntil, tz).minutes)}</span>
      )}
    </div>
  )
}
