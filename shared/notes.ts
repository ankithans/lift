export type NotesKind = 'note' | 'journal';
export type NotesPart = 'recent' | 'older';
export type NotesCut = { at: number; newest: number | null; next: number | null };
export type NotesParts<T> = { recent?: T[]; older?: T[]; nextRecent?: T[]; nextOlder?: T[] };
type NotesRow = { pinned: boolean; date: string | null; updatedAt: number };

export const NOTES_LISTED = 200;
export const NOTES_PINNED = 50;
export const NOTES_RECENT = 20;
const NOTES_CLOCK_SLACK_MS = 10_000;
const NOTES_JOURNAL_DAYS = 7;

export const notesCutAt = (at: number): NotesCut => ({ at, newest: null, next: null });
export const notesFirstCut = (now: number) => notesCutAt(now - NOTES_CLOCK_SLACK_MS);
export const notesJournalCut = (at: number) =>
  new Date(at - NOTES_JOURNAL_DAYS * 86_400_000).toISOString().slice(0, 10);

export function notesMerged<T extends NotesRow>(kind: NotesKind, recent: T[], older: T[]): T[] {
  const rows = [...recent, ...older];
  if (kind === 'journal') return rows.slice(0, NOTES_LISTED);
  const pinned = rows.filter((n) => n.pinned).slice(0, NOTES_PINNED);
  return [...pinned, ...rows.filter((n) => !n.pinned)].slice(0, NOTES_LISTED);
}

const newestOf = <T extends NotesRow>(rows: T[]): T | null =>
  rows.reduce<T | null>((best, n) => (best && best.updatedAt >= n.updatedAt ? best : n), null);

function notesRecut<T extends NotesRow>(kind: NotesKind, was: NotesCut, recent: T[], older: T[]): NotesCut {
  if (was.next !== null) return was;
  const top = newestOf(older);
  const cut = was.newest === null ? { ...was, newest: top?.updatedAt ?? 0 } : was;
  const grown = recent.length > NOTES_RECENT ? newestOf(recent) : null;
  const clockAhead = top !== null && cut.newest !== null && top.updatedAt > cut.newest ? top : null;
  if (kind === 'note') {
    const next = grown ?? clockAhead;
    return next && next.updatedAt !== cut.at ? { ...cut, next: next.updatedAt } : cut;
  }
  if (grown && notesJournalCut(grown.updatedAt) > notesJournalCut(cut.at)) return { ...cut, next: grown.updatedAt };
  if (clockAhead?.date && clockAhead.date > notesJournalCut(clockAhead.updatedAt))
    return { ...cut, next: clockAhead.updatedAt };
  return cut;
}

export function notesListed<T extends NotesRow>(
  kind: NotesKind,
  was: NotesCut,
  got: NotesParts<T>,
): { rows: T[] | undefined; cut: NotesCut } {
  const moved = was.next !== null && got.nextRecent && got.nextOlder;
  const cut = moved && was.next !== null ? notesCutAt(was.next) : was;
  const [recent, older] = moved ? [got.nextRecent, got.nextOlder] : [got.recent, got.older];
  if (!recent || !older) return { rows: undefined, cut };
  return { rows: notesMerged(kind, recent, older), cut: notesRecut(kind, cut, recent, older) };
}
