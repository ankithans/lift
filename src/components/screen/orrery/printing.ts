import { areaColor, hhmm } from '#/components/plan/colors'
import { fmtDate, type Zoned } from '../parts'
import type { FlightPlan } from '../flightPlan'
import { wholeSeconds } from '#/lib/time'

type Pen = CanvasRenderingContext2D
export function engraving(palette: CSSStyleDeclaration) {
  const ticks = palette.getPropertyValue('--orbit-ticks').trim()
  const ice = palette.getPropertyValue('--scale').trim()
  const white = palette.getPropertyValue('--color-ink').trim()
  const mint = palette.getPropertyValue('--color-accent').trim()
  function text(p: Pen, s: string, x: number, y: number, size: number, color: string, spacing = 0) {
    p.font = '650 ' + size + 'px Inter, "Inter Variable", sans-serif'
    p.letterSpacing = spacing + 'px'
    p.textAlign = 'center'
    p.textBaseline = 'middle'
    p.fillStyle = color
    p.fillText(s, x, y)
  }
  function arc(p: Pen, r: number, w: number, color: string, part = 1) {
    p.beginPath()
    p.arc(0, 0, r, -Math.PI / 2, Math.PI * (2 * part - 0.5))
    p.strokeStyle = color
    p.lineWidth = w
    p.stroke()
  }
  function scale(p: Pen, count: number, r: number) {
    for (let i = 0; i < count; i++) {
      const outer = count === 288
      const major = i % (outer ? 36 : 5) === 0
      const hour = outer && i % 12 === 0
      const len = major ? (outer ? 24 : 7) : hour ? 16 : outer && i % 3 === 0 ? 7 : 3.6
      const w = major ? (outer ? 4 : 2) : hour ? 2.8 : 1.45
      p.fillStyle = major ? white : hour ? ice : ticks
      p.fillRect(-w / 2, -r - len, w, len)
      p.rotate((Math.PI * 2) / count)
    }
  }
  function openFace(p: Pen) {
    const glow = p.createRadialGradient(-65, -200, 0, 0, 0, 424)
    glow.addColorStop(0, palette.getPropertyValue('--orbit-face').trim())
    glow.addColorStop(0.78, palette.getPropertyValue('--orbit-dusk').trim())
    glow.addColorStop(1, palette.getPropertyValue('--orbit-deep').trim())
    p.fillStyle = glow
    p.beginPath()
    p.arc(0, 0, 424, 0, Math.PI * 2)
    p.fill()
    arc(p, 395.5, 59, palette.getPropertyValue('--orbit-track').trim())
    arc(p, 366, 1.5, palette.getPropertyValue('--orbit-rail').trim())
    arc(p, 424, 1.4, palette.getPropertyValue('--orbit-rim').trim())
    scale(p, 288, 444)
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4
      text(p, String((i * 3 + 12) % 24), 495 * Math.sin(a), -495 * Math.cos(a), 32, white)
    }
  }

  function legend(p: Pen, title: string, hue: string, date: string) {
    const chars = Array.from(title.toUpperCase())
    const size = 44
    p.font = '650 ' + size + 'px Inter,"Inter Variable",sans-serif'
    const widths = chars.map((c) => p.measureText(c).width + 3)
    const length = widths.reduce((a, b) => a + b, 0)
    const factor = Math.min(1, 490 / length)
    p.shadowColor = palette.getPropertyValue('--orbit-shadow').trim()
    p.shadowBlur = 10
    p.shadowOffsetY = 7
    if (factor > 0.69) {
      let x = -length / 2
      for (const [i, c] of chars.entries()) {
        p.save()
        p.rotate(((x + widths[i] / 2) * factor) / 266)
        text(p, c, 0, -266, size * factor, hue)
        p.restore()
        x += widths[i]
      }
    } else {
      p.font = '650 33px Inter,"Inter Variable",sans-serif'
      const rows: string[] = []
      let rest = chars.join('').trim()
      while (rest && rows.length < 2) {
        const available = rows.length === 0 ? 360 : 430
        let line = ''
        for (const char of rest) {
          if (p.measureText(line + char).width > available) break
          line += char
        }
        if (line !== rest && rows.length === 0 && line.lastIndexOf(' ') > 0) line = line.slice(0, line.lastIndexOf(' '))
        rest = rest.slice(line.length).trimStart()
        if (rest && rows.length === 1) line = Array.from(line).slice(0, -2).join('').trimEnd() + '…'
        rows.push(line)
      }
      rows.forEach((line, i) => text(p, line.trim(), 0, -228 + i * 39, 33, hue))
    }
    text(p, fmtDate(date, { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase(), 0, -129, 29, ice, 3)
  }

  function instruments(p: Pen, t: Zoned, plan: FlightPlan, metal: boolean) {
    const focus = plan.current ?? plan.next
    const color = focus ? areaColor(focus.area?.colorId) : mint
    const time = hhmm(Math.floor(t.minutes))
    const sec = ':' + String(wholeSeconds(t.minutes) % 60).padStart(2, '0')
    p.shadowColor = palette.getPropertyValue('--orbit-shadow').trim()
    p.shadowOffsetY = 5
    p.shadowBlur = 8
    const size = metal ? 133 : 145
    const step = size * 0.6
    for (const [i, c] of Array.from(time).entries()) {
      text(p, c, (i - 2) * step + (i < 2 ? 1 : i > 2 ? -1 : 0) * size * 0.16 - 33, -17, size, white)
    }
    text(p, sec, metal ? 185 : 203, 16, 46, ice, -1)
    p.shadowBlur = 0
    p.shadowOffsetY = 0
    p.save()
    p.translate(0, 182.2)
    if (!metal && plan.countdown) scale(p, 60, 106)
    if (plan.countdown) {
      p.lineCap = 'round'
      arc(p, 95, 8, palette.getPropertyValue('--orbit-reserve').trim())
      arc(p, 95, 8, color, Math.max(0, 1 - plan.progress))
      const next = !plan.current
      const size = plan.countdown.length > 5 ? (plan.countdown.length > 7 ? 32 : 37) : 50
      text(
        p,
        plan.countdown,
        0,
        next ? 18 : -13,
        size,
        (plan.remainingSec ?? 61) <= 60 ? palette.getPropertyValue('--orbit-urgent').trim() : white,
        -1,
      )
      text(p, next ? 'NEXT IN' : 'LEFT', 0, next ? -29 : 32, 21, ice, 2)
    } else if (metal) text(p, '✦', 0, 5, 78, palette.getPropertyValue('--orbit-gold').trim())
    p.restore()
  }

  return { openFace, legend, instruments }
}
