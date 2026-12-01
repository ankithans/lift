import { defineTable } from 'convex/server';
import { v, type Infer } from 'convex/values';

export const ITEM_SOURCES = ['app', 'share', 'agent', 'email', 'calendar'] as const;
export const itemSource = v.union(...ITEM_SOURCES.map((s) => v.literal(s)));
export type ItemSource = Infer<typeof itemSource>;

export const ITEM_KINDS = ['note', 'task', 'reminder', 'link'] as const;
export const itemKind = v.union(...ITEM_KINDS.map((k) => v.literal(k)));
export type ItemKind = Infer<typeof itemKind>;

export const ITEM_STATUSES = ['inbox', 'kept', 'scheduled', 'done', 'dismissed'] as const;
export const itemStatus = v.union(...ITEM_STATUSES.map((s) => v.literal(s)));
export type ItemStatus = Infer<typeof itemStatus>;

export const importance = v.union(v.literal('low'), v.literal('normal'), v.literal('high'));
export type Importance = Infer<typeof importance>;

export const itemLink = v.union(
  v.object({ kind: v.literal('block'), date: v.string(), key: v.string() }),
  v.object({ kind: v.literal('url'), url: v.string() }),
);
export type ItemLink = Infer<typeof itemLink>;

export const inboxTables = {
  items: defineTable({
    userId: v.id('users'),
    source: itemSource,
    sourceKey: v.string(),
    kind: itemKind,
    title: v.string(),
    summary: v.optional(v.string()),
    occurredAt: v.number(),
    dueAt: v.optional(v.number()),
    status: itemStatus,
    importance,
    links: v.array(itemLink),
    triagedAt: v.optional(v.number()),
  })
    .index('by_userId_and_status_and_occurredAt', ['userId', 'status', 'occurredAt'])
    .index('by_userId_and_source_and_sourceKey', ['userId', 'source', 'sourceKey']),
};
