import { v } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { access } from '../lib/access';
import { defineMutation, defineQuery } from '../lib/commands';
import { dayLabel } from '../lib/sentence';
import { isDate } from '../lib/time';
import { fail, own, type Ctx } from '../lib/util';
import { openField, seal } from '../lib/vault';
import {
  healthRecordKind,
  injurySeverity,
  injuryStatus,
  labFlag,
  type HealthRecordKind,
  type StoredLabValue,
} from '../medical/model';
import { actor } from '../schema';

const MEDICAL_WRITE_OPT_IN =
  'Health records (bloodwork, injuries, medical notes) are sensitive coaching data. Opting in lets a coaching agent record lab panels, injury updates and medical notes; every field is sealed at rest, every read and write is logged in What your AI did, and writes can be undone for 24 hours.';

const STATUS_SCAN_MAX = 2000;

const KIND_WORD: Record<HealthRecordKind, string> = {
  lab: 'bloodwork record',
  injury: 'injury record',
  note: 'medical note',
};

const labValueArg = v.object({
  marker: v.string(),
  value: v.union(v.number(), v.string()),
  unit: v.string(),
  refRange: v.optional(v.string()),
  flag: v.optional(labFlag),
});

const labValueView = v.object({
  marker: v.string(),
  value: v.union(v.number(), v.string()),
  unit: v.string(),
  refRange: v.union(v.string(), v.null()),
  flag: v.union(labFlag, v.null()),
});

const healthRecordView = v.object({
  _id: v.id('healthRecords'),
  kind: healthRecordKind,
  date: v.string(),
  title: v.string(),
  notes: v.union(v.string(), v.null()),
  provider: v.union(v.string(), v.null()),
  bodyPart: v.union(v.string(), v.null()),
  severity: v.union(injurySeverity, v.null()),
  injuryStatus: v.union(injuryStatus, v.null()),
  labValues: v.array(labValueView),
  createdAt: v.number(),
  updatedAt: v.number(),
  source: actor,
});

async function sealOpt(
  ctx: MutationCtx,
  userId: Id<'users'>,
  field: 'notes' | 'provider' | 'bodyPart' | 'refRange',
  value: string | undefined,
  max: number,
) {
  const trimmed = value?.trim().slice(0, max);
  return trimmed ? await seal(ctx, userId, 'healthRecords', field, trimmed) : undefined;
}

async function sealLabValues(
  ctx: MutationCtx,
  userId: Id<'users'>,
  items: readonly {
    marker: string;
    value: number | string;
    unit: string;
    refRange?: string;
    flag?: 'low' | 'normal' | 'high';
  }[],
): Promise<StoredLabValue[]> {
  if (items.length > 100) fail('At most 100 lab markers per record.');
  const out: StoredLabValue[] = [];
  for (const item of items) {
    const marker = item.marker.trim().slice(0, 120);
    if (!marker) fail('Each lab value needs a marker name.');
    const unit = item.unit.trim().slice(0, 40);
    const numeric = typeof item.value === 'number';
    if (numeric && !Number.isFinite(item.value)) fail(`Lab value for ${marker} must be finite.`);
    const rawValue = String(item.value).trim().slice(0, 80);
    if (!rawValue) fail(`Lab value for ${marker} cannot be empty.`);
    const refRange = await sealOpt(ctx, userId, 'refRange', item.refRange, 80);
    out.push({
      marker: await seal(ctx, userId, 'healthRecords', 'marker', marker),
      value: await seal(ctx, userId, 'healthRecords', 'value', rawValue),
      ...(numeric ? { numeric: true } : {}),
      unit: unit ? await seal(ctx, userId, 'healthRecords', 'unit', unit) : '',
      ...(refRange ? { refRange } : {}),
      ...(item.flag ? { flag: item.flag } : {}),
    });
  }
  return out;
}

async function openRecord(ctx: Ctx, row: Doc<'healthRecords'>) {
  const labValues = [];
  for (const lv of row.labValues ?? []) {
    const rawValue = (await openField(ctx, row.userId, 'healthRecords', 'value', lv.value)) ?? '';
    const parsed = lv.numeric ? Number(rawValue) : rawValue;
    labValues.push({
      marker: (await openField(ctx, row.userId, 'healthRecords', 'marker', lv.marker)) ?? '',
      value: typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : rawValue,
      unit: (await openField(ctx, row.userId, 'healthRecords', 'unit', lv.unit)) ?? '',
      refRange: (await openField(ctx, row.userId, 'healthRecords', 'refRange', lv.refRange)) ?? null,
      flag: lv.flag ?? null,
    });
  }
  return {
    _id: row._id,
    kind: row.kind,
    date: row.date,
    title: (await openField(ctx, row.userId, 'healthRecords', 'title', row.title)) ?? '',
    notes: (await openField(ctx, row.userId, 'healthRecords', 'notes', row.notes)) ?? null,
    provider: (await openField(ctx, row.userId, 'healthRecords', 'provider', row.provider)) ?? null,
    bodyPart: (await openField(ctx, row.userId, 'healthRecords', 'bodyPart', row.bodyPart)) ?? null,
    severity: row.severity ?? null,
    injuryStatus: row.injuryStatus ?? null,
    labValues,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    source: row.source,
  };
}

