import { Link, createFileRoute } from '@tanstack/react-router'
import { Check, ExternalLink, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Logo } from '#/components/Logo'
import { PROVIDER_NAMES, readGoodbye, type Revocation } from '#/components/account/goodbye'

export const Route = createFileRoute('/goodbye')({
  head: () => ({ meta: [{ title: 'Account deleted · Lift' }] }),
  ssr: false,
  component: Goodbye,
})

const SAID: Record<Revocation['outcome'], string> = {
  revoked: 'Access revoked',
  already_gone: 'Access was already gone',
  failed: 'Couldn’t reach it: remove Lift there',
  manual: 'Remove Lift there to finish',
}

function Goodbye() {
  const [report] = useState(readGoodbye)
  const todo = report?.revoked.filter((r) => r.outcome === 'failed' || r.outcome === 'manual') ?? []
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-6 pb-10 pt-16">
      <Logo />
      <h1 className="mt-10 text-3xl font-[650] tracking-tight">Your account is deleted</h1>
      <p className="mt-3 text-base leading-6 text-muted">
        Everything Lift kept for you is erased, and every device is signed out.
        {report ? ` ${report.deleted.toLocaleString()} records were removed.` : ''}
      </p>
      {report && report.revoked.length > 0 && (
        <>
          <h2 className="mb-1 mt-8 text-sm font-[500] text-muted">Connected services</h2>
          <ul>
            {report.revoked.map((r) => (
              <li key={r.provider} className="flex min-h-14 items-center gap-3 border-b border-line py-2">
                {r.outcome === 'revoked' || r.outcome === 'already_gone' ? (
                  <Check aria-hidden className="size-5 shrink-0 text-success" />
                ) : (
                  <TriangleAlert aria-hidden className="size-5 shrink-0 text-warning" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block text-base">{PROVIDER_NAMES[r.provider]}</span>
                  <span className="block text-sm text-muted">{SAID[r.outcome]}</span>
                </span>
                {todo.includes(r) && (
                  <a
                    href={r.manageAt}
                    target="_blank"
                    rel="noreferrer"
                    className="chip h-9 px-3 text-sm"
                    aria-label={`Open ${PROVIDER_NAMES[r.provider]} to remove Lift`}
                  >
                    Open <ExternalLink className="size-3.5" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <Link to="/signin" className="btn btn-secondary mt-auto w-full">
        Back to sign in
      </Link>
    </main>
  )
}
