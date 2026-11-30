/**
 * The display screen's remote, as commands, so the web, the native app (mobile/) and agents
 * share one door. The screen itself (convex/screenView.ts) opens by its secret link.
 */
import { v, type ObjectType } from 'convex/values';
import { internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { defineAction, defineMutation, defineQuery } from '../lib/commands';
import { randomUrlSafe } from '../lib/crypto';
import { fail } from '../lib/util';

const appUrl = () => (process.env.SITE_URL ?? 'https://lift.ankithans.com').replace(/\/$/, '');

export const modeV = v.union(v.literal('clock'), v.literal('day'), v.literal('week'));
const toneV = v.union(v.literal('focus'), v.literal('call'), v.literal('gym'), v.literal('dnd'), v.literal('custom'));

/** A user's current screen link and its remote-control state, if any. */
export async function screenLinkOf(ctx: QueryCtx, userId: Id<'users'>) {
  const link = await ctx.db
    .query('screenLinks')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .first();
  if (!link) return null;
  return {
    token: link.token,
    createdAt: link.createdAt,
    mode: link.mode ?? null,
    cycleSec: link.cycleSec ?? null,
    dim: link.dim ?? false,
    note: link.note ?? null,
    noteTone: link.noteTone ?? null,
    noteSince: link.noteSince ?? null,
    noteUntil: link.noteUntil ?? null,
    fullscreen: link.fullscreen ?? false,
    seenAt: link.seenAt ?? null,
    seenMode: link.seenMode ?? null,
    seenFullscreen: link.seenFullscreen ?? false,
  };
}

const controlArgs = {
  mode: v.optional(modeV),
  cycleSec: v.optional(v.union(v.number(), v.null())),
  dim: v.optional(v.boolean()),
  note: v.optional(v.union(v.string(), v.null())),
  noteTone: v.optional(toneV),
  /** Epoch ms the note ends; null = until cleared. */
  noteUntil: v.optional(v.union(v.number(), v.null())),
  fullscreen: v.optional(v.boolean()),
  /** Reload every open screen now. */
  reload: v.optional(v.boolean()),
};

async function controlScreen(ctx: MutationCtx, userId: Id<'users'>, a: ObjectType<typeof controlArgs>) {
  const link = await ctx.db
    .query('screenLinks')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .first();
  if (!link) fail('Create a screen link first');
  await ctx.db.patch(link._id, {
    ...(a.mode !== undefined ? { mode: a.mode } : {}),
    ...(a.cycleSec !== undefined
      ? { cycleSec: a.cycleSec === null ? undefined : Math.max(10, Math.min(3600, Math.round(a.cycleSec))) }
      : {}),
    ...(a.dim !== undefined ? { dim: a.dim } : {}),
    ...(a.note !== undefined
      ? (() => {
          const text = a.note?.replace(/\s+/g, ' ').trim().slice(0, 140) || undefined;
          // Clearing the note clears its type and timing too.
          if (!text) return { note: undefined, noteTone: undefined, noteSince: undefined, noteUntil: undefined };
          return {
            note: text,
            noteTone: a.noteTone ?? 'custom',
            noteSince: link.note === text ? (link.noteSince ?? Date.now()) : Date.now(),
          };
        })()
      : {}),
    ...(a.noteUntil !== undefined ? { noteUntil: a.noteUntil === null ? undefined : a.noteUntil } : {}),
    ...(a.fullscreen !== undefined ? { fullscreen: a.fullscreen } : {}),
    ...(a.reload ? { reloadAt: Date.now() } : {}),
    controlAt: Date.now(),
  });
}

export const getScreenLink = defineQuery({
  name: 'get_screen_link',
  description:
    "The user's display-screen link (a wall or TV view of their plan, opened at `url` with no sign-in) and what the remote has it showing: mode (clock | day | week | null = cycle), cycleSec, dim, a status note (note, noteTone focus|call|gym|dnd|custom, noteUntil epoch ms), fullscreen, and when an open screen last checked in (seenAt). null when there is no link.",
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      url: v.string(),
      token: v.string(),
      createdAt: v.number(),
      mode: v.union(v.null(), v.literal('clock'), v.literal('day'), v.literal('week')),
      cycleSec: v.union(v.null(), v.number()),
      dim: v.boolean(),
      note: v.union(v.null(), v.string()),
      noteTone: v.union(
        v.null(),
        v.literal('focus'),
        v.literal('call'),
        v.literal('gym'),
        v.literal('dnd'),
        v.literal('custom'),
      ),
      noteSince: v.union(v.null(), v.number()),
      noteUntil: v.union(v.null(), v.number()),
      fullscreen: v.boolean(),
      seenAt: v.union(v.null(), v.number()),
      seenMode: v.union(v.null(), v.string()),
      seenFullscreen: v.boolean(),
    }),
  ),
  run: async (ctx, { userId }) => {
    const link = await screenLinkOf(ctx, userId);
    return link ? { ...link, url: `${appUrl()}/screen/${link.token}` } : null;
  },
});

export const createScreenLink = defineAction({
  name: 'create_screen_link',
  description:
    'Make a new display-screen link (any old link stops working) and return its url. Open the url on a monitor or TV.',
  args: {},
  returns: v.object({ url: v.string() }),
  run: async (ctx, { userId }) => {
    const token = randomUrlSafe(24);
    await ctx.runMutation(internal.screen.store, { userId, token });
    return { url: `${appUrl()}/screen/${token}` };
  },
  summarize: () => 'Made a new display-screen link',
});

export const revokeScreenLink = defineMutation({
  name: 'revoke_screen_link',
  description: "Turn off the user's display-screen link; open screens stop showing the plan. Only when the user asks.",
  args: {},
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }) => {
    for (const old of await ctx.db
      .query('screenLinks')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .take(10))
      await ctx.db.delete(old._id);
    return null;
  },
  summarize: () => 'Turned off the display-screen link',
});

export const controlScreenTool = defineMutation({
  name: 'control_screen',
  description:
    'Remote-control every open display screen: mode (clock | day | week), cycleSec (null stops cycling), dim, fullscreen, reload, and a status note (note; null clears it) with noteTone (focus | call | gym | dnd | custom) and noteUntil (epoch ms; null = until cleared).',
  args: controlArgs,
  returns: v.null(),
  run: async (ctx, { userId }, args) => {
    await controlScreen(ctx, userId, args);
    return null;
  },
  summarize: (a) =>
    a.note
      ? `Set the screen's status to “${a.note}”`
      : a.mode
        ? `Showed ${a.mode} on the screen`
        : 'Changed the display screen',
});
