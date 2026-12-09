import { defineTable } from 'convex/server';
import { v, type Infer } from 'convex/values';

export const partnerCategory = v.union(
  v.literal('plan'),
  v.literal('recovery'),
  v.literal('sleep'),
  v.literal('workouts'),
  v.literal('habits'),
  v.literal('strain'),
  v.literal('tasks'),
  v.literal('nutrition'),
);
export type Category = Infer<typeof partnerCategory>;

export const inviteStatus = v.union(v.literal('pending'), v.literal('declined'));

export const MAX_PARTNERS = 8;
export const MAX_PENDING_INVITES = 10;
export const MAX_DISPLAYS = 5;
export const MAX_DISPLAY_PEOPLE = 4;
export const INVITE_TTL_MS = 14 * 24 * 3600_000;

export const partnerTables = {
  partnerLinks: defineTable({
    userId: v.id('users'),
    partnerId: v.id('users'),
    shares: v.array(partnerCategory),
    since: v.number(),
  })
    .index('by_userId_and_partnerId', ['userId', 'partnerId'])
    .index('by_partnerId', ['partnerId']),

  partnerInvites: defineTable({
    userId: v.id('users'),
    toEmail: v.optional(v.string()),
    codeHash: v.optional(v.string()),
    shares: v.array(partnerCategory),
    status: inviteStatus,
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index('by_userId', ['userId'])
    .index('by_toEmail', ['toEmail'])
    .index('by_codeHash', ['codeHash'])
    .index('by_expiresAt', ['expiresAt']),

  partnerDisplays: defineTable({
    userId: v.id('users'),
    name: v.string(),
    tokenHash: v.string(),
    partnerIds: v.optional(v.array(v.id('users'))),
    createdAt: v.number(),
    seenAt: v.optional(v.number()),
  })
    .index('by_userId', ['userId'])
    .index('by_tokenHash', ['tokenHash']),
};
