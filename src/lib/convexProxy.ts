const upstream = import.meta.env.VITE_CONVEX_SITE_URL as string
const FORWARD = ['authorization', 'content-type', 'accept', 'mcp-protocol-version', 'mcp-session-id']

export async function forwardToConvex(request: Request, path: string) {
  const headers = new Headers()
  for (const h of FORWARD) {
    const v = request.headers.get(h)
    if (v) headers.set(h, v)
  }
  const res = await fetch(upstream + path, {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'OPTIONS' ? undefined : await request.text(),
    redirect: 'manual',
  })
  return new Response(res.body, { status: res.status, headers: res.headers })
}
