/**
 * The display screen's remote, as commands, so the web, the native app (mobile/) and agents
 * share one door. The screen itself (convex/screenView.ts) opens by its secret link.
 */
import { v, type ObjectType } from 'convex/values';
import { internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { access } from '../lib/access';
import { defineAction, defineMutation, defineQuery } from '../lib/commands';
import { randomUrlSafe } from '../lib/crypto';
import { fail } from '../lib/util';
import { noteTone, screenMode, screenTheme, type ScreenMode } from '../planner/model';

const appUrl = () => (process.env.SITE_URL ?? 'https://lift.ankithans.com').replace(/\/$/, '');

const DEFAULT_CYCLE: ScreenMode[] = ['clock', 'day', 'week'];

export async function presenceOf(ctx: QueryCtx, linkId: Id<'screenLinks'>, kind: 'screen' | 'host') {
  return await ctx.db
    .query('screenPresence')
    .withIndex('by_linkId_and_kind', (q) => q.eq('linkId', linkId).eq('kind', kind))
    .unique();
}

export async function dropScreenLinks(ctx: MutationCtx, userId: Id<'users'>) {
  for (const old of await ctx.db
    .query('screenLinks')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .take(10)) {
    for (const p of await ctx.db
      .query('screenPresence')
      .withIndex('by_linkId_and_kind', (q) => q.eq('linkId', old._id))
      .take(10))
      await ctx.db.delete(p._id);
    await ctx.db.delete(old._id);
  }
}

/** A user's current screen link and its remote-control state, if any. */
export async function screenLinkOf(ctx: QueryCtx, userId: Id<'users'>) {
  const link = await ctx.db
    .query('screenLinks')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .first();
  if (!link) return null;
  const seen = await presenceOf(ctx, link._id, 'screen');
  const host = await presenceOf(ctx, link._id, 'host');
  return {
    token: link.token,
    createdAt: link.createdAt,
    mode: link.mode ?? null,
    cycleSec: link.cycleSec ?? null,
    cycleModes: link.cycleModes ?? DEFAULT_CYCLE,
    brightness: link.brightness ?? null,
    theme: link.theme ?? 'dark',
    note: link.note ?? null,
    noteTone: link.noteTone ?? null,
    noteSince: link.noteSince ?? null,
    noteUntil: link.noteUntil ?? null,
    fullscreen: link.fullscreen ?? false,
    seenAt: seen?.at ?? null,
    seenMode: seen?.mode ?? null,
    seenFullscreen: seen?.fullscreen ?? false,
    hostSeenAt: host?.at ?? null,
    hostBrightness: host?.brightness ?? null,
  };
}

const controlArgs = {
  mode: v.optional(screenMode),
  cycleSec: v.optional(v.union(v.number(), v.null())),
  cycleModes: v.optional(v.array(screenMode)),
  brightness: v.optional(v.number()),
  theme: v.optional(screenTheme),
  note: v.optional(v.union(v.string(), v.null())),
  noteTone: v.optional(noteTone),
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
    ...(a.cycleModes !== undefined ? { cycleModes: a.cycleModes.length ? [...new Set(a.cycleModes)] : undefined } : {}),
    ...(a.brightness !== undefined ? { brightness: Math.max(0, Math.min(100, Math.round(a.brightness))) } : {}),
    ...(a.theme !== undefined ? { theme: a.theme } : {}),
    ...(a.note !== undefined
      ? (() => {
          const text = a.note?.replace(/\s+/g, ' ').trim().slice(0, 140) || undefined;
          // Clearing the note clears its type and timing too.
          if (!text) return { note: undefined, noteTone: undefined, noteSince: undefined, noteUntil: undefined };
          return {
            note: text,
            noteTone: a.noteTone ?? 'custom',
            noteSince: link.note === text ? (link.noteSince ?? Date.now()) : Date.now(),
            ...(link.note === text ? {} : { noteUntil: undefined }),
          };
        })()
      : {}),
    ...(a.noteUntil !== undefined ? { noteUntil: a.noteUntil === null ? undefined : a.noteUntil } : {}),
    ...(a.fullscreen !== undefined ? { fullscreen: a.fullscreen } : {}),
    ...(a.reload ? { reloadAt: Date.now() } : {}),
    controlAt: Date.now(),
  });
}

export const getScreenLink = defineQuery(access('screen', 'read'), {
  name: 'get_screen_link',
  description:
    "The user's display-screen link (a wall or TV view of their plan and health, opened at `url` with no sign-in) and what the remote has it showing: mode (clock | day | week | health | recovery | sleep | strain | trends | training | focus), cycleSec and the cycleModes it rotates through, brightness 0–100 (hostBrightness is what the monitor itself reports when a screen host drives it; hostSeenAt when that host last checked in), theme (auto | dark | light), a status note (note, noteTone focus|call|gym|dnd|custom, noteUntil epoch ms), fullscreen, and when an open screen last checked in (seenAt). null when there is no link.",
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      url: v.string(),
      token: v.string(),
      createdAt: v.number(),
      mode: v.union(v.null(), screenMode),
      cycleSec: v.union(v.null(), v.number()),
      cycleModes: v.array(screenMode),
      brightness: v.union(v.null(), v.number()),
      theme: screenTheme,
      note: v.union(v.null(), v.string()),
      noteTone: v.union(v.null(), noteTone),
      noteSince: v.union(v.null(), v.number()),
      noteUntil: v.union(v.null(), v.number()),
      fullscreen: v.boolean(),
      seenAt: v.union(v.null(), v.number()),
      seenMode: v.union(v.null(), v.string()),
      seenFullscreen: v.boolean(),
      hostSeenAt: v.union(v.null(), v.number()),
      hostBrightness: v.union(v.null(), v.number()),
    }),
  ),
  run: async (ctx, { userId }) => {
    const link = await screenLinkOf(ctx, userId);
    return link ? { ...link, url: `${appUrl()}/screen/${link.token}` } : null;
  },
});

export const createScreenLink = defineAction(access('screen', 'write'), {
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
  summarize: () => 'made a new wall screen link',
});

export const revokeScreenLink = defineMutation(access('screen', 'write'), {
  name: 'revoke_screen_link',
  description: "Turn off the user's display-screen link; open screens stop showing the plan until a new link is made.",
  args: {},
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }) => {
    await dropScreenLinks(ctx, userId);
    return null;
  },
  irreversible: 'A link that was turned off stays off; make a new one in Settings.',
  summarize: () => 'turned off the wall screen link',
});

export const controlScreenTool = defineMutation(access('screen', 'write'), {
  name: 'control_screen',
  description:
    "Remote-control every open display screen: mode (clock | day | week | health | recovery | sleep | strain | trends | training | focus), cycleSec (null stops cycling) and cycleModes (the views it rotates through), brightness 0–100 (sets the monitor's own backlight where a screen host runs, else the page dims), theme (auto | dark | light), fullscreen, reload, and a status note (note; null clears it) with noteTone (focus | call | gym | dnd | custom) and noteUntil (epoch ms; null = until cleared).",
  args: controlArgs,
  returns: v.null(),
  run: async (ctx, { userId }, args) => {
    await controlScreen(ctx, userId, args);
    return null;
  },
  summarize: (a) =>
    a.note
      ? `put “${a.note}” up on the wall screen`
      : a.mode
        ? `switched the wall screen to ${a.mode}`
        : a.brightness !== undefined
          ? `set the wall screen's brightness to ${a.brightness}`
          : a.theme
            ? `set the wall screen's theme to ${a.theme}`
            : 'changed the wall screen',
});
