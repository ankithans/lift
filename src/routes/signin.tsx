import { createFileRoute, Navigate, useRouter } from '@tanstack/react-router'
import { useAuthActions } from '@convex-dev/auth/react'
import { useConvexAuth } from 'convex/react'
import { useRef, useState, type FormEvent } from 'react'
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
type EmailAction = Flow | 'code' | 'reset' | 'resend'

type AuthError = { message: string; invalid?: 'email' | 'password' | 'credentials' | 'code' }

function authError(raw: string, flow: EmailAction | 'apple'): AuthError {
  if (/TooManyFailedAttempts|Too many/i.test(raw))
    return { message: 'Too many attempts. Wait a few minutes and try again.' }
  if (/Failed to fetch|NetworkError|Load failed/i.test(raw)) return { message: 'Check your connection and try again.' }
  if (/That password is too long/.test(raw))
    return { message: 'Use no more than 256 characters for your password.', invalid: 'password' }
  if (/Use at least 8 characters/.test(raw))
    return { message: 'Use at least 8 characters for your password.', invalid: 'password' }
  if (/Email codes are not set up/.test(raw))
    return { message: 'Email codes are unavailable right now. Go back to sign in another way or try again later.' }
  if (/We could not send the email/.test(raw) || flow === 'reset' || flow === 'resend')
    return { message: 'We couldn’t send a code. Check the email address and try again in a minute.' }
  if (flow === 'signIn')
    return {
      message: 'That email and password don’t match. Check both or reset your password.',
      invalid: 'credentials',
    }
  if (flow === 'signUp')
    return /already exists/i.test(raw)
      ? { message: 'An account with that email already exists. Sign in instead.', invalid: 'email' }
      : { message: 'Could not create the account. Check your email address and try again.' }
  if (flow === 'apple') return { message: 'Sign in with Apple didn’t work. Try again.' }
  return {
    message: 'That code didn’t work. Enter the code from the latest email or ask for a new one.',
    invalid: 'code',
  }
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

function PasswordField({
  id,
  value,
  onChange,
  creating,
  busy,
  error,
}: {
  id: 'password' | 'new-password'
  value: string
  onChange: (password: string) => void
  creating: boolean
  busy: boolean
  error: AuthError | null
}) {
  const [visible, setVisible] = useState(false)
  const label = id === 'new-password' ? 'New password' : 'Password'
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-2">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        {creating && (
          <span id="password-hint" className="text-caption text-muted">
            At least 8 characters
          </span>
        )}
      </div>
      <div className="relative">
        <input
          id={id}
          name={id}
          type={visible ? 'text' : 'password'}
          autoComplete={creating ? 'new-password' : 'current-password'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          minLength={creating ? 8 : undefined}
          readOnly={busy}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={creating ? `${label} (8+ characters)` : label}
          aria-invalid={error?.invalid === 'credentials' || error?.invalid === 'password'}
          aria-describedby={
            [creating && 'password-hint', error && 'signin-error'].filter(Boolean).join(' ') || undefined
          }
          className="field pr-20 placeholder:text-transparent focus:border-accent"
        />
        <button
          type="button"
          aria-controls={id}
          className="absolute inset-y-1 right-1 min-w-16 rounded-xl text-sm font-medium text-accent"
          onClick={() => setVisible(!visible)}
        >
          {visible ? 'Hide' : 'Show'}
          <span className="sr-only"> password</span>
        </button>
      </div>
    </div>
  )
}

