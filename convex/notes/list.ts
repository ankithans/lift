import type { Doc, Id } from '../_generated/dataModel';
import type { Ctx } from '../lib/util';
import {
  NOTES_JOURNAL_SPARE,
  NOTES_LISTED,
  NOTES_PINNED_SCANNED,
  NOTES_SCANNED,
  notesJournalCut,
  type NotesPart,
} from '../../shared/notes';
import type { NoteKind } from './model';

export const live = (n: Doc<'notes'>) => n.deletedAt === undefined;

type Part = { part: NotesPart; cut: number };
type Scan = { pinned: Doc<'notes'>[]; main: Doc<'notes'>[] };

const wanted = (kind: NoteKind | undefined) => {
  const keep = (n: Doc<'notes'>) => live(n) && (!kind || n.kind === kind);
  return { pinned: keep, main: (n: Doc<'notes'>) => keep(n) && (kind === 'journal' || n.pinned !== true) };
};

async function walk(
  docs: AsyncIterable<Doc<'notes'>>,
  keep: (n: Doc<'notes'>) => boolean,
  most: { shown: number; scanned: number },
) {
  const seen: Doc<'notes'>[] = [];
  let shown = 0;
  for await (const n of docs) {
    seen.push(n);
    if (keep(n)) shown++;
    if (shown === most.shown || seen.length === most.scanned) break;
  }
  return seen;
}

async function scan(ctx: Ctx, userId: Id<'users'>, kind: NoteKind | undefined, take: number, at?: Part): Promise<Scan> {
  const keep = wanted(kind).main;
  if (kind === 'journal') {
    const day = at ? notesJournalCut(at.cut) : '';
    const byDay = ctx.db
      .query('notes')
      .withIndex('by_userId_and_kind_and_date', (q) => {
        const mine = q.eq('userId', userId).eq('kind', 'journal');
        if (!at) return mine;
        return at.part === 'recent' ? mine.gt('date', day) : mine.lte('date', day);
      })
      .order('desc');
    return { pinned: [], main: await walk(byDay, keep, { shown: take, scanned: take + NOTES_JOURNAL_SPARE }) };
  }
  const pinned = await ctx.db
    .query('notes')
    .withIndex('by_userId_and_pinned_and_updatedAt', (q) => {
      const mine = q.eq('userId', userId).eq('pinned', true);
      if (!at) return mine;
      return at.part === 'recent' ? mine.gt('updatedAt', at.cut) : mine.lte('updatedAt', at.cut);
    })
    .order('desc')
    .take(NOTES_PINNED_SCANNED);
  const newest = ctx.db
    .query('notes')
    .withIndex('by_userId_and_updatedAt', (q) => {
      const mine = q.eq('userId', userId);
      if (!at) return mine;
      return at.part === 'recent' ? mine.gt('updatedAt', at.cut) : mine.lte('updatedAt', at.cut);
    })
    .order('desc');
  return { pinned, main: await walk(newest, keep, { shown: take, scanned: NOTES_SCANNED }) };
}

export async function mainList(ctx: Ctx, userId: Id<'users'>, kind: NoteKind | undefined, take: number) {
  const { pinned, main } = await scan(ctx, userId, kind, take);
  const want = wanted(kind);
  return [...pinned.filter(want.pinned), ...main.filter(want.main)].slice(0, take);
}

export async function halfList(ctx: Ctx, userId: Id<'users'>, kind: NoteKind, at: Part) {
  const { pinned, main } = await scan(ctx, userId, kind, NOTES_LISTED, at);
  const want = wanted(kind);
  const placed = (docs: Doc<'notes'>[], keep: (n: Doc<'notes'>) => boolean) =>
    docs.map((n, place) => ({ n, place })).filter(({ n }) => keep(n));
  const kept = [...placed(pinned, want.pinned), ...placed(main, want.main).slice(0, NOTES_LISTED)];
  return {
    docs: kept.map(({ n }) => n),
    places: kept.map(({ place }) => place),
    scanned: main.length,
    pinnedScanned: pinned.length,
    newest: main.reduce((at, n) => Math.max(at, n.updatedAt), 0),
  };
}
