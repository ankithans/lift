import type { Doc, Id, TableNames } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import schema from '../schema';
import { REDACTED_FIELDS } from './owned';
import type { Look } from './sentence';
import { fail } from './util';

type Db = MutationCtx['db'];
type Row = Record<string, unknown>;

export const UNDO_WINDOW_MS = 24 * 3600_000;
export const KEEP_CHANGES_MS = 48 * 3600_000;
const MAX_CHANGES = 400;
const MAX_ROW_CHARS = 400_000;

const TABLES: readonly TableNames[] = Object.keys(schema.tables).filter((t): t is TableNames => t in schema.tables);

export const UNDOABLE_TABLES: ReadonlySet<string> = new Set([
  'profiles',
  'exercises',
  'programs',
  'programDays',
  'programExercises',
  'workouts',
  'restTimers',
  'workoutExercises',
  'sets',
  'exerciseStats',
  'bodyMetrics',
  'bodyMetricTargets',
  'progressPhotos',
  'nutritionTargets',
  'nutritionEntries',
  'healthRecords',
  'areas',
  'rhythmBlocks',
  'planDays',
  'screenLinks',
  'items',
  'habits',
  'habitCheckins',
  'notes',
  'noteTerms',
] satisfies TableNames[]);

const UNRECORDED: ReadonlySet<string> = new Set(['userKeys'] satisfies TableNames[]);

export const NOT_UNDOABLE = {
  outside: "It changed a connection or a link, which can't be put back from here.",
  nothing: 'Nothing changed, so there is nothing to undo.',
  large: 'It changed too much to undo in one step.',
  gone: 'What this changed is no longer there, so there is nothing to put back.',
  external: 'It happened outside Lift, so Lift cannot take it back.',
} as const;

export type Change = { table: TableNames; docId: string; before: Row | null; after: Row | null };

type Entry = { table: TableNames; id: string; before: Doc<TableNames> | null };

export function tableOf(db: Pick<Db, 'normalizeId'>, id: string): TableNames | null {
  return TABLES.find((t) => db.normalizeId(t, id) !== null) ?? null;
}

const asTable = (name: string): TableNames | null => TABLES.find((t) => t === name) ?? null;

const NOT_IN_SNAPSHOTS: ReadonlySet<string> = new Set([...REDACTED_FIELDS, 'countedBy']);

function clean(doc: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(doc)) if (!k.startsWith('_') && !NOT_IN_SNAPSHOTS.has(k)) out[k] = v;
  return out;
}

const hasSecret = (doc: Row) => Object.keys(doc).some((k) => REDACTED_FIELDS.has(k));

export function stable(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (value instanceof ArrayBuffer) return `bytes:${[...new Uint8Array(value)].join(',')}`;
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stable(Reflect.get(value, k))}`).join(',')}}`;
  }
  return JSON.stringify(String(value));
}

const same = (a: Row | null, b: Row | null) => stable(a) === stable(b);

function isDocOf<T extends TableNames>(value: unknown, id: Id<T>): value is Doc<T> {
  return typeof value === 'object' && value !== null && Reflect.get(value, '_id') === id;
}

const RAW = new WeakMap<Db, Db>();

export const unrecorded = (db: Db): Db => RAW.get(db) ?? db;

