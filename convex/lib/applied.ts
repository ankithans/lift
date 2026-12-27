import type { MutationCtx } from '../_generated/server';

const applied = (ctx: MutationCtx, name: string) =>
  ctx.db
    .query('appliedVersions')
    .withIndex('by_name', (q) => q.eq('name', name))
    .unique();

export const isApplied = async (ctx: MutationCtx, name: string, version: string) =>
  (await applied(ctx, name))?.version === version;

export async function setApplied(ctx: MutationCtx, name: string, version: string) {
  const row = await applied(ctx, name);
  if (row) await ctx.db.patch(row._id, { version });
  else await ctx.db.insert('appliedVersions', { name, version });
}
