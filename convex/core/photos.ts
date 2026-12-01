import { v } from 'convex/values';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { access } from '../lib/access';
import { defineAction, defineMutation, defineQuery } from '../lib/commands';
import { dayLabel } from '../lib/sentence';
import { isDate } from '../lib/time';
import { fail, own } from '../lib/util';
import { photoPose } from '../photos/model';
import { actor } from '../schema';

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/gif']);

const photoView = v.object({
  _id: v.id('progressPhotos'),
  date: v.string(),
  pose: photoPose,
  contentType: v.string(),
  bytes: v.number(),
  notes: v.union(v.string(), v.null()),
  takenAt: v.number(),
  source: actor,
  url: v.union(v.string(), v.null()),
});

async function viewOf(ctx: QueryCtx, row: Doc<'progressPhotos'>) {
  return {
    _id: row._id,
    date: row.date,
    pose: row.pose,
    contentType: row.contentType,
    bytes: row.bytes,
    notes: row.notes ?? null,
    takenAt: row.takenAt,
    source: row.source,
    url: await ctx.storage.getUrl(row.storageId),
  };
}

function decodeBase64(input: string): Uint8Array<ArrayBuffer> {
  const cleaned = input
    .trim()
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '');
  if (!cleaned) fail('Image data is empty.');
  try {
    const raw = atob(cleaned);
    const out = new Uint8Array(new ArrayBuffer(raw.length));
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  } catch {
    return fail('dataBase64 is not valid base64.');
  }
}

