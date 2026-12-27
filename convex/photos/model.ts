import { defineTable } from 'convex/server';
import { v } from 'convex/values';
import { actor } from '../lib/actor';

export const photoPose = v.union(v.literal('front'), v.literal('side'), v.literal('back'));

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
    source: actor,
  })
    .index('by_userId_and_date', ['userId', 'date'])
    .index('by_userId_and_pose_and_date', ['userId', 'pose', 'date']),
};
