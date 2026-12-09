import type { LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'

export type MenuItem = { label: string; icon: LucideIcon; run: () => void; danger?: boolean; testid?: string }

export function Menu({
  label,
  items,
  children,
  className = 'icon-btn',
  testid,
}: {
  label: string
  items: MenuItem[]
  children: ReactNode
  className?: string
  testid?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid={testid}
        className={className}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setOpen(!open)
        }}
      >
        {children}
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label="Close menu"
            tabIndex={-1}
            className="fixed inset-0 z-40 cursor-default"
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setOpen(false)
            }}
          />
          <span
            role="menu"
            className="absolute right-0 top-full z-50 mt-1 flex min-w-52 flex-col rounded-2xl border border-line bg-raised p-1.5 shadow-2xl animate-fade"
          >
            {items.map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                data-testid={it.testid}
                className={`press flex h-10 items-center gap-3 rounded-xl px-3 text-left text-sm font-[550] hover:bg-pressed ${
                  it.danger ? 'text-danger' : 'text-ink'
                }`}
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setOpen(false)
                  it.run()
                }}
              >
                <it.icon className="size-4 shrink-0" strokeWidth={1.9} />
                <span className="truncate">{it.label}</span>
              </button>
            ))}
          </span>
        </>
      )}
    </span>
  )
}
