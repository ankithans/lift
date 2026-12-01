import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { useMemo, useState, type ReactNode } from 'react'
import { Check, Copy, Download, Mail } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import type { BetaSignup } from '../../../convex/beta'
import { PageHeader } from '#/components/PageHeader'
import { toast } from '#/lib/toast'

export const Route = createFileRoute('/_app/admin/beta')({
  head: () => ({ meta: [{ title: 'Beta waitlist · Lift' }] }),
  component: BetaAdmin,
})

type Status = BetaSignup['status']
type Platform = BetaSignup['platform']
const STATUSES: { value: Status | 'all'; label: string }[] = [
  { value: 'waiting', label: 'Waiting' },
  { value: 'invited', label: 'Invited' },
  { value: 'joined', label: 'Joined' },
  { value: 'all', label: 'All' },
]
const PLATFORM: Record<Platform, string> = { ios: 'iPhone', android: 'Android' }
const TESTFLIGHT_APP = 'https://apps.apple.com/app/testflight/id899247664'

function inviteEmailToSendByHand(platform: Platform, link: string | null, who?: Pick<BetaSignup, 'name' | 'email'>) {
  const hi = who ? `Hi ${who.name.split(' ')[0]},` : 'Hi,'
  const steps =
    platform === 'ios'
      ? [
          `1. Install TestFlight from the App Store: ${TESTFLIGHT_APP}`,
          `2. On your iPhone, open this link and tap Accept, then Install: ${link ?? '<TestFlight public link>'}`,
          '3. Open Lift and tap Sign in. Use the account you use at lift.ankithans.com, or create one there.',
        ]
      : [
          `1. On your phone, open this link and tap "Become a tester": ${link ?? '<Google Play testing link>'}`,
          `   It works for the Google account ${who ? who.email : 'you signed up with'}. If your phone uses another one, reply with it and I'll add it.`,
          '2. Install Lift from Google Play (the same link has the button).',
          '3. Please keep Lift installed for at least 14 days: Google opens Lift to everyone once 12 testers have stayed that long.',
        ]
  return {
    subject: `Your Lift beta invite (${PLATFORM[platform]})`,
    body: [
      hi,
      '',
      "You're in. Thanks for joining the Lift beta.",
      '',
      ...steps,
      '',
      'Things to try: log a workout from your program, plan tomorrow in Today, and if you use ChatGPT or Claude, connect Lift (lift.ankithans.com/support has the steps) and ask it to plan your week.',
      '',
      'Anything broken, confusing or missing: just reply to this email. I read every one.',
      '',
      'Ankit',
      'Lift · lift.ankithans.com',
    ].join('\n'),
  }
}

function csv(rows: BetaSignup[]) {
  const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const head = ['name', 'email', 'platform', 'uses_ai', 'whoop', 'status', 'joined_at', 'invited_at', 'ref']
  const iso = (n?: number) => (n ? new Date(n).toISOString() : '')
  const lines = rows.map((r) =>
    [
      r.name,
      r.email,
      r.platform,
      String(r.usesAi),
      String(r.whoop),
      r.status,
      iso(r._creationTime),
      iso(r.invitedAt),
      r.ref ?? '',
    ]
      .map(cell)
      .join(','),
  )
  return [head.join(','), ...lines].join('\n')
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast(`${what} copied`)
  } catch {
    toast('Couldn’t copy. Select the text instead.', { tone: 'error' })
  }
}

