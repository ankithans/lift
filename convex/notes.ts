import * as c from './core/notes';
import { userMutation, userQuery } from './lib/commands';

export const list = userQuery(c.listNotes);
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
export const writeJournal = userMutation(c.writeJournal);
export const fromInboxItem = userMutation(c.noteFromInboxItem);