export const listHealthRecords = defineQuery(access('medical', 'read'), {
  name: 'list_health_records',
  description:
    'Private health records sealed at rest (bloodwork/lab panels with markers and values, injuries, and medical notes), newest date first. Filter by kind (lab | injury | note), from/to (YYYY-MM-DD), or injuryStatus (active | recovering | resolved). Every agent read is logged in Activity.',
  args: {
    kind: v.optional(healthRecordKind),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    injuryStatus: v.optional(injuryStatus),
    limit: v.optional(v.number()),
  },
  returns: v.array(healthRecordView),
  run: async (ctx, { userId }, a) => {
    if (a.from !== undefined && !isDate(a.from)) fail('from must be YYYY-MM-DD.');
    if (a.to !== undefined && !isDate(a.to)) fail('to must be YYYY-MM-DD.');
    if (a.from && a.to && a.from > a.to) fail('from must be on or before to.');
    const take = Math.max(1, Math.min(Math.round(a.limit ?? 60), 200));
    const newestFirst = a.kind
      ? ctx.db
          .query('healthRecords')
          .withIndex('by_userId_and_kind_and_date', (q) => {
            const base = q.eq('userId', userId).eq('kind', a.kind!);
            if (a.from && a.to) return base.gte('date', a.from).lte('date', a.to);
            if (a.from) return base.gte('date', a.from);
            if (a.to) return base.lte('date', a.to);
            return base;
          })
          .order('desc')
      : ctx.db
          .query('healthRecords')
          .withIndex('by_userId_and_date', (q) => {
            const base = q.eq('userId', userId);
            if (a.from && a.to) return base.gte('date', a.from).lte('date', a.to);
            if (a.from) return base.gte('date', a.from);
            if (a.to) return base.lte('date', a.to);
            return base;
          })
          .order('desc');
    if (!a.injuryStatus) return await Promise.all((await newestFirst.take(take)).map((r) => openRecord(ctx, r)));
    const matching: Doc<'healthRecords'>[] = [];
    let scanned = 0;
    for await (const r of newestFirst) {
      if (r.injuryStatus === a.injuryStatus) matching.push(r);
      if (matching.length >= take || ++scanned >= STATUS_SCAN_MAX) break;
    }
    return await Promise.all(matching.map((r) => openRecord(ctx, r)));
  },
  summarize: (a, r) => {
    const scope =
      a.kind === 'lab'
        ? 'bloodwork records'
        : a.kind === 'injury'
          ? 'injury records'
          : a.kind === 'note'
            ? 'medical notes'
            : 'health records';
    return `looked at your ${scope} (${r.length} ${r.length === 1 ? 'record' : 'records'})`;
  },
});

export const getHealthRecord = defineQuery(access('medical', 'read'), {
  name: 'get_health_record',
  description:
    'Read one private health record (bloodwork, injury or medical note) by id. Agent reads are logged in Activity.',
  args: { recordId: v.id('healthRecords') },
  returns: healthRecordView,
  run: async (ctx, { userId }, { recordId }) => {
    const row = await own(ctx, userId, 'healthRecords', recordId);
    return await openRecord(ctx, row);
  },
  summarize: () => 'looked at one of your health records',
});

