# Task and block flows: findings, audit, redesign

Adding, editing, skipping and removing a task or a planner block took too many taps through forms
that were too big. This is what other apps do about it, what was wrong in Lift, and what changed.
Screenshots are in `docs/ux/shots/` (`before-*`, `after-*`; `native-*` is the app in `mobile/`,
`web-*` is `src/`).

## What the good ones do

Mobbin's tools were not available where this was written, so the patterns come from the apps'
own help pages and platform guidelines (links at the end), and from Lift's earlier Mobbin rounds:
`research/mobbin-r2/` has Structured (Sep 2026), Todoist (Mar 2026) and Things 3 screens, and its
`components.md` sets the sheet anatomy this work keeps (content-sized sheets, one primary action,
"focused field and Save remain visible" over the keyboard, a toast with Undo after completion).

| App                     | Adding                                                                                                                                                                                                    | Changing and removing                                                                                               | What Lift takes                                                                        |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Todoist                 | One line. Dates are read as you type ("tomorrow at 4 PM"), `#` names the project, `p1` a priority. What was read is highlighted, and tapping a highlighted word turns it back into plain text.            | Swipe a row to complete or schedule; every destructive action leaves an Undo.                                       | One line, read live; `#` for the area; a way to say "that word was part of the title". |
| Things 3                | A small sheet with only a title; "When" is a second step that also accepts typed relative dates (tomorrow, Monday, next week).                                                                            | Swipe right on a to-do for When; swipe left to select. Title edits in place, the rest opens only when asked for.    | Title first and editable in place; the rest behind one tap.                            |
| Structured              | A task without a time lands in an Inbox; one with a time lands on the day's timeline, where its length is visible.                                                                                        | Drag on the timeline; reviewers ask for an exact start time, which drag alone cannot give.                          | Time decides where it goes: a block on the day, or a task in the Inbox.                |
| Google Calendar         | "Quick add" turns a sentence into an event (the API still has it); the parse is shown as a filled-in event before saving.                                                                                 | Tap to open, an overflow menu to delete.                                                                            | Show the parse as fields before saving, so a wrong guess is caught.                    |
| iOS sheets (HIG)        | A sheet sized to its content (a medium detent) for progressive disclosure: the most relevant items visible without resizing.                                                                              | Swipe actions on list rows; a full swipe performs the outermost. Routine deletions do not confirm, they are undone. | A sheet as tall as its content; swipe actions drawn the platform's way.                |
| Material 3 bottom sheet | A modal sheet opens at no more than half the screen, over a scrim, dismissed by a swipe down or a tap outside.                                                                                            | A snackbar with one action, Undo, after a change the person may regret.                                             | Half the screen at most for the quick add; one toast with Undo.                        |

Four rules follow:

1. **One line first.** The common case (a title, maybe a time) needs one field and one button.
2. **Show what was understood, and let a tap fix it.** A parser that guesses silently is worse than
   a form.
3. **Frequent actions on the row; rare fields folded.** Done, Skip and Delete are one gesture away;
   reminder, steps and "fixed time" open only when wanted.
4. **Undo instead of "Are you sure?"** Every change to a day can be put back from its toast.

## Audit: what was wrong

Measured on a 390×844 phone, signed in as a test person with a week set up.

| #   | Flow                                    | Before                                                                                                                                                                                    | Problem                                                                                                               |
| --- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1   | Add from the + (app and web)            | "Quick capture": a three-line box, five kind chips, three due chips, "+ Link", a full-width button (`before-native-capture.png`, `before-web-capture.png`).                                | Thirteen controls for the one-field case. It cannot make a block: that is a second button to a second, longer form.   |
| 2   | Due date on a task                      | "None", "Tonight 18:00", "Tomorrow 09:00".                                                                                                                                                | No Friday, no 3 pm.                                                                                                   |
| 3   | Add a block                             | A full-height form: Title, Area, Time (two steppers and eight lengths), What exactly, Steps, Reminder, two switches (`before-native-add-block.png`, `before-web-add-block.png`).         | Nine sections to say "Deep focus at 10". Save is under the keyboard on the web.                                       |
| 4   | Edit a block                            | The same form under three 68-point tiles; the title is the fourth thing down, in a bordered box (`before-native-edit-block.png`, `before-web-edit-block-full.png`).                        | The web sheet is about 1,240 points tall on a 844-point screen. The thing edited most (the title) is not at the top.  |
| 5   | Mark done, skip                         | Open the block, tap a tile. Done is also on Today's "now" card, for the current block only.                                                                                               | Two taps and a screen change for the most frequent action on any other row.                                           |
| 6   | Delete a block                          | At the very bottom of the form, below the fold, and only for a block added to one day.                                                                                                    | Hard to find; a block from the usual week could only be skipped.                                                      |
| 7   | Sizes                                   | Tiles 68, title box 52, time box 46, steppers 44, chips 40, 36 and 32, button 54, labels 22 above each.                                                                                   | Seven control heights in one sheet; it reads as a settings page.                                                      |
| 8   | Keyboard                                | The web sheet stays at the bottom of the layout viewport.                                                                                                                                 | On a phone the keyboard covers the Save button.                                                                       |

