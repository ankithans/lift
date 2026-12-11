/** 8 local-midnight boundaries for the week containing `at` (offset by `weeks`). */
export function weekBoundaries(at: number, weekStartsOn: number, weeks = 0) {
  const d = new Date(at)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() - weekStartsOn + 7) % 7) + weeks * 7)
  return Array.from({ length: 8 }, (_, i) => {
    const x = new Date(d)
    x.setDate(d.getDate() + i)
    return x.getTime()
  })
}

export function startOfDay(at: number) {
  const d = new Date(at)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Local calendar date of `at` as YYYY-MM-DD. */
export function dateKey(at: number) {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Noon (local) on a YYYY-MM-DD date, safe to format as that day. */
export function fromDateKey(date: string) {
  return new Date(`${date}T12:00:00`).getTime()
}

/**
 * Whole seconds in `min` fractional minutes. `min * 60` alone lands just under the whole second
 * for some times (8:32:03 is 512.05 min, and 512.05 * 60 is 30722.999…), so a floor would show
 * the second before; rounding off that error first keeps the floor for real fractions.
 */
export function wholeSeconds(min: number) {
  return Math.floor(Math.round(min * 60 * 1e6) / 1e6)
}
