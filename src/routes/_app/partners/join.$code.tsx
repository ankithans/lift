import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { Link2Off, UserCheck } from 'lucide-react'
import { api } from '../../../../convex/_generated/api'
import { Empty } from '#/components/Empty'
import { PageHeader } from '#/components/PageHeader'
import { Initial } from '#/components/partners/parts'
import { AcceptForm } from '#/components/partners/ShareSheets'
import { toast } from '#/lib/toast'

export const Route = createFileRoute('/_app/partners/join/$code')({
  head: () => ({ meta: [{ title: 'Partner invite · Lift' }] }),
  component: JoinPage,
})

function JoinPage() {
  const { code } = Route.useParams()
  const invite = useQuery(api.partners.preview, { code })
  const accept = useMutation(api.partners.acceptCode)
  const navigate = useNavigate()
  const toPartners = (
    <Link to="/partners" className="btn btn-primary">
      Open Partners
    </Link>
  )

  return (
    <main className="page">
      <PageHeader title="Partner invite" back="/partners" />
      {invite === undefined ? null : invite === null ? (
        <Empty
          icon={Link2Off}
          title="This invite is not open"
          body="It was used, cancelled, or is more than 14 days old. Ask them for a new link."
          action={toPartners}
        />
      ) : invite.own ? (
        <Empty
          icon={Link2Off}
          title="This is your own link"
          body="Send it to the person you want as a partner. It works once."
          action={toPartners}
        />
      ) : invite.already ? (
        <Empty
          icon={UserCheck}
          title={`You and ${invite.fromName} are partners`}
          body="Choose what you share with them on the Partners screen."
          action={toPartners}
        />
      ) : (
        <div data-testid="partners-join">
          <div className="mb-5 flex items-center gap-3 rounded-[20px] bg-surface p-4">
            <Initial person={invite} />
            <div className="min-w-0">
              <div className="truncate text-callout font-[650] text-ink">{invite.fromName}</div>
              <div className="text-caption text-muted">invited you to be partners on Lift</div>
            </div>
          </div>
          <AcceptForm
            fromName={invite.fromName}
            onAccept={async (share) => {
              const { name } = await accept({ code, share })
              toast(`You and ${name} are partners`)
              await navigate({ to: '/partners', replace: true })
            }}
          />
          <Link to="/partners" className="mt-1 flex h-12 w-full items-center justify-center text-callout text-muted">
            Not now
          </Link>
        </div>
      )}
    </main>
  )
}
