import { v } from 'convex/values';
import { internalMutation } from './_generated/server';

export const retireScreenDim = internalMutation({
  args: {},
  returns: v.object({ changed: v.number() }),
  handler: async (ctx) => {
    let changed = 0;
    for (const link of await ctx.db.query('screenLinks').take(500)) {
      if (link.dim === undefined) continue;
      await ctx.db.patch(link._id, {
        dim: undefined,
        ...(link.dim && link.brightness === undefined ? { brightness: 30 } : {}),
      });
      changed++;
    }
    return { changed };
  },
});
