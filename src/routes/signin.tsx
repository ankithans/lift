import { createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
import { useAuthActions } from '@convex-dev/auth/react'
import { useConvexAuth } from 'convex/react'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Loader2, Mail } from 'lucide-react'
import { Logo } from '#/components/Logo'
import { APPLE_SERVICES_ID, appleCredential, prepareApple } from '#/lib/apple'
import { BRAND } from '#/lib/brand'
import { bestEffort } from '#/lib/effort'

const NEXT = new Set(['/delete-account'])

export const Route = createFileRoute('/signin')({
  head: () => ({ meta: [{ title: `Sign in · ${BRAND}` }] }),
  ssr: false,
  validateSearch: (search: Record<string, unknown>): { next?: string } =>
    typeof search.next === 'string' && NEXT.has(search.next) ? { next: search.next } : {},
  loader: () => bestEffort(prepareApple(), 'Sign in with Apple is not ready'),
  component: SignIn,
})

type Step = 'choose' | 'email' | 'code' | 'reset' | 'newpass'
type Flow = 'signIn' | 'signUp'

function words(raw: string, flow: Flow | 'code' | 'reset' | 'apple'): string {
  if (/TooManyFailedAttempts|Too many/i.test(raw)) return 'Too many attempts. Wait a few minutes and try again.'
  const ours =
    /(Use at least 8 characters[^.]*\.|That password is too long\.|Email codes are not set up[^.]*\.[^.]*\.|We could not send the email[^.]*\.[^.]*\.|Sign in with \w+ is not set up[^.]*\.|That sign-in (took too long|could not be checked)\. Try again\.)/.exec(
      raw,
    )
  if (ours) return ours[0]
  if (flow === 'signIn')
    return /InvalidAccountId/.test(raw)
      ? 'No account with that email yet. Tap “Create an account”.'
      : 'That email and password don’t match.'
  if (flow === 'signUp')
    return /already exists/i.test(raw)
      ? 'An account with that email already exists. Sign in instead.'
      : 'Could not create the account. Check the email and use 8 or more characters for the password.'
  if (flow === 'apple') return 'Sign in with Apple didn’t work. Try again.'
  return 'That code didn’t work. Check it, or ask for a new one.'
}

function AppleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 17 20" aria-hidden fill="currentColor">
      <path d="M14.1 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.3-.9-1.7 0-3.3 1-4.2 2.5-1.8 3.1-.5 7.7 1.3 10.2.9 1.2 1.9 2.6 3.2 2.6 1.3-.1 1.8-.8 3.3-.8 1.6 0 2 .8 3.4.8 1.4 0 2.3-1.3 3.1-2.5 1-1.4 1.4-2.8 1.4-2.9-.1 0-2.8-1-2.8-4zM11.6 3c.7-.8 1.2-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4z" />
    </svg>
  )
}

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
  const router = useRouter()
  const { next } = Route.useSearch()
  const appleNonce = Route.useLoaderData()
  const [step, setStep] = useState<Step>('choose')
  const [flow, setFlow] = useState<Flow>('signIn')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [busy, setBusy] = useState<null | 'google' | 'apple' | 'email'>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    if (isAuthenticated) navigate({ to: next ?? '/', replace: true })
  }, [isAuthenticated, navigate, next])

  const address = email.trim().toLowerCase()
  const go = (to: Step) => {
    setError(null)
    setNote(null)
    setStep(to)
  }

  async function run(kind: Flow | 'code' | 'reset', params: Record<string, string>, then?: () => void) {
    setBusy('email')
    setError(null)
    try {
      const result = await signIn('password', params)
      if (!result.signingIn) then?.()
    } catch (err) {
      setError(words(String((err as Error)?.message ?? ''), kind))
    } finally {
      setBusy(null)
    }
  }

  async function google() {
    setBusy('google')
    setError(null)
    try {
      await signIn('google', { redirectTo: window.location.origin + (next ?? '/') })
    } catch {
      setBusy(null)
      setError('Google sign-in is unavailable right now. Try email instead.')
    }
  }

  async function apple() {
    if (!appleNonce) return
    setBusy('apple')
    setError(null)
    const credential = await appleCredential(appleNonce)
    try {
      if (credential) await signIn('apple', credential)
    } catch (err) {
      setError(words(String((err as Error)?.message ?? ''), 'apple'))
    } finally {
      setBusy(null)
      void router.invalidate()
    }
  }

  function submitEmail(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const params: Record<string, string> = { flow, email: address, password }
    if (flow === 'signUp' && name.trim()) params.name = name.trim()
    void run(flow, params, () => {
      setCode('')
      go('code')
    })
  }
  function submitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    void run('code', { flow: 'email-verification', email: address, code: code.replace(/\D/g, '') })
  }
  function resend() {
    const params: Record<string, string> = { flow, email: address, password }
    if (flow === 'signUp' && name.trim()) params.name = name.trim()
    void run(flow, params, () => setNote('A new code is on its way.'))
  }
  function submitReset(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    void run('reset', { flow: 'reset', email: address }, () => {
      setCode('')
      go('newpass')
    })
  }
  function submitNewPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    void run('reset', {
      flow: 'reset-verification',
      email: address,
      code: code.replace(/\D/g, ''),
      newPassword,
    })
  }

  const field = 'field'
  const describedBy = error ? 'signin-error' : undefined
  const title =
    step === 'code'
      ? 'Check your email'
      : step === 'reset'
        ? 'Reset your password'
        : step === 'newpass'
          ? 'Choose a new password'
          : flow === 'signUp'
            ? 'Create your account'
            : 'Sign in with email'

  return (
    <main className="relative min-h-dvh overflow-hidden bg-black">
      <div className="relative mx-auto flex min-h-dvh max-w-[420px] flex-col px-6 pb-[calc(var(--safe-bottom)+28px)] pt-[calc(var(--safe-top)+18vh)]">
        {step === 'choose' ? (
          <div className="animate-rise">
            <Logo size={40} />
            <h1 className="mt-5 text-[40px] font-[650] leading-[44px] tracking-[-0.04em]">{BRAND}.</h1>
            <p className="mt-3 text-[16px] leading-6 text-muted">Your next set starts here.</p>
          </div>
        ) : (
          <div className="animate-fade">
            <button
              type="button"
              onClick={() => go(step === 'email' ? 'choose' : step === 'newpass' ? 'reset' : 'email')}
              aria-label="Back"
              className="press -ml-2 grid size-11 place-items-center rounded-full text-muted hover:text-ink"
            >
              <ArrowLeft className="size-5" />
            </button>
            <h1 className="mt-4 t-large" data-testid="signin-title">
              {title}
            </h1>
            <p className="mt-2 t-body text-muted">
              {step === 'code'
                ? `We sent a 6-digit code to ${address}. It works for 15 minutes.`
                : step === 'reset'
                  ? 'Enter your email and we’ll send you a code to set a new password.'
                  : step === 'newpass'
                    ? `Enter the code we sent to ${address} and your new password.`
                    : flow === 'signUp'
                      ? 'One account for the web, the app and your AI assistants.'
                      : 'Welcome back.'}
            </p>
          </div>
        )}

        <div className="mt-auto space-y-3 pt-12 animate-rise [animation-delay:80ms]">
          {step === 'choose' && (
            <>
              {APPLE_SERVICES_ID && (
                <button
                  onClick={apple}
                  disabled={busy !== null || isLoading || !appleNonce}
                  className="btn w-full bg-white text-black hover:bg-white/90"
                >
                  {busy === 'apple' ? <Loader2 className="size-5 animate-spin" /> : <AppleMark />}
                  Continue with Apple
                </button>
              )}
              <button
                onClick={google}
                disabled={busy !== null || isLoading}
                className="btn w-full bg-white text-black hover:bg-white/90"
              >
                {busy === 'google' ? <Loader2 className="size-5 animate-spin" /> : <GoogleMark />}
                Continue with Google
              </button>
              <button
                onClick={() => go('email')}
                className="btn w-full border border-line-strong bg-black text-ink hover:bg-surface"
              >
                <Mail className="size-[18px]" strokeWidth={1.75} />
                Continue with email
              </button>
            </>
          )}
          {step === 'email' && (
            <form onSubmit={submitEmail} className="space-y-3 animate-fade">
              <label htmlFor="email" className="sr-only">
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className={field}
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy}
              />
              <label htmlFor="password" className="sr-only">
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete={flow === 'signIn' ? 'current-password' : 'new-password'}
                required
                minLength={flow === 'signUp' ? 8 : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={flow === 'signUp' ? 'Password (8+ characters)' : 'Password'}
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy}
                className={field}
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
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="First name (optional)"
                    className={field}
                  />
                </>
              )}
              <button type="submit" disabled={busy !== null} className="btn btn-primary w-full">
                {busy === 'email' ? <Loader2 className="size-5 animate-spin" /> : null}
                {flow === 'signIn' ? 'Sign in' : 'Create account'}
                {busy !== 'email' && <ArrowRight className="size-[18px]" />}
              </button>
              <div className="flex items-center justify-between pt-1 text-sm">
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
                {flow === 'signIn' && (
                  <button type="button" className="min-h-11 px-1 text-muted hover:text-ink" onClick={() => go('reset')}>
                    Forgot password?
                  </button>
                )}
              </div>
            </form>
          )}
          {step === 'code' && (
            <form onSubmit={submitCode} className="space-y-3 animate-fade">
              <label htmlFor="code" className="sr-only">
                6-digit code
              </label>
              <input
                id="code"
                name="code"
                autoFocus
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="6-digit code"
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy}
                className={`${field} text-center tracking-[0.4em] tabular-nums placeholder:tracking-normal`}
              />
              <button
                type="submit"
                disabled={busy !== null || code.trim().length < 6}
                className="btn btn-primary w-full"
              >
                {busy === 'email' ? <Loader2 className="size-5 animate-spin" /> : null}
                Verify and continue
              </button>
              <div className="flex items-center justify-between pt-1 text-sm">
                <button type="button" className="min-h-11 px-1 text-accent" disabled={busy !== null} onClick={resend}>
                  Send a new code
                </button>
                <button type="button" className="min-h-11 px-1 text-muted hover:text-ink" onClick={() => go('email')}>
                  Use another email
                </button>
              </div>
            </form>
          )}
          {step === 'reset' && (
            <form onSubmit={submitReset} className="space-y-3 animate-fade">
              <label htmlFor="reset-email" className="sr-only">
                Email
              </label>
              <input
                id="reset-email"
                type="email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                aria-describedby={describedBy}
                className={field}
              />
              <button type="submit" disabled={busy !== null} className="btn btn-primary w-full">
                {busy === 'email' ? <Loader2 className="size-5 animate-spin" /> : null}
                Send code
              </button>
            </form>
          )}
          {step === 'newpass' && (
            <form onSubmit={submitNewPassword} className="space-y-3 animate-fade">
              <label htmlFor="reset-code" className="sr-only">
                6-digit code
              </label>
              <input
                id="reset-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="6-digit code"
                aria-describedby={describedBy}
                className={`${field} text-center tracking-[0.4em] tabular-nums placeholder:tracking-normal`}
              />
              <label htmlFor="new-password" className="sr-only">
                New password
              </label>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (8+ characters)"
                aria-describedby={describedBy}
                className={field}
              />
              <button
                type="submit"
                disabled={busy !== null || code.trim().length < 6 || newPassword.length < 8}
                className="btn btn-primary w-full"
              >
                {busy === 'email' ? <Loader2 className="size-5 animate-spin" /> : null}
                Set password and sign in
              </button>
            </form>
          )}
          {error && (
            <p id="signin-error" role="alert" className="pt-1 text-center text-[14px] text-danger animate-fade">
              {error}
            </p>
          )}
          {note && !error && (
            <p role="status" className="pt-1 text-center text-sm text-muted animate-fade">
              {note}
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
