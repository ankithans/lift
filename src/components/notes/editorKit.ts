import { Extension, nodePasteRule, type Editor, type Range } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extensions'
import { Markdown } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'
import Suggestion, { type SuggestionProps } from '@tiptap/suggestion'
import {
  Code,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Pilcrow,
  TextQuote,
  type LucideIcon,
} from 'lucide-react'

export type Block = {
  id: string
  label: string
  hint: string
  words: string
  icon: LucideIcon
  active: (e: Editor) => boolean
  run: (e: Editor, range?: Range) => void
}

const at = (e: Editor, range?: Range) => (range ? e.chain().focus().deleteRange(range) : e.chain().focus())

const heading = (level: 1 | 2 | 3, icon: LucideIcon): Block => ({
  id: `h${level}`,
  label: `Heading ${level}`,
  hint: `${'#'.repeat(level)} space`,
  words: `heading h${level} title`,
  icon,
  active: (e) => e.isActive('heading', { level }),
  run: (e, r) => at(e, r).setNode('heading', { level }).run(),
})

export const BLOCKS: Block[] = [
  {
    id: 'text',
    label: 'Text',
    hint: 'Plain writing',
    words: 'text paragraph plain',
    icon: Pilcrow,
    active: (e) => e.isActive('paragraph') && !e.isActive('bulletList') && !e.isActive('orderedList'),
    run: (e, r) => at(e, r).clearNodes().run(),
  },
  heading(1, Heading1),
  heading(2, Heading2),
  heading(3, Heading3),
  {
    id: 'bullet',
    label: 'Bulleted list',
    hint: '- space',
    words: 'bullet list unordered',
    icon: List,
    active: (e) => e.isActive('bulletList'),
    run: (e, r) => at(e, r).toggleBulletList().run(),
  },
  {
    id: 'numbered',
    label: 'Numbered list',
    hint: '1. space',
    words: 'numbered ordered list',
    icon: ListOrdered,
    active: (e) => e.isActive('orderedList'),
    run: (e, r) => at(e, r).toggleOrderedList().run(),
  },
  {
    id: 'checklist',
    label: 'Checklist',
    hint: '[] space',
    words: 'checklist todo task checkbox',
    icon: ListChecks,
    active: (e) => e.isActive('taskList'),
    run: (e, r) => at(e, r).toggleTaskList().run(),
  },
  {
    id: 'quote',
    label: 'Quote',
    hint: '> space',
    words: 'quote blockquote',
    icon: TextQuote,
    active: (e) => e.isActive('blockquote'),
    run: (e, r) => at(e, r).toggleBlockquote().run(),
  },
  {
    id: 'divider',
    label: 'Divider',
    hint: '---',
    words: 'divider rule line hr',
    icon: Minus,
    active: () => false,
    run: (e, r) => at(e, r).setHorizontalRule().run(),
  },
  {
    id: 'code',
    label: 'Code block',
    hint: '``` space',
    words: 'code block snippet',
    icon: Code,
    active: (e) => e.isActive('codeBlock'),
    run: (e, r) => at(e, r).toggleCodeBlock().run(),
  },
]

export type Rect = { left: number; top: number; bottom: number }
export type SlashState = { items: Block[]; index: number; rect: Rect | null; pick: (b: Block) => void }

export function createSlashStore() {
  let state: SlashState | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set: (next: SlashState | null) => {
      state = next
      listeners.forEach((l) => l())
    },
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
  }
}
export type SlashStore = ReturnType<typeof createSlashStore>

const matching = (query: string) => {
  const q = query.trim().toLowerCase()
  return q ? BLOCKS.filter((b) => `${b.label} ${b.words}`.toLowerCase().includes(q)) : BLOCKS
}

function slash(store: SlashStore) {
  return Extension.create({
    name: 'slashMenu',
    addProseMirrorPlugins() {
      return [
        Suggestion<Block, Block>({
          editor: this.editor,
          char: '/',
          allowSpaces: false,
          items: ({ query }) => matching(query),
          command: ({ editor, range, props }) => props.run(editor, range),
          allow: ({ editor }) => !editor.isActive('codeBlock'),
          render: () => {
            let last: SuggestionProps<Block, Block> | null = null
            let index = 0
            const show = () => {
              if (!last || last.items.length === 0) return store.set(null)
              const box = last.clientRect?.() ?? null
              store.set({
                items: last.items,
                index,
                rect: box ? { left: box.left, top: box.top, bottom: box.bottom } : null,
                pick: (b) => last?.command(b),
              })
            }
            const open = (p: SuggestionProps<Block, Block>) => {
              last = p
              index = 0
              show()
            }
            return {
              onStart: open,
              onUpdate: open,
              onExit: () => store.set(null),
              onKeyDown: ({ event }) => {
                const n = last?.items.length ?? 0
                if (!last || n === 0 || store.get() === null) return false
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  index = (index + (event.key === 'ArrowDown' ? 1 : n - 1)) % n
                  show()
                  return true
                }
                if (event.key === 'Enter' || event.key === 'Tab') {
                  last.command(last.items[index])
                  return true
                }
                if (event.key === 'Escape') {
                  store.set(null)
                  return true
                }
                return false
              },
            }
          },
        }),
      ]
    },
  })
}

const PICTURE = /(?:^|\s)(https:\/\/[^\s<>"']+\.(?:png|jpe?g|gif|webp|avif)(?:\?[^\s<>"']*)?)/gi

const Picture = Image.extend({
  addPasteRules() {
    return [nodePasteRule({ find: PICTURE, type: this.type, getAttributes: (m) => ({ src: m[1] }) })]
  },
})

export const noteExtensions = (store: SlashStore, placeholder: string) => [
  StarterKit.configure({
    underline: false,
    heading: { levels: [1, 2, 3] },
    link: { openOnClick: false, autolink: true, defaultProtocol: 'https', protocols: ['https', 'http', 'mailto'] },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Picture.configure({ allowBase64: false }),
  Placeholder.configure({ placeholder }),
  Markdown,
  slash(store),
]

export const normalBody = (s: string) =>
  s
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
