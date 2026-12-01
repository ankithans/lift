import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { photoPose } from './photos/model';
import { actor } from './schema';

export const savePhoto = internalMutation({
  args: {
    userId: v.id('users'),
    date: v.string(),
    pose: photoPose,
    storageId: v.id('_storage'),
    contentType: v.string(),
    bytes: v.number(),
    notes: v.optional(v.string()),
    takenAt: v.number(),
    source: actor,
  },
  returns: v.id('progressPhotos'),
  handler: async (ctx, a) => {
    return await ctx.db.insert('progressPhotos', {
      userId: a.userId,
      date: a.date,
      pose: a.pose,
      storageId: a.storageId,
      contentType: a.contentType,
      bytes: a.bytes,
      ...(a.notes ? { notes: a.notes } : {}),
      takenAt: a.takenAt,
      source: a.source,
    });
  },
});
