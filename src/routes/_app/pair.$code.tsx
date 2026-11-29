import { createFileRoute } from '@tanstack/react-router'
import { PairDevice } from '#/components/PairDevice'

export const Route = createFileRoute('/_app/pair/$code')({
  head: () => ({ meta: [{ title: 'Connect a device · Lift' }] }),
  component: PairCode,
})

function PairCode() {
  const { code } = Route.useParams()
  return <PairDevice code={code} />
}
