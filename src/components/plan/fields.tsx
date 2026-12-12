import { Check, Minus, Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Id } from '../../../convex/_generated/dataModel'
import { areaColor, clock, duration, hhmm, fromHHMM } from './colors'

export type Area = { _id: Id<'areas'>; name: string; colorId: string; archived?: boolean }

export function Label({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-2 mt-5 block text-[13px] font-[550] text-muted first:mt-0">
      {children}
    </label>
  )
}

export function AreaPicker({
  areas,
  value,
  onChange,
}: {
  areas: Area[]
  value: string | null
  onChange: (id: Id<'areas'>) => void
}) {
  return (
    <div role="radiogroup" aria-label="Area" className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 pb-1">
      {areas
        .filter((a) => !a.archived || a._id === value)
        .map((a) => {
          const on = a._id === value
          const c = areaColor(a.colorId)
          return (
            <button
              key={a._id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(a._id)}
              className="chip shrink-0"
              style={on ? { background: c, borderColor: c, color: '#000' } : undefined}
            >
              <span className="size-2.5 rounded-full" style={{ background: on ? '#000' : c }} />
              {a.name}
            </button>
          )
        })}
    </div>
  )
}

/** Start/end with ±15 steppers, a native time input, and quick lengths. */
export function TimeRange({
  start,
  end,
  onChange,
}: {
  start: number
  end: number
  onChange: (start: number, end: number) => void
}) {
  const len = end - start
  const set = (s: number, e: number) => {
    const ns = Math.max(0, Math.min(24 * 60 - 5, s))
    onChange(ns, Math.max(ns + 5, Math.min(24 * 60, e)))
  }
  const row = (label: string, m: number, on: (m: number) => void) => (
    <div className="flex items-center gap-2">
      <span className="w-12 text-[14px] text-muted">{label}</span>
      <button
        type="button"
        className="icon-btn size-10 bg-raised"
        aria-label={`${label} 15 minutes earlier`}
        onClick={() => on(m - 15)}
      >
        <Minus className="size-4" />
      </button>
      <input
        type="time"
        step={300}
        value={hhmm(m)}
        onChange={(e) => {
          if (!e.target.value) return
          const minutes = fromHHMM(e.target.value)
          on(label === 'End' && minutes === 0 ? 1440 : minutes)
        }}
        className="field num h-11 w-[136px] px-3 text-center text-[17px] font-[600]"
        aria-label={`${label} time`}
      />
      <button
        type="button"
        className="icon-btn size-10 bg-raised"
        aria-label={`${label} 15 minutes later`}
        onClick={() => on(m + 15)}
      >
        <Plus className="size-4" />
      </button>
    </div>
  )
  return (
    <div>
      <div className="space-y-2">
        {row('Start', start, (s) => set(s, s + len))}
        {row('End', end, (e) => set(start, e))}
      </div>
      <div className="no-scrollbar -mx-5 mt-3 flex gap-2 overflow-x-auto px-5">
        {[30, 45, 60, 90, 120, 150, 180, 300].map((d) => (
          <button
            key={d}
            type="button"
            className="chip h-9 shrink-0"
            data-on={len === d}
            onClick={() => set(start, start + d)}
          >
            {duration(d)}
          </button>
        ))}
      </div>
      <p className="num mt-2 text-[12px] text-subtle">
        {clock(start)}–{clock(end)} · {duration(len)}
      </p>
    </div>
  )
}

export function Toggle({
  on,
  onChange,
  label,
  hint,
}: {
  on: boolean
  onChange: (v: boolean) => void
  label: string
  hint?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="press flex min-h-14 w-full items-center gap-3 text-left"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[15px]">{label}</span>
        {hint && <span className="block text-[12px] leading-4 text-subtle">{hint}</span>}
      </span>
      <span
        className={`relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors ${on ? 'bg-accent' : 'bg-pressed'}`}
      >
        <span
          className={`absolute top-[3px] size-6 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[23px]' : 'translate-x-[3px]'}`}
        />
      </span>
    </button>
  )
}

export const REMINDERS: { value: number | null; label: string }[] = [
  { value: null, label: 'None' },
  { value: 0, label: 'At start' },
  { value: 5, label: '5 min' },
  { value: 10, label: '10 min' },
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
]

export const reminderLabel = (value: number | null) => REMINDERS.find((r) => r.value === value)?.label ?? 'Off'

export function ReminderPicker({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  return (
    <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5">
      {REMINDERS.map((r) => (
        <button
          key={String(r.value)}
          type="button"
          className="chip h-9 shrink-0"
          data-on={value === r.value}
          onClick={() => onChange(r.value)}
        >
          {r.label}
        </button>
      ))}
    </div>
  )
}

export function Todos({
  todos,
  onChange,
}: {
  todos: { text: string; done: boolean }[]
  onChange: (t: { text: string; done: boolean }[]) => void
}) {
  return (
    <div>
      {todos.map((t, i) => (
        <div key={i} className="flex min-h-11 items-center gap-2">
          <button
            type="button"
            aria-label={t.done ? `Mark ${t.text} not done` : `Mark ${t.text} done`}
            onClick={() => onChange(todos.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))}
            className={`grid size-6 shrink-0 place-items-center rounded-md border ${t.done ? 'border-accent bg-accent text-accent-ink' : 'border-edge'}`}
          >
            {t.done && <Check className="size-4" strokeWidth={3} />}
          </button>
          <input
            value={t.text}
            onChange={(e) => onChange(todos.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
            className={`min-w-0 flex-1 bg-transparent py-2 text-[15px] outline-none ${t.done ? 'text-muted line-through' : ''}`}
            aria-label="Checklist item"
          />
          <button
            type="button"
            className="icon-btn size-9"
            aria-label="Remove item"
            onClick={() => onChange(todos.filter((_, j) => j !== i))}
          >
            <Minus className="size-4" />
          </button>
        </div>
      ))}
      {todos.length < 8 && (
        <input
          placeholder="+ Add a step"
          className="w-full bg-transparent py-2.5 text-[15px] outline-none placeholder:text-subtle"
          onKeyDown={(e) => {
            const v = e.currentTarget.value.trim()
            if (e.key === 'Enter' && v) {
              e.preventDefault()
              onChange([...todos, { text: v, done: false }])
              e.currentTarget.value = ''
            }
          }}
          onBlur={(e) => {
            const v = e.currentTarget.value.trim()
            if (v) {
              onChange([...todos, { text: v, done: false }])
              e.currentTarget.value = ''
            }
          }}
        />
      )}
    </div>
  )
}

export const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function WeekdayPicker({
  value,
  onChange,
  weekStartsOn,
}: {
  value: number[]
  onChange: (v: number[]) => void
  weekStartsOn: number
}) {
  const order = Array.from({ length: 7 }, (_, i) => (weekStartsOn + i) % 7)
  return (
    <div className="flex gap-1.5">
      {order.map((d) => {
        const on = value.includes(d)
        return (
          <button
            key={d}
            type="button"
            aria-pressed={on}
            aria-label={WEEKDAY_SHORT[d]}
            onClick={() => onChange(on ? value.filter((x) => x !== d) : [...value, d].sort())}
            className={`press grid h-11 flex-1 place-items-center rounded-xl text-[14px] font-[600] ${on ? 'bg-ink text-black' : 'bg-raised text-muted'}`}
          >
            {WEEKDAY_LETTERS[d]}
          </button>
        )
      })}
    </div>
  )
}
