import type { Editor } from '@tiptap/core'
import { useEditorState } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import {
  Bold,
  Check,
  Code,
  Italic,
  KeyboardOff,
  Link2,
  List,
  ListChecks,
  Strikethrough,
  TextQuote,
  Type,
  Undo2,
  type LucideIcon,
} from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { useKeyboardInset } from '#/lib/hooks/keyboard'
import { BLOCKS, type SlashStore } from './editorKit'

const useMarks = (editor: Editor) =>
  useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      link: e.isActive('link'),
      bullet: e.isActive('bulletList'),
      task: e.isActive('taskList'),
      quote: e.isActive('blockquote'),
      href: String(e.getAttributes('link').href ?? ''),
      canUndo: e.can().undo(),
    }),
  })

function Tool({
  icon: Icon,
  label,
  on = false,
  disabled = false,
  run,
  size = 'size-9',
}: {
  icon: LucideIcon
  label: string
  on?: boolean
  disabled?: boolean
  run: () => void
  size?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      disabled={disabled}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
      className={`press grid ${size} shrink-0 place-items-center rounded-lg disabled:opacity-35 ${
        on ? 'bg-accent-dim text-accent' : 'text-ink hover:bg-pressed'
      }`}
    >
      <Icon className="size-[18px]" strokeWidth={2} />
    </button>
  )
}

export function SelectionBubble({ editor }: { editor: Editor }) {
  const m = useMarks(editor)
  const [link, setLink] = useState<string | null>(null)
  const apply = () => {
    const href = (link ?? '').trim()
    const chain = editor.chain().focus().extendMarkRange('link')
    if (href) chain.setLink({ href: /^[a-z]+:/i.test(href) ? href : `https://${href}` }).run()
    else chain.unsetLink().run()
    setLink(null)
  }
  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: 'top', offset: 8 }}
      shouldShow={({ editor: e, state }) =>
        e.isEditable && !state.selection.empty && !e.isActive('codeBlock') && !e.isActive('image')
      }
    >
      <div
        data-testid="note-bubble"
        className="flex items-center gap-0.5 rounded-xl border border-line-strong bg-raised p-1 shadow-2xl"
      >
        {link === null ? (
          <>
            <Tool icon={Bold} label="Bold" on={m.bold} run={() => editor.chain().focus().toggleBold().run()} />
            <Tool icon={Italic} label="Italic" on={m.italic} run={() => editor.chain().focus().toggleItalic().run()} />
            <Tool
              icon={Strikethrough}
              label="Strikethrough"
              on={m.strike}
              run={() => editor.chain().focus().toggleStrike().run()}
            />
            <Tool icon={Code} label="Code" on={m.code} run={() => editor.chain().focus().toggleCode().run()} />
            <Tool icon={Link2} label="Link" on={m.link} run={() => setLink(m.href)} />
            <span className="mx-1 h-5 w-px bg-line-strong" />
            {BLOCKS.filter((b) => ['h1', 'h2', 'bullet', 'checklist', 'quote'].includes(b.id)).map((b) => (
              <Tool key={b.id} icon={b.icon} label={b.label} on={b.active(editor)} run={() => b.run(editor)} />
            ))}
          </>
        ) : (
          <form
            className="flex items-center gap-1 pl-2"
            onSubmit={(e) => {
              e.preventDefault()
              apply()
            }}
          >
            <input
              autoFocus
              aria-label="Link address"
              placeholder="Paste a link, or clear to remove"
              className="h-9 w-64 bg-transparent text-sm text-ink outline-none placeholder:text-subtle"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setLink(null)}
            />
            <Tool icon={Check} label="Apply link" run={apply} />
          </form>
        )}
      </div>
    </BubbleMenu>
  )
}

