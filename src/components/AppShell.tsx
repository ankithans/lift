import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import {
  Activity,
  BookOpen,
  HeartPulse,
  CalendarClock,
  ChartNoAxesColumn,
  CircleCheckBig,
  Clock3,
  Dumbbell,
  History,
  Inbox,
  LayoutGrid,
  NotebookPen,
  Plus,
  Settings,
  Utensils,
  Users,
  Wallet,
} from 'lucide-react'
import { createContext, useContext, useState, type CSSProperties, type ReactNode } from 'react'
import { api } from '../../convex/_generated/api'
import { useMe } from '#/lib/me'
import { useHotkey } from '#/lib/hooks/keyboard'
import { overlayCount } from '#/lib/overlays'
import { CaptureSheet } from './inbox/CaptureSheet'
import { QuickAddSheet } from './plan/QuickAdd'
import { chromeFor } from '#/lib/chrome'
import { Logo } from './Logo'
import { Avatar } from './Avatar'
import { Sheet } from './Sheet'
import { WorkoutBar } from './WorkoutBar'

const DESTINATIONS = {
  '/': { label: 'Today', icon: Clock3 },
  '/inbox': { label: 'Inbox', icon: Inbox },
  '/notes': { label: 'Notes', icon: NotebookPen },
  '/plan': { label: 'Plan', icon: CalendarClock },
  '/train': { label: 'Train', icon: Dumbbell },
  '/library': { label: 'Library', icon: BookOpen },
  '/progress': { label: 'Progress', icon: ChartNoAxesColumn },
  '/history': { label: 'History', icon: History },
  '/partners': { label: 'Partners', icon: Users },
  '/money': { label: 'Money', icon: Wallet },
  '/habits': { label: 'Habits', icon: CircleCheckBig },
  '/medical': { label: 'Health records', icon: HeartPulse },
  '/activity': { label: 'AI activity', icon: Activity },
  '/nutrition': { label: 'Nutrition', icon: Utensils },
  '/settings': { label: 'Settings', icon: Settings },
}

const SIDEBAR = [
  '/',
  '/plan',
  '/train',
  '/progress',
  '/money',
  '/notes',
  '/inbox',
  '/habits',
  '/nutrition',
  '/medical',
  '/partners',
  '/activity',
  '/history',
  '/library',
] as const
const TABS = ['/', '/plan', '/train', '/progress'] as const
const MENU = [
  '/money',
  '/notes',
  '/inbox',
  '/habits',
  '/nutrition',
  '/medical',
  '/partners',
  '/activity',
  '/history',
  '/library',
  '/settings',
] as const

function isActive(pathname: string, to: string) {
  if (to === '/') return pathname === '/'
  if (to === '/train') return pathname.startsWith('/train') || pathname.startsWith('/day')
  return pathname.startsWith(to)
}

