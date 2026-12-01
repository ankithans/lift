import { createFileRoute } from '@tanstack/react-router'
import { forwardToConvex } from '#/lib/convexProxy'

const proxy = ({ request }: { request: Request }) => forwardToConvex(request, '/oauth/token')

export const Route = createFileRoute('/oauth/token')({
  server: { handlers: { POST: proxy, OPTIONS: proxy } },
})
