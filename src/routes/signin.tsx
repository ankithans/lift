import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useAuthActions } from '@convex-dev/auth/react'
import { useConvexAuth } from 'convex/react'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Loader2, Mail } from 'lucide-react'
import { Logo } from '#/components/Logo'

export const Route = createFileRoute('/signin')({
  head: () => ({ meta: [{ title: 'Sign in · Lift' }] }),
  ssr: false,
  component: SignIn,
})

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
      />
    </svg>
  )
}

function SignIn() {
  const { signIn } = useAuthActions()
  const { isAuthenticated, isLoading } = useConvexAuth()
  const navigate = useNavigate()
  const [mode, setMode] = useState<'choose' | 'email'>('choose')
  const [flow, setFlow] = useState<'signIn' | 'signUp'>('signIn')
  const [busy, setBusy] = useState<null | 'google' | 'email'>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (isAuthenticated) navigate({ to: '/', replace: true })
  }, [isAuthenticated, navigate])

  async function google() {
    setBusy('google')
    setError(null)
    try {
      await signIn('google', { redirectTo: window.location.origin + '/' })
    } catch {
      setBusy(null)
      setError('Google sign-in is unavailable right now. Try email instead.')
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    data.set('flow', flow)
    setBusy('email')
    setError(null)
    try {
      await signIn('password', data)
    } catch (err) {
      const msg = String((err as Error)?.message ?? '')
      setError(
        flow === 'signIn'
          ? /InvalidAccountId/.test(msg)
            ? 'No account with that email yet. Tap “Create an account”.'
            : /TooManyFailedAttempts/.test(msg)
              ? 'Too many attempts. Wait a few minutes and try again.'
              : 'That email and password don’t match.'
          : /already exists/i.test(msg)
            ? 'An account with that email already exists. Sign in instead.'
            : 'Could not create the account. Use a valid email and 8+ characters for the password.',
      )
    } finally {
      setBusy(null)
    }
  }

  return (
    <main className="relative min-h-dvh overflow-hidden bg-black">
      <div className="relative mx-auto flex min-h-dvh max-w-[420px] flex-col px-6 pb-[calc(var(--safe-bottom)+28px)] pt-[calc(var(--safe-top)+18vh)]">
        <div className="animate-rise">
          <Logo size={40} />
          <h1 className="mt-5 text-[40px] font-[650] leading-[44px] tracking-[-0.04em]">Lift.</h1>
          <p className="mt-3 text-[16px] leading-6 text-muted">Your next set starts here.</p>
        </div>

        <div className="mt-auto space-y-3 pt-12 animate-rise [animation-delay:80ms]">
          {mode === 'choose' ? (
            <>
              <button
                onClick={google}
                disabled={busy !== null || isLoading}
                className="btn w-full bg-white text-black hover:bg-white/90"
              >
                {busy === 'google' ? <Loader2 className="size-5 animate-spin" /> : <GoogleMark />}
                Continue with Google
              </button>
              <button
                onClick={() => setMode('email')}
                className="btn w-full border border-line-strong bg-black text-ink hover:bg-surface"
              >
                <Mail className="size-[18px]" strokeWidth={1.75} />
                Continue with email
              </button>
            </>
          ) : (
            <form onSubmit={submit} className="space-y-3 animate-fade">
              <label htmlFor="email" className="sr-only">
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                placeholder="Email"
                className="field"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'signin-error' : undefined}
              />
              <label htmlFor="password" className="sr-only">
                Password
              </label>
              <input
                name="password"
                type="password"
                autoComplete={flow === 'signIn' ? 'current-password' : 'new-password'}
                required
                minLength={8}
                id="password"
                placeholder="Password"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'signin-error' : undefined}
                className="field"
              />
              {flow === 'signUp' && (
                <>
                  <label htmlFor="name" className="sr-only">
                    First name (optional)
                  </label>
                  <input
                    id="name"
                    name="name"
                    type="text"
                    autoComplete="given-name"
                    placeholder="First name (optional)"
                    className="field"
                  />
                </>
              )}
              <button type="submit" disabled={busy !== null} className="btn btn-primary w-full">
                {busy === 'email' ? <Loader2 className="size-5 animate-spin" /> : null}
                {flow === 'signIn' ? 'Sign in' : 'Create account'}
                {busy !== 'email' && <ArrowRight className="size-[18px]" />}
              </button>
              <div className="flex items-center justify-between pt-1 text-[14px]">
                <button
                  type="button"
                  className="min-h-11 px-1 text-muted hover:text-ink"
                  onClick={() => setMode('choose')}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="min-h-11 px-1 text-accent"
                  onClick={() => {
                    setFlow(flow === 'signIn' ? 'signUp' : 'signIn')
                    setError(null)
                  }}
                >
                  {flow === 'signIn' ? 'Create an account' : 'I have an account'}
                </button>
              </div>
            </form>
          )}
          {error && (
            <p id="signin-error" role="alert" className="pt-1 text-center text-[14px] text-danger animate-fade">
              {error}
            </p>
          )}
          <p className="flex justify-center gap-4 pt-3 text-[12px] text-muted">
            <a href="/privacy" className="inline-flex min-h-12 items-center px-2 hover:text-ink">
              Privacy
            </a>
            <a href="/terms" className="inline-flex min-h-12 items-center px-2 hover:text-ink">
              Terms
            </a>
          </p>
        </div>
      </div>
    </main>
  )
}