export const listProgressPhotos = defineQuery(access('training', 'read'), {
  name: 'list_progress_photos',
  description:
    'Dated progress photos (front, side or back), newest date first, each with a short-lived signed image URL from private storage. Filter by pose and/or from/to (YYYY-MM-DD, inclusive).',
  args: {
    pose: v.optional(photoPose),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.array(photoView),
  run: async (ctx, { userId }, a) => {
    if (a.from !== undefined && !isDate(a.from)) fail('from must be YYYY-MM-DD.');
    if (a.to !== undefined && !isDate(a.to)) fail('to must be YYYY-MM-DD.');
    if (a.from && a.to && a.from > a.to) fail('from must be on or before to.');
    const take = Math.max(1, Math.min(Math.round(a.limit ?? 60), 200));
    const rows = a.pose
      ? await ctx.db
          .query('progressPhotos')
          .withIndex('by_userId_and_pose_and_date', (q) => {
            const base = q.eq('userId', userId).eq('pose', a.pose!);
            if (a.from && a.to) return base.gte('date', a.from).lte('date', a.to);
            if (a.from) return base.gte('date', a.from);
            if (a.to) return base.lte('date', a.to);
            return base;
          })
          .order('desc')
          .take(take)
      : await ctx.db
          .query('progressPhotos')
          .withIndex('by_userId_and_date', (q) => {
            const base = q.eq('userId', userId);
            if (a.from && a.to) return base.gte('date', a.from).lte('date', a.to);
            if (a.from) return base.gte('date', a.from);
            if (a.to) return base.lte('date', a.to);
            return base;
          })
          .order('desc')
          .take(take);
    return await Promise.all(rows.map((r) => viewOf(ctx, r)));
  },
});

export const getProgressPhoto = defineQuery(access('training', 'read'), {
  name: 'get_progress_photo',
  description: 'One progress photo by id, with a fresh signed image URL from private storage.',
  args: { photoId: v.id('progressPhotos') },
  returns: photoView,
  run: async (ctx, { userId }, { photoId }) => {
    const row = await own(ctx, userId, 'progressPhotos', photoId);
    return await viewOf(ctx, row);
  },
});

export const addProgressPhoto = defineAction(access('training', 'write'), {
  name: 'add_progress_photo',
  description:
    'Upload a dated progress photo (pose: front | side | back, date: YYYY-MM-DD) to private storage. Supply image bytes via `dataBase64` (standard base64 or data URL) or `bytes`, plus `contentType` (image/jpeg, image/png, image/webp, image/heic, image/gif; max 10 MB). Returns the photo id and a signed image URL.',
  args: {
    date: v.string(),
    pose: photoPose,
    contentType: v.string(),
    dataBase64: v.optional(v.string()),
    bytes: v.optional(v.bytes()),
    notes: v.optional(v.string()),
    takenAt: v.optional(v.number()),
  },
  returns: v.object({
    photoId: v.id('progressPhotos'),
    date: v.string(),
    pose: photoPose,
    contentType: v.string(),
    bytes: v.number(),
    url: v.union(v.string(), v.null()),
  }),
  run: async (ctx, { userId, actor }, a) => {
    if (!isDate(a.date)) fail('date must be YYYY-MM-DD.');
    const contentType = a.contentType.trim().toLowerCase().split(';')[0];
    if (!ALLOWED_TYPES.has(contentType)) fail('Photo must be a JPEG, PNG, WebP, HEIC or GIF image.');
    if (a.bytes === undefined && a.dataBase64 === undefined) fail('Provide either dataBase64 or bytes.');
    const raw = a.bytes !== undefined ? new Uint8Array(a.bytes.slice(0)) : decodeBase64(a.dataBase64 ?? '');
    if (raw.byteLength === 0) fail('Photo file is empty.');
    if (raw.byteLength > MAX_BYTES) fail('Photo is too large (max 10 MB).');
    const storageId = await ctx.storage.store(new Blob([raw], { type: contentType }));
    const notes = a.notes?.trim().slice(0, 500) || undefined;
    const photoId: Id<'progressPhotos'> = await ctx.runMutation(internal.photosStore.savePhoto, {
      userId,
      date: a.date,
      pose: a.pose,
      storageId,
      contentType,
      bytes: raw.byteLength,
      ...(notes ? { notes } : {}),
      takenAt: a.takenAt !== undefined && Number.isFinite(a.takenAt) ? a.takenAt : Date.now(),
      source: actor,
    });
    const url = await ctx.storage.getUrl(storageId);
    return { photoId, date: a.date, pose: a.pose, contentType, bytes: raw.byteLength, url };
  },
  irreversible: 'Delete the photo from Progress → Photos if you do not want to keep it.',
  summarize: (a) => `uploaded a ${a.pose} progress photo for ${dayLabel(a.date)}`,
});

export const updateProgressPhoto = defineMutation(access('training', 'write'), {
  name: 'update_progress_photo',
  description: 'Change a progress photo’s date (YYYY-MM-DD), pose (front | side | back), or notes (null clears).',
  args: {
    photoId: v.id('progressPhotos'),
    date: v.optional(v.string()),
    pose: v.optional(photoPose),
    notes: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  run: async (ctx, { userId }, a) => {
    const row = await own(ctx, userId, 'progressPhotos', a.photoId);
    if (a.date !== undefined && !isDate(a.date)) fail('date must be YYYY-MM-DD.');
    const patch: Partial<{ date: string; pose: 'front' | 'side' | 'back'; notes: string | undefined }> = {};
    if (a.date !== undefined) patch.date = a.date;
    if (a.pose !== undefined) patch.pose = a.pose;
    if (a.notes !== undefined) {
      const trimmed = a.notes === null ? '' : a.notes.trim().slice(0, 500);
      patch.notes = trimmed === '' ? undefined : trimmed;
    }
    await ctx.db.patch(row._id, patch);
    return null;
  },
  summarize: async (a, _r, look) => {
    const row = await look.get(a.photoId);
    return row
      ? `updated your ${a.pose ?? row.pose} progress photo for ${dayLabel(a.date ?? row.date)}`
      : 'updated a progress photo';
  },
});

export const deleteProgressPhoto = defineMutation(access('training', 'write'), {
  name: 'delete_progress_photo',
  description: 'Delete a progress photo and its private image file from storage.',
  args: { photoId: v.id('progressPhotos') },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { photoId }) => {
    const row = await own(ctx, userId, 'progressPhotos', photoId);
    await ctx.storage.delete(row.storageId);
    await ctx.db.delete(row._id);
    return null;
  },
  irreversible: 'The photo file was removed from private storage; upload it again to restore it.',
  summarize: async (a, _r, look) => {
    const row = await look.get(a.photoId);
    return row ? `deleted your ${row.pose} progress photo from ${dayLabel(row.date)}` : 'deleted a progress photo';
  },
});
