import { useAction, useMutation, useQuery } from 'convex/react'
import {
  ChevronRight,
  Copy,
  ExternalLink,
  Maximize,
  Minimize,
  MonitorSmartphone,
  RefreshCw,
  RotateCw,
  Sun,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Sheet } from '#/components/Sheet'
import { tap } from '#/lib/haptics'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'
import { useKeptQuery } from '#/lib/kept'
import { HOST_FRESH_MS, SCREEN_MODES, SCREEN_THEMES, type ScreenMode } from '#/components/screen/modes'
import { alpha, clock, duration } from './colors'
import { NOTE_TONES, noteActive, type NoteTone } from './screenNotes'

const LEVELS = [10, 30, 60, 100]
const ROTATE: { value: number | null; label: string }[] = [
  { value: null, label: 'Off' },
  { value: 30, label: '30s' },
  { value: 60, label: '1 min' },
  { value: 300, label: '5 min' },
]

/** Settings row for the display screen. */
export function ScreenLinkRow() {
  const link = useQuery(api.screen.myLink)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="press flex min-h-14 w-full items-center gap-3 border-b border-line text-left"
      >
        <span className="flex-1 text-[16px]">Display screen</span>
        <span className="text-[14px] text-muted">
          {link === undefined ? '…' : link ? <LiveLabel seenAt={link.seenAt} /> : 'Off'}
        </span>
        <ChevronRight aria-hidden className="size-4 text-muted" />
      </button>
      <ScreenSheet open={open} onClose={() => setOpen(false)} />
    </>
  )
}

/** Header button that opens the remote; only shown once a screen link exists. */
export function ScreenRemoteButton() {
  const link = useKeptQuery(api.screen.myLink, {})
  const [open, setOpen] = useState(false)
  const now = useNow(30_000)
  if (!link) return null
  const live = link.seenAt !== null && now - link.seenAt < 3 * 60_000
  return (
    <>
      <button className="icon-btn relative" aria-label="Screen remote" onClick={() => setOpen(true)}>
        <MonitorSmartphone className="size-5" />
        {live && <span className="absolute right-2.5 top-2.5 size-2 rounded-full bg-accent" />}
      </button>
      <ScreenSheet open={open} onClose={() => setOpen(false)} />
    </>
  )
}

function LiveLabel({ seenAt }: { seenAt: number | null }) {
  const now = useNow(30_000)
  if (seenAt !== null && now - seenAt < 3 * 60_000) return <span className="text-accent">Live</span>
  return <>On</>
}

function ScreenSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const link = useQuery(api.screen.myLink)
  const create = useAction(api.screen.createLink)
  const revoke = useMutation(api.screen.revokeLink)
  const control = useMutation(api.screen.control)
  const now = useNow(15_000)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<null | 'new' | 'off'>(null)
  const [manage, setManage] = useState(false)
  useEffect(() => {
    if (open) {
      setConfirm(null)
    }
  }, [open])
  const url = link ? `${location.origin}/screen/${link.token}` : ''
  const live = link?.seenAt != null && now - link.seenAt < 3 * 60_000
  const showing = (live ? link?.seenMode : null) ?? link?.mode ?? 'clock'

  const send = async (patch: Parameters<typeof control>[0]) => {
    tap()
    try {
      await control(patch)
    } catch {
      toast('Could not reach the screen.', { tone: 'error' })
    }
  }
  const make = async () => {
    setBusy(true)
    try {
      await create({})
      setConfirm(null)
      toast('Screen link ready')
    } catch {
      toast('Could not create the link.', { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  const copy = () =>
    navigator.clipboard.writeText(url).then(
      () => toast('Link copied'),
      () => toast('Copy failed. Select the link and copy it.', { tone: 'error' }),
    )

  return (
    <Sheet open={open} onClose={onClose} title="Display screen" size={link ? 'tall' : 'auto'}>
      {!link ? (
        <div className="pb-2">
          <div className="flex gap-3">
            <MonitorSmartphone className="mt-0.5 size-5 shrink-0 text-accent" />
            <p className="text-[15px] leading-6 text-muted">
              A live, full-screen view of your day for a monitor, TV or spare tablet: the 24-hour clock, your day, or
              the week. Once it's open you control it from here.
            </p>
          </div>
          <button
            className="btn btn-primary mt-6 w-full"
            disabled={busy || link === undefined}
            onClick={() => void make()}
          >
            {busy ? 'Creating…' : 'Create screen link'}
          </button>
        </div>
      ) : (
        <div className="pb-4">
          <div className="flex items-center gap-2 text-[13px]">
            <span className={`size-2 rounded-full ${live ? 'bg-accent' : 'bg-faint'}`} />
            <span className={live ? 'text-ink' : 'text-muted'}>
              {live
                ? `Screen is live · showing ${showing}${link.seenFullscreen ? ' · full screen' : ''}`
                : link.seenAt
                  ? `Screen last seen ${new Date(link.seenAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`
                  : 'No screen has opened the link yet'}
            </span>
          </div>

          {(['plan', 'body'] as const).map((group) => (
            <div key={group}>
              <h3 className="mb-2 mt-5 text-sm font-[550] text-muted">{group === 'plan' ? 'Your day' : 'Your body'}</h3>
              <div className={`grid gap-2 ${group === 'plan' ? 'grid-cols-4' : 'grid-cols-3'}`}>
                {SCREEN_MODES.filter((m) => m.group === group).map(({ id, label, icon: Icon }) => {
                  const on = showing === id
                  return (
                    <button
                      key={id}
                      onClick={() => void send({ mode: id })}
                      aria-pressed={on}
                      className={`press flex h-[68px] flex-col items-center justify-center gap-1.5 rounded-2xl text-[14px] font-[600] ${on ? 'bg-ink text-black' : 'bg-raised text-ink'}`}
                    >
                      <Icon className="size-5" />
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}

          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              onClick={() => void send({ fullscreen: !link.fullscreen })}
              aria-pressed={link.fullscreen}
              className={`press flex h-12 items-center justify-center gap-2 rounded-2xl text-[14px] font-[600] ${link.fullscreen ? 'bg-ink text-black' : 'bg-raised text-ink'}`}
            >
              {link.fullscreen ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
              {link.fullscreen ? 'Exit full screen' : 'Full screen'}
            </button>
            <button
              onClick={() => void send({ reload: true }).then(() => toast('Reloading the screen'))}
              className="press flex h-12 items-center justify-center gap-2 rounded-2xl bg-raised text-[14px] font-[600] text-ink"
            >
              <RotateCw className="size-4" /> Reload screen
            </button>
          </div>
          {link.fullscreen && live && !link.seenFullscreen && (
            <p className="mt-2 text-xs leading-[18px] text-subtle">
              The screen is asking for one tap or keypress: browsers only go full screen from a touch on that device.
            </p>
          )}

          <h3 className="mb-2 mt-5 text-sm font-[550] text-muted">Rotate views</h3>
          <div className="grid grid-cols-4 gap-2">
            {ROTATE.map((r) => (
              <button
                key={String(r.value)}
                onClick={() => void send({ cycleSec: r.value })}
                className="chip h-10 justify-center"
                data-on={(link.cycleSec ?? null) === r.value}
              >
                {r.label}
              </button>
            ))}
          </div>
          {link.cycleSec !== null && <CyclePicker modes={link.cycleModes} send={send} />}

          <h3 className="mb-2 mt-6 text-sm font-[550] text-muted">Brightness</h3>
          <Brightness link={link} now={now} send={send} />

          <h3 className="mb-2 mt-6 text-sm font-[550] text-muted">Theme</h3>
          <div className="grid grid-cols-3 gap-2">
            {SCREEN_THEMES.map((th) => (
              <button
                key={th.id}
                onClick={() => void send({ theme: th.id })}
                className="chip h-10 justify-center"
                data-on={link.theme === th.id}
              >
                {th.label}
              </button>
            ))}
          </div>
          {link.theme === 'auto' && (
            <p className="mt-2 text-xs leading-[18px] text-subtle">Light from 7:00 to 19:00, dark at night.</p>
          )}

          <h3 className="mb-2 mt-6 text-sm font-[550] text-muted">Status on the screen</h3>
          <NoteComposer link={link} send={send} />

          <button
            onClick={() => setManage((m) => !m)}
            className="press mt-4 flex min-h-11 w-full items-center gap-2 text-left text-[14px] text-muted"
          >
            <ChevronRight className={`size-4 transition-transform ${manage ? 'rotate-90' : ''}`} /> Screen link
          </button>
          {manage && (
            <div className="mt-1">
              <div className="rounded-2xl bg-raised p-3">
                <div className="num select-all break-all text-[13px] leading-5 text-ink">{url}</div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button className="btn btn-secondary" onClick={() => void copy()}>
                  <Copy className="size-4" /> Copy
                </button>
                <a className="btn btn-secondary" href={url} target="_blank" rel="noreferrer">
                  <ExternalLink className="size-4" /> Open
                </a>
              </div>
              <p className="mt-3 text-[12.5px] leading-5 text-subtle">
                No sign-in needed on the screen, so treat the link like a key: anyone with it can see your plan (they
                can't change anything).
              </p>
              {confirm && (
                <p className="mt-4 text-[14px] leading-5 text-muted">
                  {confirm === 'new'
                    ? 'The current link stops working on every screen that has it open.'
                    : 'Every screen using this link goes blank until you make a new one.'}
                </p>
              )}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  className="btn btn-ghost border border-line-strong text-ink"
                  disabled={busy}
                  onClick={() => (confirm === 'new' ? void make() : setConfirm('new'))}
                >
                  <RefreshCw className="size-4" /> {confirm === 'new' ? 'Make new link' : 'New link'}
                </button>
                <button
                  className="btn btn-ghost border border-line-strong text-danger"
                  disabled={busy}
                  onClick={async () => {
                    if (confirm !== 'off') return setConfirm('off')
                    await revoke({})
                    setConfirm(null)
                    toast('Screen link turned off')
                  }}
                >
                  {confirm === 'off' ? 'Turn off now' : 'Turn off'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </Sheet>
  )
}

const LENGTHS: { min: number | null; label: string }[] = [
  { min: null, label: 'Until I clear it' },
  { min: 30, label: '30 min' },
  { min: 60, label: '1 hour' },
  { min: 120, label: '2 hours' },
]

type LinkState = NonNullable<ReturnType<typeof useQuery<typeof api.screen.myLink>>>
type Send = (p: Parameters<ReturnType<typeof useMutation<typeof api.screen.control>>>[0]) => Promise<void>

function CyclePicker({ modes, send }: { modes: ScreenMode[]; send: Send }) {
  const toggle = (id: ScreenMode) => {
    const next = modes.includes(id) ? modes.filter((m) => m !== id) : [...modes, id]
    if (next.length) void send({ cycleModes: SCREEN_MODES.map((m) => m.id).filter((m) => next.includes(m)) })
  }
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {SCREEN_MODES.map((m) => (
        <button key={m.id} className="chip h-9" data-on={modes.includes(m.id)} onClick={() => toggle(m.id)}>
          {m.label}
        </button>
      ))}
    </div>
  )
}

function Brightness({ link, now, send }: { link: LinkState; now: number; send: Send }) {
  const [drag, setDrag] = useState<{ value: number; from: number | null } | null>(null)
  const hosted = link.hostSeenAt !== null && now - link.hostSeenAt < HOST_FRESH_MS
  const set = link.brightness ?? (hosted ? link.hostBrightness : null) ?? 100
  const value = drag && drag.from === link.brightness ? drag.value : set
  const commit = () => {
    if (!drag) return
    const sent = drag.value
    const settle = () => setDrag((d) => (d === drag ? null : d))
    if (sent === set) settle()
    else void send({ brightness: sent }).finally(settle)
  }
  return (
    <div className="rounded-2xl bg-raised p-3">
      <div className="flex items-center gap-3">
        <Sun aria-hidden className="size-4 shrink-0 text-muted" />
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={value}
          aria-label="Screen brightness"
          className="h-10 flex-1 accent-[var(--color-ink)]"
          onChange={(e) => setDrag({ value: Number(e.target.value), from: link.brightness })}
          onPointerUp={commit}
          onKeyUp={commit}
        />
        <span className="num w-10 text-right text-base font-[600]">{value}</span>
      </div>
      <div className="mt-2 grid grid-cols-4 gap-2">
        {LEVELS.map((l) => (
          <button
            key={l}
            className="chip h-9 justify-center"
            data-on={value === l}
            onClick={() => {
              setDrag(null)
              void send({ brightness: l })
            }}
          >
            {l}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs leading-[18px] text-subtle">
        {hosted
          ? `Sets the monitor's own backlight. It reports ${link.hostBrightness ?? '?'}.`
          : 'No screen host on this monitor, so the screen dims itself instead.'}
      </p>
    </div>
  )
}

/**
 * Put a status on the wall screen: pick a kind (deep work, call, gym, do not
 * disturb or your own words), how long it stays up, then send. While one is up,
 * it shows as the screen shows it, with +30 min and Clear.
 */
function NoteComposer({ link, send }: { link: LinkState; send: Send }) {
  const now = useNow(15_000)
  const [tone, setTone] = useState<NoteTone | null>(null)
  const [text, setText] = useState('')
  const [length, setLength] = useState<number | null>(60)

  if (noteActive(link, now)) {
    const t = NOTE_TONES[link.noteTone ?? 'custom']
    const Icon = t.icon
    const left = link.noteUntil ? link.noteUntil - now : null
    return (
      <div
        className="overflow-hidden rounded-2xl"
        style={{
          background: `linear-gradient(110deg, ${alpha(t.color, 0.22)}, ${alpha(t.color, 0.06)})`,
          boxShadow: `inset 0 0 0 1px ${alpha(t.color, 0.35)}`,
        }}
      >
        <div className="flex items-center gap-3 p-4">
          <span
            className="grid size-11 shrink-0 place-items-center rounded-full"
            style={{ background: alpha(t.color, 0.2), color: t.color }}
          >
            <Icon className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-[700] uppercase tracking-[0.12em]" style={{ color: t.color }}>
              {t.label} · on the screen
            </span>
            <span className="block truncate text-[16px] font-[620]">{link.note}</span>
            <span className="num block text-[12.5px] text-muted">
              {left !== null
                ? `Until ${new Date(link.noteUntil!).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · ${duration(Math.max(1, Math.ceil(left / 60_000)))} left`
                : 'Until you clear it'}
            </span>
          </span>
        </div>
        <div className="grid grid-cols-2 border-t" style={{ borderColor: alpha(t.color, 0.25) }}>
          <button
            className="press h-11 text-[14px] font-[600]"
            onClick={() =>
              void send({
                note: link.note,
                noteTone: link.noteTone ?? 'custom',
                noteUntil: Math.max(now, link.noteUntil ?? now) + 30 * 60_000,
              })
            }
          >
            +30 min
          </button>
          <button
            className="press h-11 border-l text-[14px] font-[600] text-danger"
            style={{ borderColor: alpha(t.color, 0.25) }}
            onClick={() => void send({ note: null })}
          >
            Clear
          </button>
        </div>
      </div>
    )
  }

  if (!tone) {
    return (
      <div className="grid grid-cols-2 gap-2">
        {(['focus', 'call', 'gym', 'dnd'] as const).map((id) => {
          const t = NOTE_TONES[id]
          const Icon = t.icon
          return (
            <button
              key={id}
              onClick={() => {
                setTone(id)
                setText(t.text)
                setLength(id === 'call' ? 30 : id === 'focus' ? 120 : 60)
              }}
              className="press flex h-[58px] items-center gap-3 rounded-2xl px-3.5 text-left text-[14px] font-[600]"
              style={{ background: alpha(t.color, 0.1), boxShadow: `inset 0 0 0 1px ${alpha(t.color, 0.22)}` }}
            >
              <Icon className="size-[18px] shrink-0" style={{ color: t.color }} />
              {t.label}
            </button>
          )
        })}
        <button
          onClick={() => {
            setTone('custom')
            setText('')
            setLength(null)
          }}
          className="press col-span-2 flex h-12 items-center justify-center gap-2 rounded-2xl border border-dashed border-line-strong text-[14px] text-muted hover:text-ink"
        >
          <NOTE_TONES.custom.icon className="size-4" /> Write your own
        </button>
      </div>
    )
  }

  const t = NOTE_TONES[tone]
  const Icon = t.icon
  const ends = length ? now + length * 60_000 : null
  return (
    <form
      className="rounded-2xl p-3"
      style={{ background: alpha(t.color, 0.08), boxShadow: `inset 0 0 0 1px ${alpha(t.color, 0.3)}` }}
      onSubmit={(e) => {
        e.preventDefault()
        if (!text.trim()) return
        void send({ note: text, noteTone: tone, noteUntil: ends }).then(() => setTone(null))
      }}
    >
      <div
        className="flex items-center gap-2 text-[12px] font-[700] uppercase tracking-[0.12em]"
        style={{ color: t.color }}
      >
        <Icon className="size-4" /> {t.label}
        <button
          type="button"
          className="ml-auto text-[12px] font-[500] normal-case tracking-normal text-muted"
          onClick={() => setTone(null)}
        >
          Cancel
        </button>
      </div>
      <input
        id="screen-note"
        autoFocus
        className="field mt-2 h-12 text-[16px] font-[560]"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What should the screen say?"
        maxLength={140}
      />
      <div className="no-scrollbar -mx-3 mt-2 flex gap-2 overflow-x-auto px-3">
        {LENGTHS.map((l) => (
          <button
            key={String(l.min)}
            type="button"
            className="chip h-9 shrink-0"
            data-on={length === l.min}
            onClick={() => setLength(l.min)}
          >
            {l.label}
          </button>
        ))}
      </div>
      <button
        className="btn mt-3 h-11 w-full text-[15px]"
        style={{ background: t.color, color: '#000' }}
        disabled={!text.trim()}
      >
        Show on screen{ends ? ` until ${clock(new Date(ends).getHours() * 60 + new Date(ends).getMinutes())}` : ''}
      </button>
    </form>
  )
}
