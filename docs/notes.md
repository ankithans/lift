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
- **The app: the same TipTap editor, in a web view.** The app is Exact, not React Native, so 10tap (a
  TipTap bridge for React Native web views) cannot run in it. Exact's own Markdown field
  (`textarea markup="markdown"`) hides the syntax only on its web host; on iOS it dims the markers and on
  Android it edits the plain source, so it cannot give "type `# ` and get a heading" on a phone. Exact does
  host web views (`iframe`) with a message bridge on iOS, Android and the web, so the note's body is one:
  `mobile/tools/editor.mjs` bundles `src/components/notes/embed.ts` (the web's extensions from
  `editorKit.ts`, the web's `.note-doc` rules from `src/styles.css`) into one local file,
  `mobile/assets/note-editor/index.html`: no network, no CDN. `tools/patches.mjs` builds it before every
  app build. The page holds the document, the toolbar above the keyboard and the blocks sheet (`/` or Aa);
  checkboxes are tapped. It talks to the screen in two messages: the screen sends `set:<0|1>:<markdown>`
  (1 is read-only), the page sends `ready` and `md:<markdown>` after every change. The title, the day and
  area, the journal's fields and saving stay native. "Edit the Markdown source" in the note's menu
  switches to a plain field with a native toolbar (`mobile/data/notes-format.ts`).
  Proof: `spec/mobile/note-editor.test.ts` (the page, in Chromium, in the gate) and
  `node mobile/tools/note-drive.mjs` (the built app end to end against the stand-in backend).
  Not yet run on a phone: how the toolbar sits above the on-screen keyboard on iOS and Android.

## Saving

`src/lib/autosave.ts` (web) and the `autosave` task in `mobile/screens/note.contract` (app): 600 ms after
the last keystroke, and at once on blur, when the page hides and on leaving. A save that fails is
retried; the status line says "Saving…", "Saved · Edited just now" or "Not saved yet · retrying".
What is on screen always wins while it has unsaved changes: the server's copy is taken up only when
the page is clean and the server's `updatedAt` is newer. Clean means no edit made here since the last
acknowledged save: a server update is never counted as an edit. A copy that arrives over unsaved text
is held, and taken up if the text goes back to clean (an undo) or if it is still the newer one when
the save lands; the app also sends it to its live editor. A new note is created by its first
character; a note left empty is removed.

## The list beside the page

A save must not reread the whole list, so the web and the app ask for the main list in two halves, split at a
time (`notes:listPart`, `convex/notes/list.ts`): `recent` is what changed after the split, `older` the rest. The
journal is in order of its days, so its split is a day, a week before that time. `shared/notes.ts` puts the halves
together into exactly the list `notes:list` gives. That list stops at its 200th row, and looks at no more than the
newest 600 entries, 50 pinned ones and 220 journal days. So each half also says how many entries it looked at and
where each row stood among them; the merge then stops where the whole list would, wherever the split is. It also
moves the split:

- it starts at the device's clock when the list first opens, and the web keeps it for the next visit;
- once more than 20 entries of any kind changed after it, shown or not, it moves to the newest change, a time the server wrote;
- a clock that runs ahead puts a save in `older`; the split then moves to that save's own time.

While it moves, the old halves stay on screen until both new ones are in. A save that rereads and resends only
`recent` is cheap. These still cost about what the whole list does:

- the first save of a note that is in `older`. That half looks for 200 rows of its own, so it reads past where the
  whole list stops: usually one entry more for each one in `recent`, but on through a long run of journal entries (600
  entries at most) when fewer than 200 notes are left in it. A move of the split can put the note being edited back
  there, so its next save costs that once more;
- every save of a journal entry dated a week or more before the saved split (not before today), with the Journal tab open;
- in a journal with many entries dated after that day, such as days still to come: `recent` keeps them all and each
  save of one resends them.

If either half fails, for any reason but a lost connection, the web and the app ask `notes:list` instead, as they did
before there were halves, and stay on it for that tab until the list is opened again. The newest rows they have stay
on screen until it answers. So a list that `notes:list` can read always opens, also on a backend that has no
`notes:listPart` yet.

`notes:list` also stays for installed apps, for agents (`list_notes`), Recently deleted, and one day or area.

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
