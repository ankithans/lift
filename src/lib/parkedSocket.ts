export type Page = Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>

type SocketArgs = ConstructorParameters<typeof WebSocket>

export const PARK_AFTER_MS = 2 * 60_000

export function parkedWhileHidden<T extends new (...args: SocketArgs) => object>(
  Real: T,
  page: Page,
  reconnectNow: () => void,
): T {
  let hiddenSince = page.hidden ? Date.now() : Infinity
  page.addEventListener('visibilitychange', () => {
    const wasParked = !page.hidden && Date.now() - hiddenSince >= PARK_AFTER_MS
    hiddenSince = page.hidden ? Date.now() : Infinity
    if (wasParked) reconnectNow()
  })
  return new Proxy(Real, {
    construct(target, args: SocketArgs) {
      if (Date.now() - hiddenSince < PARK_AFTER_MS) return new target(...args)
      return parked(() => new target(...args), page)
    },
  })
}

const EVENTS = ['onopen', 'onmessage', 'onerror', 'onclose'] as const

function parked(open: () => object, page: Page) {
  let dropped = false
  let real: Partial<Pick<WebSocket, 'readyState' | 'send' | 'close'>> | null = null
  const wake = () => {
    if (page.hidden) return
    page.removeEventListener('visibilitychange', wake)
    real = open()
    for (const on of EVENTS) Reflect.set(real, on, handlers[on])
  }
  const giveUp = () => {
    if (dropped || real) return
    dropped = true
    page.removeEventListener('visibilitychange', wake)
    queueMicrotask(() => {
      if (typeof handlers.onclose === 'function') handlers.onclose({ code: 1000, reason: '', wasClean: true })
    })
  }
  const handlers: Partial<Record<(typeof EVENTS)[number], unknown>> = {}
  const socket = {
    get readyState() {
      return real?.readyState ?? 0
    },
    send: (data: string) => real?.send?.(data),
    close: () => {
      giveUp()
      real?.close?.()
    },
  }
  for (const on of EVENTS)
    Object.defineProperty(socket, on, {
      get: () => handlers[on],
      set: (fn: unknown) => {
        const again = on === 'onopen' && handlers.onopen !== undefined
        handlers[on] = fn
        if (again) giveUp()
        if (real) Reflect.set(real, on, fn)
      },
    })
  page.addEventListener('visibilitychange', wake)
  return socket
}