export class Recorder {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly raw: Db) {}

  private async note(table: TableNames | null, id: string) {
    if (this.entries.has(id)) return;
    const t = table ?? tableOf(this.raw, id);
    const nid = t ? this.raw.normalizeId(t, id) : null;
    if (!t || !nid) return;
    this.entries.set(id, { table: t, id, before: await this.raw.get(nid) });
  }

  private async noteCall(method: 'patch' | 'replace' | 'delete', args: unknown[]) {
    const withTable = method === 'delete' ? args.length === 2 : args.length === 3;
    const table = withTable ? asTable(String(args[0])) : null;
    await this.note(table, String(withTable ? args[1] : args[0]));
  }

  db(): Db {
    const raw = this.raw;
    const recorded = new Proxy(raw, {
      get: (target, prop) => {
        if (prop === 'insert')
          return async (...args: unknown[]) => {
            const id: unknown = await Reflect.apply(target.insert, target, args);
            const table = asTable(String(args[0]));
            if (table && !UNRECORDED.has(table) && typeof id === 'string' && !this.entries.has(id))
              this.entries.set(id, { table, id, before: null });
            return id;
          };
        if (prop === 'patch' || prop === 'replace' || prop === 'delete') {
          const method = prop;
          return async (...args: unknown[]) => {
            await this.noteCall(method, args);
            return await Reflect.apply(target[method], target, args);
          };
        }
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    RAW.set(recorded, raw);
    return recorded;
  }

  look(userId: Id<'users'>): Look {
    const get = async <T extends TableNames>(id: Id<T>) => {
      const before: unknown = this.entries.get(id)?.before;
      if (isDocOf(before, id)) return before;
      return await this.raw.get(id);
    };
    return {
      get,
      planDay: async (date) => {
        const now = await this.raw
          .query('planDays')
          .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).eq('date', date))
          .first();
        return now ? await get(now._id) : null;
      },
      rhythm: async (key) => {
        const id = this.raw.normalizeId('rhythmBlocks', key);
        return id ? await get(id) : null;
      },
    };
  }

  async changes(): Promise<Change[]> {
    const out: Change[] = [];
    for (const e of this.entries.values()) {
      const nid = this.raw.normalizeId(e.table, e.id);
      const after = nid ? await this.raw.get(nid) : null;
      const before = e.before ? clean(e.before) : null;
      const now = after ? clean(after) : null;
      if (same(before, now)) continue;
      out.push({
        table: e.table,
        docId: e.id,
        before: e.before && !after && hasSecret(e.before) ? { secret: true } : before,
        after: now,
      });
    }
    return out;
  }
}

export function undoBlocker(changes: Change[]): string | null {
  if (changes.length === 0) return NOT_UNDOABLE.nothing;
  if (changes.length > MAX_CHANGES) return NOT_UNDOABLE.large;
  for (const c of changes) {
    if (!UNDOABLE_TABLES.has(c.table)) return NOT_UNDOABLE.outside;
    if (c.before && 'secret' in c.before) return NOT_UNDOABLE.outside;
    if (stable(c.before).length + stable(c.after).length > MAX_ROW_CHARS) return NOT_UNDOABLE.large;
  }
  return null;
}

export async function storeChanges(
  ctx: MutationCtx,
  userId: Id<'users'>,
  activityId: Id<'activity'>,
  at: number,
  changes: Change[],
) {
  for (const c of changes) {
    await ctx.db.insert('activityChanges', {
      userId,
      activityId,
      table: c.table,
      docId: c.docId,
      at,
      ...(c.before ? { before: c.before } : {}),
      ...(c.after ? { after: c.after } : {}),
    });
  }
}

function remapIds(value: unknown, ids: Map<string, string>): unknown {
  if (typeof value === 'string') return ids.get(value) ?? value;
  if (Array.isArray(value)) return value.map((v) => remapIds(v, ids));
  if (value && typeof value === 'object' && !(value instanceof ArrayBuffer)) return remapRow({ ...value }, ids);
  return value;
}

function remapRow<R extends Row>(row: R, ids: Map<string, string>): R {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) out[k] = remapIds(v, ids);
  return out as R;
}

function keyed(value: unknown): Map<string, unknown> | null {
  if (!Array.isArray(value)) return null;
  const out = new Map<string, unknown>();
  for (const item of value) {
    const key: unknown = item && typeof item === 'object' ? Reflect.get(item, 'key') : undefined;
    if (typeof key !== 'string' || out.has(key)) return null;
    out.set(key, item);
  }
  return out;
}

const startOf = (item: unknown): unknown => (item && typeof item === 'object' ? Reflect.get(item, 'start') : undefined);

