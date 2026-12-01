import { Link, createFileRoute } from '@tanstack/react-router'
import { useAction, useMutation, useQuery } from 'convex/react'
import { Check, Copy, ExternalLink, KeyRound, MessageSquareText, Smartphone } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../../convex/_generated/api'
import { PageHeader } from '#/components/PageHeader'
import { formatError, inr } from '#/lib/money'
import { toast } from '#/lib/toast'

export const Route = createFileRoute('/_app/money/alerts')({
  head: () => ({ meta: [{ title: 'Bank alerts · Lift' }] }),
  component: MoneyAlertsPage,
})

const SHORTCUT_URL = '/shortcuts/Send%20to%20Lift.shortcut'

const STATUS: Record<string, string> = {
  added: 'Added',
  confirmed: 'Added after review',
  review: 'Waiting for review',
  duplicate: 'Already in Lift',
  dismissed: 'Left out',
  unread: 'Couldn’t read',
}

const STEPS = [
  { title: 'Make your key', detail: 'It lets the Shortcut send alerts to your Lift, and nothing else.' },
  {
    title: 'Add the “Send to Lift” Shortcut on your iPhone',
    detail:
      'Open the link on the iPhone, download it and open it from Downloads, then tap Set Up Shortcut and paste your key when it asks.',
    shot: 'Set Up Shortcut with the key question',
  },
  {
    title: 'Shortcuts → Automation → New Automation → Message',
    detail:
      'Under Sender, choose your bank (for example HDFCBK). Or use Message Contains “debited”, then add another for “credited”.',
    shot: 'Message automation: Sender or Message Contains',
  },
  {
    title: 'Choose Run Immediately',
    detail: 'Turn off Notify When Run if you like. iOS 17 or later runs it without asking.',
    shot: 'Run Immediately selected',
  },
  {
    title: 'Next → Run Shortcut → Send to Lift',
    detail: 'Set its input to Shortcut Input, then Done. The next bank SMS appears in Money.',
    shot: 'Run Shortcut action with Shortcut Input',
  },
]

function Switch({
  label,
  hint,
  on,
  onToggle,
  testId,
}: {
  label: string
  hint: string
  on: boolean
  onToggle: () => void
  testId: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      data-testid={testId}
      onClick={onToggle}
      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
    >
      <div>
        <div className="text-sm font-medium text-ink">{label}</div>
        <div className="text-xs text-muted">{hint}</div>
      </div>
      <span
        className={`flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 ${on ? 'justify-end bg-accent' : 'justify-start bg-pressed'}`}
      >
        <span className={`size-6 rounded-full ${on ? 'bg-accent-ink' : 'bg-muted'}`} />
      </span>
    </button>
  )
}

