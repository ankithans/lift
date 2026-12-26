export type NotesKind = 'note' | 'journal';
export type NotesPart = 'recent' | 'older';
export type NotesCut = { at: number; newest: number | null; next: number | null };
export type NotesHalf<T> = { rows: T[]; places: number[]; scanned: number; pinnedScanned: number; newest: number };
export type NotesParts<T> = {
  recent?: NotesHalf<T>;
  older?: NotesHalf<T>;
  nextRecent?: NotesHalf<T>;
  nextOlder?: NotesHalf<T>;
};
type NotesRow = { pinned: boolean; date: string | null; updatedAt: number };

export const NOTES_LISTED = 200;
export const NOTES_SCANNED = 600;
export const NOTES_PINNED_SCANNED = 50;
export const NOTES_JOURNAL_SPARE = 20;
export const NOTES_RECENT = 20;
const NOTES_CLOCK_SLACK_MS = 10_000;
const NOTES_JOURNAL_DAYS = 7;

export const notesCutAt = (at: number): NotesCut => ({ at, newest: null, next: null });
export const notesFirstCut = (now: number) => notesCutAt(now - NOTES_CLOCK_SLACK_MS);
export const notesJournalCut = (at: number) =>
  new Date(at - NOTES_JOURNAL_DAYS * 86_400_000).toISOString().slice(0, 10);

export function notesMerged<T extends NotesRow>(kind: NotesKind, recent: NotesHalf<T>, older: NotesHalf<T>): T[] {
  const within = (limit: number, before: number, wanted: (n: T) => boolean) => [
    ...recent.rows.filter(wanted),
    ...older.rows.filter((n, i) => wanted(n) && before + older.places[i] < limit),
  ];
  if (kind === 'journal')
    return within(NOTES_LISTED + NOTES_JOURNAL_SPARE, recent.scanned, () => true).slice(0, NOTES_LISTED);
  return [
    ...within(NOTES_PINNED_SCANNED, recent.pinnedScanned, (n) => n.pinned),
    ...within(NOTES_SCANNED, recent.scanned, (n) => !n.pinned),
  ].slice(0, NOTES_LISTED);
}

function notesRecut<T extends NotesRow>(
  kind: NotesKind,
  was: NotesCut,
  recent: NotesHalf<T>,
  older: NotesHalf<T>,
): NotesCut {
  if (was.next !== null) return was;
  const base = was.newest ?? older.newest;
  const cut = was.newest === null ? { ...was, newest: base } : was;
  const grown = recent.scanned > NOTES_RECENT;
  if (kind === 'note') {
    const next = grown ? recent.newest : older.newest > base ? older.newest : cut.at;
    return next === cut.at ? cut : { ...cut, next };
  }
  if (grown && notesJournalCut(recent.newest) > notesJournalCut(cut.at)) return { ...cut, next: recent.newest };
  const clockAhead = older.rows.some(
    (n) => n.updatedAt > base && n.date !== null && n.date > notesJournalCut(n.updatedAt),
  );
  return clockAhead ? { ...cut, next: older.newest } : cut;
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
