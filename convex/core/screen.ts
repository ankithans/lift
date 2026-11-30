/**
 * The display screen's remote (convex/screen.ts) and connecting Google Calendar, as commands,
 * so agents and the native app (mobile/) can do what the web's Settings and Today do.
 */
import { v } from 'convex/values';
import { internal } from '../_generated/api';
import { calendarConnectUrl } from '../calendar';
import { controlArgs, controlScreen, screenLinkOf } from '../screen';
import { defineAction, defineMutation, defineQuery } from '../lib/commands';

const appUrl = () => (process.env.SITE_URL ?? 'https://lift.ankithans.com').replace(/\/$/, '');

export const getScreenLink = defineQuery({
  name: 'get_screen_link',
  description:
    "The user's display-screen link (a wall or TV view of their plan, opened at `url` with no sign-in) and what the remote has it showing: mode (clock | day | week | null = cycle), cycleSec, dim, a status note (note, noteTone focus|call|gym|dnd|custom, noteUntil epoch ms), fullscreen, and when an open screen last checked in (seenAt). null when there is no link.",
  args: {},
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
  run: async (ctx, { userId }) => {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const token = btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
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

export const connectCalendar = defineAction({
  name: 'connect_google_calendar',
  description:
    "Link (or re-link) the user's Google Calendar so the planner's blocks are mirrored there. Returns a URL the USER must open in their browser to approve access. `timezone` is an IANA zone (the device's).",
  args: { timezone: v.optional(v.string()) },
  run: async (ctx, { userId }, args) => ({
    url: await calendarConnectUrl(ctx, userId, { returnTo: `${appUrl()}/settings`, timezone: args.timezone }),
    note: 'Open this link to approve Google Calendar access.',
  }),
  summarize: () => 'Created a Google Calendar connect link',
});