function BetaAdmin() {
  const data = useQuery(api.beta.admin, {})
  const setStatus = useMutation(api.beta.setStatus)
  const [status, setStatusFilter] = useState<Status | 'all'>('waiting')
  const [platform, setPlatform] = useState<Platform | 'all'>('all')
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const signups = useMemo(() => (data?.admin ? data.signups : []), [data])
  const shown = signups.filter(
    (s) => (status === 'all' || s.status === status) && (platform === 'all' || s.platform === platform),
  )
  const picked = shown.filter((s) => selected.has(s._id))
  const count = (f: (s: BetaSignup) => boolean) => signups.filter(f).length

  if (data === undefined)
    return (
      <div className="px-5">
        <PageHeader title="Beta" eyebrow="Admin" back="/settings" />
        <p className="mt-6 text-muted">Loading…</p>
      </div>
    )
  if (!data.admin)
    return (
      <div className="px-5">
        <PageHeader title="Beta" eyebrow="Admin" back="/settings" />
        <div className="mt-8 rounded-[20px] border border-line bg-surface p-6">
          <h2 className="t-title">Only Lift’s admins can see the waitlist</h2>
          <p className="mt-2 text-label text-muted">
            Add this account’s email to <code className="text-ink">LIFT_ADMINS</code> on the Convex deployment, then
            reload.
          </p>
        </div>
      </div>
    )

  const links = data.links
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const allShown = shown.length > 0 && shown.every((s) => selected.has(s._id))

  async function mark(next: Status) {
    const n = await setStatus({ ids: picked.map((p) => p._id), status: next })
    toast(`${n} marked ${next}`)
    setSelected(new Set())
  }

  function download() {
    const blob = new Blob([csv(shown)], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `lift-beta-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const pickedPlatforms = [...new Set(picked.map((p) => p.platform))]
  const emailFor = (p: Platform) => inviteEmailToSendByHand(p, links[p], picked.length === 1 ? picked[0] : undefined)

  return (
    <div className="px-5 pb-40">
      <PageHeader
        title="Beta"
        eyebrow="Admin"
        back="/settings"
        subtitle={`${signups.length} on the waitlist${data.truncated ? ' (showing the newest 2,000)' : ''}`}
      />

      <dl className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-6">
        {(
          [
            ['Waiting', count((s) => s.status === 'waiting')],
            ['Invited', count((s) => s.status === 'invited')],
            ['Joined', count((s) => s.status === 'joined')],
            ['iPhone', count((s) => s.platform === 'ios')],
            ['Android', count((s) => s.platform === 'android')],
            ['Use AI', count((s) => s.usesAi)],
          ] as const
        ).map(([label, n]) => (
          <div key={label} className="rounded-[16px] bg-surface px-3 py-3">
            <dt className="t-meta text-subtle">{label}</dt>
            <dd className="num mt-1 text-2xl font-[650]">{n}</dd>
          </div>
        ))}
      </dl>

      <section className="mt-4 rounded-[18px] border border-line p-4 text-sm">
        <h2 className="t-eyebrow text-subtle">Invite links</h2>
        {(['ios', 'android'] as const).map((p) => (
          <p key={p} className="mt-2 flex flex-wrap gap-x-2">
            <span className="w-16 shrink-0 text-muted">{PLATFORM[p]}</span>
            {links[p] ? (
              <span className="break-all text-ink">{links[p]}</span>
            ) : (
              <span className="text-warning">
                Not set: <code>{p === 'ios' ? 'BETA_TESTFLIGHT_URL' : 'BETA_PLAY_URL'}</code> (emails show a
                placeholder)
              </span>
            )}
          </p>
        ))}
      </section>

      <div className="mt-5 flex flex-wrap items-center gap-2" role="group" aria-label="Filter">
        {STATUSES.map((s) => (
          <button
            key={s.value}
            onClick={() => setStatusFilter(s.value)}
            aria-pressed={status === s.value}
            className="press min-h-10 rounded-full border border-line px-4 text-sm text-muted aria-pressed:border-transparent aria-pressed:bg-ink aria-pressed:text-canvas"
          >
            {s.label}
          </button>
        ))}
        <span className="mx-1 h-6 w-px bg-line" />
        {(['all', 'ios', 'android'] as const).map((p) => (
          <button
            key={p}
            onClick={() => setPlatform(p)}
            aria-pressed={platform === p}
            className="press min-h-10 rounded-full border border-line px-4 text-sm text-muted aria-pressed:border-transparent aria-pressed:bg-ink aria-pressed:text-canvas"
          >
            {p === 'all' ? 'Both' : PLATFORM[p]}
          </button>
        ))}
        <button onClick={download} disabled={!shown.length} className="btn btn-secondary btn-sm ml-auto">
          <Download className="size-4" /> Export CSV
        </button>
      </div>

      <div className="mt-3 overflow-hidden rounded-[18px] border border-line">
        <label className="flex min-h-12 items-center gap-3 border-b border-line bg-surface px-4 text-sm text-muted">
          <input
            type="checkbox"
            checked={allShown}
            onChange={() => setSelected(allShown ? new Set() : new Set(shown.map((s) => s._id)))}
            className="size-4 accent-[var(--color-accent)]"
          />
          {shown.length ? `Select all ${shown.length}` : 'Nobody here yet'}
        </label>
        <ul>
          {shown.map((s) => (
            <li key={s._id} className="border-b border-line last:border-b-0">
              <label className="flex cursor-pointer items-start gap-3 px-4 py-3">
                <input
                  type="checkbox"
                  checked={selected.has(s._id)}
                  onChange={() => toggle(s._id)}
                  className="mt-1 size-4 accent-[var(--color-accent)]"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-[600]">{s.name}</span>
                    <span className="truncate text-sm text-muted">{s.email}</span>
                  </span>
                  <span className="mt-1 flex flex-wrap gap-1.5 text-xs">
                    <Chip>{PLATFORM[s.platform]}</Chip>
                    {s.usesAi && <Chip tone="accent">Uses AI</Chip>}
                    {s.whoop && <Chip>WHOOP</Chip>}
                    {s.ref && <Chip>via {s.ref}</Chip>}
                    <span className="text-subtle">
                      {new Date(s._creationTime).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                      {s.invitedAt &&
                        ` · invited ${new Date(s.invitedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}
                    </span>
                  </span>
                </span>
                <Chip tone={s.status === 'waiting' ? 'muted' : 'accent'}>{s.status}</Chip>
              </label>
            </li>
          ))}
        </ul>
      </div>

      <section className="mt-6">
        <h2 className="t-eyebrow text-subtle">Invite email{picked.length === 1 ? ` for ${picked[0].name}` : ''}</h2>
        <p className="mt-1 t-small text-muted">
          Lift sends nothing. Copy the email and addresses, send them from your own mail (BCC for a group), then mark
          them invited. For Android, add the addresses to the closed test’s tester list in Play Console first.
        </p>
        {(pickedPlatforms.length ? pickedPlatforms : (['ios', 'android'] as const)).map((p) => {
          const mail = emailFor(p)
          return (
            <div key={p} className="mt-3 rounded-[18px] bg-surface p-4">
              <p className="text-sm font-[600]">{mail.subject}</p>
              <pre className="mt-2 max-h-56 overflow-auto font-sans t-small leading-5 whitespace-pre-wrap text-muted">
                {mail.body}
              </pre>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => copy(`${mail.subject}\n\n${mail.body}`, 'Email')}
                >
                  <Copy className="size-4" /> Copy email
                </button>
                {picked.length === 1 && picked[0].platform === p && (
                  <a
                    className="btn btn-ghost btn-sm"
                    href={`mailto:${picked[0].email}?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body)}`}
                  >
                    <Mail className="size-4" /> Open in mail
                  </a>
                )}
              </div>
            </div>
          )
        })}
      </section>

      {picked.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-30 px-4 animate-rise">
          <div className="mx-auto flex max-w-[640px] flex-wrap items-center gap-2 rounded-[20px] border border-line-strong bg-raised p-2 pl-4 shadow-2xl">
            <span className="mr-auto text-sm font-[600]">{picked.length} selected</span>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => copy(picked.map((p) => p.email).join(', '), 'Addresses')}
            >
              <Copy className="size-4" /> Addresses
            </button>
            {status !== 'waiting' && (
              <button className="btn btn-ghost btn-sm" onClick={() => mark('waiting')}>
                Back to waiting
              </button>
            )}
            {status === 'invited' && (
              <button className="btn btn-secondary btn-sm" onClick={() => mark('joined')}>
                Joined
              </button>
            )}
            {status !== 'invited' && (
              <button className="btn btn-primary btn-sm" onClick={() => mark('invited')}>
                <Check className="size-4" /> Mark invited
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function Chip({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'accent' }) {
  return (
    <span
      className={`inline-flex h-6 shrink-0 items-center rounded-full px-2 text-xs font-[560] ${tone === 'accent' ? 'bg-accent-dim text-accent' : 'bg-raised text-muted'}`}
    >
      {children}
    </span>
  )
}
