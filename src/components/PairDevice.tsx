import { Link, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { Check, Smartphone } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../convex/_generated/api'
import { PageHeader } from '#/components/PageHeader'
import { useNow } from '#/lib/useNow'

/** Approve the native Lift app (mobile/) on a phone: it shows a code, approving it signs that device in (convex/pairing.ts). */
export function PairDevice({ code }: { code?: string }) {
  return (
    <main className="page max-w-lg">
      <PageHeader title="Connect a device" back="/settings" />
      {code ? <ApproveDevice key={code} code={code} /> : <EnterCode />}
    </main>
  )
}

function EnterCode() {
  const navigate = useNavigate()
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const plain = draft.toUpperCase().replace(/[^A-Z0-9]/g, '')
        if (plain.length === 8)
          void navigate({ to: '/pair/$code', params: { code: `${plain.slice(0, 4)}-${plain.slice(4)}` } })
        else setError('Enter all 8 characters, like K7QM-29XD.')
      }}
    >
      <p id="pair-help" className="text-callout text-muted">
        Open Lift on your phone and tap “Sign in with your browser”. Enter the 8 characters shown on your phone. The
        code works for 10 minutes.
      </p>
      <label htmlFor="pair-code" className="mt-6 mb-1.5 block text-sm font-medium">
        Code from the app
      </label>
      <input
        id="pair-code"
        className="field num text-center text-xl uppercase tracking-[0.15em] focus:border-accent"
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value)
          setError(null)
        }}
        placeholder="XXXX-XXXX"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? 'pair-error' : 'pair-help'}
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        autoComplete="off"
        autoFocus
      />
      {error && (
        <p id="pair-error" role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
      <button className="btn btn-primary mt-4 w-full" type="submit">
        Next
      </button>
    </form>
  )
}

function ApproveDevice({ code }: { code: string }) {
  const pairing = useQuery(api.pairing.lookup, { code })
  const approve = useMutation(api.pairing.approve)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const now = useNow(1000)

  const expired = !done && (pairing === null || (pairing && now > pairing.expiresAt))
  return (
    <div className="mt-2 flex flex-col items-center rounded-2xl bg-surface px-5 py-6 text-center [overflow-wrap:anywhere]">
      <Smartphone aria-hidden className="size-10 text-muted" />
      {pairing && !expired && !done && !pairing.approved && (
        <p className="num mt-4 text-[clamp(20px,6.5vw,28px)] font-[600] tracking-[0.12em]">{pairing.code}</p>
      )}
      {pairing === undefined && !done ? (
        <p role="status" className="mt-3 text-[15px] text-muted">
          Looking up the code…
        </p>
      ) : expired ? (
        <>
          <p role="status" className="mt-3 text-[15px] leading-6 text-muted">
            This code is invalid, expired or already used. Tap “Sign in with your browser” on your phone for a new one.
          </p>
          <Link to="/pair" replace className="btn btn-primary mt-5 w-full">
            Enter a new code
          </Link>
        </>
      ) : done || pairing?.approved ? (
        <>
          <p role="status" className="mt-3 flex items-center gap-2 text-[17px] font-[550]">
            <Check aria-hidden className="size-5 text-accent" /> Connected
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
            Started {agoText(now - pairing.createdAt)}. This device stays signed in until you sign out on it.
          </p>
          <p id="pair-warning" className="mt-3 rounded-xl bg-raised px-4 py-3 text-left text-[14px] leading-5">
            Only connect if this code matches the one on your own phone right now. Never approve a code or link someone
            sent you. It gives them access to your account.
          </p>
          <button
            className="btn btn-primary mt-6 w-full"
            aria-describedby="pair-warning"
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
          {error && (
            <p role="alert" className="mt-3 text-sm text-danger">
              {error}
            </p>
          )}
          <Link
            to="/settings"
            disabled={busy}
            replace
            className="mt-2 inline-flex min-h-11 items-center px-4 text-sm text-muted hover:text-ink"
          >
            Cancel
          </Link>
        </>
      ) : null}
    </div>
  )
}

function agoText(ms: number) {
  const sec = Math.max(0, Math.round(ms / 1000))
  if (sec < 60) return sec < 5 ? 'just now' : `${sec} seconds ago`
  const min = Math.round(sec / 60)
  return `${min} ${min === 1 ? 'minute' : 'minutes'} ago`
}
