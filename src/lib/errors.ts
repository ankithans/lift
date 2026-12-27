import { ConvexError } from 'convex/values'

export const errorText = (e: unknown, fallback = 'Something went wrong. Try again.') =>
  e instanceof ConvexError && typeof e.data === 'string' ? e.data : fallback
