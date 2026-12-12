import { Link } from '@tanstack/react-router'
import { ArrowUpRight, PenLine } from 'lucide-react'
import { useId } from 'react'
import { useQuickAdd } from '#/components/AppShell'
import { useNow } from '#/lib/useNow'

function Horizon({ fraction }: { fraction: number }) {
  const id = useId()
  const x = 20 + fraction * 360
  const y = 142 - 260 * fraction * (1 - fraction)
  const night = fraction < 0.25 || fraction >= 0.75
  const colour = night ? 'var(--color-dawn)' : 'var(--color-pr)'
  return (
    <svg
      viewBox="0 0 400 200"
      className="block w-full overflow-visible [mask-image:linear-gradient(transparent,black_40%)]"
      aria-hidden
    >
      <defs>
        <radialGradient id={id + 'sky'} cx={x / 400} cy={y / 200} r="0.79">
          <stop stopColor={colour} stopOpacity=".44" />
          <stop offset="0.45" stopColor={colour} stopOpacity=".16" />
          <stop offset="1" stopColor={colour} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id + 'land'} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="var(--color-accent)" stopOpacity=".33" />
          <stop offset="1" stopColor="var(--color-canvas)" stopOpacity="0" />
        </linearGradient>
        <mask id={id + 'moon'}>
          <circle r="12" fill="white" />
          {night && <circle cx="6" cy="-5" r="10.5" fill="black" />}
        </mask>
      </defs>
      <rect width="400" height="200" fill={`url(#${id}sky)`} />
      {night &&
        Array.from({ length: 42 }, (_, i) => (
          <circle
            key={i}
            cx={(i * 173.6 + 27) % 398}
            cy={12 + ((i * i * 73.8 + i * 8.2) % 114)}
            r={i % 6 === 0 ? 1 : 0.55}
            fill="currentColor"
            opacity={((i % 5) + 2) / 10}
          />
        ))}
      <path
        d="M20 142 Q200 12 380 142"
        stroke="currentColor"
        strokeOpacity=".45"
        strokeDasharray="1 5"
        strokeLinecap="round"
        fill="none"
      />
      <g transform={`translate(${x} ${y})`}>
        <circle r="28" fill={colour} opacity=".08" />
        <circle r="19" fill={colour} opacity=".11" />
        <circle r="12" fill="currentColor" mask={`url(#${id}moon)`} />
      </g>
      <path d="M0 157 Q50 152 104 133 T200 136 T288 141 T400 121 V200 H0 Z" fill={`url(#${id}land)`} />
      <path d="M0 164 C66 136 87 145 142 156 S244 130 297 140 S360 161 400 151 V202 H0Z" fill="var(--color-canvas)" />
      {Array.from({ length: 97 }, (_, i) => (
        <path
          key={i}
          d={`M${20 + i * 3.75} 177 v-${i % 12 === 0 ? 12 : i % 4 === 0 ? 7 : 3}`}
          stroke={i / 96 <= fraction ? 'var(--color-accent)' : 'var(--color-muted)'}
          opacity={i % 4 === 0 ? 1 : 0.5}
        />
      ))}
      <path d={`M${x} 155v24`} stroke="var(--color-accent)" strokeWidth="2.5" strokeLinecap="round" />
      {[0, 6, 12, 18, 24].map((hour) => (
        <text key={hour} x={20 + hour * 15} y="196" fontSize="12" fill="var(--color-muted)" textAnchor="middle">
          {String(hour).padStart(2, '0')}
        </text>
      ))}
    </svg>
  )
}

export function OpenDay() {
  const open = useQuickAdd()
  const now = new Date(useNow())
  const minutes = now.getHours() * 60 + now.getMinutes()
  const time = now.toTimeString().slice(0, 8)
  return (
    <section className="mb-6">
      <div className="relative -mx-5 isolate overflow-hidden sm:mx-0 sm:rounded-3xl">
        <Horizon fraction={minutes / 1440} />
        <time
          dateTime={time}
          className="num absolute top-0 left-5 flex items-baseline text-5xl font-semibold tracking-tighter sm:text-7xl"
        >
          {time.slice(0, 5)}
          <span className="ml-1 text-xl font-medium tracking-tight text-accent sm:text-3xl">:{time.slice(6)}</span>
        </time>
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <button
          type="button"
          onClick={open}
          data-testid="today-quick"
          className="press flex min-h-14 grow items-center gap-1 rounded-full border border-line-strong bg-surface py-2 pr-2 pl-4 text-left hover:border-accent"
        >
          <span className="flex-1 text-callout font-medium text-ink">Quick add</span>
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-accent-ink">
            <PenLine className="size-5" aria-hidden />
          </span>
        </button>
        <Link to="/plan" className="press flex min-h-12 items-center gap-1.5 px-1 text-sm font-medium text-accent">
          Set up week <ArrowUpRight className="size-4" aria-hidden />
        </Link>
      </div>
    </section>
  )
}
