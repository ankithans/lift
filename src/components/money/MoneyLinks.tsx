import { useAction, useMutation, useQuery } from 'convex/react'
import { ArrowUpRight, ChartNoAxesCombined, ChevronRight, Landmark, ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Sheet } from '#/components/Sheet'
import { useOnline } from '#/lib/convex'

const providers = [
  { provider: 'fold', name: 'Fold', kind: 'Bank balances' },
  { provider: 'groww', name: 'Groww', kind: 'Holdings' },
  { provider: 'kite', name: 'Zerodha Kite', kind: 'Holdings' },
] as const

type Provider = (typeof providers)[number]
type ProviderId = Provider['provider']

export function MoneyLinks({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        data-testid="money-links-open"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={`press group flex min-h-12 items-center gap-2 text-left text-caption font-medium text-muted hover:text-ink ${compact ? '' : 'w-full'}`}
      >
        <Landmark aria-hidden className={compact ? 'size-4 text-accent' : 'mr-1 size-5 shrink-0 text-accent'} />
        {compact ? (
          'Banks & investments'
        ) : (
          <>
            <span className="min-w-0 flex-1 py-4">
              <span className="block text-base font-semibold text-ink">Banks and investments</span>
              <span className="block font-normal">Check balances and investment holdings</span>
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 transition-transform group-hover:translate-x-1" />
          </>
        )}
      </button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={
          <span className="font-serif text-xl font-normal tracking-tight min-[360px]:text-2xl">
            Banks and investments
          </span>
        }
        label="Banks and investments"
      >
        {open && <Connections />}
      </Sheet>
    </>
  )
}

function Connections() {
  const status = useQuery(api.moneyLinks.status, {})
  const online = useOnline()
  const connect = useAction(api.moneyLinks.connect)
  const [opening, setOpening] = useState<ProviderId | null>(null)

  async function signIn(provider: ProviderId, button: HTMLButtonElement) {
    const popup = window.open('about:blank', '_blank')
    if (!popup) throw new Error('blocked')
    popup.opener = null
    setOpening(provider)
    try {
      const { url } = await connect({ provider })
      // Closing the sheet while the provider prepares sign-in cancels navigation.
      if (button.isConnected && !popup.closed) popup.location.replace(url)
      else popup.close()
    } catch (e) {
      popup.close()
      throw e
    } finally {
      setOpening(null)
    }
  }

  return (
    <div data-testid="money-links" className="pb-1">
      <div id="money-permissions" className="border-t-2 border-accent pt-4 text-sm leading-5">
        <p>Lift reads balances or holdings only when you ask. Snapshots stay out of your spending totals.</p>
        <div className="mt-3 flex gap-2.5 border-l-2 border-warning bg-warning/10 p-3 text-caption leading-5">
          <ShieldAlert aria-hidden className="size-5 shrink-0 text-warning" />
          <p>
            <strong className="font-semibold text-warning">Review the permissions before approving.</strong> Your
            provider may grant wider access, including trading. Lift never places orders.
          </p>
        </div>
        <p className="py-3 text-caption text-muted">
          Sign-in opens in a new tab. Return here with your 8-digit code. Lift encrypts sign-in details. Sessions last
          up to 24 hours.
        </p>
      </div>
      {!online && (
        <p role="status" className="text-sm text-warning">
          Go online to manage connections.
        </p>
      )}
      {status === undefined ? (
        <p role="status" className="py-6 text-center text-sm text-muted">
          Checking connections…
        </p>
      ) : (
        providers.map((item) => {
          const { provider } = item
          const link = status.find((s) => s.provider === provider)
          const connected = link?.connected ?? false
          return (
            <Connection
              key={`${provider}-${connected}`}
              item={item}
              connected={connected}
              pending={link?.pending ?? false}
              confirming={link?.confirming ?? false}
              expired={link?.expired ?? false}
              disabled={!online || opening !== null}
              opening={opening === provider}
              onConnect={(button) => signIn(provider, button)}
            />
          )
        })
      )}
    </div>
  )
}

