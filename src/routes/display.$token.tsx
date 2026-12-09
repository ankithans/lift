import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { api } from '../../convex/_generated/api'
import { DisplayBoard, STAGE } from '#/components/partners/DisplayBoard'
import { BOARD_EVERY_MS } from '#/components/partners/parts'
import { useOnline } from '#/lib/convex'
import { timeBucket, useLatest } from '#/lib/hooks/latest'
import { useEvery, useReloadOnDeploy, useViewport, useWakeLock } from '#/lib/hooks/screen'
import { useNow } from '#/lib/useNow'

declare const __BUILD_ID__: string

const SEEN_EVERY_MS = 5 * 60_000

export const Route = createFileRoute('/display/$token')({
  head: () => ({ meta: [{ title: 'Lift · Partners' }, { name: 'robots', content: 'noindex' }] }),
  component: Display,
})

function Display() {
  const { token } = Route.useParams()
  const now = useNow(5000)
  const vp = useViewport()
  const online = useOnline()
  const view = useLatest(useQuery(api.partnersDisplay.view, { token, at: timeBucket(now, BOARD_EVERY_MS) }))
  const seen = useMutation(api.partnersDisplay.seen)
  useWakeLock()
  useReloadOnDeploy(__BUILD_ID__)
  useEvery(
    SEEN_EVERY_MS,
    () => {
      if (view) seen({ token }).catch((e: unknown) => console.warn('display: seen:', e))
    },
    Boolean(view),
  )

  if (view === null)
    return (
      <main className="screen-dark grid h-dvh place-items-center bg-scr-bg p-8 text-center text-scr-ink">
        <div data-testid="display-dead">
          <p className="text-3xl font-[600]">This big-screen link no longer works.</p>
          <p className="mt-3 text-lg text-scr-ink-2">Make a new one in Lift, under Partners, Big screens.</p>
        </div>
      </main>
    )

  const minute = Math.floor(now / 60_000)
  const drift = { x: ((minute * 7) % 9) - 4, y: ((minute * 5) % 7) - 3 }
  const scale = Math.min(vp.w / STAGE.w, vp.h / STAGE.h)

  return (
    <main className="screen-dark relative h-dvh cursor-none overflow-hidden bg-black text-scr-ink">
      <div
        className="absolute left-1/2 top-1/2 transition-transform duration-[2000ms]"
        style={{
          width: STAGE.w,
          height: STAGE.h,
          background: 'var(--scr-body-bg)',
          transform: `translate(-50%, -50%) translate(${drift.x}px, ${drift.y}px) scale(${scale})`,
        }}
      >
        {view && <DisplayBoard view={view} now={now} online={online} />}
      </div>
    </main>
  )
}
