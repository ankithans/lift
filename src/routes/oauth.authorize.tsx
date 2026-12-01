import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useAuthActions } from '@convex-dev/auth/react'
import { useAction, useConvexAuth, useMutation, useQuery } from 'convex/react'
import { Suspense, use, useState } from 'react'
import { AlertTriangle, ArrowLeftRight, BadgeCheck, Check, Eye, Laptop, Loader2, Pencil } from 'lucide-react'
import { api } from '../../convex/_generated/api'
import type { FunctionReturnType } from 'convex/server'
import { Logo } from '#/components/Logo'
import { Toggle } from '#/components/plan/fields'

export const Route = createFileRoute('/oauth/authorize')({
  head: () => ({ meta: [{ title: 'Connect an app · Lift' }] }),
  ssr: false,
  component: Authorize,
})

const RETURN_KEY = 'lift:returnTo'
const PARAMS = [
  'client_id',
  'redirect_uri',
  'response_type',
  'code_challenge',
  'code_challenge_method',
  'scope',
  'state',
  'resource',
] as const

type Prepared = FunctionReturnType<typeof api.oauth.prepare>
type Consent = Extract<Prepared, { kind: 'consent' }>

function readRequest() {
  const search = new URLSearchParams(window.location.search)
  const args: Partial<Record<(typeof PARAMS)[number], string>> = {}
  for (const p of PARAMS) {
    const value = search.get(p)
    if (value !== null) args[p] = value
  }
  return args
}

const unreadable: Prepared = {
  kind: 'error',
  title: 'Lift couldn’t read this request',
  message: 'Go back to the app and try again.',
}

function Authorize() {
  const prepare = useAction(api.oauth.prepare)
  const [request] = useState(() =>
    prepare(readRequest()).then(
      (res) => {
        if (res.kind === 'redirect') window.location.replace(res.url)
        return res
      },
      () => unreadable,
    ),
  )
  return (
    <main className="theme-auto min-h-dvh bg-canvas text-ink">
      <div className="mx-auto flex min-h-dvh max-w-[440px] flex-col px-4 pb-[calc(var(--safe-bottom)+20px)] pt-[calc(var(--safe-top)+28px)] sm:justify-center sm:pt-10">
        <Suspense fallback={<Waiting text="Checking the request…" />}>
          <Answer request={request} />
        </Suspense>
        <Footer />
      </div>
    </main>
  )
}

function Answer({ request }: { request: Promise<Prepared> }) {
  const prepared = use(request)
  const { isAuthenticated, isLoading } = useConvexAuth()
  if (prepared.kind === 'redirect') return <Waiting text="Returning to the app…" />
  if (prepared.kind === 'error') return <Problem title={prepared.title} message={prepared.message} />
  if (isLoading) return <Waiting text="Checking the request…" />
  return isAuthenticated ? <Decide consent={prepared} /> : <SignInFirst consent={prepared} />
}

function Waiting({ text }: { text: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-24 text-muted" role="status">
      <Loader2 aria-hidden className="size-6 animate-spin" />
      <p className="text-callout">{text}</p>
    </div>
  )
}

function Problem({ title, message }: { title: string; message: string }) {
  return (
    <section className="animate-rise rounded-[24px] border border-line bg-surface p-6">
      <AlertTriangle aria-hidden className="size-7 text-warning" />
      <h1 className="mt-4 text-2xl font-[650] leading-7 tracking-[-0.02em]">{title}</h1>
      <p className="mt-2 text-callout leading-6 text-muted">{message}</p>
      <p className="mt-4 text-sm leading-5 text-subtle">Nothing was shared with the app.</p>
    </section>
  )
}

function AppMark({ consent }: { consent: Consent }) {
  const [broken, setBroken] = useState(false)
  const { client } = consent
  const initial = client.name.trim().charAt(0).toUpperCase() || '?'
  return (
    <div className="flex items-center justify-center gap-3" aria-hidden>
      <span className="grid size-14 place-items-center overflow-hidden rounded-[16px] border border-line bg-surface text-2xl font-[650]">
        {client.verifiedAs && client.logoUri && !broken ? (
          <img src={client.logoUri} alt="" className="size-full object-cover" onError={() => setBroken(true)} />
        ) : (
          initial
        )}
      </span>
      <ArrowLeftRight className="size-5 text-subtle" />
      <Logo size={56} className="rounded-[16px]" />
    </div>
  )
}

function Identity({ consent }: { consent: Consent }) {
  const { client } = consent
  if (client.verifiedAs) {
    return (
      <p className="mt-2 flex items-center justify-center gap-1.5 text-sm text-muted">
        <BadgeCheck aria-hidden className="size-4 text-accent" />
        Sends you back to <span className="font-[600] text-ink">{client.redirectHost}</span>
      </p>
    )
  }
  return (
    <div className="mt-4 flex gap-3 rounded-[16px] border border-line bg-raised px-4 py-3 text-left text-sm leading-5">
      {client.loopback ? (
        <Laptop aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
      ) : (
        <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
      )}
      <p className="text-muted">
        {client.loopback ? (
          <>
            An app on this computer (<span className="font-[600] text-ink">{client.redirectHost}</span>). Only continue
            if you just started connecting Lift from it.
          </>
        ) : (
          <>
            Lift hasn’t verified “{client.name}”. It will send you back to{' '}
            <span className="font-[600] text-ink">{client.redirectHost}</span>. Only continue if you trust that site.
          </>
        )}
      </p>
    </div>
  )
}

function Header({ consent, title }: { consent: Consent; title: string }) {
  return (
    <header className="animate-rise text-center">
      <AppMark consent={consent} />
      <h1 className="mt-6 text-2xl font-[650] leading-[30px] tracking-[-0.02em]">{title}</h1>
      <Identity consent={consent} />
    </header>
  )
}

