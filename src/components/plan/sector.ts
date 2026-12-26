export const bearing = (minutes: number) => minutes / 4 - 180

export const edgeGap = (start: number, end: number) => Math.min(2, (end - start) * 0.14)

export function sector(start: number, end: number, inner: number, outer: number, until = end) {
  const point = (m: number, radius: number) => {
    const a = (bearing(m) * Math.PI) / 180
    return [500 + radius * Math.sin(a), 500 - radius * Math.cos(a)].map((x) => x.toFixed(2)).join(' ')
  }
  const gap = edgeGap(start, end)
  const a = start + gap
  const b = Math.min(end - gap, until)
  if (b <= a) return ''
  const large = b - a > 720 ? 1 : 0
  return `M${point(a, outer)} A${outer} ${outer} 0 ${large} 1 ${point(b, outer)} L${point(b, inner)} A${inner} ${inner} 0 ${large} 0 ${point(a, inner)}Z`
}
