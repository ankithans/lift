import { useNavigate } from '@tanstack/react-router'
import { useAuthActions } from '@convex-dev/auth/react'
import { useAction, useQuery } from 'convex/react'
import { ConvexError } from 'convex/values'
import { ChevronRight, Download, Loader2, ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Sheet } from '#/components/Sheet'
import { toast } from '#/lib/toast'
import { clearWhoopCache } from '#/components/whoop/useWhoop'
import { accountClosing, GOODBYE_KEY, PROVIDER_NAMES } from './goodbye'

const CONFIRM = 'DELETE'

function saveFile(fileName: string, json: string) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  URL.revokeObjectURL(url)
}

function useExport() {
  const run = useAction(api.account.exportData)
  const [busy, setBusy] = useState(false)
  const start = async () => {
    setBusy(true)
    try {
      const out = await run({})
      saveFile(out.fileName, out.json)
      toast('Your data is downloaded')
    } catch {
      toast('The export didn’t finish. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return { busy, start }
}

const plural = (c: { n: number; more: boolean }, one: string, many: string) =>
  `${c.n}${c.more ? '+' : ''} ${c.n === 1 && !c.more ? one : many}`

export function AccountDataRows() {
  const [sheet, setSheet] = useState<null | 'export' | 'delete'>(null)
  return (
    <>
      <button
        onClick={() => setSheet('export')}
        className="press flex min-h-14 w-full items-center gap-3 border-b border-line text-left"
      >
        <span className="flex-1 text-base">Export your data</span>
        <span className="text-sm text-muted">JSON</span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
      </button>
      <button
        onClick={() => setSheet('delete')}
        className="press flex min-h-14 w-full items-center gap-3 border-b border-line text-left"
      >
        <span className="flex-1 text-base text-danger">Delete account</span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
      </button>
      <ExportSheet open={sheet === 'export'} onClose={() => setSheet(null)} />
      <DeleteSheet open={sheet === 'delete'} onClose={() => setSheet(null)} />
    </>
  )
}

function ExportSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const exp = useExport()
  return (
    <Sheet open={open} onClose={onClose} title="Export your data">
      <div className="pb-2">
        <p className="text-base leading-6 text-muted">
          One JSON file with everything Lift keeps for you: workouts and every set, programs, records, body
          measurements, your plan and usual week, WHOOP readings, connections, AI tokens and the activity log.
        </p>
        <p className="mt-3 text-sm leading-5 text-subtle">
          Secrets stay out: connection tokens, token hashes and screen-link addresses show as “[withheld]”.
        </p>
        <button disabled={exp.busy} onClick={() => void exp.start()} className="btn btn-primary mt-5 w-full">
          {exp.busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
          {exp.busy ? 'Preparing your file…' : 'Download JSON'}
        </button>
      </div>
    </Sheet>
  )
}

function DeleteSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const data = useQuery(api.account.data, open ? {} : 'skip')
  const remove = useAction(api.account.deleteAccount)
  const exp = useExport()
  const { signOut } = useAuthActions()
  const navigate = useNavigate()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ready = typed.trim() === CONFIRM

  const close = () => {
    if (busy) return
    setTyped('')
    setError(null)
    onClose()
  }

  const confirm = async () => {
    setBusy(true)
    setError(null)
    accountClosing.now = true
    try {
      const report = await remove({ confirm: CONFIRM })
      try {
        sessionStorage.setItem(GOODBYE_KEY, JSON.stringify(report))
      } catch {
        toast('Your account is deleted')
      }
      clearWhoopCache()
      await navigate({ to: '/goodbye', replace: true })
      await signOut()
    } catch (e) {
      accountClosing.now = false
      setBusy(false)
      setError(
        e instanceof ConvexError && typeof e.data === 'string'
          ? e.data
          : 'Lift couldn’t finish deleting your account. Nothing more was removed; try again.',
      )
    }
  }

  return (
    <Sheet open={open} onClose={close} title="Delete your account?" size="tall">
      <div className="pb-4">
        <div className="flex gap-3 rounded-2xl bg-danger/10 p-4">
          <ShieldAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-danger" />
          <p className="text-sm leading-5 text-ink">
            This permanently erases everything below and signs you out on every device. It can’t be undone. Nothing
            happens until you confirm at the bottom.
          </p>
        </div>

        <h3 className="mb-1 mt-6 text-sm font-[500] text-muted">What will be erased</h3>
        {data === undefined ? (
          <p className="py-3 text-base text-muted">Counting…</p>
        ) : (
          <ul className="text-base">
            <li className="border-b border-line py-3">{plural(data.workouts, 'workout', 'workouts')} and every set</li>
            <li className="border-b border-line py-3">{plural(data.programs, 'program', 'programs')}</li>
            <li className="border-b border-line py-3">
              {plural(data.bodyMetrics, 'body measurement', 'body measurements')}
            </li>
            <li className="border-b border-line py-3">
              {plural(data.planDays, 'planned day', 'planned days')}, your usual week and areas
            </li>
            <li className="border-b border-line py-3">
              {data.tokens === 0 ? 'No AI tokens' : `${data.tokens} AI ${data.tokens === 1 ? 'token' : 'tokens'}`}, the
              activity log, devices and your profile
            </li>
          </ul>
        )}

        {data && data.connections.length > 0 && (
          <>
            <h3 className="mb-1 mt-6 text-sm font-[500] text-muted">Access Lift gives back</h3>
            <ul className="text-base">
              {data.connections.map((c) => (
                <li key={c} className="border-b border-line py-3">
                  {PROVIDER_NAMES[c]}
                  <span className="block text-sm text-muted">
                    {c === 'spotify'
                      ? 'Lift deletes its keys. Spotify doesn’t let apps revoke themselves, so you’ll get a link to remove Lift there.'
                      : 'Lift revokes its access with the provider, then deletes its keys.'}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}

        <button disabled={exp.busy} onClick={() => void exp.start()} className="btn btn-secondary mt-6 w-full">
          {exp.busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
          {exp.busy ? 'Preparing your file…' : 'Download your data first'}
        </button>

        <label htmlFor="confirm-delete" className="mt-6 block text-sm text-muted">
          Type <span className="font-[650] text-ink">{CONFIRM}</span> to confirm
        </label>
        <input
          id="confirm-delete"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          disabled={busy}
          className="field mt-2"
          placeholder={CONFIRM}
        />
        {error && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        )}
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button className="btn btn-secondary" disabled={busy} onClick={close}>
            Keep account
          </button>
          <button
            className="btn bg-danger text-canvas disabled:bg-danger/15 disabled:text-danger/60"
            disabled={!ready || busy}
            onClick={() => void confirm()}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {busy ? 'Deleting…' : 'Delete forever'}
          </button>
        </div>
      </div>
    </Sheet>
  )
}
