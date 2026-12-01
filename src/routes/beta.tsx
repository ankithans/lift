import { createFileRoute } from '@tanstack/react-router'
import { useMutation } from 'convex/react'
import { ConvexError } from 'convex/values'
import { useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, CalendarClock, Check, Dumbbell, HeartPulse, Loader2, Share, Sparkles } from 'lucide-react'
import { api } from '../../convex/_generated/api'
import { Logo } from '#/components/Logo'

const TITLE = 'Join the Lift beta'
const ABOUT =
  'Lift is a strength log and day planner for iPhone, Android and the web that ChatGPT and Claude can use for you.'

export const Route = createFileRoute('/beta')({
  head: () => ({
    meta: [
      { title: `${TITLE} · Lift` },
      { name: 'description', content: ABOUT },
      { name: 'color-scheme', content: 'dark light' },
      { property: 'og:title', content: TITLE },
      { property: 'og:description', content: ABOUT },
      { property: 'og:url', content: 'https://lift.ankithans.com/beta' },
      { property: 'og:image', content: 'https://lift.ankithans.com/icon-512.png' },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { ref?: string } =>
    typeof search.ref === 'string' ? { ref: search.ref } : {},
  ssr: false,
  component: Beta,
})

type Platform = 'ios' | 'android'
type Joined = { name: string; email: string; platform: Platform }

const FEATURES: { icon: ReactNode; title: string; text: string }[] = [
  {
    icon: <Dumbbell className="size-5" strokeWidth={1.75} />,
    title: 'Log a set in two taps',
    text: 'Follow your program with a keypad made for the gym floor, a rest timer on your lock screen, and records as you hit them.',
  },
  {
    icon: <CalendarClock className="size-5" strokeWidth={1.75} />,
    title: 'Plan the day around training',
    text: 'Time blocks that bend when the day runs late, mirrored to Google Calendar, with widgets for what’s now and next.',
  },
  {
    icon: <Sparkles className="size-5" strokeWidth={1.75} />,
    title: 'Works with ChatGPT and Claude',
    text: 'Ask your assistant to plan the week or log a session. Every change it makes is yours to see and undo.',
  },
  {
    icon: <HeartPulse className="size-5" strokeWidth={1.75} />,
    title: 'Knows how you slept',
    text: 'Connect WHOOP and see recovery beside today’s session before you decide how hard to go.',
  },
]

function Beta() {
  const [joined, setJoined] = useState<Joined | null>(null)
  return (
    <main className="public-theme min-h-dvh bg-canvas text-ink">
      <div className="mx-auto flex min-h-dvh max-w-[1080px] flex-col px-5 pt-[max(16px,env(safe-area-inset-top))] pb-[max(24px,env(safe-area-inset-bottom))] md:px-8">
        <header className="flex min-h-14 items-center justify-between">
          <a href="/" className="inline-flex items-center gap-2.5 text-lg font-[680]">
            <Logo size={30} /> Lift
          </a>
          <a href="/signin" className="inline-flex min-h-11 items-center px-2 text-label text-muted hover:text-ink">
            Sign in
          </a>
        </header>

        <div className="mt-8 grid flex-1 items-start gap-10 md:mt-16 md:grid-cols-[1.1fr_minmax(360px,420px)] md:gap-16">
          <section className="animate-rise">
            <p className="t-eyebrow text-accent">Private beta · iPhone and Android</p>
            <h1 className="mt-3 text-4xl leading-[1.04] font-[700] tracking-[-0.035em] md:text-6xl">
              Your training and your day, in one quiet app.
            </h1>
            <p className="mt-5 max-w-[34em] text-lg leading-7 text-muted">
              Lift is a strength log and day planner for the web, iPhone and Android, and the first one your AI
              assistant can use for you. The native apps are in beta. Join, and you’ll get an invite as we let people
              in.
            </p>
            <ul className="mt-10 grid gap-6 sm:grid-cols-2">
              {FEATURES.map((f) => (
                <li key={f.title} className="flex gap-3.5">
                  <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-accent-dim text-accent">
                    {f.icon}
                  </span>
                  <span>
                    <span className="block text-base font-[620]">{f.title}</span>
                    <span className="mt-1 block text-sm leading-[21px] text-muted">{f.text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section
            aria-label={joined ? 'You’re on the list' : 'Join the beta'}
            className="rounded-[24px] border border-line bg-surface p-5 animate-rise [animation-delay:80ms] md:sticky md:top-8 md:p-7"
          >
            {joined ? <Done joined={joined} /> : <JoinForm onJoined={setJoined} />}
          </section>
        </div>

        <footer className="mt-16 flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line pt-5 text-sm text-subtle">
          <span>Lift · Ankit Hans</span>
          <a href="/privacy" className="inline-flex min-h-11 items-center hover:text-ink">
            Privacy
          </a>
          <a href="/terms" className="inline-flex min-h-11 items-center hover:text-ink">
            Terms
          </a>
          <a href="/support" className="inline-flex min-h-11 items-center hover:text-ink">
            Support
          </a>
        </footer>
      </div>
    </main>
  )
}

function Choice<T extends string>({
  name,
  legend,
  value,
  options,
  onChange,
}: {
  name: string
  legend: string
  value: T | null
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-[560] text-ink">{legend}</legend>
      <div className="grid grid-cols-2 gap-1 rounded-[14px] bg-raised p-1">
        {options.map((o) => (
          <label
            key={o.value}
            className="press relative flex min-h-11 cursor-pointer items-center justify-center rounded-[11px] px-3 text-label font-[560] text-muted transition-colors has-[:checked]:bg-surface has-[:checked]:text-ink has-[:checked]:shadow-[0_1px_2px_#0000001f] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="sr-only"
              required
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function JoinForm({ onJoined }: { onJoined: (j: Joined) => void }) {
  const join = useMutation(api.beta.join)
  const { ref } = Route.useSearch()
  const [platform, setPlatform] = useState<Platform | null>(null)
  const [ai, setAi] = useState<'yes' | 'no' | null>(null)
  const [whoop, setWhoop] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const name = String(data.get('name') ?? '').trim()
    const email = String(data.get('email') ?? '').trim()
    if (!platform || !ai) {
      setError(!platform ? 'Choose the phone you use.' : 'Tell us whether you use an AI assistant.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await join({ name, email, platform, usesAi: ai === 'yes', whoop, ref })
      onJoined({ name, email, platform })
    } catch (err) {
      setError(
        err instanceof ConvexError && typeof err.data === 'string'
          ? err.data
          : 'Couldn’t reach Lift. Check your connection and try again.',
      )
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={submit}
      noValidate={false}
      className="space-y-5"
      aria-describedby={error ? 'beta-error' : undefined}
    >
      <div>
        <h2 className="t-title">Get an invite</h2>
        <p className="mt-1 text-sm text-muted">Takes ten seconds. No spam, one email when it’s your turn.</p>
      </div>
      <div className="space-y-3">
        <label className="block">
          <span className="mb-2 block text-sm font-[560]">Name</span>
          <input name="name" required autoComplete="name" maxLength={80} placeholder="Your name" className="field" />
        </label>
        <label className="block">
          <span className="mb-2 block text-sm font-[560]">Email</span>
          <input
            name="email"
            type="email"
            required
            autoComplete="email"
            inputMode="email"
            maxLength={254}
            placeholder="you@example.com"
            className="field"
          />
        </label>
      </div>
      <Choice
        name="platform"
        legend="Your phone"
        value={platform}
        onChange={setPlatform}
        options={[
          { value: 'ios', label: 'iPhone' },
          { value: 'android', label: 'Android' },
        ]}
      />
      <Choice
        name="ai"
        legend="Do you use ChatGPT, Claude or another AI assistant?"
        value={ai}
        onChange={setAi}
        options={[
          { value: 'yes', label: 'Yes, often' },
          { value: 'no', label: 'Not really' },
        ]}
      />
      <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4 rounded-[14px] border border-line px-4">
        <span>
          <span className="block text-label font-[560]">I wear a WHOOP</span>
          <span className="block t-small text-muted">Optional. Helps us test recovery features.</span>
        </span>
        <input type="checkbox" checked={whoop} onChange={(e) => setWhoop(e.target.checked)} className="peer sr-only" />
        <span
          aria-hidden
          className="relative h-7 w-12 shrink-0 rounded-full bg-line-strong transition-colors peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent after:absolute after:top-0.5 after:left-0.5 after:size-6 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5"
        />
      </label>
      <button type="submit" disabled={busy} className="btn btn-primary w-full">
        {busy ? <Loader2 className="size-5 animate-spin" /> : null}
        Join the beta
        {!busy && <ArrowRight className="size-[18px]" />}
      </button>
      {error && (
        <p id="beta-error" role="alert" className="text-center text-sm text-danger animate-fade">
          {error}
        </p>
      )}
      <p className="text-center t-small text-subtle">
        We use this only to invite you. See the{' '}
        <a href="/privacy" className="underline underline-offset-2 hover:text-ink">
          privacy policy
        </a>
        .
      </p>
    </form>
  )
}

function Done({ joined }: { joined: Joined }) {
  const [copied, setCopied] = useState(false)
  const first = joined.name.split(' ')[0]
  const steps =
    joined.platform === 'ios'
      ? [
          'Install TestFlight from the App Store.',
          'Open the invite link on your iPhone and tap Install.',
          'Sign in with the account you use on the web, or create one.',
        ]
      : [
          'Open the invite link and tap Become a tester.',
          'Install Lift from Google Play.',
          'Keep it installed for two weeks: Google opens Lift to everyone once 12 testers have stayed 14 days.',
        ]

  async function share() {
    const url = 'https://lift.ankithans.com/beta'
    try {
      if (navigator.share) await navigator.share({ title: TITLE, text: ABOUT, url })
      else {
        await navigator.clipboard.writeText(url)
        setCopied(true)
      }
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="animate-fade" role="status">
      <span className="grid size-12 place-items-center rounded-full bg-accent text-accent-ink animate-pop">
        <Check className="size-6" strokeWidth={2.5} />
      </span>
      <h2 className="mt-5 t-screen">You’re on the list, {first}.</h2>
      <p className="mt-2 text-label leading-6 text-muted">
        We’ll email <span className="text-ink">{joined.email}</span> when your{' '}
        {joined.platform === 'ios' ? 'TestFlight' : 'Google Play'} invite is ready.
      </p>
      <p className="mt-6 t-eyebrow text-subtle">What happens next</p>
      <ol className="mt-3 space-y-3">
        {steps.map((s, i) => (
          <li key={s} className="flex gap-3 text-label leading-6">
            <span className="num grid size-6 shrink-0 place-items-center rounded-full bg-raised t-small font-[620]">
              {i + 1}
            </span>
            {s}
          </li>
        ))}
      </ol>
      <div className="mt-7 grid gap-2">
        <button type="button" onClick={share} className="btn btn-secondary w-full">
          <Share className="size-[18px]" strokeWidth={1.75} />
          {copied ? 'Link copied' : 'Share Lift with a friend'}
        </button>
        <a href="/signin" className="btn btn-ghost w-full">
          Use Lift on the web now
        </a>
      </div>
    </div>
  )
}
