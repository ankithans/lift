import { v } from 'convex/values';
import { mutation, query, type QueryCtx } from './_generated/server';
import { getProfile } from './core/profile';
import { sha256Hex } from './lib/crypto';
import { boardView, buildBoard, checkedClock } from './partners/board';
import { nameOf } from './partners/gate';
import { MAX_DISPLAY_PEOPLE } from './partners/model';

const SEEN_EVERY_MS = 5 * 60_000;

async function displayOf(ctx: QueryCtx, token: string) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  const tokenHash = await sha256Hex(token);
  return await ctx.db
    .query('partnerDisplays')
    .withIndex('by_tokenHash', (q) => q.eq('tokenHash', tokenHash))
    .unique();
}

export const view = query({
  args: { token: v.string(), at: v.number() },
  returns: v.union(
    v.null(),
    v.object({
      name: v.string(),
      owner: v.string(),
      timezone: v.string(),
      updatedAt: v.number(),
      board: boardView,
    }),
  ),
  handler: async (ctx, { token, at }) => {
    const display = await displayOf(ctx, token);
    if (!display) return null;
    const profile = await getProfile(ctx, display.userId);
    return {
      name: display.name,
      owner: await nameOf(ctx, display.userId),
      timezone: profile?.timezone ?? 'UTC',
      updatedAt: Date.now(),
      board: await buildBoard(ctx, display.userId, checkedClock(at), {
        ...(display.partnerIds ? { partnerIds: display.partnerIds } : {}),
        seats: MAX_DISPLAY_PEOPLE,
      }),
    };
  },
});

export const seen = mutation({
  args: { token: v.string() },
  returns: v.null(),
  handler: async (ctx, { token }) => {
    const display = await displayOf(ctx, token);
    if (!display || (display.seenAt ?? 0) > Date.now() - SEEN_EVERY_MS) return null;
    await ctx.db.patch(display._id, { seenAt: Date.now() });
    return null;
  },
});
