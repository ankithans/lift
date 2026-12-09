const FULLSCREEN = ['/workout', '/welcome']
const PUSHED = [
  /^\/day\//,
  /^\/history\/.+/,
  /^\/library\/.+/,
  /^\/money\/.+/,
  /^\/program/,
  /^\/settings/,
  /^\/activity/,
  /^\/nutrition/,
  /^\/medical/,
  /^\/partners/,
]
const NOTE_PAGE = /^\/notes\/.+/

export function chromeFor(pathname: string) {
  const fullscreen = FULLSCREEN.some((p) => pathname.startsWith(p))
  const writing = NOTE_PAGE.test(pathname)
  return {
    fullscreen,
    tabs: !fullscreen && !writing && !PUSHED.some((r) => r.test(pathname)),
    fab: !fullscreen && !writing && !pathname.startsWith('/inbox') && !pathname.startsWith('/partners'),
  }
}