function SignIn() {
  const { signIn } = useAuthActions()
  const { isAuthenticated, isLoading } = useConvexAuth()
  const router = useRouter()
  const { next } = Route.useSearch()
  const appleNonce = Route.useLoaderData()
  const [step, setStep] = useState<Step>('choose')
  const [flow, setFlow] = useState<Flow>('signIn')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const codeInput = useRef<HTMLInputElement>(null)
  const [newPassword, setNewPassword] = useState('')
  const [busy, setBusy] = useState<null | 'google' | 'apple' | 'email' | 'resend'>(null)
  const [error, setError] = useState<AuthError | null>(null)
  const [note, setNote] = useState<string | null>(null)

  if (isAuthenticated) return <Navigate to={next ?? '/'} replace />

  const address = email.trim().toLowerCase()
  const go = (to: Step) => {
    setError(null)
    setNote(null)
    setCode('')
    setNewPassword('')
    if (to !== 'code') setPassword('')
    setStep(to)
  }

  async function run(kind: EmailAction, params: Record<string, string>) {
    if (busy) return
    setBusy(kind === 'resend' ? 'resend' : 'email')
    setError(null)
    setNote(null)
    try {
      const result = await signIn('password', params)
      if (result.signingIn) return
      if (kind === 'resend') {
        setCode('')
        setNote('A new code is on its way. Use the latest email.')
        codeInput.current?.focus()
      } else if (kind === 'code') {
        setError(authError('', kind))
      } else {
        go(kind === 'reset' ? 'newpass' : 'code')
      }
    } catch (err) {
      setError(authError(String((err as Error)?.message ?? ''), kind))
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
      setError({ message: 'Google sign-in is unavailable right now. Try email instead.' })
    }
  }

  async function apple() {
    if (!appleNonce) return
    setBusy('apple')
    setError(null)
    try {
      const credential = await appleCredential(appleNonce)
      if (credential) await signIn('apple', credential)
    } catch (err) {
      setError(authError(String((err as Error)?.message ?? ''), 'apple'))
    } finally {
      setBusy(null)
      void router.invalidate()
    }
  }

  const enteringCode = step === 'code' || step === 'newpass'
  const resetting = step === 'reset' || step === 'newpass'
  const emailId = resetting ? 'reset-email' : 'email'
  const codeId = resetting ? 'reset-code' : 'code'
  const describedBy = error ? 'signin-error' : 'signin-instructions'

  function requestCodeOrSignIn() {
    const params: Record<string, string> = resetting
      ? { flow: 'reset', email: address }
      : { flow, email: address, password }
    if (!resetting && flow === 'signUp' && name.trim()) params.name = name.trim()
    void run(enteringCode ? 'resend' : resetting ? 'reset' : flow, params)
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!enteringCode) return requestCodeOrSignIn()
    if (code.length !== 6) return
    void run(
      'code',
      resetting
        ? { flow: 'reset-verification', email: address, code, newPassword }
        : { flow: 'email-verification', email: address, code },
    )
  }

  const action = {
    choose: '',
    email: flow === 'signIn' ? 'Sign in' : 'Create account',
    code: 'Verify and continue',
    reset: 'Send code',
    newpass: 'Set password and sign in',
  }[step]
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
    <main className="relative min-h-dvh bg-black">
      <div
        className={`relative mx-auto flex min-h-dvh max-w-[420px] flex-col px-5 pb-[calc(var(--safe-bottom)+16px)] sm:px-6 ${step === 'choose' ? 'pt-[calc(var(--safe-top)+18dvh)]' : 'pt-[calc(var(--safe-top)+clamp(12px,6dvh,64px))]'}`}
      >
        {step === 'choose' ? (
          <div className="animate-rise">
            <Logo size={40} />
            <h1 className="mt-5 text-[40px] font-[650] leading-[44px] tracking-[-0.04em]">{BRAND}.</h1>
            <p className="mt-3 text-[16px] leading-6 text-muted">Plan your day, build habits and track workouts.</p>
          </div>
        ) : (
          <div className="animate-fade">
            <button
              type="button"
              onClick={() => go(step === 'email' ? 'choose' : step === 'newpass' ? 'reset' : 'email')}
              disabled={busy !== null}
              aria-label="Back"
              className="press -ml-2 grid size-11 place-items-center rounded-full text-muted hover:text-ink"
            >
              <ArrowLeft className="size-5" />
            </button>
            <h1 className="mt-4 t-large" data-testid="signin-title">
              {title}
            </h1>
            <p id="signin-instructions" className="mt-2 t-body text-muted [overflow-wrap:anywhere]">
              {enteringCode ? (
                <>
                  We sent a 6-digit code to <strong className="font-medium text-ink">{address}</strong>. It works for 15
                  minutes.
                </>
              ) : resetting ? (
                'Enter your email and we’ll send you a code to set a new password.'
              ) : flow === 'signUp' ? (
                'One account for the web, the app and your AI assistants.'
              ) : (
                'Welcome back.'
              )}
            </p>
          </div>
        )}

        <div className={step === 'choose' ? 'mt-auto space-y-3 pt-12 animate-rise' : 'space-y-3 pt-6'}>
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
                disabled={busy !== null}
                className="btn w-full border border-edge bg-black text-ink hover:bg-surface"
              >
                <Mail className="size-[18px]" strokeWidth={1.75} />
                Continue with email
              </button>
            </>
          )}
          {step !== 'choose' && (
            <form
              key={step + flow}
              onSubmit={submit}
              onChange={() => {
                setError(null)
                setNote(null)
              }}
              className="space-y-4 animate-fade"
            >
              {enteringCode ? (
                <div>
                  {resetting && <input type="hidden" name="email" autoComplete="username" value={address} />}
                  <label htmlFor={codeId} className="sr-only">
                    6-digit code
                  </label>
                  <input
                    ref={codeInput}
                    id={codeId}
                    name="code"
                    autoFocus
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    required
                    readOnly={busy !== null}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6-digit code"
                    aria-invalid={error?.invalid === 'code'}
                    aria-describedby={describedBy}
                    className="field text-center text-xl tracking-[0.35em] tabular-nums placeholder:text-base placeholder:tracking-normal focus:border-accent"
                  />
                </div>
              ) : (
                <div>
                  <label htmlFor={emailId} className="mb-1.5 block text-sm font-medium">
                    Email
                  </label>
                  <input
                    id={emailId}
                    name="email"
                    type="email"
                    autoFocus
                    autoComplete="email"
                    inputMode="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    readOnly={busy !== null}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Email"
                    className="field placeholder:text-transparent focus:border-accent"
                    aria-invalid={error?.invalid === 'credentials' || error?.invalid === 'email'}
                    aria-describedby={describedBy}
                  />
                </div>
              )}
              {(step === 'email' || step === 'newpass') && (
                <PasswordField
                  id={resetting ? 'new-password' : 'password'}
                  creating={resetting || flow === 'signUp'}
                  value={resetting ? newPassword : password}
                  onChange={resetting ? setNewPassword : setPassword}
                  busy={busy !== null}
                  error={error}
                />
              )}
              {step === 'email' && flow === 'signUp' && (
                <div>
                  <label htmlFor="name" className="mb-1.5 block text-sm font-medium">
                    First name (optional)
                  </label>
                  <input
                    id="name"
                    name="name"
                    type="text"
                    autoComplete="given-name"
                    readOnly={busy !== null}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="First name (optional)"
                    className="field placeholder:text-transparent focus:border-accent"
                  />
                </div>
              )}
              {error && (
                <p id="signin-error" role="alert" className="text-sm text-danger">
                  {error.message}
                </p>
              )}
              {note && (
                <p role="status" className="text-sm text-muted">
                  {note}
                </p>
              )}
              <button
                type="submit"
                disabled={
                  busy !== null || (enteringCode && code.length !== 6) || (step === 'newpass' && newPassword.length < 8)
                }
                aria-busy={busy === 'email'}
                className="btn btn-primary w-full"
              >
                {busy === 'email' && <Loader2 aria-hidden className="size-5 animate-spin" />}
                {action}
                {step === 'email' && !busy && <ArrowRight aria-hidden className="size-[18px]" />}
              </button>
              {step !== 'reset' && (
                <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm">
                  {enteringCode ? (
                    <>
                      <button
                        type="button"
                        className="min-h-11 px-1 text-accent"
                        disabled={busy !== null}
                        onClick={requestCodeOrSignIn}
                      >
                        {busy === 'resend' ? 'Sending…' : 'Send a new code'}
                      </button>
                      <button
                        type="button"
                        className="min-h-11 px-1 text-muted hover:text-ink"
                        disabled={busy !== null}
                        onClick={() => go(resetting ? 'reset' : 'email')}
                      >
                        Use another email
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="min-h-11 px-1 text-accent"
                        disabled={busy !== null}
                        onClick={() => {
                          setFlow(flow === 'signIn' ? 'signUp' : 'signIn')
                          go('email')
                        }}
                      >
                        {flow === 'signIn' ? 'Create an account' : 'I have an account'}
                      </button>
                      {flow === 'signIn' && (
                        <button
                          type="button"
                          className="min-h-11 px-1 text-muted hover:text-ink"
                          disabled={busy !== null}
                          onClick={() => go('reset')}
                        >
                          Forgot password?
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </form>
          )}
          {step === 'choose' && error && (
            <p role="alert" className="pt-1 text-center text-sm text-danger">
              {error.message}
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
