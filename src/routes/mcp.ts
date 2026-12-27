import { createFileRoute } from '@tanstack/react-router'
import { forwardToConvex } from '#/lib/convexProxy'

const proxy = ({ request }: { request: Request }) => forwardToConvex(request, '/mcp')

export const Route = createFileRoute('/mcp')({
  server: { handlers: { GET: proxy, POST: proxy, OPTIONS: proxy } },
})
