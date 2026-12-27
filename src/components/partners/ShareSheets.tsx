import { useMutation } from 'convex/react'
import { Lock } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import {
  PARTNER_BASICS,
  PARTNER_CATEGORY_INFO,
  PARTNER_NEVER_SHARED,
  partnerCleanShares,
  type PartnerCategory,
} from '../../../shared/partners'
import { Sheet } from '#/components/Sheet'
import { toast } from '#/lib/toast'
import { labelsOf, type Partner } from './parts'
import { errorText } from '#/lib/errors'

export function Switch({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={`flex h-[26px] w-11 shrink-0 rounded-full p-[3px] transition-colors ${
        on ? 'justify-end bg-success' : 'justify-start bg-line-strong'
      }`}
    >
      <span className="size-5 rounded-full bg-surface" />
    </span>
  )
}

export function NeverShared() {
  return (
    <p className="flex gap-2.5 rounded-xl bg-raised px-3 py-2.5 text-caption text-muted" data-testid="partners-never">
      <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span>
        Never shared with anyone, and there is no switch for them: {PARTNER_NEVER_SHARED.join(', ').toLowerCase()}.
      </span>
    </p>
  )
}

export function ShareToggles({
  value,
  onChange,
  disabled = false,
}: {
  value: readonly PartnerCategory[]
  onChange: (next: PartnerCategory[]) => void
  disabled?: boolean
}) {
  return (
    <ul className="overflow-hidden rounded-2xl bg-raised">
      {PARTNER_CATEGORY_INFO.map((c, i) => {
        const on = value.includes(c.key)
        return (
          <li key={c.key} className={i === 0 ? '' : 'border-t border-line'}>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              disabled={disabled}
              data-testid={`partner-share-${c.key}`}
              onClick={() => onChange(partnerCleanShares(on ? value.filter((k) => k !== c.key) : [...value, c.key]))}
              className="flex w-full items-center gap-3 px-3 py-2.5 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-callout font-[600] text-ink">{c.label}</span>
                <span className="block text-caption text-muted">
                  {c.shares}; {c.never}.
                </span>
              </span>
              <Switch on={on} />
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export function AcceptForm({
  fromName,
  onAccept,
  onDecline,
}: {
  fromName: string
  onAccept: (share: PartnerCategory[]) => Promise<unknown>
  onDecline?: () => Promise<unknown>
}) {
  const [share, setShare] = useState<PartnerCategory[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (what: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await what()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-4 pb-2">
      <p className="text-callout text-muted">
        Choose what {fromName} sees of your day. Nothing is shared until you switch it on, and you can change it any
        time. They choose what you see.
      </p>
      <div className="flex items-center justify-between">
        <span className="text-caption font-[650] text-muted">{fromName} will see</span>
        <button
          type="button"
          className="text-caption font-[650] text-accent"
          data-testid="partner-share-basics"
          onClick={() => setShare(partnerCleanShares([...share, ...PARTNER_BASICS]))}
        >
          Share the basics
        </button>
      </div>
      <ShareToggles value={share} onChange={setShare} disabled={busy} />
      <NeverShared />
      {error && (
        <p role="alert" className="text-sm text-danger" data-testid="partner-accept-error">
          {error}
        </p>
      )}
      <button
        type="button"
        className="btn btn-primary w-full"
        disabled={busy}
        data-testid="partner-accept"
        onClick={() => void run(() => onAccept(share))}
      >
        {busy ? 'Saving…' : share.length ? `Accept and share ${share.length}` : 'Accept, share nothing yet'}
      </button>
      {onDecline && (
        <button
          type="button"
          className="h-12 w-full text-callout font-[600] text-muted"
          disabled={busy}
          data-testid="partner-decline"
          onClick={() => void run(onDecline)}
        >
          Not now
        </button>
      )}
    </div>
  )
}

export function AcceptSheet({
  invite,
  onClose,
  onAccept,
  onDecline,
}: {
  invite: { key: string; fromName: string } | null
  onClose: () => void
  onAccept: (share: PartnerCategory[]) => Promise<unknown>
  onDecline: () => Promise<unknown>
}) {
  return (
    <Sheet
      open={invite !== null}
      onClose={onClose}
      title={invite ? `Partner up with ${invite.fromName}` : 'Partner up'}
      focusField={false}
    >
      {invite && <AcceptForm key={invite.key} fromName={invite.fromName} onAccept={onAccept} onDecline={onDecline} />}
    </Sheet>
  )
}

export function PartnerSheet({ partner, onClose }: { partner: Partner | null; onClose: () => void }) {
  const setSharing = useMutation(api.partners.share)
  const remove = useMutation(api.partners.remove)
  const [draft, setDraft] = useState<PartnerCategory[] | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const shown = draft ?? partner?.youShare ?? []

  const change = async (next: PartnerCategory[]) => {
    if (!partner) return
    setDraft(next)
    setError('')
    try {
      await setSharing({ partnerId: partner.id, share: next })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setDraft(null)
    }
  }
  const drop = async () => {
    if (!partner || busy) return
    setBusy(true)
    try {
      await remove({ partnerId: partner.id })
      toast(`Removed ${partner.name}`)
      setConfirm(false)
      onClose()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const close = () => {
    setConfirm(false)
    setError('')
    onClose()
  }

  return (
    <Sheet open={partner !== null} onClose={close} title={partner?.name ?? 'Partner'} focusField={false}>
      {partner && (
        <div className="space-y-4 pb-2">
          <p className="text-caption text-muted">
            Partners since{' '}
            {new Date(partner.since).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
          </p>
          <div>
            <h3 className="mb-2 text-caption font-[650] text-muted">You share with {partner.name}</h3>
            <ShareToggles value={shown} onChange={(next) => void change(next)} />
            <p className="mt-2 text-caption text-subtle">
              Switching one off hides it from {partner.name} at once, on their phone and any big screen.
            </p>
          </div>
          <div>
            <h3 className="mb-1 text-caption font-[650] text-muted">{partner.name} shares with you</h3>
            <p className="text-callout text-ink" data-testid="partner-they-share">
              {partner.theyShare.length ? labelsOf(partner.theyShare) : 'Nothing yet'}
            </p>
          </div>
          <NeverShared />
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          {confirm ? (
            <div className="rounded-2xl bg-raised p-3">
              <p className="text-callout text-ink">
                Remove {partner.name}? You both stop seeing each other&rsquo;s day at once.
              </p>
              <div className="mt-3 flex gap-2">
                <button type="button" className="btn btn-secondary h-11 flex-1" onClick={() => setConfirm(false)}>
                  Keep
                </button>
                <button
                  type="button"
                  className="btn h-11 flex-1 bg-danger text-canvas"
                  disabled={busy}
                  data-testid="partner-remove-confirm"
                  onClick={() => void drop()}
                >
                  {busy ? 'Removing…' : 'Remove'}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="h-12 w-full text-callout font-[600] text-danger"
              data-testid="partner-remove"
              onClick={() => setConfirm(true)}
            >
              Remove partner
            </button>
          )}
        </div>
      )}
    </Sheet>
  )
}
