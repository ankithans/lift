import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation } from './_generated/server';
import { backfillPreview, DELETED_DAYS, purgeDeletedNotes } from './core/notes';

export const backfillPreviews = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ filled: v.number(), done: v.boolean() }),
  handler: async (ctx, args) => {
    const page = await ctx.db.query('notes').paginate({ cursor: args.cursor ?? null, numItems: 25 });
    let filled = 0;
    for (const note of page.page) if (await backfillPreview(ctx, note)) filled++;
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.notesStore.backfillPreviews, { cursor: page.continueCursor });
    return { filled, done: page.isDone };
  },
});

export const purgeDeleted = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => await purgeDeletedNotes(ctx, Date.now() - DELETED_DAYS * 86_400_000, 100),
});
