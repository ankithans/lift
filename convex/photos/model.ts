import { defineTable } from 'convex/server';
import { v, type Infer } from 'convex/values';

export const PHOTO_POSES = ['front', 'side', 'back'] as const;
export const photoPose = v.union(v.literal('front'), v.literal('side'), v.literal('back'));
export type PhotoPose = Infer<typeof photoPose>;

const photoActor = v.union(v.literal('user'), v.literal('agent'), v.literal('import'), v.literal('system'));

export const photoTables = {
  progressPhotos: defineTable({
    userId: v.id('users'),
    date: v.string(),
    pose: photoPose,
    storageId: v.id('_storage'),
    contentType: v.string(),
    bytes: v.number(),
    notes: v.optional(v.string()),
    takenAt: v.number(),
    source: photoActor,
  })
    .index('by_userId_and_date', ['userId', 'date'])
    .index('by_userId_and_pose_and_date', ['userId', 'pose', 'date']),
};
