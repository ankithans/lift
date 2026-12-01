import { Check } from 'lucide-react'
import { AREAS, PRESETS, type Area, type Level, type Preset } from './scopes'

const LEVELS: { value: Level; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'read', label: 'See' },
  { value: 'write', label: 'Change' },
]

export function ScopePicker({
  preset,
  custom,
  onPreset,
  onCustom,
}: {
  preset: Preset
  custom: Record<Area, Level>
  onPreset: (p: Preset) => void
  onCustom: (area: Area, level: Level) => void
}) {
  return (
    <fieldset className="mt-5 min-w-0">
      <legend className="text-sm text-muted">What may it do?</legend>
      <div role="radiogroup" aria-label="Access" className="mt-2 overflow-hidden rounded-2xl border border-line">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={preset === p.id}
            onClick={() => onPreset(p.id)}
            className="press flex min-h-14 w-full items-center gap-3 border-b border-line px-4 py-2.5 text-left last:border-b-0 hover:bg-raised"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-base">{p.label}</span>
              <span className="block text-sm text-muted">{p.detail}</span>
            </span>
            {preset === p.id && <Check aria-hidden className="size-5 shrink-0 text-accent" strokeWidth={2.4} />}
          </button>
        ))}
      </div>
      {preset === 'custom' && (
        <ul className="mt-3 space-y-1">
          {AREAS.map((a) => (
            <li key={a.module} className="flex min-h-14 items-center gap-3 border-b border-line py-2">
              <span className="min-w-0 flex-1">
                <span className="block text-base">{a.label}</span>
                <span className="block truncate text-xs text-muted">{a.detail}</span>
              </span>
              <span
                role="radiogroup"
                aria-label={`${a.label} access`}
                className="flex shrink-0 rounded-xl bg-raised p-0.5"
              >
                {LEVELS.map((l) => (
                  <button
                    key={l.value}
                    type="button"
                    role="radio"
                    aria-checked={custom[a.module] === l.value}
                    data-testid={`scope-${a.module}-${l.value}`}
                    onClick={() => onCustom(a.module, l.value)}
                    className={`h-9 rounded-[10px] px-2.5 text-sm font-[550] ${
                      custom[a.module] === l.value ? 'bg-pressed text-ink' : 'text-muted'
                    }`}
                  >
                    {l.label}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  )
}
