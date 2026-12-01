import { useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { Check, Smartphone } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../convex/_generated/api'
import { PageHeader } from '#/components/PageHeader'
import { useNow } from '#/lib/useNow'

/** Approve the native Lift app (mobile/) on a phone: it shows a code, approving it signs that device in (convex/pairing.ts). */
export function PairDevice({ code: given }: { code?: string }) {
  const navigate = useNavigate()
  const [draft, setDraft] = useState(given ?? '')
  const code = given ?? ''
  const pairing = useQuery(api.pairing.lookup, code ? { code } : 'skip')
  const approve = useMutation(api.pairing.approve)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const now = useNow(1000)

  if (!given) {
    return (
      <main className="mx-auto max-w-lg px-4 pb-10">
        <PageHeader title="Connect a device" back="/settings" />
        <p className="text-[15px] leading-6 text-muted">
          Open the Lift app on your phone, tap Sign in, and enter the code it shows.
        </p>
        <form
          className="mt-6 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const plain = draft.toUpperCase().replace(/[^A-Z0-9]/g, '')
            if (plain.length === 8)
              void navigate({ to: '/pair/$code', params: { code: `${plain.slice(0, 4)}-${plain.slice(4)}` } })
            else setError('The code has 8 letters and digits, like K7QM-29XD.')
          }}
        >
          <input
            className="field num flex-1 text-[20px] uppercase tracking-[0.15em]"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              setError(null)
            }}
            placeholder="XXXX-XXXX"
            aria-label="Code from the app"
            autoCapitalize="characters"
            autoComplete="off"
            autoFocus
          />
          <button className="btn btn-primary" type="submit">
            Next
          </button>
        </form>
        {error && <p className="mt-3 text-[14px] text-danger">{error}</p>}
      </main>
    )
  }

  const expired = !done && (pairing === null || (pairing && now > pairing.expiresAt))
  return (
    <main className="mx-auto max-w-lg px-4 pb-10">
      <PageHeader title="Connect a device" back="/settings" />
      <div className="mt-2 flex flex-col items-center rounded-2xl bg-surface px-5 py-8 text-center">
        <Smartphone aria-hidden className="size-10 text-muted" />
        <p className="num mt-4 text-[28px] font-[600] tracking-[0.12em]">{code.toUpperCase()}</p>
        {pairing === undefined && !done ? (
          <p className="mt-3 text-[15px] text-muted">Looking up the code…</p>
        ) : expired ? (
          <p className="mt-3 text-[15px] leading-6 text-muted">
            This code has expired or was already used. Tap Sign in on the device again for a new one.
          </p>
        ) : done || pairing?.approved ? (
          <>
            <p className="mt-3 flex items-center gap-2 text-[17px] font-[550]">
              <Check className="size-5 text-accent" /> Connected
            </p>
            <p className="mt-2 text-[15px] leading-6 text-muted">
              {done ?? pairing?.deviceName} is signing in now. You can close this page and go back to the app.
            </p>
          </>
        ) : pairing ? (
          <>
            <p className="mt-3 text-[17px] leading-6">
              Let the Lift app on <span className="font-[600]">{pairing.deviceName}</span> use your account?
            </p>
            <p className="mt-2 text-[14px] leading-5 text-muted">
              Started {agoText(now - pairing.createdAt)}. It signs in as you, the way this browser did, until you sign
              out on it.
            </p>
            <p className="mt-3 rounded-xl bg-raised px-4 py-3 text-left text-[14px] leading-5">
              Only approve a code your own phone is showing right now. Never approve a code or link someone sent you: it
              would give them your account.
            </p>
            <button
              className="btn btn-primary mt-6 w-full"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                setError(null)
                try {
                  setDone((await approve({ code })).deviceName)
                } catch (e) {
                  const data = (e as { data?: unknown }).data
                  setError(typeof data === 'string' ? data : 'Could not connect the device. Try again.')
                } finally {
                  setBusy(false)
                }
              }}
            >
              {busy ? 'Connecting…' : 'Connect'}
            </button>
          </>
        ) : null}
        {error && <p className="mt-3 text-[14px] text-danger">{error}</p>}
      </div>
    </main>
  )
}

function agoText(ms: number) {
  const sec = Math.max(0, Math.round(ms / 1000))
  if (sec < 60) return sec < 5 ? 'just now' : `${sec} seconds ago`
  const min = Math.round(sec / 60)
  return `${min} ${min === 1 ? 'minute' : 'minutes'} ago`
}
