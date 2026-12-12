import { useMutation } from 'convex/react'
import { ConvexError } from 'convex/values'
import { Bookmark, CheckSquare, Clock, Link2, NotebookPen, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Sheet } from '#/components/Sheet'
import { tap } from '#/lib/haptics'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'

type Kind = 'auto' | 'note' | 'task' | 'reminder' | 'link'
type DuePreset = 'none' | 'tonight' | 'tomorrow'

export type CaptureInitial = { text?: string; url?: string; source?: 'app' | 'share' }

const KINDS: { id: Kind; label: string; icon: typeof Sparkles }[] = [
  { id: 'auto', label: 'Auto', icon: Sparkles },
  { id: 'note', label: 'Note', icon: NotebookPen },
  { id: 'task', label: 'Task', icon: CheckSquare },
  { id: 'reminder', label: 'Reminder', icon: Clock },
  { id: 'link', label: 'Link', icon: Link2 },
]

function dueEpoch(preset: DuePreset): number | undefined {
  if (preset === 'none') return undefined
  const d = new Date()
  if (preset === 'tonight') {
    d.setHours(18, 0, 0, 0)
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1)
    return d.getTime()
  }
  d.setDate(d.getDate() + 1)
  d.setHours(9, 0, 0, 0)
  return d.getTime()
}

export function captureErrorText(e: unknown): string {
  if (e instanceof ConvexError && typeof e.data === 'string') return e.data
  if (e instanceof Error && e.message.includes('ConvexError: '))
    return e.message.split('ConvexError: ')[1]?.split('\n')[0] ?? 'Could not capture.'
  return 'Could not capture. Try again.'
}

export function CaptureSheet({
  open,
  onClose,
  initial,
  onOpenInbox,
}: {
  open: boolean
  onClose: () => void
  initial?: CaptureInitial
  onOpenInbox?: () => void
}) {
  const formKey = open ? `${initial?.source ?? 'app'}|${initial?.text ?? ''}|${initial?.url ?? ''}` : 'closed'
  return <CaptureForm key={formKey} open={open} onClose={onClose} initial={initial} onOpenInbox={onOpenInbox} />
}

function CaptureForm({
  open,
  onClose,
  initial,
  onOpenInbox,
}: {
  open: boolean
  onClose: () => void
  initial?: CaptureInitial
  onOpenInbox?: () => void
}) {
  const capture = useMutation(api.inbox.capture)
  const now = useNow(60_000, open)
  const [text, setText] = useState(initial?.text ?? '')
  const [kind, setKind] = useState<Kind>(initial?.url ? 'link' : 'auto')
  const [due, setDue] = useState<DuePreset>('none')
  const [url, setUrl] = useState(initial?.url ?? '')
  const [showUrl, setShowUrl] = useState(Boolean(initial?.url))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    const trimmed = text.trim()
    const trimmedUrl = url.trim()
    if (!trimmed && !trimmedUrl) {
      setError('Write something to capture.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const dueAt = dueEpoch(due)
      const res = await capture({
        text: trimmed || trimmedUrl,
        ...(kind !== 'auto' ? { kind } : {}),
        ...(dueAt !== undefined ? { dueAt } : {}),
        ...(trimmedUrl ? { url: trimmedUrl } : {}),
        ...(initial?.source === 'share' ? { source: 'share' as const } : {}),
      })
      tap('success')
      onClose()
      toast(res.duplicate ? 'Already in your inbox' : 'Captured to Inbox', {
        ...(onOpenInbox ? { action: { label: 'Open', run: onOpenInbox } } : {}),
        ms: 4500,
      })
    } catch (e) {
      setError(captureErrorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Save to Inbox"
      footer={
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="capture-save"
            disabled={busy || (!text.trim() && !url.trim())}
            onClick={() => void submit()}
            className="btn btn-primary w-full"
          >
            <Bookmark className="size-4" />
            {busy ? 'Saving…' : 'Save to Inbox'}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          <label htmlFor="capture-text" className="sr-only">
            What do you want to capture?
          </label>
          <textarea
            id="capture-text"
            data-testid="capture-text"
            data-autofocus
            autoFocus
            rows={3}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              if (error) setError('')
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                void submit()
              }
            }}
            placeholder="Note, task, reminder, or link… First line is the title."
            className="w-full resize-none rounded-2xl border border-line bg-raised px-4 py-3 text-callout text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
          />
          {error && (
            <p role="alert" className="mt-2 text-caption text-danger">
              {error}
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Kind">
          {KINDS.map(({ id, label, icon: Icon }) => {
            const on = kind === id
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                data-testid={`capture-kind-${id}`}
                onClick={() => {
                  setKind(id)
                  if (id === 'link') setShowUrl(true)
                }}
                className={`press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-caption font-[560] ${
                  on ? 'bg-accent-dim text-accent' : 'bg-raised text-muted hover:text-ink'
                }`}
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-[560] text-subtle">Due</span>
          {(
            [
              ['none', 'None'],
              ['tonight', new Date(now).getHours() < 18 ? 'Today 18:00' : 'Tomorrow 18:00'],
              ['tomorrow', 'Tomorrow 09:00'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-testid={`capture-due-${id}`}
              onClick={() => setDue(id)}
              className={`press h-8 rounded-full px-3 text-caption font-[560] ${
                due === id ? 'bg-accent-dim text-accent' : 'bg-raised text-muted hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
          {!showUrl && (
            <button
              type="button"
              onClick={() => setShowUrl(true)}
              className="press ml-auto inline-flex h-8 items-center gap-1 rounded-full bg-raised px-3 text-caption font-[560] text-muted hover:text-ink"
            >
              <Link2 className="size-3.5" /> Add link
            </button>
          )}
        </div>

        {showUrl && (
          <div>
            <label htmlFor="capture-url" className="mb-1 block text-xs font-[560] text-subtle">
              Link URL
            </label>
            <input
              id="capture-url"
              data-testid="capture-url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://…"
              className="w-full rounded-xl border border-line bg-raised px-3.5 py-2.5 text-sm text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
            />
          </div>
        )}
      </div>
    </Sheet>
  )
}