export function SlashMenu({ store }: { store: SlashStore }) {
  const s = useSyncExternalStore(store.subscribe, store.get, () => null)
  if (!s) return null
  const sheet = s.rect === null
  const below = s.rect ? s.rect.bottom + 340 < window.innerHeight : true
  const style = s.rect
    ? {
        left: Math.max(12, Math.min(s.rect.left, window.innerWidth - 292)),
        ...(below ? { top: s.rect.bottom + 8 } : { bottom: window.innerHeight - s.rect.top + 8 }),
      }
    : undefined
  return (
    <>
      {sheet && (
        <button
          type="button"
          aria-label="Close"
          tabIndex={-1}
          className="fixed inset-0 z-40 bg-black/50"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => store.set(null)}
        />
      )}
      <div
        role="listbox"
        aria-label="Turn into"
        data-testid="slash-menu"
        style={style}
        className={`fixed z-50 flex flex-col overflow-y-auto border border-line-strong bg-raised p-1.5 shadow-2xl animate-fade ${
          sheet
            ? 'inset-x-0 bottom-0 max-h-[60dvh] rounded-t-3xl pb-[calc(var(--safe-bottom)+12px)]'
            : 'max-h-80 w-70 rounded-2xl'
        }`}
      >
        <span className="px-2.5 pb-1 pt-1.5 text-xs font-[600] text-subtle">Blocks</span>
        {s.items.map((b, i) => (
          <button
            key={b.id}
            type="button"
            role="option"
            aria-selected={i === s.index}
            data-testid={`slash-${b.id}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => s.pick(b)}
            className={`flex h-11 shrink-0 items-center gap-3 rounded-xl px-2.5 text-left ${
              i === s.index && !sheet ? 'bg-pressed' : 'hover:bg-pressed'
            }`}
          >
            <span className="grid size-8 place-items-center rounded-lg border border-line bg-surface text-ink">
              <b.icon className="size-4" strokeWidth={1.9} />
            </span>
            <span className="flex-1 text-sm font-[560] text-ink">{b.label}</span>
            <span className="num text-xs text-subtle">{b.hint}</span>
          </button>
        ))}
      </div>
    </>
  )
}

export function KeyboardBar({ editor, store, show }: { editor: Editor; store: SlashStore; show: boolean }) {
  const m = useMarks(editor)
  const inset = useKeyboardInset()
  if (!show) return null
  const blocks = () =>
    store.set({
      items: BLOCKS,
      index: 0,
      rect: null,
      pick: (b) => {
        store.set(null)
        b.run(editor)
      },
    })
  return (
    <div
      role="toolbar"
      aria-label="Formatting"
      data-testid="note-toolbar"
      style={{ bottom: inset }}
      className="fixed inset-x-0 z-30 flex h-12 items-center gap-1 overflow-x-auto border-t border-line bg-surface px-2 pb-[env(safe-area-inset-bottom)] no-scrollbar lg:hidden"
    >
      <Tool icon={Type} label="Block type" run={blocks} size="size-10" />
      <Tool icon={Bold} label="Bold" on={m.bold} run={() => editor.chain().focus().toggleBold().run()} size="size-10" />
      <Tool
        icon={Italic}
        label="Italic"
        on={m.italic}
        run={() => editor.chain().focus().toggleItalic().run()}
        size="size-10"
      />
      <Tool
        icon={ListChecks}
        label="Checklist"
        on={m.task}
        run={() => editor.chain().focus().toggleTaskList().run()}
        size="size-10"
      />
      <Tool
        icon={List}
        label="Bulleted list"
        on={m.bullet}
        run={() => editor.chain().focus().toggleBulletList().run()}
        size="size-10"
      />
      <Tool
        icon={TextQuote}
        label="Quote"
        on={m.quote}
        run={() => editor.chain().focus().toggleBlockquote().run()}
        size="size-10"
      />
      <Tool
        icon={Undo2}
        label="Undo"
        disabled={!m.canUndo}
        run={() => editor.chain().focus().undo().run()}
        size="size-10"
      />
      <span className="flex-1" />
      <Tool icon={KeyboardOff} label="Done" run={() => editor.commands.blur()} size="size-10" />
    </div>
  )
}
