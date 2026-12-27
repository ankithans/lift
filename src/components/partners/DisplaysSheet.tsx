import { useAction, useMutation } from 'convex/react'
import { Copy, ExternalLink, Tv } from 'lucide-react'
import qrcode from 'qrcode-generator'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { Sheet } from '#/components/Sheet'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'
import { copyText } from './InviteSheet'
import { type Overview } from './parts'
import { errorText } from '#/lib/errors'

const LIVE_MS = 11 * 60_000
const SEATS = 3

export function qrPath(text: string) {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const size = qr.getModuleCount()
  let d = ''
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) if (qr.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`
  return { size, d }
}

export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, d } = qrPath(text)
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`-2 -2 ${size + 4} ${size + 4}`}
      shapeRendering="crispEdges"
      className="size-44 rounded-xl bg-white"
      data-testid="partners-display-qr"
    >
      <path d={d} className="fill-black" />
    </svg>
  )
}

export function DisplaysSheet({
  open,
  onClose,
  overview,
}: {
  open: boolean
  onClose: () => void
  overview: Overview | undefined
}) {
  const create = useAction(api.partners.createDisplay)
  const revoke = useMutation(api.partners.revokeDisplay)
  const now = useNow(60_000, open)
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<Id<'users'>[]>([])
  const [made, setMade] = useState<{ name: string; url: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const partners = overview?.partners ?? []
  const displays = overview?.displays ?? []
  const full = displays.length >= (overview?.limits.displays ?? 5)
  const nameOf = (id: Id<'users'>) => partners.find((p) => p.id === id)?.name ?? 'Former partner'

  const make = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { token } = await create({
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(picked.length ? { partnerIds: picked } : {}),
      })
      setMade({ name: name.trim() || 'Big screen', url: `${location.origin}/display/${token}` })
      setName('')
      setPicked([])
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const off = async (displayId: Id<'partnerDisplays'>, label: string) => {
    try {
      await revoke({ displayId })
      toast(`Turned off ${label}`)
    } catch (e) {
      setError(errorText(e))
    }
  }
  const close = () => {
    setMade(null)
    setError('')
    onClose()
  }

  return (
    <Sheet open={open} onClose={close} title="Big screens" size="tall" focusField={false}>
      <div className="space-y-5 pb-2">
        <div className="flex gap-3">
          <Tv className="mt-0.5 size-5 shrink-0 text-accent" />
          <p className="text-callout text-muted">
            A live scoreboard for a TV or monitor, opened by a private link with no sign-in. It shows what your partners
            share with you, and of your own day only what you share with everyone on it.
          </p>
        </div>

        {made && (
          <div className="rounded-2xl bg-raised p-4" data-testid="partners-display-made">
            <div className="text-callout font-[650] text-ink">{made.name} is ready</div>
            <p className="mt-1 text-caption text-muted">
              Open this on the TV. The link is shown once: copy it now. Anyone who has it can see this scoreboard.
            </p>
            <div className="mt-3 flex justify-center">
              <QrCode text={made.url} label={`QR code for ${made.name}`} />
            </div>
            <p className="mt-3 break-all text-center text-caption text-muted" data-testid="partners-display-url">
              {made.url}
            </p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                className="btn btn-secondary h-11 flex-1 bg-pressed"
                onClick={() => copyText(made.url, 'Link copied')}
              >
                <Copy className="size-4" /> Copy
              </button>
              <a
                href={made.url}
                target="_blank"
                rel="noreferrer"
                className="btn btn-primary h-11 flex-1"
                data-testid="partners-display-open"
              >
                <ExternalLink className="size-4" /> Open
              </a>
            </div>
          </div>
        )}

        {displays.length > 0 && (
          <div>
            <h3 className="mb-2 text-caption font-[650] text-muted">Your big screens</h3>
            <ul className="overflow-hidden rounded-2xl bg-raised" data-testid="partners-display-list">
              {displays.map((d, i) => {
                const live = d.seenAt !== null && now - d.seenAt < LIVE_MS
                return (
                  <li
                    key={d.displayId}
                    className={`flex items-center gap-3 px-3 py-2.5 ${i ? 'border-t border-line' : ''}`}
                  >
                    <span className={`size-2 shrink-0 rounded-full ${live ? 'bg-accent' : 'bg-faint'}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-callout font-[600] text-ink">{d.name}</span>
                      <span className="block truncate text-caption text-muted">
                        {live ? 'Live' : d.seenAt ? 'Not open right now' : 'Never opened'} ·{' '}
                        {d.partnerIds ? d.partnerIds.map(nameOf).join(', ') || 'Only you' : 'Every partner'}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="h-10 px-2 text-caption font-[650] text-danger"
                      data-testid={`partners-display-off-${i}`}
                      onClick={() => void off(d.displayId, d.name)}
                    >
                      Turn off
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {full ? (
          <p className="text-center text-caption text-subtle">
            {displays.length} big screens is the most. Turn one off to add another.
          </p>
        ) : (
          <div className="space-y-3">
            <h3 className="text-caption font-[650] text-muted">New big screen</h3>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Living room TV"
              maxLength={40}
              aria-label="Screen name"
              data-testid="partners-display-name"
              className="field h-12 w-full"
            />
            {partners.length > 1 && (
              <div>
                <div className="flex flex-wrap gap-2">
                  {partners.map((p) => {
                    const on = picked.includes(p.id)
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={on}
                        disabled={!on && picked.length >= SEATS}
                        onClick={() => setPicked(on ? picked.filter((id) => id !== p.id) : [...picked, p.id])}
                        className={`h-9 rounded-full px-3.5 text-caption font-[650] ${
                          on ? 'bg-accent text-accent-ink' : 'bg-raised text-muted'
                        }`}
                      >
                        {p.name}
                      </button>
                    )
                  })}
                </div>
                <p className="mt-1.5 text-caption text-subtle">
                  {picked.length
                    ? `You and ${picked.length} on this screen.`
                    : 'Nobody picked: every partner, three at most.'}{' '}
                  Pick one to pin a head-to-head; with more, the screen shows you against each in turn.
                </p>
              </div>
            )}
            <button
              type="button"
              className="btn btn-primary w-full"
              disabled={busy}
              data-testid="partners-display-create"
              onClick={() => void make()}
            >
              {busy ? 'Making…' : 'Make a big-screen link'}
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  )
}
