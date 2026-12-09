import { Outlet, createFileRoute, useRouterState } from '@tanstack/react-router'
import { NotesList } from '#/components/notes/NotesList'
import { BRAND } from '#/lib/brand'

export const Route = createFileRoute('/_app/notes')({
  head: () => ({ meta: [{ title: `Notes · ${BRAND}` }] }),
  component: NotesLayout,
})

function NotesLayout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const selected = /^\/notes\/([^/]+)/.exec(pathname)?.[1] ?? null
  return (
    <div className="lg:flex lg:h-dvh">
      <NotesList selected={selected} hidden={selected !== null} />
      <div className={`min-w-0 flex-1 ${selected === null ? 'hidden lg:block' : ''}`}>
        <Outlet />
      </div>
    </div>
  )
}
