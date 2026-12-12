import type { Module } from '../../../convex/lib/access'

export type Level = 'none' | 'read' | 'write'

export const AREAS = [
  {
    module: 'training',
    label: 'Training',
    detail:
      'Programs, workouts, records, body measurements, progress photos and recent Activity across Lift. Activity records requests for photo links.',
    write: 'Edit programs, log or delete workouts and measurements, and upload, edit or delete progress photos.',
  },
  {
    module: 'money',
    label: 'Money',
    detail: 'Accounts, transactions, spending, budgets, imported statement details and bank alert history. Read only.',
    write: null,
  },
  {
    module: 'notes',
    label: 'Notes and journal',
    detail: 'Search and read notes and journal entries.',
    write: 'Create notes and append to notes or your journal.',
  },
  {
    module: 'partners',
    label: 'Partners',
    detail:
      'Partners, invitations, sharing settings and scoreboard details, including shared tasks and health data. Activity records these reads.',
    write: 'Invite partners by email. Only you can choose what to share.',
  },
  {
    module: 'plan',
    label: 'Plan',
    detail: 'Day plans, usual week, to-dos, check-ins and Google Calendar events.',
    write: 'Change plans, check-ins and time blocks, including synced blocks in Google Calendar.',
  },
  {
    module: 'inbox',
    label: 'Inbox',
    detail: 'Inbox items and summaries.',
    write: 'Add notes, tasks and reminders to the inbox.',
  },
  {
    module: 'habits',
    label: 'Habits',
    detail: 'Habits, check-offs and streaks.',
    write: 'Create, edit, check off or delete habits.',
  },
  {
    module: 'calendar',
    label: 'Google Calendar',
    detail: 'Connected Google account, email and sync status.',
    write: 'Connect, sync or disconnect Google Calendar.',
  },
  {
    module: 'health',
    label: 'WHOOP',
    detail: 'Recovery, sleep, strain and workout data.',
    write: 'Connect, sync or disconnect WHOOP.',
  },
  {
    module: 'nutrition',
    label: 'Nutrition',
    detail: 'Meals, macros, targets, supplements, caffeine and alcohol.',
    write: 'Set targets and add, edit or delete entries.',
  },
  {
    module: 'medical',
    label: 'Health records',
    detail: 'Bloodwork, lab results, injuries and medical notes.',
    write: 'Add, edit or delete health records.',
  },
  {
    module: 'music',
    label: 'Music',
    detail: 'Connections, music library, Spotify playback, queue and devices.',
    write: 'Connect or disconnect services and control Spotify playback.',
  },
  {
    module: 'screen',
    label: 'Display screen',
    detail: 'Screen settings and a link that shows your plan and health data without sign-in.',
    write: 'Control the screen and create or revoke its link.',
  },
  {
    module: 'account',
    label: 'Account',
    detail: 'Profile, email, preferences, active workout, connected apps and token details excluding secrets.',
    write: 'Edit your profile and preferences and revoke tokens.',
  },
] as const satisfies readonly { module: Module; label: string; detail: string; write: string | null }[]

export type Area = (typeof AREAS)[number]['module']
export type CustomAccess = Partial<Record<Area, Level>>

export const PRESETS = [
  { id: 'custom', label: 'Choose per area', detail: 'Allow only what this agent needs. Change includes read access.' },
  {
    id: 'read',
    label: 'Read only',
    detail:
      'Read all areas available to agents, including progress photos, Money, health records, notes and your journal.',
  },
  {
    id: 'training',
    label: 'Training',
    detail:
      'Read recent Activity across Lift and manage training, including viewing, uploading and deleting progress photos.',
  },
  {
    id: 'all',
    label: 'Full access',
    detail:
      'Use all current and future agent tools, including deleting progress photos and health records and revoking tokens. Money is currently read only.',
  },
] as const
export type Preset = (typeof PRESETS)[number]['id']
export const DEFAULT_PRESET = 'custom'

export function scopesFor(preset: Preset, custom: CustomAccess): string[] {
  if (preset === 'all') return ['all']
  if (preset === 'read') return AREAS.map((a) => `${a.module}:read`)
  if (preset === 'training') return ['training:*']
  return AREAS.flatMap(({ module, write }) => {
    const level = custom[module]
    return level === 'read' || (level === 'write' && write) ? [`${module}:${level}`] : []
  })
}

export function describeScopes(scopes: readonly string[]): string {
  if (scopes.includes('all'))
    return 'Full access to all agent tools, including deleting progress photos. Money is currently read only.'
  const parts = scopes.map((scope) => {
    const [module, level] = scope.split(':')
    const area = AREAS.find((a) => a.module === module)
    if (!area || (level !== 'read' && level !== 'write' && level !== '*')) return scope
    if (!area.write && level !== 'read') return `${scope} (currently read only)`
    const label = module === 'training' ? 'Training (including progress photos and recent Activity)' : area.label
    return `${label} ${level === 'read' ? 'read only' : 'read & change'}`
  })
  return parts.join(' · ') || 'No access'
}
