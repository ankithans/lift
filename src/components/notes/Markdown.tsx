import { Check } from 'lucide-react'
import type { ReactNode } from 'react'

const INLINE = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|_[^_\s][^_]*_|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let n = 0
  for (const m of text.matchAll(INLINE)) {
    const at = m.index
    if (at > last) out.push(text.slice(last, at))
    const t = m[0]
    const k = `${key}-${n++}`
    if (t.startsWith('**') || t.startsWith('__'))
      out.push(
        <strong key={k} className="font-[650] text-ink">
          {t.slice(2, -2)}
        </strong>,
      )
    else if (t.startsWith('`'))
      out.push(
        <code key={k} className="rounded bg-raised px-1 py-0.5 text-caption">
          {t.slice(1, -1)}
        </code>,
      )
    else if (t.startsWith('[')) {
      const label = t.slice(1, t.indexOf(']'))
      const href = t.slice(t.indexOf('(') + 1, -1)
      out.push(
        <a key={k} href={href} target="_blank" rel="noreferrer" className="text-accent underline">
          {label}
        </a>,
      )
    } else out.push(<em key={k}>{t.slice(1, -1)}</em>)
    last = at + t.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

type Block =
  | { t: 'h'; level: number; text: string }
  | { t: 'p'; text: string }
  | { t: 'quote'; text: string }
  | { t: 'list'; ordered: boolean; items: { text: string; task: null | boolean }[] }

function blocks(source: string): Block[] {
  const out: Block[] = []
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  let para: string[] = []
  const flush = () => {
    if (para.length) out.push({ t: 'p', text: para.join(' ') })
    para = []
  }
  for (const raw of lines) {
    const line = raw.trimEnd()
    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    const item = /^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)$/.exec(line)
    if (!line.trim()) flush()
    else if (heading) {
      flush()
      out.push({ t: 'h', level: heading[1].length, text: heading[2] })
    } else if (line.startsWith('>')) {
      flush()
      out.push({ t: 'quote', text: line.replace(/^>\s?/, '') })
    } else if (item) {
      flush()
      const ordered = /\d/.test(item[1])
      const prev = out[out.length - 1]
      const entry = { text: item[3], task: item[2] ? /x/i.test(item[2]) : null }
      if (prev?.t === 'list' && prev.ordered === ordered) prev.items.push(entry)
      else out.push({ t: 'list', ordered, items: [entry] })
    } else para.push(line.trim())
  }
  flush()
  return out
}

const HEADING = ['', 'text-xl font-[700]', 'text-lg font-[650]', 'text-callout font-[650]']

export function Markdown({ source, className = '' }: { source: string; className?: string }) {
  return (
    <div className={`space-y-3 text-callout text-ink ${className}`}>
      {blocks(source).map((b, i) => {
        const k = `b${i}`
        if (b.t === 'h')
          return (
            <p key={k} role="heading" aria-level={b.level + 1} className={`${HEADING[b.level]} tracking-[-0.01em]`}>
              {inline(b.text, k)}
            </p>
          )
        if (b.t === 'quote')
          return (
            <blockquote key={k} className="border-l-2 border-line-strong pl-3 text-muted">
              {inline(b.text, k)}
            </blockquote>
          )
        if (b.t === 'list') {
          const List = b.ordered ? 'ol' : 'ul'
          return (
            <List key={k} className={`space-y-1 pl-5 ${b.ordered ? 'list-decimal' : 'list-disc'}`}>
              {b.items.map((it, j) =>
                it.task === null ? (
                  <li key={j}>{inline(it.text, `${k}-${j}`)}</li>
                ) : (
                  <li key={j} className="-ml-5 flex list-none items-start gap-2">
                    <span
                      className={`mt-1 grid size-4 shrink-0 place-items-center rounded border ${
                        it.task ? 'border-accent bg-accent text-black' : 'border-line-strong'
                      }`}
                    >
                      {it.task && <Check className="size-3" strokeWidth={3} />}
                    </span>
                    <span className={it.task ? 'text-muted line-through' : ''}>{inline(it.text, `${k}-${j}`)}</span>
                  </li>
                ),
              )}
            </List>
          )
        }
        return (
          <p key={k} className="leading-6">
            {inline(b.text, k)}
          </p>
        )
      })}
    </div>
  )
}
