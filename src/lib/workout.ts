import type { OptimisticLocalStore } from 'convex/browser'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import { api } from '../../convex/_generated/api'

export type ActiveWorkout = NonNullable<FunctionReturnType<typeof api.workouts.active>>
export type WorkoutExercise = ActiveWorkout['exercises'][number]
export type WorkoutSet = WorkoutExercise['sets'][number]
export type Tracking = WorkoutExercise['exercise']['tracking']

export type Block = { group: string | null; items: { we: WorkoutExercise; letter: string | null }[] }

/** Consecutive exercises sharing a group form one superset block. */
export function toBlocks(exercises: WorkoutExercise[]): Block[] {
  const blocks: Block[] = []
  for (const we of exercises) {
    const last = blocks[blocks.length - 1]
    if (we.group && last && last.group === we.group) {
      last.items.push({ we, letter: null })
    } else {
      blocks.push({ group: we.group ?? null, items: [{ we, letter: null }] })
    }
  }
  for (const b of blocks) {
    if (b.items.length > 1) b.items.forEach((it, i) => (it.letter = String.fromCharCode(65 + i)))
    else b.group = null
  }
  return blocks
}

export function setLabel(set: WorkoutSet, index: number, letter: string | null) {
  if (set.kind === 'warmup') return 'W'
  if (set.kind === 'drop') return 'D'
  if (set.kind === 'failure') return 'F'
  return `${index + 1}${letter ?? ''}`
}

export type Suggestion = { weightKg: number | null; reps: number | null; durationSec: number | null }

/** Position among working (non-warm-up) sets; "previous" only stores working sets. */
export function workingIndex(we: WorkoutExercise, index: number) {
  return we.sets.slice(0, index).filter((s) => s.kind !== 'warmup').length
}

/** Last session's set matching this one, or null (warm-ups have no counterpart). */
export function previousFor(we: WorkoutExercise, index: number) {
  if (we.sets[index]?.kind === 'warmup') return null
  return we.previous[workingIndex(we, index)] ?? null
}

/**
 * What to prefill for a set: the matching set from last session, unless the
 * person already deviated from last session's weight today (then carry today's).
 */
export function suggestFor(we: WorkoutExercise, index: number): Suggestion {
  const empty = { weightKg: null, reps: null, durationSec: null }
  if (we.sets[index]?.kind === 'warmup') return empty
  const prevAt = (i: number) => we.previous[workingIndex(we, i)] ?? we.previous[we.previous.length - 1] ?? null
  const prev = prevAt(index)
  let weightKg = prev?.weightKg ?? null
  let reps = prev?.reps ?? null
  const durationSec = prev?.durationSec ?? null
  for (let j = index - 1; j >= 0; j--) {
    const s = we.sets[j]
    if (s.kind === 'warmup') continue
    if (s.weightKg === undefined && s.reps === undefined) continue
    const pj = prevAt(j)
    if (s.weightKg !== undefined && s.weightKg !== (pj?.weightKg ?? undefined)) weightKg = s.weightKg
    if (reps === null && s.reps !== undefined) reps = s.reps
    if (weightKg === null && s.weightKg !== undefined) weightKg = s.weightKg
    break
  }
  return { weightKg, reps, durationSec }
}

export function needsWeight(t: Tracking) {
  return t === 'weight_reps'
}

type SetAction = 'updateSet' | 'completeSet' | 'uncompleteSet'
type Edit = FunctionArgs<typeof api.workouts.updateSet>

export function applySetEdit(cur: ActiveWorkout, action: SetAction, args: Edit, at: number): ActiveWorkout {
  const we = cur.exercises.find((e) => e.sets.some((s) => s._id === args.setId))
  const set = we?.sets.find((s) => s._id === args.setId)
  if (!we || !set) return cur
  const patch: Partial<WorkoutSet> = {}
  for (const k of ['weightKg', 'reps', 'rir', 'durationSec'] as const) {
    if (args[k] !== undefined) patch[k] = args[k] ?? undefined
  }
  if (args.kind) patch.kind = args.kind
  const extra: Partial<ActiveWorkout> = {}
  if (action === 'completeSet') {
    patch.done = true
    patch.doneAt = at
    const rest = restAfter(cur, we)
    if (rest > 0) {
      extra.restEndsAt = at + rest * 1000
      extra.restTotalSec = rest
    }
  } else if (action === 'uncompleteSet') {
    patch.done = false
    patch.doneAt = undefined
    patch.isPr = false
    const restStart = cur.restEndsAt ? cur.restEndsAt - (cur.restTotalSec ?? 0) * 1000 : null
    if (restStart !== null && set.doneAt !== undefined && Math.abs(set.doneAt - restStart) < 3000) {
      extra.restEndsAt = undefined
    }
  }
  const sets = we.sets.map((s) => (s === set ? { ...s, ...patch } : s))
  return { ...cur, ...extra, exercises: cur.exercises.map((e) => (e === we ? { ...e, sets } : e)) }
}

export function optimisticSet(action: SetAction) {
  return (store: OptimisticLocalStore, args: Edit) => {
    const cur = store.getQuery(api.workouts.active, {})
    if (cur) store.setQuery(api.workouts.active, {}, applySetEdit(cur, action, args, Date.now()))
  }
}

/** Supersets are adjacent exercises sharing a group: no rest until the round's last one. */
export function restAfter(w: ActiveWorkout, we: WorkoutExercise) {
  const next = w.exercises[w.exercises.findIndex((x) => x._id === we._id) + 1]
  if (we.group && next && next.group === we.group) return 0
  return we.restSec
}
