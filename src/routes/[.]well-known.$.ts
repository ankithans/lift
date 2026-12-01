import { createFileRoute } from '@tanstack/react-router'
import { forwardToConvex } from '#/lib/convexProxy'

const SERVED = new Set([
  'oauth-protected-resource',
  'oauth-protected-resource/mcp',
  'oauth-authorization-server',
  'openai-apps-challenge',
])

async function proxy({ request, params }: { request: Request; params: { _splat?: string } }) {
  const name = (params._splat ?? '').replace(/\/+$/, '')
  if (!SERVED.has(name)) return new Response('Not found', { status: 404 })
  return forwardToConvex(request, `/.well-known/${name}`)
}

export const Route = createFileRoute('/.well-known/$')({
  server: { handlers: { GET: proxy, OPTIONS: proxy } },
})
