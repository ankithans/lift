import type { Infer } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import exercises from './data/exercises.json';
import { isApplied, setApplied } from './lib/applied';
import { sha256Hex } from './lib/crypto';
import { sameFields } from './lib/same';
import { cardOf, fail } from './lib/util';
import { exerciseKind } from './schema';

type Row = (typeof exercises)[number];

const isExerciseKind = (k: string): k is Infer<typeof exerciseKind> => exerciseKind.members.some((m) => m.value === k);

const CARDS = 'with cards';

const libraryDoc = (row: Row) => ({
  slug: row.slug,
  name: row.name,
  aliases: row.aliases,
  muscles: row.muscles as { name: string; group: string; role: 'primary' | 'secondary' }[],
  primaryGroups: row.primaryGroups,
  secondaryGroups: row.secondaryGroups,
  categories: row.categories,
  equipment: row.equipment,
  kind: isExerciseKind(row.kind) ? row.kind : fail(`${row.slug} has an unknown kind, ${row.kind}.`),
  movement: row.movement ?? undefined,
  tracking: row.tracking as 'weight_reps' | 'reps' | 'duration' | 'weighted_bodyweight',
  unilateral: row.unilateral,
  steps: row.steps,
  cues: row.cues,
  tips: row.tips ?? undefined,
  videoUrl: row.videoUrl ?? undefined,
  thumbnailUrl: row.thumbnailUrl ?? undefined,
  defaults: row.defaults,
  listed: row.listed,
  searchText: [
    row.name,
    ...row.aliases,
    ...row.primaryGroups,
    ...row.equipment,
    ...row.muscles.map((m) => m.name),
  ].join(' '),
  source: row.source,
});

async function putCard(ctx: MutationCtx, id: Id<'exercises'>, doc: ReturnType<typeof libraryDoc>) {
  const next = cardOf({ _id: id, ...doc });
  const card = await ctx.db
    .query('exerciseCards')
    .withIndex('by_exerciseId', (q) => q.eq('exerciseId', id))
    .unique();
  if (!card) await ctx.db.insert('exerciseCards', next);
  else if (!sameFields(card, next)) await ctx.db.replace(card._id, next);
}

/** Upsert the shared exercise library from convex/data/exercises.json. Idempotent. */
export const syncLibrary = internalMutation({
  args: {},
  handler: async (ctx) => {
    const docs = (exercises as Row[]).map(libraryDoc);
    const version = await sha256Hex(JSON.stringify([CARDS, docs]));
    let inserted = 0;
    let updated = 0;
    if (await isApplied(ctx, 'library', version)) return { inserted, updated };
    for (const doc of docs) {
      const existing = await ctx.db
        .query('exercises')
        .withIndex('by_slug', (q) => q.eq('slug', doc.slug))
        .first();
      if (!existing) {
        await putCard(ctx, await ctx.db.insert('exercises', doc), doc);
        inserted++;
        continue;
      }
      if (!sameFields(existing, doc)) {
        await ctx.db.replace(existing._id, doc);
        updated++;
      }
      await putCard(ctx, existing._id, doc);
    }
    await setApplied(ctx, 'library', version);
    return { inserted, updated };
  },
});
