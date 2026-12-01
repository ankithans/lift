import { createFileRoute } from '@tanstack/react-router'
import { PairDevice } from '#/components/PairDevice'

export const Route = createFileRoute('/_app/pair/')({
  head: () => ({ meta: [{ title: 'Connect a device · Lift' }] }),
  component: () => <PairDevice />,
})
