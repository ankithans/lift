import { Link } from '@tanstack/react-router'
import { useMutation } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { Check, ChevronDown, Ellipsis, Flame, Plus, CircleDashed } from 'lucide-react'
import { ConvexError } from 'convex/values'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { alpha, areaColor } from '#/components/plan/colors'
import { toast } from '#/lib/toast'
import { tap } from '#/lib/haptics'
import { tickHabit } from '#/lib/ticks'
import { spring, useMovingRows } from '#/lib/movingRows'
import { useKeptQuery } from '#/lib/kept'
import { HABIT_ICONS, segment, wedge } from './habitParts'

type Week = FunctionReturnType<typeof api.habits.week>
type Habit = Week['habits'][number]
type Day = Week['days'][number]

const SPRING = spring(300, 18)
const STREAK = {
  enter: { opacity: 0.4, transform: 'scale(1.45)' },
  exit: { opacity: 0 },
  timing: spring(420, 14),
}
const ROWS = {
  enter: { opacity: 0, transform: 'translateY(6px)' },
  exit: { opacity: 0, transform: 'scale(0.96)' },
}
const POP = 'absolute inset-0 transition-[opacity,transform] motion-reduce:transition-opacity'
const pop = (opacity: number, transform: string) => ({
  opacity,
  transform,
  transitionDuration: `${SPRING.duration}ms`,
  transitionTimingFunction: SPRING.easing,
})
const STATUS_WORDS: Record<Day['status'], string> = {
  done: 'all done',
  partial: 'partly done',
  empty: 'not done',
  rest: 'rest day',
  future: 'to come',
}

function errorText(e: unknown) {
  if (e instanceof ConvexError && typeof e.data === 'string') return e.data
  return 'Could not save that. Try again.'
}

function summaryOf(w: Week) {
  return w.allDone
    ? `All done. ${w.streak}-day streak.`
    : `${w.done} of ${w.due} habits done.${w.streak > 0 ? ` ${w.streak}-day streak.` : ''}`
}

export function HabitCircle({ week, size = 56 }: { week: Week; size?: number }) {
  const due = week.habits.filter((h) => h.due)
  const ring = due.length > 4
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={summaryOf(week)}>
      <svg
        viewBox="0 0 64 64"
        width={size}
        height={size}
        className={POP}
        aria-hidden
        style={week.allDone ? pop(0, 'scale(0.55) rotate(-40deg)') : pop(1, 'scale(1) rotate(0deg)')}
        data-testid="habit-circle"
      >
        {due.length === 0 ? (
          <circle
            cx={32}
            cy={32}
            r={26}
            fill="none"
            className="stroke-line-strong"
            strokeWidth={4}
            strokeDasharray="3 5"
            strokeLinecap="round"
          />
        ) : ring ? (
          <>
            <circle cx={32} cy={32} r={26} fill="none" className="stroke-raised" strokeWidth={9} />
            {due.map((h, i) => (
              <path
                key={h._id}
                d={segment(i, due.length)}
                fill="none"
                strokeWidth={9}
                strokeLinecap="round"
                className="transition-[stroke] duration-[320ms]"
                style={{ stroke: h.done ? areaColor(h.colorId) : alpha(areaColor(h.colorId), 0.28) }}
                data-testid={`habit-slice-${i}`}
              />
            ))}
          </>
        ) : (
          due.map((h, i) => (
            <path
              key={h._id}
              d={wedge(i, due.length)}
              className="stroke-surface transition-[fill] duration-[320ms]"
              strokeWidth={2.5}
              strokeLinejoin="round"
              style={{ fill: h.done ? areaColor(h.colorId) : alpha(areaColor(h.colorId), 0.22) }}
              data-testid={`habit-slice-${i}`}
            />
          ))
        )}
      </svg>
      <svg
        viewBox="0 0 64 64"
        width={size}
        height={size}
        className={POP}
        aria-hidden
        style={week.allDone ? pop(1, 'scale(1)') : pop(0, 'scale(0.4)')}
        data-testid={week.allDone ? 'habit-check' : 'habit-check-hidden'}
      >
        <circle cx={32} cy={32} r={30} className="fill-success" />
        <path
          d="M19 33 L28 42 L46 23"
          fill="none"
          className="stroke-surface"
          strokeWidth={6}
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          strokeDasharray={1}
          style={{
            strokeDashoffset: week.allDone ? 0 : 1,
            transition: `stroke-dashoffset 360ms ease ${week.allDone ? 140 : 0}ms`,
          }}
        />
      </svg>
    </div>
  )
}

