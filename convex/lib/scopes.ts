import { MODULES, SENSITIVE_MODULES, writes, type Access, type Declared, type Module } from './access';

export type Scope = `${Module}:${'read' | 'write'}`;

export const ALL_SCOPES: Scope[] = MODULES.flatMap((m) => [`${m}:read`, `${m}:write`] as Scope[]);

export const DEFAULT_SCOPES: Scope[] = [
  'training:read',
  'training:write',
  'plan:read',
  'plan:write',
  'health:read',
  'account:read',
];

export function toolScope(cmd: Declared): Scope {
  const module = (cmd.access as Access).module;
  return `${module}:${writes(cmd) ? 'write' : 'read'}`;
}

export function scopeAllows(granted: readonly string[], needed: Scope): boolean {
  if (granted.includes('all') || granted.includes(needed)) return true;
  const [module, level] = needed.split(':');
  if (granted.includes(`${module}:*`)) return true;
  return level === 'read' && granted.includes(`${module}:write`);
}

export const isScope = (s: string): s is Scope => (ALL_SCOPES as string[]).includes(s);

export function grantable(requested: readonly string[]): Scope[] {
  const known = [...new Set(requested.filter(isScope))].filter(
    (s) => !(s.endsWith(':write') && SENSITIVE_MODULES.has(s.split(':')[0])),
  );
  return known.length ? sortScopes(known) : DEFAULT_SCOPES;
}

export const sortScopes = (scopes: readonly Scope[]) =>
  [...scopes].sort((a, b) => ALL_SCOPES.indexOf(a) - ALL_SCOPES.indexOf(b));

export const parseScope = (raw: string | null | undefined) => (raw ?? '').split(/\s+/).filter(Boolean);

export const SCOPE_WORDS: Record<Module, { area: string; read: string; write: string }> = {
  training: {
    area: 'Training',
    read: 'See your program, workouts, sets, personal records and body measurements',
    write: 'Log workouts and sets, change your program, record body measurements',
  },
  plan: {
    area: 'Day planner',
    read: 'See your day plans and your usual week',
    write: 'Add, move and change time blocks (mirrored to Google Calendar if you connected it)',
  },
  calendar: {
    area: 'Google Calendar',
    read: 'See whether Google Calendar is connected and when it last synced',
    write: 'Sync, connect or disconnect Google Calendar',
  },
  health: {
    area: 'Health',
    read: 'See recovery, sleep, strain and activities synced from WHOOP',
    write: 'Sync, connect or disconnect WHOOP',
  },
  nutrition: {
    area: 'Nutrition',
    read: 'See your daily meals, macros, targets, supplements, caffeine and alcohol',
    write: 'Log and edit meals, supplements, caffeine, alcohol and daily macro targets',
  },
  medical: {
    area: 'Health records',
    read: 'See your bloodwork, lab results, medical notes and injuries (every read is logged)',
    write: 'Add, update and delete bloodwork, medical notes and injuries',
  },
  music: {
    area: 'Music',
    read: 'See what Spotify is playing and browse your music library',
    write: 'Control Spotify playback, connect or disconnect music services',
  },
  screen: {
    area: 'Display screen',
    read: 'See your wall display link',
    write: 'Control, create or turn off your wall display',
  },
  account: {
    area: 'Profile',
    read: 'See your name, email and preferences',
    write: 'Change your preferences and revoke access tokens',
  },
  money: { area: 'Money', read: 'See your accounts, transactions and spending', write: 'Change money records' },
  inbox: { area: 'Inbox', read: 'See your inbox items', write: 'Capture notes, tasks and reminders to your inbox' },
  habits: {
    area: 'Habits',
    read: 'See your daily habits, which are done and your streak',
    write: 'Check off habits and add, change or delete them',
  },
  email: { area: 'Email', read: 'See your email', write: 'Change email' },
  notes: {
    area: 'Notes and journal',
    read: 'Search and read your notes and journal (every read is logged)',
    write: 'Start notes and add to the end of a note or your journal',
  },
  sources: { area: 'Connected sources', read: 'See your connected sources', write: 'Change connected sources' },
  partners: {
    area: 'Partners',
    read: 'See your partners, what each side shares, and the daily scoreboard',
    write: 'Invite a partner by email (never accept, share or remove)',
  },
};

export function describeScopes(scopes: readonly string[]) {
  const rows: { module: Module; area: string; read: string; write: string | null; scopes: Scope[] }[] = [];
  for (const module of MODULES) {
    const read = scopes.includes(`${module}:read`);
    const write = scopes.includes(`${module}:write`);
    if (!read && !write) continue;
    const words = SCOPE_WORDS[module];
    rows.push({
      module,
      area: words.area,
      read: words.read,
      write: write ? words.write : null,
      scopes: [...(read || write ? [`${module}:read` as Scope] : []), ...(write ? [`${module}:write` as Scope] : [])],
    });
  }
  return rows;
}
