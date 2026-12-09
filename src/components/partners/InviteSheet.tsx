import { useAction, useMutation } from 'convex/react'
import { Copy, Link2, Share2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { PARTNER_CATEGORY_INFO } from '../../../shared/partners'
import { Sheet } from '#/components/Sheet'
import { toast } from '#/lib/toast'
import { errorText } from './parts'

export function copyText(text: string, done: string) {
  void navigator.clipboard.writeText(text).then(
    () => toast(done),
    () => toast('Copy failed. Select it and copy.', { tone: 'error' }),
  )
}

export function InviteSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const invite = useMutation(api.partners.invite)
  const createLink = useAction(api.partners.createLink)
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState('')
  const [link, setLink] = useState<{ code: string; url: string } | null>(null)
  const [busy, setBusy] = useState<null | 'email' | 'link'>(null)
  const [error, setError] = useState('')

  const send = async () => {
    if (busy) return
    setBusy('email')
    setError('')
    setSent('')
    try {
      const { message } = await invite({ email })
      setSent(message)
      setEmail('')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(null)
    }
  }
  const make = async () => {
    if (busy) return
    setBusy('link')
    setError('')
    try {
      const made = await createLink({})
      setLink({ code: made.code, url: `${location.origin}/partners/join/${made.code}` })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(null)
    }
  }
  const share = (url: string) => {
    const text = 'Be my partner on Lift'
    if (typeof navigator.share === 'function')
      void navigator.share({ title: 'Lift', text, url }).catch((e: unknown) => console.warn('partners: share:', e))
    else copyText(url, 'Link copied')
  }

  return (
    <Sheet open={open} onClose={onClose} title="Invite a partner" aboveKeyboard>
      <div className="space-y-5 pb-2">
        <p className="text-callout text-muted">
          A partner is someone who already uses Lift. Inviting shares nothing: after they accept, each of you switches
          on what the other sees.
        </p>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <label htmlFor="partner-email" className="block text-caption font-[650] text-muted">
            Their Lift email
          </label>
          <div className="flex gap-2">
            <input
              id="partner-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              data-testid="partner-email"
              className="field h-12 min-w-0 flex-1"
            />
            <button
              type="submit"
              className="btn btn-primary h-12 px-5"
              disabled={busy !== null || email.trim() === ''}
              data-testid="partner-send"
            >
              {busy === 'email' ? 'Sending…' : 'Invite'}
            </button>
          </div>
          {sent && (
            <p role="status" className="text-caption text-accent" data-testid="partner-sent">
              {sent}
            </p>
          )}
        </form>

        <div className="border-t border-line pt-4">
          <h3 className="text-caption font-[650] text-muted">Or send a link</h3>
          {link ? (
            <div className="mt-2 rounded-2xl bg-raised p-4" data-testid="partner-link">
              <div
                className="num text-center text-2xl font-[700] tracking-[0.06em] text-ink"
                data-testid="partner-code"
              >
                {link.code}
              </div>
              <p className="mt-1 break-all text-center text-caption text-muted">{link.url}</p>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  className="btn btn-secondary h-11 flex-1 bg-pressed"
                  onClick={() => copyText(link.url, 'Link copied')}
                >
                  <Copy className="size-4" /> Copy
                </button>
                <button type="button" className="btn btn-primary h-11 flex-1" onClick={() => share(link.url)}>
                  <Share2 className="size-4" /> Share
                </button>
              </div>
              <p className="mt-3 text-center text-caption text-subtle">
                Works once, for 14 days. Making a new link turns this one off.
              </p>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-secondary mt-2 w-full"
              disabled={busy !== null}
              data-testid="partner-make-link"
              onClick={() => void make()}
            >
              <Link2 className="size-4" /> {busy === 'link' ? 'Making…' : 'Make an invite link'}
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger" data-testid="partner-invite-error">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  )
}

export function ScoringSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="How scoring works" focusField={false}>
      <div className="space-y-4 pb-2" data-testid="partners-scoring">
        <p className="text-callout text-muted">
          Every category becomes a number from 0 to 100. Your score is their weighted average, so 100 is a full day in
          everything that counts.
        </p>
        <ul className="overflow-hidden rounded-2xl bg-raised">
          {PARTNER_CATEGORY_INFO.map((c, i) => (
            <li key={c.key} className={`flex items-start gap-3 px-3 py-2.5 ${i === 0 ? '' : 'border-t border-line'}`}>
              <span className="min-w-0 flex-1">
                <span className="block text-callout font-[600] text-ink">{c.label}</span>
                <span className="block text-caption text-muted">{c.rule}</span>
              </span>
              <span className="num shrink-0 text-callout font-[650] text-ink">
                {c.weight > 0 ? `${c.weight}%` : 'Not scored'}
              </span>
            </li>
          ))}
        </ul>
        <div className="space-y-2 text-callout text-muted">
          <p>
            <span className="font-[650] text-ink">What counts.</span> A category is in today&rsquo;s score only when
            everyone on the board shares it both ways and has data for it. The weights of the rest are scaled up to
            100%.
          </p>
          <p>
            <span className="font-[650] text-ink">So it stays fair.</span> No WHOOP is never a zero, and hiding a
            category takes it out for both of you. A dim bar is shared but not counted.
          </p>
          <p>
            <span className="font-[650] text-ink">Days and weeks.</span> Each person&rsquo;s day is their own local
            date. The week runs Monday to Sunday: your average is over the days so far, and the top score of a finished
            day wins it.
          </p>
        </div>
      </div>
    </Sheet>
  )
}