export const addHealthRecord = defineMutation(access('medical', 'write', MEDICAL_WRITE_OPT_IN), {
  name: 'add_health_record',
  description:
    'Add a private health record sealed at rest: kind (lab | injury | note), date (YYYY-MM-DD), title, optional provider (lab or doctor), notes, labValues (array of { marker, value, unit, refRange?, flag?: low|normal|high }), and for injuries bodyPart, severity (mild|moderate|severe) and injuryStatus (active|recovering|resolved).',
  args: {
    kind: healthRecordKind,
    date: v.string(),
    title: v.string(),
    notes: v.optional(v.string()),
    provider: v.optional(v.string()),
    bodyPart: v.optional(v.string()),
    severity: v.optional(injurySeverity),
    injuryStatus: v.optional(injuryStatus),
    labValues: v.optional(v.array(labValueArg)),
  },
  audit: true,
  returns: v.id('healthRecords'),
  run: async (ctx, { userId, actor }, a) => {
    if (!isDate(a.date)) fail('date must be YYYY-MM-DD.');
    const title = a.title.trim().slice(0, 200);
    if (!title) fail('Write a title for this record.');
    const sealedTitle = await seal(ctx, userId, 'healthRecords', 'title', title);
    const notes = await sealOpt(ctx, userId, 'notes', a.notes, 4000);
    const provider = await sealOpt(ctx, userId, 'provider', a.provider, 160);
    const bodyPart = await sealOpt(ctx, userId, 'bodyPart', a.bodyPart, 120);
    const labValues = a.labValues?.length ? await sealLabValues(ctx, userId, a.labValues) : undefined;
    const now = Date.now();
    return await ctx.db.insert('healthRecords', {
      userId,
      kind: a.kind,
      date: a.date,
      title: sealedTitle,
      ...(notes ? { notes } : {}),
      ...(provider ? { provider } : {}),
      ...(bodyPart ? { bodyPart } : {}),
      ...(a.severity ? { severity: a.severity } : {}),
      ...(a.injuryStatus ? { injuryStatus: a.injuryStatus } : a.kind === 'injury' ? { injuryStatus: 'active' } : {}),
      ...(labValues ? { labValues } : {}),
      createdAt: now,
      updatedAt: now,
      source: actor,
    });
  },
  summarize: (a) => `added a ${KIND_WORD[a.kind]} for ${dayLabel(a.date)}`,
  touches: (_a, id) => [id],
});

export const updateHealthRecord = defineMutation(access('medical', 'write', MEDICAL_WRITE_OPT_IN), {
  name: 'update_health_record',
  description:
    'Update a private health record (date, title, notes, provider, bodyPart, severity, injuryStatus, or labValues). Pass null to clear optional fields.',
  args: {
    recordId: v.id('healthRecords'),
    date: v.optional(v.string()),
    title: v.optional(v.string()),
    notes: v.optional(v.union(v.string(), v.null())),
    provider: v.optional(v.union(v.string(), v.null())),
    bodyPart: v.optional(v.union(v.string(), v.null())),
    severity: v.optional(v.union(injurySeverity, v.null())),
    injuryStatus: v.optional(v.union(injuryStatus, v.null())),
    labValues: v.optional(v.array(labValueArg)),
  },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, a) => {
    const row = await own(ctx, userId, 'healthRecords', a.recordId);
    if (a.date !== undefined && !isDate(a.date)) fail('date must be YYYY-MM-DD.');
    const patch: Partial<{
      date: string;
      title: string;
      notes: string | undefined;
      provider: string | undefined;
      bodyPart: string | undefined;
      severity: 'mild' | 'moderate' | 'severe' | undefined;
      injuryStatus: 'active' | 'recovering' | 'resolved' | undefined;
      labValues: StoredLabValue[] | undefined;
      updatedAt: number;
    }> = { updatedAt: Date.now() };
    if (a.date !== undefined) patch.date = a.date;
    if (a.title !== undefined) {
      const title = a.title.trim().slice(0, 200);
      if (!title) fail('Write a title for this record.');
      patch.title = await seal(ctx, userId, 'healthRecords', 'title', title);
    }
    if (a.notes !== undefined)
      patch.notes = a.notes === null ? undefined : await sealOpt(ctx, userId, 'notes', a.notes, 4000);
    if (a.provider !== undefined)
      patch.provider = a.provider === null ? undefined : await sealOpt(ctx, userId, 'provider', a.provider, 160);
    if (a.bodyPart !== undefined)
      patch.bodyPart = a.bodyPart === null ? undefined : await sealOpt(ctx, userId, 'bodyPart', a.bodyPart, 120);
    if (a.severity !== undefined) patch.severity = a.severity ?? undefined;
    if (a.injuryStatus !== undefined) patch.injuryStatus = a.injuryStatus ?? undefined;
    if (a.labValues !== undefined)
      patch.labValues = a.labValues.length ? await sealLabValues(ctx, userId, a.labValues) : undefined;
    await ctx.db.patch(row._id, patch);
    return null;
  },
  summarize: async (a, _r, look) => {
    const row = await look.get(a.recordId);
    return row ? `updated a ${KIND_WORD[row.kind]}` : 'updated a health record';
  },
  touches: (a) => [a.recordId],
});

export const deleteHealthRecord = defineMutation(access('medical', 'write', MEDICAL_WRITE_OPT_IN), {
  name: 'delete_health_record',
  description: 'Delete a private health record (bloodwork, injury or medical note).',
  args: { recordId: v.id('healthRecords') },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { recordId }) => {
    const row = await own(ctx, userId, 'healthRecords', recordId);
    await ctx.db.delete(row._id);
    return null;
  },
  summarize: async (a, _r, look) => {
    const row = await look.get(a.recordId);
    return row ? `deleted a ${KIND_WORD[row.kind]} from ${dayLabel(row.date)}` : 'deleted a health record';
  },
});
