import { createFileRoute } from '@tanstack/react-router'
import { forwardToConvex } from '#/lib/convexProxy'

const proxy = ({ request }: { request: Request }) => forwardToConvex(request, '/oauth/revoke')

export const Route = createFileRoute('/oauth/revoke')({
  server: { handlers: { POST: proxy, OPTIONS: proxy } },
})
