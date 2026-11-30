import { useMutation, useQuery } from 'convex/react'
import { Check, ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Sheet } from '#/components/Sheet'
import { tap } from '#/lib/haptics'
import { useMe } from '#/lib/me'
import { dateKey } from '#/lib/time'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'
import { ClockFace, FACES, isFace, type FaceId } from './ClockFaces'
import { toFaceBlocks } from './parts'

const nameOf = (id: string | null | undefined) => FACES.find((f) => f.id === id)?.name ?? 'Classic'

/** Settings row: pick the clock face for Today and for the wall screen. */
export function ClockFaceRow() {
  const me = useMe()
  const [open, setOpen] = useState(false)
  const today = nameOf(me.profile?.clockFace)
  const screen = nameOf(me.profile?.screenFace)
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="press flex min-h-14 w-full items-center gap-3 border-b border-line text-left"
      >
        <span className="flex-1 text-[16px]">Clock style</span>
        <span className="text-[14px] text-muted">{today === screen ? today : `${today} · ${screen}`}</span>
        <ChevronRight aria-hidden className="size-4 text-muted" />
      </button>
      <ClockFaceSheet open={open} onClose={() => setOpen(false)} />
    </>
  )
}

export function ClockFaceSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const me = useMe()
  const update = useMutation(api.profile.update)
  const [target, setTarget] = useState<'today' | 'screen'>('today')
  const now = useNow(1000, open)
  const day = useQuery(api.planner.day, open ? { date: dateKey(now) } : 'skip')
  const blocks = useMemo(() => (day ? toFaceBlocks(day.blocks) : []), [day])
  const d = new Date(now)
  const nowMin = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60
  const current: FaceId = (() => {
    const v = target === 'today' ? me.profile?.clockFace : me.profile?.screenFace
    return isFace(v) ? v : 'classic'
  })()
  const pick = async (id: FaceId) => {
    tap('success')
    try {
      await update(target === 'today' ? { clockFace: id } : { screenFace: id })
      toast(`${nameOf(id)} on ${target === 'today' ? 'Today' : 'the wall screen'}`)
    } catch {
      toast('Could not save.', { tone: 'error' })
    }
  }
  const dateLabel = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(now)

  return (
    <Sheet open={open} onClose={onClose} title="Clock style" size="tall">
      <div className="pb-4">
        <div role="tablist" className="mb-4 grid grid-cols-2 rounded-full bg-raised p-1">
          {(['today', 'screen'] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={target === t}
              onClick={() => setTarget(t)}
              className={`press h-9 rounded-full text-[13.5px] font-[600] ${target === t ? 'bg-ink text-black' : 'text-muted'}`}
            >
              {t === 'today' ? 'Today' : 'Wall screen'}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {FACES.map((f) => {
            const on = current === f.id
            return (
              <button
                key={f.id}
                onClick={() => void pick(f.id)}
                aria-pressed={on}
                className={`press overflow-hidden rounded-[20px] bg-black text-left transition-shadow ${on ? 'shadow-[0_0_0_2px_var(--color-accent)]' : 'shadow-[inset_0_0_0_1px_var(--color-line)]'}`}
              >
                <div className="pointer-events-none flex justify-center px-2 pt-3">
                  <ClockFace
                    face={f.id}
                    blocks={blocks}
                    busy={day?.busy ?? []}
                    nowMin={nowMin}
                    size={142}
                    dateLabel={dateLabel}
                  />
                </div>
                <div className="flex items-center gap-2 px-3 pb-3 pt-2">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-[620]">{f.name}</span>
                    <span className="block truncate text-[11.5px] leading-4 text-subtle">{f.blurb}</span>
                  </span>
                  {on && <Check className="size-4 shrink-0 text-accent" strokeWidth={2.6} />}
                </div>
              </button>
            )
          })}
        </div>
      </div>
    </Sheet>
  )
}
