import { useAction, useMutation, useQuery } from 'convex/react'
import { ChevronRight, Clock3, Copy, ExternalLink, LayoutList, Maximize, Minimize, MonitorSmartphone, RefreshCw, RotateCw, Rows3, Send, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Sheet } from '#/components/Sheet'
import { tap } from '#/lib/haptics'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'
import { Toggle } from './fields'

type Mode = 'clock' | 'day' | 'week'
const MODES: { id: Mode; label: string; icon: typeof Clock3 }[] = [
  { id: 'clock', label: 'Clock', icon: Clock3 },
  { id: 'day', label: 'Day', icon: LayoutList },
  { id: 'week', label: 'Week', icon: Rows3 },
]
const ROTATE: { value: number | null; label: string }[] = [
  { value: null, label: 'Off' },
  { value: 30, label: '30s' },
  { value: 60, label: '1 min' },
  { value: 300, label: '5 min' },
]
const NOTES = ['Deep work, back at 10', 'On a call', 'Gym, back soon', 'Do not disturb']

/** Settings row for the display screen. */
export function ScreenLinkRow() {
  const link = useQuery(api.screen.myLink)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)} className="press flex min-h-14 w-full items-center gap-3 border-b border-line text-left">
        <span className="flex-1 text-[16px]">Display screen</span>
        <span className="text-[14px] text-muted">{link === undefined ? '…' : link ? <LiveLabel seenAt={link.seenAt} /> : 'Off'}</span>
        <ChevronRight aria-hidden className="size-4 text-muted" />
      </button>
      <ScreenSheet open={open} onClose={() => setOpen(false)} />
    </>
  )
}

/** Header button that opens the remote; only shown once a screen link exists. */
export function ScreenRemoteButton() {
  const link = useQuery(api.screen.myLink)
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
  const [note, setNote] = useState('')
  const [manage, setManage] = useState(false)
  useEffect(() => {
    if (open) {
      setConfirm(null)
      setNote('')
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
              A live, full-screen view of your day for a monitor, TV or spare tablet: the 24-hour clock, your day, or the week. Once it's open you control it from here.
            </p>
          </div>
          <button className="btn btn-primary mt-6 w-full" disabled={busy || link === undefined} onClick={() => void make()}>
            {busy ? 'Creating…' : 'Create screen link'}
          </button>
        </div>
      ) : (
        <div className="pb-4">
          <div className="flex items-center gap-2 text-[13px]">
            <span className={`size-2 rounded-full ${live ? 'bg-accent' : 'bg-faint'}`} />
            <span className={live ? 'text-ink' : 'text-muted'}>
              {live ? `Screen is live · showing ${showing}${link.seenFullscreen ? ' · full screen' : ''}` : link.seenAt ? `Screen last seen ${new Date(link.seenAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'No screen has opened the link yet'}
            </span>
          </div>

          <h3 className="mb-2 mt-5 text-[13px] font-[550] text-muted">Show</h3>
          <div className="grid grid-cols-3 gap-2">
            {MODES.map(({ id, label, icon: Icon }) => {
              const on = showing === id
              return (
                <button
                  key={id}
                  onClick={() => void send({ mode: id })}
                  aria-pressed={on}
                  className={`press flex h-[76px] flex-col items-center justify-center gap-1.5 rounded-2xl text-[14px] font-[600] ${on ? 'bg-ink text-black' : 'bg-raised text-ink'}`}
                >
                  <Icon className="size-5" />
                  {label}
                </button>
              )
            })}
          </div>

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
            <p className="mt-2 text-[12.5px] leading-[18px] text-subtle">The screen is asking for one tap or keypress: browsers only go full screen from a touch on that device.</p>
          )}

          <h3 className="mb-2 mt-5 text-[13px] font-[550] text-muted">Rotate views</h3>
          <div className="grid grid-cols-4 gap-2">
            {ROTATE.map((r) => (
              <button key={String(r.value)} onClick={() => void send({ cycleSec: r.value })} className="chip h-10 justify-center" data-on={(link.cycleSec ?? null) === r.value}>
                {r.label}
              </button>
            ))}
          </div>

          <h3 className="mb-2 mt-5 text-[13px] font-[550] text-muted">Note on the screen</h3>
          {link.note ? (
            <div className="flex items-center gap-3 rounded-2xl border border-accent/40 bg-accent-dim px-4 py-3">
              <span className="min-w-0 flex-1 text-[15px] font-[580] text-accent">{link.note}</span>
              <button className="icon-btn size-9" aria-label="Clear the note" onClick={() => void send({ note: null })}>
                <X className="size-4" />
              </button>
            </div>
          ) : (
            <>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (note.trim()) void send({ note }).then(() => setNote(''))
                }}
              >
                <input id="screen-note" className="field h-11 flex-1" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Shown big across the top" maxLength={140} />
                <button className="btn btn-primary btn-sm h-11 px-4" disabled={!note.trim()} aria-label="Show note">
                  <Send className="size-4" />
                </button>
              </form>
              <div className="no-scrollbar -mx-5 mt-2 flex gap-2 overflow-x-auto px-5">
                {NOTES.map((n) => (
                  <button key={n} className="chip h-9 shrink-0" onClick={() => void send({ note: n })}>{n}</button>
                ))}
              </div>
            </>
          )}

          <div className="mt-4 border-y border-line">
            <Toggle on={link.dim} onChange={(dim) => void send({ dim })} label="Dim the screen" hint="For the evening, or when you're not looking at it" />
          </div>

          <button onClick={() => setManage((m) => !m)} className="press mt-4 flex min-h-11 w-full items-center gap-2 text-left text-[14px] text-muted">
            <ChevronRight className={`size-4 transition-transform ${manage ? 'rotate-90' : ''}`} /> Screen link
          </button>
          {manage && (
            <div className="mt-1">
              <div className="rounded-2xl bg-raised p-3">
                <div className="num select-all break-all text-[13px] leading-5 text-ink">{url}</div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button className="btn btn-secondary" onClick={() => void copy()}><Copy className="size-4" /> Copy</button>
                <a className="btn btn-secondary" href={url} target="_blank" rel="noreferrer"><ExternalLink className="size-4" /> Open</a>
              </div>
              <p className="mt-3 text-[12.5px] leading-5 text-subtle">
                No sign-in needed on the screen, so treat the link like a key: anyone with it can see your plan (they can't change anything).
              </p>
              {confirm && (
                <p className="mt-4 text-[14px] leading-5 text-muted">
                  {confirm === 'new' ? 'The current link stops working on every screen that has it open.' : 'Every screen using this link goes blank until you make a new one.'}
                </p>
              )}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button className="btn btn-ghost border border-line-strong text-ink" disabled={busy} onClick={() => (confirm === 'new' ? void make() : setConfirm('new'))}>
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