function MoneyAlertsPage() {
  const cap = useQuery(api.money.alertCapture)
  const setCapture = useMutation(api.money.setAlertCapture)
  const createKey = useAction(api.money.createAlertKey)
  const [key, setKey] = useState('')
  const [copied, setCopied] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  const copy = async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
      toast('Copied')
    } catch (e) {
      setError(formatError(e))
    }
  }

  if (cap === undefined)
    return (
      <main className="page">
        <PageHeader title="Bank alerts" back="/money" />
        <div className="skeleton h-64 w-full" />
      </main>
    )

  return (
    <main className="page" data-testid="money-alerts-page">
      <PageHeader title="Bank alerts" back="/money" />
      <div className="flex flex-col gap-5">
        <p className="text-sm text-muted">
          Your bank texts you each time money moves. Lift turns those alerts into transactions, so Money stays current
          between statements. Each alert is checked against your statements and earlier alerts (amount, date, account
          and UPI reference), so nothing is counted twice.
        </p>

        {(cap.android || cap.shortcut) && (
          <section className="card flex items-center gap-3 p-4" data-testid="money-alerts-summary">
            <MessageSquareText className="size-5 shrink-0 text-accent" />
            <div className="flex-1">
              <div className="text-sm font-semibold text-ink">
                {cap.lastAt > 0 ? `Last alert ${new Date(cap.lastAt).toLocaleString()}` : 'No alerts yet'}
              </div>
              <div className="text-xs text-muted" data-testid="money-alerts-counts">
                Last 30 days: {cap.counts.added} added · {cap.counts.review} to review · {cap.counts.duplicate} already
                in Lift
              </div>
            </div>
            {cap.counts.review > 0 && (
              <Link to="/money/import" className="btn btn-secondary btn-sm">
                Review
              </Link>
            )}
          </section>
        )}

        <section className="card flex flex-col gap-4 p-5" data-testid="money-alerts-iphone">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-xl bg-accent-dim text-accent">
              <Smartphone className="size-5" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-ink">iPhone: a Shortcut sends bank alerts</h2>
              <p className="text-xs text-muted">
                iOS doesn’t let apps read messages, so a personal automation sends each bank SMS to Lift with your key.
                On Android, the Lift app reads bank SMS itself: turn it on in the app under Money → Bank alerts.
              </p>
            </div>
          </div>

          {key ? (
            <div className="flex flex-col gap-2 rounded-xl bg-raised p-3" data-testid="money-alerts-key">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-muted">Your key (shown once)</span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copy('key', key)}>
                  {copied === 'key' ? <Check className="size-4" /> : <Copy className="size-4" />}
                  {copied === 'key' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <code className="break-all font-mono text-xs text-ink">{key}</code>
              <p className="text-xs text-muted">Lift keeps only a fingerprint of it; make a new one if you lose it.</p>
            </div>
          ) : cap.shortcut ? (
            <p className="flex items-center gap-2 text-sm text-ink" data-testid="money-alerts-key-on">
              <KeyRound className="size-4 text-accent" /> Key ending {cap.keyHint} is active
            </p>
          ) : null}

          <ol className="flex flex-col gap-4">
            {STEPS.map((step, i) => (
              <li key={step.title} className="flex gap-3" data-testid={`money-alerts-step-${i + 1}`}>
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-dim text-xs font-bold text-accent">
                  {i + 1}
                </span>
                <div className="flex flex-1 flex-col gap-1.5">
                  <div className="text-sm font-semibold text-ink">{step.title}</div>
                  <div className="text-xs text-muted">{step.detail}</div>
                  {step.shot && (
                    <div className="grid h-20 place-items-center rounded-xl border border-dashed border-line-strong bg-raised px-3 text-center text-xs text-muted">
                      {step.shot}
                    </div>
                  )}
                  {i === 0 && (
                    <button
                      type="button"
                      data-testid="money-alerts-make-key"
                      disabled={busy}
                      className="btn btn-primary btn-sm self-start"
                      onClick={() =>
                        void run(async () => {
                          const r = await createKey({})
                          setKey(r.key)
                        })
                      }
                    >
                      <KeyRound className="size-4" /> {cap.shortcut ? 'Make a new key' : 'Make my key'}
                    </button>
                  )}
                  {i === 1 && (
                    <a
                      href={SHORTCUT_URL}
                      className="btn btn-secondary btn-sm self-start"
                      data-testid="money-alerts-get-shortcut"
                    >
                      <ExternalLink className="size-4" /> Get the Shortcut
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ol>

          {cap.endpoint && (
            <div className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-muted">Endpoint (for your own automation)</span>
              <code className="break-all rounded-lg bg-raised p-2 font-mono text-xs text-ink">{cap.endpoint}</code>
            </div>
          )}

          {(cap.shortcut || key) && (
            <button
              type="button"
              data-testid="money-alerts-stop"
              className="btn btn-secondary btn-sm self-start"
              onClick={() =>
                void run(async () => {
                  await setCapture({ stopShortcut: true })
                  setKey('')
                })
              }
            >
              Stop the Shortcut
            </button>
          )}
        </section>

        <section className="card divide-y divide-line overflow-hidden">
          <Switch
            label="Add clear alerts straight away"
            hint="Off: every alert waits in To review. Unclear ones always wait."
            on={cap.autoAdd}
            testId="money-alerts-auto"
            onToggle={() => void run(() => setCapture({ autoAdd: !cap.autoAdd }))}
          />
          <Switch
            label="Let AI read alerts Lift doesn’t know"
            hint={
              cap.aiAvailable
                ? 'The alert, with account numbers masked, goes to Anthropic’s Claude. Its readings always wait for review.'
                : 'Not set up on this Lift yet.'
            }
            on={cap.aiAssist}
            testId="money-alerts-ai"
            onToggle={() => {
              if (cap.aiAvailable || cap.aiAssist) void run(() => setCapture({ aiAssist: !cap.aiAssist }))
            }}
          />
        </section>

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}

        {cap.recent.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="t-meta px-1 text-muted">Recent alerts</h2>
            <ul className="card divide-y divide-line overflow-hidden" data-testid="money-alerts-recent">
              {cap.recent.map((a) => (
                <li key={a.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="flex-1">
                    <div className="text-sm font-semibold text-ink">
                      {a.bank} · {a.via === 'android' ? 'SMS' : 'Shortcut'}
                    </div>
                    <div className={`text-xs ${a.status === 'review' ? 'text-accent' : 'text-muted'}`}>
                      {STATUS[a.status] ?? a.status} · {new Date(a.receivedAt).toLocaleString()}
                    </div>
                  </div>
                  {a.amountPaise > 0 && (
                    <span
                      className={`num text-sm font-semibold ${a.direction === 'credit' ? 'text-success' : 'text-ink'}`}
                    >
                      {inr(a.amountPaise, a.direction === 'credit' ? '+' : '−')}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  )
}
