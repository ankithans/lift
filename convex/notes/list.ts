import type { Doc, Id } from '../_generated/dataModel';
import type { Ctx } from '../lib/util';
import { NOTES_PINNED, notesJournalCut, type NotesPart } from '../../shared/notes';
import type { NoteKind } from './model';

const SCAN_MAX = 600;

export const live = (n: Doc<'notes'>) => n.deletedAt === undefined;

type Part = { part: NotesPart; cut: number };

export async function mainList(ctx: Ctx, userId: Id<'users'>, kind: NoteKind | undefined, take: number, at?: Part) {
  const keep = (n: Doc<'notes'>) => live(n) && (!kind || n.kind === kind);
  if (kind === 'journal') {
    const day = at ? notesJournalCut(at.cut) : '';
    const rows = await ctx.db
      .query('notes')
      .withIndex('by_userId_and_kind_and_date', (q) => {
        const mine = q.eq('userId', userId).eq('kind', 'journal');
        if (!at) return mine;
        return at.part === 'recent' ? mine.gt('date', day) : mine.lte('date', day);
      })
      .order('desc')
      .take(take + 20);
    return rows.filter(keep);
  }
  const pinned = await ctx.db
    .query('notes')
    .withIndex('by_userId_and_pinned_and_updatedAt', (q) => {
      const mine = q.eq('userId', userId).eq('pinned', true);
      if (!at) return mine;
      return at.part === 'recent' ? mine.gt('updatedAt', at.cut) : mine.lte('updatedAt', at.cut);
    })
    .order('desc')
    .take(NOTES_PINNED);
  const newest = (n: number) =>
    ctx.db
      .query('notes')
      .withIndex('by_userId_and_updatedAt', (q) => {
        const mine = q.eq('userId', userId);
        if (!at) return mine;
        return at.part === 'recent' ? mine.gt('updatedAt', at.cut) : mine.lte('updatedAt', at.cut);
      })
      .order('desc')
      .take(n);
  const unpinned = (found: Doc<'notes'>[]) => found.filter((n) => keep(n) && n.pinned !== true);
  const first = await newest(take + 50);
  const rest = unpinned(first);
  const more = rest.length < take && first.length === take + 50 ? unpinned(await newest(SCAN_MAX)) : rest;
  return [...pinned.filter(keep), ...more];
}