const QuickAddContext = createContext<() => void>(() => undefined)
export const useQuickAdd = () => useContext(QuickAddContext)

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const navigate = useNavigate()
  const me = useMe()
  const [adding, setAdding] = useState<null | 'quick' | { text: string }>(null)
  const inboxSummary = useQuery(api.inbox.summary, {})
  const waiting = inboxSummary?.waiting ?? 0
  const { fullscreen, tabs, fab: showFab } = chromeFor(pathname)
  const dock = Boolean(me.activeWorkout) && !fullscreen && pathname !== '/train' && !pathname.startsWith('/day/')
  useHotkey('q', !fullscreen && adding === null, () => overlayCount() === 0 && setAdding('quick'))

  const vars = {
    '--dock': dock ? '72px' : '0px',
    '--tabbar-h': tabs ? '80px' : '0px',
    '--fab-clear': showFab && !tabs ? '48px' : '0px',
  } as CSSProperties

  const capture = showFab && (
    <button
      type="button"
      data-testid="fab-capture"
      aria-label="Quick add"
      aria-keyshortcuts="Q"
      onClick={() => setAdding('quick')}
      className={`press grid shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink lg:hidden ${
        tabs
          ? 'ml-1 size-12 self-center rounded-full min-[375px]:ml-2 min-[375px]:size-14'
          : 'fixed right-4 z-40 size-14 shadow-lg'
      }`}
      style={tabs ? undefined : { bottom: 'calc(var(--dock, 0px) + var(--safe-bottom) + 16px)' }}
    >
      <Plus aria-hidden className="size-6" strokeWidth={2.25} />
    </button>
  )

  return (
    <div id="app-root" className="min-h-dvh bg-black lg:flex" style={vars}>
      {!fullscreen && (
        <aside className="sticky top-0 hidden h-dvh w-[232px] shrink-0 flex-col overflow-y-auto border-r border-line px-4 py-6 *:shrink-0 lg:flex">
          <Link to="/" className="flex min-h-11 items-center gap-3 px-2">
            <Logo size={30} />
            <span className="text-[19px] font-[680] tracking-[-0.03em]">Lift</span>
          </Link>
          <button
            type="button"
            data-testid="sidebar-capture"
            aria-label="New"
            aria-keyshortcuts="Q"
            onClick={() => setAdding('quick')}
            className="btn btn-primary mt-6 h-10 w-full text-sm"
          >
            <Plus className="size-4" /> New
          </button>
          <nav className="mt-4 flex flex-col gap-1" aria-label="Main">
            {SIDEBAR.map((to) => {
              const { label, icon: Icon } = DESTINATIONS[to]
              const on = isActive(pathname, to)
              return (
                <Link
                  key={to}
                  to={to}
                  activeOptions={{ exact: to === '/', includeSearch: false }}
                  aria-current={on ? 'page' : undefined}
                  className={`press flex h-11 items-center gap-3 rounded-xl px-3 text-[15px] font-[560] ${
                    on ? 'bg-raised text-ink' : 'text-muted hover:bg-surface hover:text-ink'
                  }`}
                >
                  <Icon aria-hidden className={`size-[19px] ${on ? 'text-accent' : ''}`} strokeWidth={1.75} />
                  <span className="flex-1">{label}</span>
                  {to === '/inbox' && waiting > 0 && (
                    <span
                      data-testid="sidebar-inbox-count"
                      className="num inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-dim px-1.5 text-xs font-[650] text-accent"
                    >
                      {waiting}
                      {inboxSummary?.more ? '+' : ''}
                    </span>
                  )}
                </Link>
              )
            })}
          </nav>
          {me.activeWorkout && (
            <div className="mt-6">
              <WorkoutBar variant="sidebar" />
            </div>
          )}
          <Link
            to="/settings"
            className={`press mt-auto flex items-center gap-3 rounded-xl px-2 py-2 ${pathname.startsWith('/settings') ? 'bg-raised' : 'hover:bg-surface'}`}
          >
            <span aria-hidden>
              <Avatar size={32} />
            </span>
            <div className="min-w-0">
              {me.email && <span className="sr-only">Settings for </span>}
              <div className="truncate text-[14px] font-[600]">{me.name ?? 'You'}</div>
              <div className="truncate text-[12px] text-muted">{me.email ?? 'Settings'}</div>
            </div>
          </Link>
        </aside>
      )}

      <QuickAddContext.Provider value={() => setAdding('quick')}>
        <div className="min-w-0 flex-1">{children}</div>
      </QuickAddContext.Provider>

      {!tabs && capture}

      {(dock || tabs) && (
        <div className="fixed inset-x-0 bottom-0 z-40 lg:hidden" style={{ viewTransitionName: 'tabbar' }}>
          {dock && (
            <div className={`px-4 pb-2 ${tabs ? '' : 'pb-[calc(var(--safe-bottom)+8px)]'}`}>
              <WorkoutBar variant="dock" />
            </div>
          )}
          {tabs && (
            <nav
              aria-label="Main"
              data-testid="tabbar"
              className="mx-auto flex max-w-[640px] items-center bg-linear-to-t from-black/80 to-transparent px-2 pb-[calc(var(--safe-bottom)+10px)]"
            >
              <div className="flex h-16 min-w-0 flex-1 items-stretch rounded-[26px] border border-white/15 bg-surface/85 p-1 shadow-2xl backdrop-blur-2xl backdrop-saturate-150">
                {TABS.map((to) => {
                  const { label, icon: Icon } = DESTINATIONS[to]
                  return (
                    <Link
                      key={to}
                      to={to}
                      activeOptions={{ exact: true, includeSearch: false }}
                      className={tabStyle(isActive(pathname, to))}
                    >
                      <Icon aria-hidden className="size-5" strokeWidth={1.75} />
                      {label}
                    </Link>
                  )
                })}
                <MenuTab key={pathname} pathname={pathname} />
              </div>
              {capture}
            </nav>
          )}
        </div>
      )}

      <QuickAddSheet open={adding === 'quick'} onClose={() => setAdding(null)} onMore={(text) => setAdding({ text })} />
      <CaptureSheet
        open={adding !== null && adding !== 'quick'}
        onClose={() => setAdding(null)}
        initial={adding !== null && adding !== 'quick' ? { text: adding.text } : undefined}
        onOpenInbox={pathname === '/inbox' ? undefined : () => void navigate({ to: '/inbox' })}
      />
    </div>
  )
}

function tabStyle(active: boolean) {
  return `press relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-[21px] text-xs max-[350px]:text-[0.6875rem] max-[350px]:tracking-tight focus-visible:-outline-offset-2 ${
    active ? 'bg-white/10 font-semibold text-accent' : 'font-medium text-muted'
  }`
}

function MenuTab({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState(false)
  const current = MENU.some((to) => isActive(pathname, to))

  return (
    <>
      <button
        type="button"
        data-testid="tabbar-menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-current={current ? 'true' : undefined}
        className={tabStyle(current)}
        onClick={() => setOpen(true)}
      >
        <LayoutGrid aria-hidden className="size-5" strokeWidth={1.75} />
        Menu
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Menu">
        <nav aria-label="More destinations" className="grid grid-cols-2 gap-x-2 pb-1">
          {MENU.map((to) => {
            const { label, icon: Icon } = DESTINATIONS[to]
            const on = isActive(pathname, to)
            return (
              <Link
                key={to}
                to={to}
                activeOptions={{ includeSearch: false }}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
                  if (on) event.preventDefault()
                  setOpen(false)
                }}
                className={`press flex min-h-14 items-center gap-2 rounded-xl px-1 text-callout font-medium wrap-anywhere last:col-span-full last:mt-1 last:border-t last:border-line ${
                  to === '/money' || to === '/notes'
                    ? 'mb-2 min-h-20 flex-col items-start justify-center bg-raised px-4 text-lg font-semibold'
                    : ''
                } ${on ? 'bg-accent-dim text-accent underline underline-offset-4' : 'text-ink hover:bg-pressed'}`}
              >
                <Icon aria-hidden className="size-5 shrink-0 text-accent" strokeWidth={1.75} />
                {label}
              </Link>
            )
          })}
        </nav>
      </Sheet>
    </>
  )
}
