import * as c from './core/notes';
import { userMutation, userQuery } from './lib/commands';

export const list = userQuery(c.listNotes);
export const listPart = userQuery(c.listNotesPart);
export const search = userQuery(c.searchNotesCommand);
export const get = userQuery(c.getNote);
export const forDay = userQuery(c.notesForDay);
export const create = userMutation(c.createNote);
export const append = userMutation(c.appendToNote);
export const appendJournal = userMutation(c.appendToJournal);
export const update = userMutation(c.updateNote);
export const remove = userMutation(c.deleteNote);
export const restore = userMutation(c.restoreNote);
export const pin = userMutation(c.pinNote);
export const writeJournal = userMutation({
  ...c.writeJournal,
  run: (ctx, caller, args) => {
    const { energy, win, change, note } = args;
    const noteOnly = note !== undefined && energy === undefined && win === undefined && change === undefined;
    const explicitClear = energy === null || win?.trim() === '' || change?.trim() === '';
    if (noteOnly || explicitClear) return c.writeJournal.run(ctx, caller, args);
    return c.writeJournal.run(ctx, caller, {
      ...args,
      energy: energy ?? null,
      win: win ?? '',
      change: change ?? '',
    });
  },
});
export const fromInboxItem = userMutation(c.noteFromInboxItem);