function SignInFirst({ consent }: { consent: Consent }) {
  const navigate = useNavigate()
  return (
    <>
      <Header consent={consent} title={`Sign in to connect ${consent.client.name} to Lift`} />
      <section className="mt-8 animate-rise rounded-[24px] border border-line bg-surface p-5 [animation-delay:60ms]">
        <p className="text-callout leading-6 text-muted">
          You’ll choose what {consent.client.name} may see and change after you sign in. New to Lift? You can create an
          account on the next screen.
        </p>
        <button
          className="btn btn-primary mt-5 w-full"
          onClick={() => {
            sessionStorage.setItem(RETURN_KEY, window.location.pathname + window.location.search)
            void navigate({ to: '/signin' })
          }}
        >
          Sign in to Lift
        </button>
      </section>
    </>
  )
}

function Decide({ consent }: { consent: Consent }) {
  const me = useQuery(api.profile.me)
  const approve = useAction(api.connections.approve)
  const deny = useMutation(api.connections.deny)
  const { signOut } = useAuthActions()
  const navigate = useNavigate()
  const [writes, setWrites] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(consent.scopes.filter((s) => s.write).map((s) => [s.module, true])),
  )
  const [busy, setBusy] = useState<null | 'allow' | 'cancel'>(null)
  const [done, setDone] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const name = consent.client.name

  async function answer(kind: 'allow' | 'cancel') {
    setBusy(kind)
    setError(null)
    try {
      if (kind === 'allow') {
        const scopes = consent.scopes.flatMap((s) =>
          writes[s.module] ? s.scopes : s.scopes.filter((x) => x.endsWith(':read')),
        )
        const res = await approve({ requestId: consent.requestId, scopes })
        setDone(`Connected. Returning to ${res.clientName}…`)
        window.location.assign(res.redirectUrl)
      } else {
        const res = await deny({ requestId: consent.requestId })
        setDone('Cancelled. Returning to the app…')
        window.location.assign(res.redirectUrl)
      }
    } catch (e) {
      const data = (e as { data?: unknown }).data
      setError(typeof data === 'string' ? data : 'Something went wrong. Go back to the app and try again.')
      setBusy(null)
    }
  }

  if (done) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 py-24 text-center" role="status">
        <span className="grid size-12 place-items-center rounded-full bg-accent-dim">
          <Check aria-hidden className="size-6 text-accent" />
        </span>
        <p className="text-base">{done}</p>
      </div>
    )
  }

  const anyWrite = consent.scopes.some((s) => s.write)
  return (
    <>
      <Header consent={consent} title={`${name} wants to use your Lift account`} />

      <section
        aria-labelledby="access-title"
        className="mt-7 animate-rise rounded-[24px] border border-line bg-surface [animation-delay:60ms]"
      >
        <h2
          id="access-title"
          className="px-5 pb-1 pt-4 text-caption font-[600] uppercase tracking-[0.06em] text-subtle"
        >
          {name} will be able to
        </h2>
        <ul>
          {consent.scopes.map((s) => (
            <li key={s.module} className="border-t border-line px-5 py-3 first:border-t-0">
              <p className="text-base font-[600]">{s.area}</p>
              <p className="mt-1 flex gap-2 text-sm leading-5 text-muted">
                <Eye aria-hidden className="mt-0.5 size-4 shrink-0" />
                {s.read}
              </p>
              {s.write && (
                <div className="mt-1 flex gap-2">
                  <Pencil
                    aria-hidden
                    className={`mt-[19px] size-4 shrink-0 ${writes[s.module] ? 'text-accent' : 'text-faint'}`}
                  />
                  <div className="min-w-0 flex-1">
                    <Toggle
                      on={!!writes[s.module]}
                      onChange={(on) => setWrites((w) => ({ ...w, [s.module]: on }))}
                      label="Make changes"
                      hint={s.write}
                    />
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <div className="mt-4 space-y-2 px-1 text-caption leading-5 text-subtle animate-rise [animation-delay:100ms]">
        {anyWrite && <p>Everything {name} changes is listed in your activity log, under its name.</p>}
        <p>Disconnect it any time in Lift → Settings → AI access. {name} never sees your password.</p>
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-[14px] bg-raised px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="mt-6 grid grid-cols-2 gap-2">
        <button className="btn btn-secondary" disabled={busy !== null} onClick={() => void answer('cancel')}>
          {busy === 'cancel' ? <Loader2 className="size-5 animate-spin" /> : 'Cancel'}
        </button>
        <button className="btn btn-primary" disabled={busy !== null} onClick={() => void answer('allow')}>
          {busy === 'allow' ? <Loader2 className="size-5 animate-spin" /> : 'Allow'}
        </button>
      </div>

      <p className="mt-5 text-center text-caption text-subtle">
        Signed in as <span className="text-muted">{me?.email ?? me?.name ?? '…'}</span> ·{' '}
        <button
          className="font-[600] text-muted underline-offset-2 hover:underline"
          onClick={async () => {
            sessionStorage.setItem(RETURN_KEY, window.location.pathname + window.location.search)
            await signOut()
            void navigate({ to: '/signin' })
          }}
        >
          Switch account
        </button>
      </p>
    </>
  )
}

function Footer() {
  return (
    <footer className="mt-auto flex justify-center gap-4 pt-10 text-xs text-subtle">
      <span className="flex items-center gap-1.5">
        <Logo size={14} /> Lift
      </span>
      <a href="/privacy" className="hover:text-muted">
        Privacy
      </a>
      <a href="/terms" className="hover:text-muted">
        Terms
      </a>
    </footer>
  )
}
