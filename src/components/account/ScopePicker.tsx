import { Check } from 'lucide-react'
import { AREAS, PRESETS, type Area, type CustomAccess, type Level, type Preset } from './scopes'

const LEVELS: { value: Level; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'read', label: 'Read' },
  { value: 'write', label: 'Change' },
]

export function ScopePicker({
  preset,
  custom,
  onPreset,
  onCustom,
}: {
  preset: Preset
  custom: CustomAccess
  onPreset: (p: Preset) => void
  onCustom: (area: Area, level: Level) => void
}) {
  const areas = preset === 'training' ? AREAS.filter((a) => a.module === 'training') : AREAS
  return (
    <fieldset className="mt-5 min-w-0">
      <legend className="text-sm text-muted">What may it do?</legend>
      <div role="radiogroup" aria-label="Access" className="mt-2 overflow-hidden rounded-2xl border border-line">
        {PRESETS.map((p) => (
          <label
            key={p.id}
            className="press flex min-h-14 w-full cursor-pointer items-center gap-3 border-b border-line px-4 py-2.5 text-left last:border-b-0 focus-within:bg-raised hover:bg-raised"
          >
            <input
              type="radio"
              name="token-access"
              className="sr-only"
              checked={preset === p.id}
              onChange={() => onPreset(p.id)}
            />
            <span className="min-w-0 flex-1">
              <span className="block text-base">{p.label}</span>
              <span className="block text-sm text-muted">{p.detail}</span>
            </span>
            {preset === p.id && <Check aria-hidden className="size-5 shrink-0 text-accent" strokeWidth={2.4} />}
          </label>
        ))}
      </div>
      <ul className="mt-3">
        {areas.map((a) => (
          <li key={a.module} className="border-b border-line py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-base font-medium">{a.label}</span>
              {preset === 'custom' && (
                <span role="radiogroup" aria-label={`${a.label} access`} className="flex rounded-xl bg-raised p-0.5">
                  {LEVELS.filter((l) => l.value !== 'write' || a.write).map((l) => (
                    <label key={l.value} data-testid={`scope-${a.module}-${l.value}`} className="cursor-pointer">
                      <input
                        type="radio"
                        name={`scope-${a.module}`}
                        className="peer sr-only"
                        checked={(custom[a.module] ?? 'none') === l.value}
                        onChange={() => onCustom(a.module, l.value)}
                      />
                      <span className="grid h-10 place-items-center rounded-[10px] px-2.5 text-sm font-[550] text-muted peer-checked:bg-pressed peer-checked:text-ink peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                        {l.label}
                      </span>
                    </label>
                  ))}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-muted">{a.detail}</p>
            {a.write && preset !== 'read' && (
              <p className="mt-1 text-sm text-muted">
                <span className="font-medium text-ink">Change</span> · {a.write}
              </p>
            )}
          </li>
        ))}
      </ul>
    </fieldset>
  )
}
