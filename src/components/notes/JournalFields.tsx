import { Label } from '#/components/plan/fields'

export const ENERGY = [
  { value: 1, label: 'Drained' },
  { value: 2, label: 'Low' },
  { value: 3, label: 'OK' },
  { value: 4, label: 'Good' },
  { value: 5, label: 'Great' },
] as const

export const CHANGE_IDEAS = ['Earlier to bed', 'Less phone', 'Start earlier']

export function EnergyPicker({
  value,
  onChange,
  label = 'Energy tonight',
}: {
  value: number | null
  onChange: (v: number | null) => void
  label?: string
}) {
  return (
    <div>
      <Label>{label}</Label>
      <div role="radiogroup" aria-label={label} className="grid grid-cols-5 gap-2">
        {ENERGY.map((e) => {
          const on = value === e.value
          return (
            <button
              key={e.value}
              type="button"
              role="radio"
              aria-checked={on}
              data-testid={`energy-${e.value}`}
              onClick={() => onChange(on ? null : e.value)}
              className={`press flex h-16 flex-col items-center justify-center rounded-2xl border text-caption font-[600] ${
                on ? 'border-accent bg-accent-dim text-accent' : 'border-line bg-raised text-muted hover:text-ink'
              }`}
            >
              <span className="num text-xl font-[700] leading-none">{e.value}</span>
              <span className="mt-1">{e.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function EnergyDots({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-1" aria-label={`Energy ${value} of 5`}>
      {ENERGY.map((e) => (
        <span key={e.value} className={`size-2 rounded-full ${e.value <= value ? 'bg-accent' : 'bg-line-strong'}`} />
      ))}
    </span>
  )
}

export function ChipField({
  id,
  label,
  value,
  onChange,
  placeholder,
  ideas,
  testid,
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  placeholder: string
  ideas: string[]
  testid: string
}) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <input
        id={id}
        className="field"
        value={value}
        maxLength={280}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
      {ideas.length > 0 && (
        <div className="no-scrollbar -mx-5 mt-2 flex gap-2 overflow-x-auto px-5 pb-1">
          {ideas.map((idea, i) => (
            <button
              key={idea}
              type="button"
              data-testid={`${testid}-${i}`}
              onClick={() => onChange(value === idea ? '' : idea)}
              className={`chip h-9 shrink-0 ${value === idea ? 'border-accent bg-accent-dim text-accent' : ''}`}
            >
              {idea}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
