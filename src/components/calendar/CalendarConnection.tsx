import { useAction, useMutation } from 'convex/react'
import { CalendarDays, ChevronRight, ExternalLink, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Sheet } from '#/components/Sheet'
import { useOnline } from '#/lib/convex'
import { useMe } from '#/lib/me'
import { toast } from '#/lib/toast'
import { useKeptQuery } from '#/lib/kept'

/** Google Cloud project number behind Lift's OAuth client (for the 'enable the API' link). */
const GCP_PROJECT = '27656444172'

export function useCalendarStatus() {
  return useKeptQuery(api.calendar.status, {})
}

export function ConnectCalendarButton({
  label = 'Connect Google Calendar',
  className = 'btn btn-primary w-full',
  returnTo,
}: {
  label?: string
  className?: string
  returnTo?: string
}) {
  const connect = useAction(api.calendar.connect)
  const online = useOnline()
  const [busy, setBusy] = useState(false)
  return (
    <button
      className={className}
      aria-label={label || 'Connect Google Calendar'}
      title={label ? undefined : 'Connect Google Calendar'}
      disabled={busy || !online}
      onClick={async () => {
        setBusy(true)
        try {
          const { url } = await connect({
            returnTo: returnTo ?? location.origin + location.pathname,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          })
          location.assign(url)
        } catch {
          toast('Could not open Google. Try again shortly.', { tone: 'error' })
          setBusy(false)
        }
      }}
    >
      <CalendarDays aria-hidden className="size-[18px]" /> {label ? (busy ? 'Opening Google…' : label) : null}
    </button>
  )
}

/** Shows the outcome of the Google OAuth redirect (?gcal=connected) once, then cleans the URL. */
export function useCalendarReturnNotice() {
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const outcome = params.get('gcal')
    if (!outcome) return
    toast(
      outcome === 'connected'
        ? 'Google Calendar connected. Syncing your plan…'
        : outcome === 'cancelled'
          ? 'Google Calendar connection cancelled.'
          : outcome === 'scope'
            ? 'Lift needs permission to manage calendar events. Try again and tick the calendar box.'
            : 'Could not connect Google Calendar. Try again.',
      { tone: outcome === 'connected' ? undefined : 'error', ms: 5000 },
    )
    params.delete('gcal')
    params.delete('gcal_reason')
    history.replaceState(history.state, '', location.pathname + (params.size ? `?${params}` : ''))
  }, [])
}

export function CalendarSettingsRow() {
  const status = useCalendarStatus()
  const me = useMe()
  const sync = useMutation(api.calendar.syncNow)
  const disconnect = useMutation(api.calendar.disconnect)
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  useCalendarReturnNotice()

  const label =
    status === undefined
      ? '…'
      : !status?.connected
        ? 'Connect'
        : status.status === 'reconnect'
          ? 'Reconnect'
          : status.error
            ? 'Needs attention'
            : 'Connected'
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="press flex min-h-14 w-full items-center gap-3 border-b border-line text-left"
      >
        <span className="flex-1 text-[16px]">Google Calendar</span>
        <span className={`text-[14px] ${status?.error ? 'text-warning' : 'text-muted'}`}>{label}</span>
        <ChevronRight aria-hidden className="size-4 text-muted" />
      </button>
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false)
          setConfirm(false)
        }}
        title="Google Calendar"
      >
        {!status?.connected ? (
          <div className="pb-2">
            <p className="text-[15px] leading-6 text-muted">
              Lift puts your day plan and workouts on your Google Calendar, colour-coded by area, and keeps every event
              up to date as your day changes.
            </p>
            <p className="mt-3 text-[13px] leading-5 text-muted">
              Events go to the primary calendar of <span className="text-ink">{me.email ?? 'your Google account'}</span>
              . Lift only manages the events it creates. Google may warn that the app is unverified.
            </p>
            <div className="mt-6">
              <ConnectCalendarButton />
            </div>
          </div>
        ) : (
          <div className="pb-2">
            <div className="text-[15px]">{status.email ?? 'Connected'}</div>
            <p className="mt-1 text-[13px] text-muted">
              {status.syncing
                ? 'Syncing…'
                : status.lastSyncedAt
                  ? `Last synced ${new Date(status.lastSyncedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
                  : 'First sync is on its way.'}
            </p>
            {status.error && (
              <p role="alert" className="mt-3 text-[13px] leading-5 text-warning">
                {status.error}
              </p>
            )}
            {status.error?.includes('not enabled') && (
              <a
                className="btn btn-secondary mt-3 w-full"
                href={`https://console.cloud.google.com/apis/library/calendar-json.googleapis.com${GCP_PROJECT ? `?project=${GCP_PROJECT}` : ''}`}
                target="_blank"
                rel="noreferrer"
              >
                Enable the Calendar API <ExternalLink aria-hidden className="size-4" />
              </a>
            )}
            {status.status === 'reconnect' ? (
              <div className="mt-5">
                <ConnectCalendarButton label="Reconnect Google Calendar" />
              </div>
            ) : (
              <button
                className="btn btn-secondary mt-5 w-full"
                onClick={async () => {
                  try {
                    await sync({})
                    toast('Syncing with Google Calendar.')
                  } catch {
                    toast('Could not sync.', { tone: 'error' })
                  }
                }}
              >
                <RefreshCw aria-hidden className="size-4" /> Sync now
              </button>
            )}
            {confirm && (
              <p className="mt-6 text-[14px] leading-5 text-muted">
                Remove upcoming Lift events from your calendar and disconnect? Past events stay.
              </p>
            )}
            <button
              className="mt-4 min-h-12 w-full text-[14px] text-danger"
              onClick={async () => {
                if (!confirm) {
                  setConfirm(true)
                  return
                }
                await disconnect({})
                setOpen(false)
                setConfirm(false)
                toast('Disconnecting Google Calendar. Upcoming events are being removed.')
              }}
            >
              {confirm ? 'Remove events and disconnect' : 'Disconnect Google Calendar'}
            </button>
            <a
              href="https://myaccount.google.com/permissions"
              target="_blank"
              rel="noreferrer"
              className="flex min-h-11 items-center justify-center gap-2 text-[13px] text-muted underline"
            >
              Manage Google access <ExternalLink aria-hidden className="size-3" />
            </a>
          </div>
        )}
      </Sheet>
    </>
  )
}
