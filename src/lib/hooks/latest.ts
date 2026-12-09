import { useState } from 'react'

export function useLatest<T>(value: T | undefined): T | undefined {
  const [last, setLast] = useState(value)
  if (value !== undefined && value !== last) setLast(value)
  return value === undefined ? last : value
}

export const timeBucket = (now: number, ms: number) => Math.floor(now / ms) * ms
