# Notes

A page, not a form: a big title, then the body. It formats Markdown as you write and saves itself.
The nightly journal is the same page with three extra fields, and stays its own segment of the list.

## What is stored

A note's `body` is **Markdown**, as it always was. Nothing else is stored about its formatting, so:

- every note written before this change opens as it is, with no conversion;
- the MCP tools (`create_note`, `append_to_note`, `append_to_journal`, `get_note`, `list_notes`,
  `search_notes`, `get_notes_for_day`) keep their names, arguments and results, Markdown in and out;
- the web and the app can use different editors and still read each other's notes.

The dialect is CommonMark with task lists (`- [ ]`, `- [x]`), strikethrough (`~~`) and images by
`https` address (`![alt](https://…)`). There is no upload yet.

Saved beside the body, worked out on every save (`derive` in `convex/core/notes.ts`):

| Field | What | Sealed |
|---|---|---|
| `snippet` | the first 200 characters as plain text, for the list | yes |
| `image` | the first `https` image address, for the list's thumbnail | yes |
| `tasksDone`, `tasksTotal` | the checklist count ("3/5") | no (two numbers) |
| `pinned` | pinned to the top | no |
| `deletedAt` | when it went to Recently deleted | no |

`title`, `body`, `win`, `change`, `snippet` and `image` are sealed at rest (`SEALED_FIELDS` in
`convex/lib/vault.ts`); search still runs on the keyed word index, never on plaintext.

## Editors

- **Web: TipTap 3** (ProseMirror) with `@tiptap/markdown`. It reads and writes Markdown directly,
  input rules give the as-you-type formatting, and the slash menu, selection bubble and phone toolbar are
  ours (`src/components/notes/`). A note round-trips through the editor unchanged unless edited.
- **The app: Exact's own Markdown editor** (`textarea markup="markdown"`). The app is not React Native,
  so 10tap (a TipTap WebView bridge for React Native) cannot run in it. Exact's editor is native, its
  value is Markdown, and `format(id, command)` drives the keyboard toolbar and the blocks sheet.
  **On Android, Exact's editor edits the Markdown source** (it does not yet format live there and refuses
  `format`): the note reads formatted, a tap opens the source, and the toolbar edits the source
  through `mobile/data/notes-format.ts`. iOS and the web host format live. "Edit the Markdown source"
  in the note's menu switches either way.

## Saving

`src/lib/autosave.ts` (web) and the `autosave` task in `mobile/screens/note.contract` (app): 600 ms after
the last keystroke, and at once on blur, when the page hides and on leaving. A save that fails is
retried; the status line says "Saving…", "Saved · Edited just now" or "Not saved yet · retrying".
What is on screen always wins while it has unsaved changes: the server's copy is taken up only when
the page is clean and the server's `updatedAt` is newer. A new note is created by its first
character; a note left empty is removed.

## Deleting

Delete moves a note to Recently deleted (`deletedAt`); it leaves the lists, search and every MCP tool,
and can be restored for 30 days. A cron (`convex/crons.ts`, every 6 hours) removes it for good after
that, with its search words. "Delete forever" does it at once.

## Migration

The new fields are optional, so the schema deploys over existing data with nothing to run first, and
a note without a `snippet` shows one worked out from its body when read. To fill the stored previews
for old notes (idempotent, in pages, safe to run twice):

```sh
npx convex run notesStore:backfillPreviews '{}' --prod
```
