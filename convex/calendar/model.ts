import { defineTable } from 'convex/server';
import { v } from 'convex/values';

/**
 * Google Calendar sync.
 *
 * - calendarConnections: OAuth tokens + sync bookkeeping. Never sent to the client.
 * - calendarEvents: what Lift last wrote to Google for each planner block, so a
 *   sync only touches events whose content changed.
 */
export const calendarStatus = v.union(v.literal('connected'), v.literal('reconnect'), v.literal('disconnecting'));

export const eventKind = v.union(v.literal('planned'), v.literal('live'), v.literal('done'));

export const calendarTables = {
  calendarConnections: defineTable({
    userId: v.id('users'),
    /** Google account the events go to. */
    email: v.optional(v.string()),
    accessToken: v.string(),
    refreshToken: v.string(),
    expiresAt: v.number(),
    scope: v.string(),
    status: calendarStatus,
    connectedAt: v.number(),
    /** A sync is scheduled and has not started yet. */
    queuedAt: v.optional(v.number()),
    /** A sync is running (lease) until this time. */
    lease: v.optional(v.string()),
    leaseUntil: v.optional(v.number()),
    /** Something changed while a sync was running: run again when it ends. */
    dirty: v.optional(v.boolean()),
    planned: v.optional(v.string()),
    edited: v.optional(v.array(v.string())),
    pace: v.optional(v.union(v.number(), v.null())),
    busyAs: v.optional(v.string()),
    lastSyncedAt: v.optional(v.number()),
    error: v.optional(v.string()),
  })
    .index('by_userId', ['userId'])
    .index('by_status', ['status']),

  calendarEvents: defineTable({
    userId: v.id('users'),
    /** `${date}:${block key}` (or `${date}:w:${workoutId}` for an unplanned workout). */
    key: v.string(),
    date: v.string(),
    eventId: v.string(),
    hash: v.string(),
    kind: eventKind,
    summary: v.string(),
    startAt: v.number(),
    endAt: v.number(),
    htmlLink: v.optional(v.string()),
    syncedAt: v.number(),
  })
    .index('by_userId_and_date', ['userId', 'date'])
    .index('by_userId_and_key', ['userId', 'key']),

  calendarStates: defineTable({
    userId: v.id('users'),
    stateHash: v.string(),
    returnTo: v.string(),
    timezone: v.optional(v.string()),
    expiresAt: v.number(),
    used: v.optional(v.boolean()),
  })
    .index('by_stateHash', ['stateHash'])
    .index('by_userId', ['userId'])
    .index('by_expiresAt', ['expiresAt']),
};
