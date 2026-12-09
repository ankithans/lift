import { partnerLead, type PartnerCategory, type PartnerLead } from '../../../shared/partners'
import { categoryLabel, type Category, type Person } from './parts'

export type SharedCategory = Extract<Category, { shared: true }>
export type Item = SharedCategory['items'][number]
export type Cell = { text: string; rank: number | null } | null
export type PairRow = { id: string; label: string; left: Cell; right: Cell; lead: PartnerLead }

type RowSpec = { key: PartnerCategory; only?: string[]; extra?: boolean }
export type Section = { id: string; title: string; rows: RowSpec[]; list?: PartnerCategory; now?: boolean }

export const SECTIONS: Section[] = [
  { id: 'schedule', title: 'Schedule', rows: [{ key: 'plan', only: ['plan.blocks'] }], list: 'plan', now: true },
  { id: 'body', title: 'Body', rows: [{ key: 'recovery' }, { key: 'sleep' }, { key: 'strain' }] },
  {
    id: 'work',
    title: 'Work done',
    rows: [{ key: 'tasks' }, { key: 'plan', only: ['plan.focus'], extra: true }],
    list: 'tasks',
  },
  { id: 'workout', title: 'Workout', rows: [{ key: 'workouts' }] },
  { id: 'habits', title: 'Habits', rows: [{ key: 'habits' }], list: 'habits' },
  { id: 'nutrition', title: 'Nutrition', rows: [{ key: 'nutrition' }] },
]

export function sharedOf(person: Person, key: PartnerCategory): SharedCategory | null {
  const found = person.categories.find((c) => c.key === key)
  return found?.shared ? found : null
}

function specRows(left: Person, right: Person, spec: RowSpec): PairRow[] {
  const l = sharedOf(left, spec.key)
  const r = sharedOf(right, spec.key)
  const lines = (l ?? r)?.lines.filter((line) => !spec.only || spec.only.includes(line.id))
  if (!lines)
    return spec.extra ? [] : [{ id: spec.key, label: categoryLabel(spec.key), left: null, right: null, lead: null }]
  return lines.map((line) => {
    const cell = (c: SharedCategory | null): Cell => {
      if (!c) return null
      const mine = c.lines.find((x) => x.id === line.id)
      return { text: mine?.text ?? '–', rank: mine?.rank ?? null }
    }
    const a = cell(l)
    const b = cell(r)
    return { id: line.id, label: line.label, left: a, right: b, lead: partnerLead(a?.rank, b?.rank) }
  })
}

export const sectionRows = (left: Person, right: Person, section: Section): PairRow[] =>
  section.rows.flatMap((spec) => specRows(left, right, spec))

export const itemsOf = (person: Person, key: PartnerCategory): Item[] | null => sharedOf(person, key)?.items ?? null

export const nowOf = (person: Person): string | null | undefined => {
  const plan = sharedOf(person, 'plan')
  return plan ? plan.now : undefined
}

export function pairOf(people: Person[], turn: number): { me: Person; them: Person | null; others: Person[] } | null {
  const me = people.find((p) => p.me)
  if (!me) return null
  const others = people.filter((p) => !p.me)
  return { me, them: others.length ? others[((turn % others.length) + others.length) % others.length] : null, others }
}