function mergeKeyed(before: unknown, after: unknown, now: unknown): unknown[] | null {
  const b = keyed(before ?? []);
  const a = keyed(after ?? []);
  const n = keyed(now ?? []);
  if (!b || !a || !n) return null;
  const out = new Map(n);
  for (const key of new Set([...b.keys(), ...a.keys()])) {
    const was = b.get(key);
    if (stable(was) === stable(a.get(key))) continue;
    if (stable(n.get(key)) !== stable(a.get(key))) return null;
    if (was === undefined) out.delete(key);
    else out.set(key, was);
  }
  const list = [...out.values()];
  const starts = list.map(startOf);
  if (starts.every((x) => typeof x === 'number')) list.sort((x, y) => Number(startOf(x)) - Number(startOf(y)));
  return list;
}

function revertFields(before: Row, after: Row, now: Row): Row | null {
  const patch: Row = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (stable(before[key]) === stable(after[key])) continue;
    if (stable(now[key]) === stable(after[key])) {
      patch[key] = before[key];
      continue;
    }
    const merged = mergeKeyed(before[key], after[key], now[key]);
    if (!merged) return null;
    patch[key] = merged;
  }
  return patch;
}

function withoutAddedItems(db: Pick<Db, 'normalizeId'>, after: Row, now: Row): Row | null {
  const before: Row = { ...after };
  for (const [field, value] of Object.entries(after)) {
    const items = keyed(value);
    if (!items || items.size === 0) continue;
    before[field] = [...items].filter(([key]) => tableOf(db, key) !== null).map(([, item]) => item);
  }
  const patch = revertFields(before, after, now);
  return patch && Object.keys(patch).length > 0 ? patch : null;
}

export type Stored = Doc<'activityChanges'>;

type Step =
  | { kind: 'restore'; table: TableNames; row: Stored }
  | { kind: 'revert'; id: Id<TableNames>; patch: Row }
  | { kind: 'remove'; id: Id<TableNames> };

async function childrenOf(ctx: MutationCtx, table: TableNames, id: string): Promise<string[]> {
  const out: { _id: string }[] = [];
  const program = ctx.db.normalizeId('programs', id);
  const day = ctx.db.normalizeId('programDays', id);
  const workout = ctx.db.normalizeId('workouts', id);
  const exercise = ctx.db.normalizeId('workoutExercises', id);
  if (table === 'programs' && program)
    out.push(
      ...(await ctx.db
        .query('programDays')
        .withIndex('by_programId_and_order', (q) => q.eq('programId', program))
        .take(100)),
    );
  if (table === 'programDays' && day)
    out.push(
      ...(await ctx.db
        .query('programExercises')
        .withIndex('by_programDayId_and_order', (q) => q.eq('programDayId', day))
        .take(100)),
    );
  if (table === 'workouts' && workout)
    out.push(
      ...(await ctx.db
        .query('sets')
        .withIndex('by_workoutId', (q) => q.eq('workoutId', workout))
        .take(400)),
      ...(await ctx.db
        .query('workoutExercises')
        .withIndex('by_workoutId_and_order', (q) => q.eq('workoutId', workout))
        .take(100)),
      ...(await ctx.db
        .query('restTimers')
        .withIndex('by_workoutId', (q) => q.eq('workoutId', workout))
        .take(1)),
    );
  if (table === 'workoutExercises' && exercise)
    out.push(
      ...(await ctx.db
        .query('sets')
        .withIndex('by_workoutExerciseId_and_order', (q) => q.eq('workoutExerciseId', exercise))
        .take(100)),
    );
  return out.map((d) => d._id);
}

const restOfRow = (row: unknown) =>
  stable([Reflect.get(Object(row), 'restEndsAt'), Reflect.get(Object(row), 'restTotalSec')]);

async function hasTimer(ctx: MutationCtx, workoutId: string) {
  const id = ctx.db.normalizeId('workouts', workoutId);
  const timers = ctx.db.query('restTimers');
  return id !== null && (await timers.withIndex('by_workoutId', (q) => q.eq('workoutId', id)).first()) !== null;
}

