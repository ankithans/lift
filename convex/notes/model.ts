import { defineTable } from 'convex/server';
import { v, type Infer } from 'convex/values';

export const NOTE_KINDS = ['note', 'journal'] as const;
export const noteKind = v.union(...NOTE_KINDS.map((k) => v.literal(k)));
export type NoteKind = Infer<typeof noteKind>;

export const noteSource = v.union(v.literal('user'), v.literal('agent'));
export type NoteSource = Infer<typeof noteSource>;

export const notesTables = {
  notes: defineTable({
    userId: v.id('users'),
    kind: noteKind,
    title: v.string(),
    body: v.string(),
    date: v.optional(v.string()),
    areaId: v.optional(v.id('areas')),
    itemIds: v.array(v.id('items')),
    energy: v.optional(v.number()),
    win: v.optional(v.string()),
    change: v.optional(v.string()),
    words: v.number(),
    snippet: v.optional(v.string()),
    image: v.optional(v.string()),
    tasksDone: v.optional(v.number()),
    tasksTotal: v.optional(v.number()),
    pinned: v.optional(v.boolean()),
    deletedAt: v.optional(v.number()),
    source: noteSource,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_userId_and_updatedAt', ['userId', 'updatedAt'])
    .index('by_userId_and_pinned_and_updatedAt', ['userId', 'pinned', 'updatedAt'])
    .index('by_userId_and_deletedAt', ['userId', 'deletedAt'])
    .index('by_deletedAt', ['deletedAt'])
    .index('by_userId_and_kind_and_date', ['userId', 'kind', 'date'])
    .index('by_userId_and_date', ['userId', 'date'])
    .index('by_userId_and_areaId_and_updatedAt', ['userId', 'areaId', 'updatedAt']),
  noteTerms: defineTable({
    userId: v.id('users'),
    term: v.string(),
    noteId: v.id('notes'),
    createdAt: v.number(),
  })
    .index('by_userId_and_term_and_createdAt', ['userId', 'term', 'createdAt'])
    .index('by_noteId', ['noteId']),
};
