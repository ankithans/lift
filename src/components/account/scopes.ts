export type Level = 'none' | 'read' | 'write'

export const AREAS = [
  { module: 'training', label: 'Training', detail: 'Program, workouts, sets, records, body weight' },
  { module: 'plan', label: 'Plan', detail: 'Today, the usual week, time blocks' },
  { module: 'inbox', label: 'Inbox', detail: 'Read inbox items and capture new notes, tasks or reminders' },
  { module: 'habits', label: 'Habits', detail: 'Daily habits, check-offs and streaks' },
  { module: 'calendar', label: 'Google Calendar', detail: 'Sync status, sync now, connect' },
  { module: 'health', label: 'WHOOP', detail: 'Recovery, sleep, strain' },
  { module: 'nutrition', label: 'Nutrition', detail: 'Meals, macros, targets, supplements, caffeine, alcohol' },
  {
    module: 'medical',
    label: 'Health records',
    detail: 'Bloodwork, injuries and medical notes (sensitive, read-logged)',
  },
  { module: 'music', label: 'Music', detail: 'Spotify and YouTube, playback' },
  { module: 'screen', label: 'Display screen', detail: 'The wall screen and its remote' },
  { module: 'account', label: 'Account', detail: 'Profile, preferences, API tokens' },
] as const
export type Area = (typeof AREAS)[number]['module']

export const PRESETS = [
  { id: 'all', label: 'Full access', detail: 'Everything you can do in Lift.' },
  { id: 'read', label: 'Read only', detail: 'Sees everything, changes nothing.' },
  { id: 'training', label: 'Training only', detail: 'Reads and logs training; nothing else.' },
  { id: 'custom', label: 'Choose per area', detail: 'Pick what it may see and change.' },
] as const
export type Preset = (typeof PRESETS)[number]['id']

export function scopesFor(preset: Preset, custom: Record<Area, Level>): string[] {
  if (preset === 'all') return ['all']
  if (preset === 'read') return AREAS.map((a) => `${a.module}:read`)
  if (preset === 'training') return ['training:*']
  return AREAS.filter((a) => custom[a.module] !== 'none').map((a) => `${a.module}:${custom[a.module]}`)
}

export function describeScopes(scopes: string[]): string {
  if (scopes.includes('all')) return 'Full access'
  const parts = scopes.map((s) => {
    const [module, level] = s.split(':')
    const label = AREAS.find((a) => a.module === module)?.label ?? module
    return `${label} ${level === 'read' ? 'read' : 'read & write'}`
  })
  return parts.join(' · ') || 'No access'
}
