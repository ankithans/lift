import type { FunctionReturnType } from 'convex/server'
import type { api } from '../../../convex/_generated/api'

export const GOODBYE_KEY = 'lift:account-deleted'

export const accountClosing = { now: false }

export const PROVIDER_NAMES = {
  whoop: 'WHOOP',
  google_calendar: 'Google Calendar',
  youtube: 'YouTube Music',
  spotify: 'Spotify',
  apple: 'Sign in with Apple',
} as const

export type Goodbye = FunctionReturnType<typeof api.account.deleteAccount>
export type Revocation = Goodbye['revoked'][number]

export function readGoodbye(): Goodbye | null {
  try {
    const raw = sessionStorage.getItem(GOODBYE_KEY)
    return raw ? (JSON.parse(raw) as Goodbye) : null
  } catch {
    return null
  }
}
