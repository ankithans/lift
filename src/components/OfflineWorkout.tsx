import { WhoopOfflineSummary } from '#/components/whoop/WhoopOffline'
import { CloudOff } from 'lucide-react'
import { fmtWeight, type Unit } from '#/lib/format'
import { readWorkout } from '#/lib/outbox'

/** Shown when the workout page opens with no connection: the last saved state, read-only. */
export function OfflineWorkout({ owner, unit = 'kg' }: { owner?: string; unit?: Unit }) {
  const snap = readWorkout(owner)
  return (
    <main className="page pt-10">
      <div role="status" className="flex items-start gap-3 rounded-[18px] bg-warning/10 p-4 text-warning">
        <CloudOff aria-hidden className="mt-0.5 size-5 shrink-0" />
        <div>
          <div className="text-[15px] font-[650]">You’re offline</div>
          <p className="mt-0.5 text-[14px] leading-5 text-warning/90">
            {owner
              ? 'Saved sets will sync when you reconnect.'
              : 'Reconnect to confirm your account and see your workout.'}
          </p>
        </div>
      </div>
      {owner && <WhoopOfflineSummary owner={owner} />}
      {snap ? (
        <section className="mt-6">
          <h1 className="t-screen">{snap.title}</h1>
          <ul className="mt-4 space-y-3">
            {snap.exercises.map((we) => (
              <li key={we._id} className="card px-4 py-3">
                <div className="text-[16px] font-[600]">{we.exercise.name}</div>
                <div className="num mt-1 text-[14px] text-muted">
                  {we.sets
                    .map((s) =>
                      s.done
                        ? `${s.weightKg ? fmtWeight(s.weightKg, unit) + '×' : ''}${s.reps ?? (s.durationSec ? s.durationSec + 's' : '—')} ✓`
                        : '·',
                    )
                    .join('   ')}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : owner ? (
        <p className="mt-6 text-muted">No saved workout on this device yet.</p>
      ) : null}
      <button onClick={() => location.reload()} className="btn btn-secondary mt-6 w-full">
        Try again
      </button>
    </main>
  )
}