async function workoutOfTimerIsBack(ctx: MutationCtx, rows: Stored[], timer: Stored) {
  const id = ctx.db.normalizeId('workouts', String(Reflect.get(Object(timer.before), 'workoutId')));
  return id !== null && (rows.some((r) => r.docId === id && !r.after) || (await ctx.db.get(id)) !== null);
}

export async function planUndo(ctx: MutationCtx, rows: Stored[]): Promise<{ conflict: Stored } | { steps: Step[] }> {
  const steps: Step[] = [];
  const created = new Set(rows.filter((r) => !r.before && r.after).map((r) => r.docId));
  for (const row of rows) {
    const table = asTable(row.table);
    if (!table) continue;
    if (row.before && !row.after) {
      if (table === 'restTimers' && !(await workoutOfTimerIsBack(ctx, rows, row))) fail(NOT_UNDOABLE.gone);
      steps.push({ kind: 'restore', table, row });
      continue;
    }
    const id = ctx.db.normalizeId(table, row.docId);
    const now = id ? await ctx.db.get(id) : null;
    if (!now && table === 'restTimers') return { conflict: row };
    if (!id || !now) continue;
    if (!row.before) {
      if (!same(clean(now), row.after ?? null)) {
        const patch = withoutAddedItems(ctx.db, row.after ?? {}, clean(now));
        if (!patch) return { conflict: row };
        steps.push({ kind: 'revert', id, patch });
        continue;
      }
      if ((await childrenOf(ctx, table, row.docId)).some((child) => !created.has(child))) return { conflict: row };
      steps.push({ kind: 'remove', id });
      continue;
    }
    if (table === 'workouts' && restOfRow(row.before) !== restOfRow(row.after) && (await hasTimer(ctx, row.docId)))
      return { conflict: row };
    const patch = revertFields(row.before, row.after ?? {}, clean(now));
    if (!patch) return { conflict: row };
    steps.push({ kind: 'revert', id, patch });
  }
  if (steps.length === 0) fail(NOT_UNDOABLE.gone);
  return { steps };
}

const REPOINT_ROWS = 1000;

async function repointChanges(ctx: MutationCtx, userId: Id<'users'>, ids: Map<string, string>) {
  const pending = await ctx.db
    .query('activityChanges')
    .withIndex('by_userId_and_at', (q) => q.eq('userId', userId).gte('at', Date.now() - UNDO_WINDOW_MS))
    .order('desc')
    .take(REPOINT_ROWS);
  for (const row of pending) {
    const docId = ids.get(row.docId) ?? row.docId;
    const before: unknown = remapIds(row.before, ids);
    const after: unknown = remapIds(row.after, ids);
    if (stable([docId, before, after]) === stable([row.docId, row.before, row.after])) continue;
    await ctx.db.patch(row._id, { docId, ...(row.before ? { before } : {}), ...(row.after ? { after } : {}) });
  }
}

const patchDoc = (db: Db, id: Id<TableNames>, value: Row): Promise<void> => Reflect.apply(db.patch, db, [id, value]);

export async function applyUndo(ctx: MutationCtx, steps: Step[]): Promise<string[]> {
  const ids = new Map<string, string>();
  const restored: { id: Id<TableNames>; row: Stored }[] = [];
  const touched: string[] = [];
  for (const step of steps) {
    if (step.kind !== 'restore') continue;
    const id = await ctx.db.insert(step.table, step.row.before);
    ids.set(step.row.docId, id);
    restored.push({ id, row: step.row });
    touched.push(id);
  }
  for (const r of restored) {
    const fixed = remapRow(r.row.before, ids);
    if (stable(fixed) !== stable(r.row.before)) await ctx.db.replace(r.id, fixed);
  }
  if (restored.length > 0) await repointChanges(ctx, restored[0].row.userId, ids);
  for (const step of steps) {
    if (step.kind === 'revert') {
      await patchDoc(ctx.db, step.id, remapRow(step.patch, ids));
      touched.push(step.id);
    } else if (step.kind === 'remove') {
      await ctx.db.delete(step.id);
    }
  }
  return touched;
}
