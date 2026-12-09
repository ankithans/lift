import { Editor } from '@tiptap/core'
import { BLOCKS, createSlashStore, noteExtensions, normalBody, type Block } from './editorKit'

const need = (id: string) => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`embed: #${id} is missing`)
  return el
}
const up = (text: string) => window.parent.postMessage(text, '*')

const GLYPH: Record<string, string> = {
  text: '¶',
  h1: 'H1',
  h2: 'H2',
  h3: 'H3',
  bullet: '•',
  numbered: '1.',
  checklist: '☑',
  quote: '❝',
  divider: '—',
  code: '{ }',
}

const store = createSlashStore()
const bar = need('bar')
const sheet = need('sheet')
const list = need('blocks')
let sent = ''
let frame = 0
let picking: ((b: Block) => void) | null = null

const editor = new Editor({
  element: need('doc'),
  extensions: noteExtensions(store, 'Write, or type / for blocks'),
  content: '',
  contentType: 'markdown',
  editorProps: { attributes: { class: 'note-doc', 'aria-label': 'Note', spellcheck: 'true' } },
  onUpdate: () => {
    if (!frame) frame = requestAnimationFrame(flush)
  },
  onTransaction: () => paint(),
  onFocus: () => paint(),
  onBlur: () => {
    flush()
    paint()
  },
})

function flush() {
  if (frame) cancelAnimationFrame(frame)
  frame = 0
  const md = normalBody(editor.getMarkdown())
  if (md === sent) return
  sent = md
  up(`md:${md}`)
}

const ACTIVE: Record<string, () => boolean> = {
  bold: () => editor.isActive('bold'),
  italic: () => editor.isActive('italic'),
  task: () => editor.isActive('taskList'),
  bullet: () => editor.isActive('bulletList'),
  quote: () => editor.isActive('blockquote'),
}

function paint() {
  document.body.classList.toggle('writing', editor.isFocused && editor.isEditable)
  for (const b of bar.querySelectorAll('button')) {
    const on = ACTIVE[b.dataset.cmd ?? '']?.() ?? false
    b.classList.toggle('on', on)
    b.setAttribute('aria-pressed', String(on))
  }
}

function showBlocks(items: Block[], pick: (b: Block) => void) {
  picking = pick
  list.replaceChildren(
    ...items.map((b) => {
      const row = document.createElement('button')
      row.type = 'button'
      row.dataset.block = b.id
      const glyph = document.createElement('span')
      glyph.className = 'glyph'
      glyph.textContent = GLYPH[b.id] ?? '·'
      const label = document.createElement('span')
      label.className = 'label'
      label.textContent = b.label
      const hint = document.createElement('span')
      hint.className = 'hint'
      hint.textContent = b.hint
      for (const part of [glyph, label, hint]) row.appendChild(part)
      return row
    }),
  )
  sheet.hidden = false
}

function hideBlocks() {
  picking = null
  sheet.hidden = true
}

store.subscribe(() => {
  const s = store.get()
  if (s) showBlocks(s.items, s.pick)
  else hideBlocks()
})

const RUN: Record<string, () => void> = {
  blocks: () => (sheet.hidden ? showBlocks(BLOCKS, (b) => b.run(editor)) : store.set(null)),
  bold: () => editor.chain().focus().toggleBold().run(),
  italic: () => editor.chain().focus().toggleItalic().run(),
  task: () => editor.chain().focus().toggleTaskList().run(),
  bullet: () => editor.chain().focus().toggleBulletList().run(),
  quote: () => editor.chain().focus().toggleBlockquote().run(),
  undo: () => editor.chain().focus().undo().run(),
  done: () => editor.commands.blur(),
}

const keepFocus = (e: Event) => e.preventDefault()
let moved = false
for (const el of [bar, sheet]) {
  el.addEventListener('mousedown', keepFocus)
  el.addEventListener('touchstart', () => (moved = false), { passive: true })
  el.addEventListener('touchmove', () => (moved = true), { passive: true })
  el.addEventListener('touchend', (e) => {
    if (moved) return
    keepFocus(e)
    if (e.target instanceof Element) e.target.closest('button')?.click()
  })
}
bar.addEventListener('click', (e) => {
  if (!(e.target instanceof Element)) return
  const cmd = e.target.closest('button')?.dataset.cmd
  if (cmd) RUN[cmd]?.()
})
sheet.addEventListener('click', (e) => {
  if (!(e.target instanceof Element)) return
  const id = e.target.closest('button')?.dataset.block
  const block = BLOCKS.find((b) => b.id === id)
  const pick = picking
  store.set(null)
  hideBlocks()
  if (block && pick) pick(block)
})
need('doc').addEventListener('click', (e) => {
  if (e.target instanceof Element && e.target.closest('a')) e.preventDefault()
})

const view = window.visualViewport
const place = () => {
  const inset = view ? Math.max(0, window.innerHeight - view.height - view.offsetTop) : 0
  document.documentElement.style.setProperty('--keyboard', `${inset}px`)
}
view?.addEventListener('resize', place)
view?.addEventListener('scroll', place)
place()

window.addEventListener('message', (e) => {
  if (typeof e.data !== 'string' || !e.data.startsWith('set:')) return
  const md = e.data.slice(6)
  editor.setEditable(e.data[4] !== '1', false)
  if (frame) flush()
  else if (normalBody(md) !== sent) {
    editor.commands.setContent(md, { contentType: 'markdown', emitUpdate: false })
    sent = normalBody(editor.getMarkdown())
  }
  paint()
})
document.addEventListener('visibilitychange', flush)
window.addEventListener('pagehide', flush)

paint()
up('ready')
