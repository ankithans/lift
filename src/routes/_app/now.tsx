import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { Check, Pause, Play, X } from 'lucide-react'
import { useEffect } from 'react'
import { fmtClock } from '#/lib/format'
import { focusSeconds, taskHandlers, useTaskBoard, useTaskMutations, useToday } from '#/components/TaskRow'
import { useNow } from '#/lib/useNow'

export const Route = createFileRoute('/_app/now')({
  head: () => ({ meta: [{ title: 'Now · Lift' }] }),
  component: Now,
})

/** Full-screen focus on one task: the running one, or the next up. */
function Now() {
  const today = useToday()
  const board = useTaskBoard(today)
  const handlers = taskHandlers(today, useTaskMutations())
  const navigate = useNavigate()
  const now = useNow(1000)
  const running = board?.today.find((t) => t.startedAt)
  const task = running ?? board?.today[0]
  const then = board?.today.find((t) => t !== task)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && navigate({ to: '/today' })
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  // Keep the screen awake while a task is running.
  const runningId = running?._id
  useEffect(() => {
    if (!runningId || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let released = false
    const acquire = () => {
      if (document.visibilityState !== 'visible') return
      navigator.wakeLock
        .request('screen')
        .then((l) => {
          if (released) l.release().catch(() => {})
          else lock = l
        })
        .catch(() => {})
    }
    acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => {
      released = true
      document.removeEventListener('visibilitychange', acquire)
      lock?.release().catch(() => {})
    }
  }, [runningId])

  return (
    <main className="mx-auto flex min-h-dvh max-w-[640px] flex-col px-5 pb-[calc(var(--safe-bottom)+24px)] pt-[calc(var(--safe-top)+8px)]">
      <div className="flex h-14 items-center">
        <Link to="/today" className="icon-btn -ml-2 size-12" aria-label="Back to Today">
          <X className="size-6" strokeWidth={1.8} />
        </Link>
      </div>
      {board === undefined ? null : task ? (
        <>
          <div className="flex flex-1 flex-col justify-center">
            <div className={`t-eyebrow ${running ? 'text-accent' : 'text-muted'}`}>{running ? 'Now' : 'Next up'}</div>
            <h1 className="mt-3 break-words text-[34px] font-[650] leading-[40px] tracking-[-0.03em]">{task.title}</h1>
            {task.note && <p className="mt-3 text-[18px] leading-[26px] text-muted">→ {task.note}</p>}
            <div
              className={`num mt-10 text-[56px] font-[600] leading-none tracking-[-0.02em] ${running ? 'text-ink' : 'text-faint'}`}
              role="timer"
              aria-label="Focus time"
            >
              {fmtClock(focusSeconds(task, now))}
            </div>
          </div>
          <div className="space-y-3">
            {running ? (
              <div className="flex gap-3">
                <button
                  onClick={() => {
                    handlers.toggle(task)
                    navigate({ to: '/today' })
                  }}
                  className="btn btn-primary flex-1"
                >
                  <Check className="size-5" strokeWidth={2.6} aria-hidden /> Done
                </button>
                <button onClick={() => handlers.stop(task)} className="btn btn-secondary">
                  <Pause className="size-[18px] fill-current" aria-hidden /> Pause
                </button>
              </div>
            ) : (
              <button onClick={() => handlers.start(task)} className="btn btn-primary w-full">
                <Play className="size-[18px] fill-current" aria-hidden /> Start
              </button>
            )}
            {then && <p className="text-center text-[14px] text-subtle">Then: {then.title}</p>}
          </div>
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <p className="text-[17px] text-muted">Nothing planned for today.</p>
          <Link to="/today" className="btn btn-secondary mt-6">
            Add a task
          </Link>
        </div>
      )}
    </main>
  )
}