## The redesign

**Quick add** (the + on every tab; `Q` on the web with a keyboard). A sheet as tall as its content:
one line, an Add button, and under it chips for what Lift read.

- A time makes it a **time block** on that day; no time makes it a **task in the Inbox**, with a due
  time if a day was named. The first chip says which, and switches it.
- Read from the line: a day (`today`, `tomorrow`, `tmrw`, `fri`, `next monday`, `in 3 days`,
  `12 dec`, `25/12`), a time (`7am`, `7:30 pm`, `at 5`, `noon`, `evening`, `9-10:30am`), a length
  (`1h`, `45m`, `1h 30m`, `for an hour`) and an area (`#health`, or an area's name in the title).
  A time already past today means tomorrow. Times are the person's own zone (India Standard Time
  unless they chose another).
- Chips that came from the line are tinted; each opens a small picker (days, ±15 minutes, lengths,
  areas). "Keep those words in the title" undoes a misread ("Sun salutation 7am" is not on Sunday).
- A `#tag` that matches no area is shown in amber and asks for one, rather than guessing.
- Enter adds. The toast says what was added and where ("Added Gym · Tomorrow 7:15") and links to it.
- The longer capture form (note, link, reminder) is one link away and keeps what was typed.

**Swipe on Today's rows.** In the app: right for Done (or not done), left for Skip today and
Delete. On the web: left shows all three (one side, so a row rests where the browser puts it and
needs no script to position it); the same buttons are reachable with Tab. Each leaves the toast
with Undo, which restores the day exactly.

**The block editor.** The title is the first thing, large, edited in place. Under it one row of
small actions: Done, Skip today, Swap, Delete. Then Area and Time. What exactly, Steps, Reminder
and the two switches fold under **Details**, whose closed line says what is set ("Note · 2 steps ·
Reminder 5 min"); it opens by itself when a block already has a note or steps. Two control heights
are left: 36 for actions and chips (with 8 between them, so each has a 44-point pitch), 40 to 42
for the time row.

Delete now shows for every block on a day, including one from the usual week (it leaves that day
only; the usual week is unchanged, and Undo puts it back).

Nothing in the backend changed: quick add calls `planner.addBlock` and `inbox.capture`, the swipes
call `planner.updateBlock` and `planner.removeBlock`, and Undo is `planner.restoreDay`.

## Where it lives

| Part                              | Files                                                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------- |
| The parser, shared by both        | `shared/quickadd.ts` (tests: `shared/quickadd.test.ts`); the app's copy is `mobile/data/shared.gen.ts` |
| Quick add                         | `mobile/screens/quickadd.contract`, `src/components/plan/QuickAdd.tsx`                                  |
| Swipe rows                        | `TodaySwipeRow` in `mobile/screens/today.contract`, `SwipeRow` in `src/components/plan/Agenda.tsx`      |
| The block editor                  | `PlanBlockScreen` in `mobile/screens/planner.contract`, `BlockSheet` in `src/components/plan/sheets.tsx` |
| Tests                             | `mobile/planner.test.contract` (quick add, chips, swipe and Undo), `tools/web-smoke.json`               |

## Not done

- No recurrence from the line ("every monday"): a repeating block belongs to the usual week, which
  has its own editor.
- The Inbox's own rows keep their buttons (Done, Keep, Dismiss); they were not part of the complaint.
- Plan's day timeline keeps drag to move and resize; it has no swipe.

## Sources

- Todoist, [Use Task Quick Add](https://www.todoist.com/help/articles/use-task-quick-add-in-todoist-va4Lhpzz)
- Cultured Code, [Things 3.1: date parsing](https://culturedcode.com/things/blog/2017/07/things-3-1-repeating-to-dos-date-parsing) and [natural language dates](https://culturedcode.com/things/support/articles/9780167/)
- Structured, [App Store listing and reviews](https://apps.apple.com/app/structured-daily-planner/id1499198946)
- Google, [Smart suggestions in Google Calendar](https://workspaceupdates.googleblog.com/2016/01/smart-suggestions-in-google-calendar.html)
- Apple, [Human Interface Guidelines: Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets)
- Android, [Bottom sheets](https://developer.android.com/develop/ui/compose/components/bottom-sheets); Material, [Snackbars](https://material.io/components/snackbars)