function DayCell({ d, today, i }: { d: Day; today: string; i: number }) {
  const isToday = d.date === today
  const label = `${d.date}: ${STATUS_WORDS[d.status]}${d.due > 0 && d.status !== 'future' ? `, ${d.done} of ${d.due}` : ''}`
  return (
    <div
      className="flex min-w-0 flex-1 flex-col items-center gap-1.5"
      aria-label={label}
      data-testid={`habit-day-${i}`}
    >
      <span className={`text-caption ${isToday ? 'font-[700] text-ink' : 'font-[500] text-subtle'}`}>{d.letter}</span>
      <svg viewBox="0 0 24 24" width={24} height={24} aria-hidden>
        {d.status === 'done' ? (
          <>
            <circle cx={12} cy={12} r={10} className="fill-success" />
            <path
              d="M7.5 12.5 L10.5 15.5 L16.5 9"
              fill="none"
              className="stroke-surface"
              strokeWidth={2.4}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        ) : d.status === 'partial' ? (
          <>
            <circle cx={12} cy={12} r={9} fill="none" className="stroke-line-strong" strokeWidth={2.5} />
            <circle
              cx={12}
              cy={12}
              r={9}
              fill="none"
              className="stroke-success"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeDasharray={56.55}
              strokeDashoffset={56.55 * (1 - (d.due > 0 ? d.done / d.due : 0))}
              transform="rotate(-90 12 12)"
            />
          </>
        ) : d.status === 'empty' ? (
          <circle cx={12} cy={12} r={9} fill="none" className="stroke-line-strong" strokeWidth={2.5} />
        ) : d.status === 'rest' ? (
          <line x1={8} y1={12} x2={16} y2={12} className="stroke-faint" strokeWidth={2.5} strokeLinecap="round" />
        ) : (
          <circle cx={12} cy={12} r={9} fill="none" className="stroke-line" strokeWidth={2} strokeDasharray="2 3.2" />
        )}
      </svg>
      <span className={`size-1 rounded-full ${isToday ? 'bg-accent' : 'bg-transparent'}`} />
    </div>
  )
}

function HabitLine({
  h,
  group,
  i,
  onToggle,
}: {
  h: Habit
  group: 'todo' | 'done' | 'rest'
  i: number
  onToggle: (h: Habit) => void
}) {
  const Icon = HABIT_ICONS[h.icon] ?? Check
  const tint = areaColor(h.colorId)
  const note =
    h.by === 'workout'
      ? 'Done by your workout'
      : !h.due
        ? 'Rest day'
        : h.link === 'workout'
          ? 'Checks itself when you log a workout'
          : ''
  return (
    <button
      data-row={group === 'rest' ? 'enter' : ''}
      type="button"
      role="checkbox"
      aria-checked={h.done}
      aria-label={note ? `${h.name}. ${note}` : h.name}
      disabled={h.by === 'workout'}
      onClick={() => onToggle(h)}
      data-testid={`habit-${group}-${i}`}
      className="press flex min-h-[52px] w-full items-center gap-3 py-1.5 text-left disabled:cursor-default"
    >
      <span
        className="grid size-9 shrink-0 place-items-center rounded-xl transition-colors duration-300"
        style={h.done ? { backgroundColor: tint, color: 'var(--color-surface)' } : { color: tint }}
      >
        <span className={h.done ? '' : 'grid size-9 place-items-center rounded-xl bg-raised'}>
          <Icon className="size-[18px]" />
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span
          data-testid={`habit-${group}-name-${i}`}
          className={`block truncate text-callout font-[600] ${h.done ? 'text-muted' : 'text-ink'} ${
            h.done && h.by !== 'workout' ? 'line-through' : ''
          }`}
        >
          {h.name}
        </span>
        {note && <span className="block text-caption text-subtle">{note}</span>}
      </span>
      <span
        className={`grid size-7 shrink-0 place-items-center rounded-full transition-colors duration-200 ${
          h.done ? 'bg-success text-surface' : 'border-2 border-line-strong'
        }`}
      >
        {h.done && <Check className="size-4" strokeWidth={3} />}
      </span>
    </button>
  )
}

