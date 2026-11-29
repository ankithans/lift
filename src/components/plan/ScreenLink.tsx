import { useAction, useMutation, useQuery } from 'convex/react'
import { ChevronRight, Copy, ExternalLink, MonitorSmartphone, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Sheet } from '#/components/Sheet'
import { toast } from '#/lib/toast'

/** Settings row + sheet for the read-only wall/monitor screen link. */
export function ScreenLinkRow() {
  const link = useQuery(api.screen.myLink)
  const create = useAction(api.screen.createLink)
  const revoke = useMutation(api.screen.revokeLink)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<null | 'new' | 'off'>(null)
  const url = link ? `${location.origin}/screen/${link.token}` : ''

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
    <>
      <button onClick={() => setOpen(true)} className="press flex min-h-14 w-full items-center gap-3 border-b border-line text-left">
        <span className="flex-1 text-[16px]">Display screen</span>
        <span className="text-[14px] text-muted">{link === undefined ? '…' : link ? 'On' : 'Off'}</span>
        <ChevronRight aria-hidden className="size-4 text-muted" />
      </button>
      <Sheet open={open} onClose={() => { setOpen(false); setConfirm(null) }} title="Display screen">
        <div className="pb-2">
          <div className="flex gap-3">
            <MonitorSmartphone className="mt-0.5 size-5 shrink-0 text-accent" />
            <p className="text-[15px] leading-6 text-muted">
              A live, full-screen view of your day for a monitor, TV or spare tablet: the 24-hour clock with what's on now, your day's blocks, or the week. Switch views with the buttons at the bottom or keys 1, 2, 3.
            </p>
          </div>
          {link ? (
            <>
              <div className="mt-5 rounded-2xl bg-raised p-3">
                <div className="num select-all break-all text-[13px] leading-5 text-ink">{url}</div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button className="btn btn-secondary" onClick={() => void copy()}><Copy className="size-4" /> Copy</button>
                <a className="btn btn-primary" href={url} target="_blank" rel="noreferrer"><ExternalLink className="size-4" /> Open</a>
              </div>
              <p className="mt-3 text-[12.5px] leading-5 text-subtle">
                No sign-in needed, so treat it like a key: anyone with the link can see your plan (they can't change anything). Add <span className="num text-muted">?mode=clock</span>, <span className="num text-muted">day</span> or <span className="num text-muted">week</span> to pick the view, or <span className="num text-muted">?cycle=60</span> to rotate every minute.
              </p>
              {confirm && (
                <p className="mt-5 text-[14px] leading-5 text-muted">
                  {confirm === 'new' ? 'The current link stops working on every screen that has it open.' : 'Every screen using this link goes blank until you make a new one.'}
                </p>
              )}
              <div className="mt-4 grid grid-cols-2 gap-2">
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
            </>
          ) : (
            <button className="btn btn-primary mt-6 w-full" disabled={busy || link === undefined} onClick={() => void make()}>
              {busy ? 'Creating…' : 'Create screen link'}
            </button>
          )}
        </div>
      </Sheet>
    </>
  )
}
