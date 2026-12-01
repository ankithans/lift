import { defineTable } from 'convex/server';
import { v, type Infer } from 'convex/values';

export const HEALTH_RECORD_KINDS = ['lab', 'injury', 'note'] as const;
export const healthRecordKind = v.union(v.literal('lab'), v.literal('injury'), v.literal('note'));
export type HealthRecordKind = Infer<typeof healthRecordKind>;

export const labFlag = v.union(v.literal('low'), v.literal('normal'), v.literal('high'));
export type LabFlag = Infer<typeof labFlag>;

export const injurySeverity = v.union(v.literal('mild'), v.literal('moderate'), v.literal('severe'));
export type InjurySeverity = Infer<typeof injurySeverity>;

export const injuryStatus = v.union(v.literal('active'), v.literal('recovering'), v.literal('resolved'));
export type InjuryStatus = Infer<typeof injuryStatus>;

export const storedLabValue = v.object({
  marker: v.string(),
  value: v.string(),
  numeric: v.optional(v.boolean()),
  unit: v.string(),
  refRange: v.optional(v.string()),
  flag: v.optional(labFlag),
});
export type StoredLabValue = Infer<typeof storedLabValue>;

const medicalActor = v.union(v.literal('user'), v.literal('agent'), v.literal('import'), v.literal('system'));

export const medicalTables = {
  healthRecords: defineTable({
    userId: v.id('users'),
    kind: healthRecordKind,
    date: v.string(),
    title: v.string(),
    notes: v.optional(v.string()),
    provider: v.optional(v.string()),
    bodyPart: v.optional(v.string()),
    severity: v.optional(injurySeverity),
    injuryStatus: v.optional(injuryStatus),
    labValues: v.optional(v.array(storedLabValue)),
    createdAt: v.number(),
    updatedAt: v.number(),
    source: medicalActor,
  })
    .index('by_userId_and_date', ['userId', 'date'])
    .index('by_userId_and_kind_and_date', ['userId', 'kind', 'date']),
};