export function TodayHabits({ today }: { today: string }) {
  const week = useKeptQuery(api.habits.week, { today })
  const check = useMutation(api.habits.check)
  const uncheck = useMutation(api.habits.uncheck)
  const [showDone, setShowDone] = useState(false)
  const streak = useMovingRows<HTMLSpanElement>(STREAK)
  const rows = useMovingRows<HTMLDivElement>(ROWS)
  if (week === undefined) return null

  const due = week.habits.filter((h) => h.due)
  const todo = due.filter((h) => !h.done)
  const finished = due.filter((h) => h.done)
  const resting = week.habits.filter((h) => !h.due)
  const has = week.habits.length > 0
  const title = week.allDone ? 'All done' : due.length === 0 ? 'Rest day' : 'Habits'
  const subtitle = week.allDone
    ? 'See you tomorrow'
    : due.length === 0
      ? 'Nothing due today · your streak is safe'
      : `${week.done} of ${week.due} done`

  if (!has)
    return (
      <section data-testid="today-habits">
        <Link
          to="/habits"
          data-testid="habit-add-first"
          className="press flex min-h-16 items-center gap-3 py-3 hover:text-accent"
        >
          <span className="grid size-10 shrink-0 place-items-center">
            <CircleDashed aria-hidden className="size-5 text-accent" />
          </span>
          <span className="flex-1">
            <span data-testid="habit-title" className="block text-callout font-semibold">
              Habits
            </span>
            <span data-testid="habit-subtitle" className="block text-caption text-muted">
              Add your first habit
            </span>
          </span>
          <Plus className="mr-3 size-5 text-accent" aria-hidden />
        </Link>
      </section>
    )

  const toggle = (h: Habit) => {
    tap('light')
    const habitId: Id<'habits'> = h._id
    const save = (h.done ? uncheck : check).withOptimisticUpdate(tickHabit(today, !h.done))
    save({ habitId, date: week.date }).then(
      (r) => {
        if (r.allDone) tap('success')
      },
      (e: unknown) => toast(errorText(e), { tone: 'error' }),
    )
  }

  return (
    <section
      data-testid="today-habits"
      className={`py-4 transition-colors duration-300 ${week.allDone ? 'border-success' : 'border-line'}`}
    >
      <div className="flex items-center gap-3.5">
        <HabitCircle week={week} />
        <div className="min-w-0 flex-1">
          <h3 data-testid="habit-title" className={`text-lg font-[650] ${week.allDone ? 'text-success' : 'text-ink'}`}>
            {title}
          </h3>
          <p data-testid="habit-subtitle" className="text-caption text-muted">
            {subtitle}
          </p>
        </div>
        {has && (
          <span ref={streak} className="relative inline-flex">
            <span
              key={week.streak}
              data-row=""
              data-testid="habit-streak"
              aria-label={`${week.streak}-day streak`}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 ${
                week.streak > 0 ? 'bg-pr-dim text-pr' : 'bg-raised text-subtle'
              }`}
            >
              <Flame className="size-4" />
              <span data-testid="habit-streak-count" className="num text-callout font-[700]">
                {week.streak}
              </span>
            </span>
          </span>
        )}
        {has && (
          <Link
            to="/habits"
            aria-label="Edit habits"
            data-testid="habit-manage"
            className="icon-btn grid size-11 place-items-center"
          >
            <Ellipsis className="size-5" />
          </Link>
        )}
      </div>

      <div className="mt-4 flex gap-0.5" data-testid="habit-week">
        {week.days.map((d, i) => (
          <DayCell key={d.date} d={d} today={week.today} i={i} />
        ))}
      </div>
      <div ref={rows} className="relative mt-2">
        {todo.map((h, i) => (
          <HabitLine key={`todo-${h._id}`} h={h} group="todo" i={i} onToggle={toggle} />
        ))}
        {finished.length > 0 && (
          <button
            type="button"
            data-testid="habit-done-toggle"
            aria-expanded={showDone}
            onClick={() => setShowDone((x) => !x)}
            className="flex h-10 items-center gap-1.5 text-caption font-[650] text-muted"
          >
            Done ({finished.length})
            <ChevronDown className={`size-3.5 transition-transform ${showDone ? 'rotate-180' : ''}`} />
          </button>
        )}
        {showDone &&
          finished.map((h, i) => <HabitLine key={`done-${h._id}`} h={h} group="done" i={i} onToggle={toggle} />)}
        {resting.map((h, i) => (
          <HabitLine key={`rest-${h._id}`} h={h} group="rest" i={i} onToggle={toggle} />
        ))}
      </div>
    </section>
  )
}