function Connection({
  item: { provider, name, kind },
  connected,
  pending,
  confirming,
  expired,
  disabled,
  opening,
  onConnect,
}: {
  item: Provider
  connected: boolean
  pending: boolean
  confirming: boolean
  expired: boolean
  disabled: boolean
  opening: boolean
  onConnect: (button: HTMLButtonElement) => Promise<void>
}) {
  const snapshot = useAction(api.moneyLinks.snapshot)
  const disconnect = useMutation(api.moneyLinks.disconnect)
  const [rows, setRows] = useState<{ label: string; value: string }[] | null>(null)
  const [busy, setBusy] = useState<'reading' | 'removing' | null>(null)
  const [error, setError] = useState('')
  const Icon = provider === 'fold' ? Landmark : ChartNoAxesCombined

  async function read() {
    setBusy('reading')
    setError('')
    try {
      const result = await snapshot({ provider })
      if (result.error) setError(result.error)
      else setRows(result.rows)
    } catch {
      setError(`Couldn’t load details from ${name}. Try again.`)
    } finally {
      setBusy(null)
    }
  }

  async function remove() {
    setRows(null)
    setBusy('removing')
    setError('')
    try {
      await disconnect({ provider })
    } catch {
      setError(`Couldn’t remove the connection to ${name}. Try again.`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <section
      aria-label={name}
      data-testid={`money-link-${provider}`}
      className="border-t border-line-strong py-3 last:pb-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Icon aria-hidden className="size-5 shrink-0 text-accent" />
          <div>
            <h3 className="text-base font-semibold tracking-tight">{name}</h3>
            <p className={`text-caption ${connected ? 'text-success' : pending ? 'text-warning' : 'text-muted'}`}>
              {connected
                ? 'Connected'
                : confirming
                  ? 'Enter your code'
                  : pending
                    ? 'Awaiting approval'
                    : expired
                      ? 'Session ended. Connect again.'
                      : kind}
            </p>
          </div>
        </div>
        {connected ? (
          <button
            type="button"
            data-testid={`money-snapshot-${provider}`}
            aria-expanded={rows !== null}
            disabled={rows === null && (disabled || busy !== null)}
            onClick={() => (rows === null ? void read() : setRows(null))}
            className="btn btn-secondary btn-sm min-h-11 px-3 text-sm text-accent"
          >
            {busy === 'reading' ? 'Loading…' : rows === null ? 'Show snapshot' : 'Hide snapshot'}
            <span className="sr-only"> for {name}</span>
          </button>
        ) : confirming ? null : (
          <button
            type="button"
            data-testid={`money-connect-${provider}`}
            aria-describedby={provider === 'fold' ? 'money-permissions money-fold-requirements' : 'money-permissions'}
            disabled={disabled || busy !== null}
            onClick={(e) => {
              setError('')
              void onConnect(e.currentTarget).catch((e) =>
                setError(
                  e instanceof Error && e.message === 'blocked'
                    ? 'Allow pop-ups for Lift, then try again.'
                    : `Couldn’t open ${name}. Try again.`,
                ),
              )
            }}
            className="btn btn-sm min-h-11 gap-1 bg-accent-dim px-3 text-sm text-accent hover:bg-accent hover:text-accent-ink"
          >
            {opening ? 'Opening…' : pending ? 'Try again' : 'Connect'}
            <span className="sr-only"> {name}</span>
            <ArrowUpRight aria-hidden className="size-4" />
          </button>
        )}
      </div>
      {confirming && <ConfirmCode provider={provider} disabled={disabled || busy !== null} />}
      {provider === 'fold' && !connected && !confirming && (
        <p id="money-fold-requirements" className="mt-2 text-caption leading-5 text-muted">
          Fold Plus or Believer required. Enable access in Fold under Profile › MCP.
        </p>
      )}
      <span role="status" className="sr-only">
        {busy === 'reading' ? `Loading ${name} snapshot` : rows?.length ? `${name} snapshot ready` : ''}
      </span>
      {rows !== null &&
        (rows.length === 0 ? (
          <p role="status" className="mt-3 text-sm text-muted">
            No details to show for {name}.
          </p>
        ) : (
          <div>
            <p className="mt-3 text-caption text-muted">
              Preview of up to 12 items. See your provider for the full list.
            </p>
            <dl className="divide-hair mt-3 border-y border-line text-sm" data-testid={`money-values-${provider}`}>
              {rows.map(({ label, value }, i) => (
                <div key={i} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2.5 wrap-anywhere">
                  <dt className="text-muted">{label}</dt>
                  <dd className="num text-lg font-semibold tracking-tight text-accent">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
      {(connected || pending) && (
        <button
          type="button"
          data-testid={`money-disconnect-${provider}`}
          disabled={disabled || busy !== null}
          onClick={() => void remove()}
          className="press -mb-2 mt-1 min-h-12 text-caption font-semibold text-muted hover:text-danger"
        >
          {busy === 'removing' ? 'Removing…' : connected ? 'Disconnect' : 'Cancel connection'}
          <span className="sr-only"> {name}</span>
        </button>
      )}
    </section>
  )
}

function ConfirmCode({ provider, disabled }: { provider: ProviderId; disabled: boolean }) {
  const confirm = useMutation(api.moneyLinks.confirm)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function finish() {
    if (busy || disabled) return
    setBusy(true)
    setError('')
    try {
      const reply = await confirm({ provider, code })
      setError(reply.error)
    } catch {
      setError('Couldn’t confirm the code. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="mt-3 grid grid-cols-1 gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        void finish()
      }}
    >
      <label className="text-sm">
        8-digit code from your browser
        <input
          data-testid={`money-code-${provider}`}
          inputMode="numeric"
          autoComplete="off"
          className="num mt-1 block min-h-12 w-full min-w-0 rounded-xl border border-edge bg-canvas px-3 text-xl tracking-widest"
          value={code}
          onChange={(e) => {
            setError('')
            setCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 8))
          }}
        />
      </label>
      <p className="text-caption text-muted">Expires in 5 minutes. Only enter a code from a sign-in you started.</p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <button type="submit" disabled={disabled || busy || code.length !== 8} className="btn btn-primary">
        {busy ? 'Checking…' : 'Confirm connection'}
      </button>
    </form>
  )
}
