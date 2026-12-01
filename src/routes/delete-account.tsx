import { createFileRoute } from '@tanstack/react-router'
import { useAuthActions } from '@convex-dev/auth/react'
import { useAction, useConvexAuth, useQuery } from 'convex/react'
import { useState } from 'react'
import { Download, Loader2, Trash2, X } from 'lucide-react'
import { api } from '../../convex/_generated/api'
import { Logo } from '#/components/Logo'
import { BRAND } from '#/lib/brand'
import { bestEffort } from '#/lib/effort'

export const Route = createFileRoute('/delete-account')({
  head: () => ({
    meta: [
      { title: `Delete your account · ${BRAND}` },
      { name: 'description', content: `How to delete your ${BRAND} account and everything in it.` },
    ],
  }),
  component: DeleteAccount,
})

const DELETED = [
  'Every workout, set, personal record and custom exercise',
  'Your programs, your usual week and every planned day',
  'Body weight and other measurements',
  'Connections to Google Calendar, WHOOP, Spotify and YouTube Music, and what Lift synced from them',
  'AI access tokens and display-screen links',
  'Your sign-in: email and password, Google, and Sign in with Apple (revoked at Apple)',
]

function DeleteAccount() {
  const { isAuthenticated, isLoading } = useConvexAuth()
  const [deleted, setDeleted] = useState(false)
  return (
    <main className="mx-auto max-w-[640px] px-6 py-16 t-body text-muted">
      <a href="/" className="inline-flex items-center gap-3 text-ink">
        <Logo size={32} /> <span className="t-title">{BRAND}</span>
      </a>
      <h1 className="mt-10 t-large text-ink">Delete your account</h1>
      <p className="mt-4">
        You can delete your {BRAND} account and everything in it at any time, from the app or from this page. It takes
        effect at once and can’t be undone.
      </p>

      <h2 className="mt-8 t-title text-ink">What is deleted</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {DELETED.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="mt-3">
        Events {BRAND} already wrote to your Google Calendar stay in that calendar. Nothing is kept for later: there is
        no retention period, and signing up again starts an empty account.
      </p>

      <h2 className="mt-8 t-title text-ink">How to delete it</h2>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>
          In the iPhone or Android app: Settings → Account → <span className="text-ink">Delete account</span>.
        </li>
        <li>On the web: sign in, then use the button below (or Settings → Account → Delete account).</li>
        <li>
          Can’t sign in? Email{' '}
          <a className="underline" href="mailto:ankithans1947@gmail.com?subject=Delete%20my%20Lift%20account">
            ankithans1947@gmail.com
          </a>{' '}
          from the address on the account and we’ll delete it within 7 days.
        </li>
      </ol>

      <section className="mt-10 rounded-[20px] bg-surface p-5" aria-labelledby="delete-now">
        <h2 id="delete-now" className="t-title text-ink">
          Delete it now
        </h2>
        {deleted ? (
          <p role="status" className="mt-3 text-ink" data-testid="delete-done">
            Your account and its data were deleted.
          </p>
        ) : isLoading ? (
          <p className="mt-2">One moment…</p>
        ) : isAuthenticated ? (
          <DeleteNow onDeleted={() => setDeleted(true)} />
        ) : (
          <div className="mt-3">
            <p>Sign in to the account you want to delete.</p>
            <a href="/signin?next=/delete-account" className="btn btn-primary mt-4 inline-flex px-6">
              Sign in to delete
            </a>
          </div>
        )}
      </section>
    </main>
  )
}

function DeleteNow({ onDeleted }: { onDeleted: () => void }) {
  const methods = useQuery(api.account.signInMethods)
  const exportData = useAction(api.account.exportData)
  const remove = useAction(api.account.remove)
  const { signOut } = useAuthActions()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState<null | 'export' | 'delete'>(null)
  const [error, setError] = useState<string | null>(null)
  const confirmed = typed.trim().toUpperCase() === 'DELETE'

  async function download() {
    setBusy('export')
    setError(null)
    try {
      const json = await exportData({})
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `lift-export-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      setError('The copy could not be made. Try again.')
    } finally {
      setBusy(null)
    }
  }

  async function erase() {
    if (!confirmed) return
    setBusy('delete')
    setError(null)
    try {
      await remove({ confirm: typed })
      onDeleted()
      await bestEffort(signOut(), 'The deleted session was already gone')
    } catch (err) {
      setError(String((err as { data?: unknown })?.data ?? 'The account could not be deleted. Try again.'))
    } finally {
      setBusy(null)
    }
  }

  const ways = methods
    ? [methods.apple && 'Apple', methods.google && 'Google', methods.password && 'email and password'].filter(Boolean)
    : []
  return (
    <div className="mt-3 space-y-4">
      <p data-testid="delete-who">
        Signed in as <span className="text-ink">{methods?.email ?? '…'}</span>
        {ways.length ? ` (signs in with ${ways.join(', ')})` : ''}.
      </p>
      <button onClick={download} disabled={busy !== null} className="btn w-full bg-raised text-ink">
        {busy === 'export' ? <Loader2 className="size-5 animate-spin" /> : <Download className="size-[18px]" />}
        Download a copy of my data
      </button>
      <div>
        <label htmlFor="confirm" className="text-sm font-[600] text-ink">
          Type DELETE to confirm
        </label>
        <input
          id="confirm"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          placeholder="DELETE"
          className="field mt-2"
        />
      </div>
      <button
        onClick={erase}
        disabled={!confirmed || busy !== null}
        className="btn w-full bg-danger text-black disabled:opacity-45"
        data-testid="delete-go"
      >
        {busy === 'delete' ? <Loader2 className="size-5 animate-spin" /> : <Trash2 className="size-[18px]" />}
        Delete my account
      </button>
      {error && (
        <p role="alert" className="flex items-center gap-2 text-sm text-danger">
          <X className="size-4" /> {error}
        </p>
      )}
    </div>
  )
}
