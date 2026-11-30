import { BellOff, Dumbbell, Headphones, MessageSquareText, Phone, type LucideIcon } from 'lucide-react'
import { alpha, clock, duration } from './colors'

export type NoteTone = 'focus' | 'call' | 'gym' | 'dnd' | 'custom'

/** The kinds of note you can put on the screen: each has its own colour, icon and default words. */
export const NOTE_TONES: Record<
  NoteTone,
  { label: string; text: string; color: string; icon: LucideIcon; live?: boolean }
> = {
  focus: { label: 'Deep work', text: "Deep work · please don't disturb", color: '#a48bff', icon: Headphones },
  call: { label: 'On a call', text: 'On a call', color: '#ff6b6b', icon: Phone, live: true },
  gym: { label: 'At the gym', text: 'At the gym · back soon', color: '#4fc98f', icon: Dumbbell },
  dnd: { label: 'Do not disturb', text: 'Do not disturb', color: '#f6c945', icon: BellOff },
  custom: { label: 'Note', text: '', color: '#b8f4d0', icon: MessageSquareText },
}

export type ScreenNote = {
  note: string | null
  noteTone: NoteTone | null
  noteSince: number | null
  noteUntil: number | null
}

/** The note is showing (set, and its end time hasn't passed). */
export const noteActive = (n: ScreenNote | null | undefined, now: number): n is ScreenNote & { note: string } =>
  Boolean(n?.note) && !(n!.noteUntil && n!.noteUntil <= now)

/** Minutes since local midnight for an epoch, in the given time zone (the screen shows the owner's clock). */
function minutesIn(at: number, timeZone?: string) {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at)
  return Number(p.find((x) => x.type === 'hour')?.value) * 60 + Number(p.find((x) => x.type === 'minute')?.value)
}

/**
 * The note as the wall screen shows it: a full-width band above everything else,
 * icon, words, "until 10:00 · 42 min left" and a progress line when it has an end.
 */
export function NoteBand({
  note,
  now,
  timeZone,
  height,
}: {
  note: ScreenNote & { note: string }
  now: number
  timeZone?: string
  height: number
}) {
  const tone = NOTE_TONES[note.noteTone ?? 'custom']
  const Icon = tone.icon
  const left = note.noteUntil ? Math.max(0, note.noteUntil - now) : null
  const progress =
    note.noteUntil && note.noteSince
      ? Math.min(1, (now - note.noteSince) / Math.max(1, note.noteUntil - note.noteSince))
      : null
  const u = height / 6
  return (
    <div
      role="status"
      className="relative flex shrink-0 animate-[rise_500ms_var(--ease-out)_both] items-center overflow-hidden px-[3.5vw]"
      style={{
        height,
        background: `linear-gradient(100deg, ${alpha(tone.color, 0.24)}, ${alpha(tone.color, 0.07)} 70%)`,
        borderBottom: `1px solid ${alpha(tone.color, 0.35)}`,
      }}
    >
      <span
        className="grid shrink-0 place-items-center rounded-full"
        style={{ width: u * 3.4, height: u * 3.4, background: alpha(tone.color, 0.2), color: tone.color }}
      >
        <Icon style={{ width: u * 1.7, height: u * 1.7 }} strokeWidth={2} />
      </span>
      <div className="ml-[2vw] min-w-0 flex-1">
        <div
          className="flex items-center gap-2 font-[700] uppercase tracking-[0.14em]"
          style={{ color: tone.color, fontSize: u * 0.72 }}
        >
          {tone.live && (
            <span className="relative flex" style={{ width: u * 0.6, height: u * 0.6 }}>
              <span
                className="absolute inline-flex size-full animate-ping rounded-full opacity-70"
                style={{ background: tone.color }}
              />
              <span className="relative inline-flex size-full rounded-full" style={{ background: tone.color }} />
            </span>
          )}
          {tone.label}
        </div>
        <div className="truncate font-[660] leading-tight tracking-[-0.025em] text-ink" style={{ fontSize: u * 1.75 }}>
          {note.note}
        </div>
      </div>
      {left !== null && (
        <div className="ml-6 shrink-0 text-right">
          <div className="num font-[650] leading-none text-ink" style={{ fontSize: u * 1.5 }}>
            until {clock(minutesIn(note.noteUntil!, timeZone))}
          </div>
          <div className="num mt-1.5 text-ink/70" style={{ fontSize: u * 0.8 }}>
            {duration(Math.max(1, Math.ceil(left / 60_000)))} left
          </div>
        </div>
      )}
      {progress !== null && (
        <div className="absolute inset-x-0 bottom-0 h-[3px]" style={{ background: alpha(tone.color, 0.15) }}>
          <div
            className="h-full transition-[width] duration-1000"
            style={{ width: `${progress * 100}%`, background: tone.color }}
          />
        </div>
      )}
    </div>
  )
}
