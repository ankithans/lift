import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation, internalQuery } from './_generated/server';
import { isSealed, seal, SECRET_FIELDS, type SecretTable } from './lib/vault';

const TABLES = Object.keys(SECRET_FIELDS) as SecretTable[];
const tableArg = v.union(...TABLES.map((t) => v.literal(t)));

const plainFields = (table: SecretTable, row: Doc<SecretTable>) =>
  SECRET_FIELDS[table].filter((f) => !isSealed(row[f]));

export const migrate = internalMutation({
  args: { table: v.optional(tableArg), cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ table: v.string(), sealed: v.number(), next: v.union(v.string(), v.null()) }),
  handler: async (ctx, args) => {
    const table = args.table ?? TABLES[0];
    const page = await ctx.db.query(table).paginate({ cursor: args.cursor ?? null, numItems: 50 });
    let sealed = 0;
    for (const row of page.page) {
      const patch: { accessToken?: string; refreshToken?: string } = {};
      for (const f of plainFields(table, row)) {
        patch[f] = await seal(ctx, row.userId, table, f, row[f]);
        sealed++;
      }
      if (Object.keys(patch).length) await ctx.db.patch(row._id, patch);
    }
    const following = TABLES[TABLES.indexOf(table) + 1] ?? null;
    const next = page.isDone ? following : table;
    if (next)
      await ctx.scheduler.runAfter(0, internal.vault.migrate, {
        table: next,
        cursor: page.isDone ? null : page.continueCursor,
      });
    return { table, sealed, next };
  },
});

export const audit = internalQuery({
  args: {},
  returns: v.array(v.object({ table: v.string(), rows: v.number(), plaintextFields: v.number() })),
  handler: async (ctx) => {
    const out = [];
    for (const table of TABLES) {
      let rows = 0;
      let plaintextFields = 0;
      for await (const row of ctx.db.query(table)) {
        rows++;
        plaintextFields += plainFields(table, row).length;
      }
      out.push({ table, rows, plaintextFields });
    }
    let rows = 0;
    let plaintextFields = 0;
    for await (const row of ctx.db.query('items')) {
      rows++;
      const values = [row.title, row.summary, ...row.links.map((l) => (l.kind === 'url' ? l.url : undefined))];
      plaintextFields += values.filter((x) => x !== undefined && !isSealed(x)).length;
    }
    out.push({ table: 'items', rows, plaintextFields });
    let medicalRows = 0;
    let medicalPlain = 0;
    for await (const row of ctx.db.query('healthRecords')) {
      medicalRows++;
      const labFields = (row.labValues ?? []).flatMap((lv) => [lv.marker, lv.value, lv.unit, lv.refRange]);
      const values = [row.title, row.notes, row.provider, row.bodyPart, ...labFields];
      medicalPlain += values.filter((x) => x !== undefined && !isSealed(x)).length;
    }
    out.push({ table: 'healthRecords', rows: medicalRows, plaintextFields: medicalPlain });
    let noteRows = 0;
    let notePlain = 0;
    for await (const row of ctx.db.query('notes')) {
      noteRows++;
      notePlain += [row.title, row.body, row.win, row.change, row.snippet, row.image].filter(
        (x) => x !== undefined && !isSealed(x),
      ).length;
    }
    out.push({ table: 'notes', rows: noteRows, plaintextFields: notePlain });
    return out;
  },
});
