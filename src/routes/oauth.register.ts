import { createFileRoute } from '@tanstack/react-router'
import { forwardToConvex } from '#/lib/convexProxy'

const proxy = ({ request }: { request: Request }) => forwardToConvex(request, '/oauth/register')

export const Route = createFileRoute('/oauth/register')({
  server: { handlers: { POST: proxy, OPTIONS: proxy } },
})
