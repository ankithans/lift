import { defineTable } from 'convex/server';
import { v, type Infer } from 'convex/values';

/**
 * The day planner: a Rhythm (your usual week as coloured time blocks) and Days
 * (each date's plan). A date with no planDays row is the Rhythm for its weekday;
 * the first change to a date copies it into a planDays row, so bending a day
 * never touches the Rhythm and Rhythm edits flow into every untouched day.
 *
 * Times are minutes from local midnight (0..1440) in the profile's time zone.
 */

export const blockKind = v.union(v.literal('block'), v.literal('workout'), v.literal('ritual'));
export type BlockKind = Infer<typeof blockKind>;
export const blockStatus = v.union(v.literal('planned'), v.literal('done'), v.literal('skipped'));
export const dayMode = v.union(v.literal('normal'), v.literal('minimum'), v.literal('off'));
export type DayMode = Infer<typeof dayMode>;

export const screenMode = v.union(
  v.literal('clock'),
  v.literal('day'),
  v.literal('week'),
  v.literal('health'),
  v.literal('recovery'),
  v.literal('sleep'),
  v.literal('strain'),
  v.literal('trends'),
  v.literal('training'),
  v.literal('focus'),
);
export type ScreenMode = Infer<typeof screenMode>;
export const SCREEN_MODES: ScreenMode[] = [
  'clock',
  'day',
  'week',
  'health',
  'recovery',
  'sleep',
  'strain',
  'trends',
  'training',
  'focus',
];
export const screenTheme = v.union(v.literal('auto'), v.literal('dark'), v.literal('light'));
export const noteTone = v.union(
  v.literal('focus'),
  v.literal('call'),
  v.literal('gym'),
  v.literal('dnd'),
  v.literal('custom'),
);

export const todo = v.object({ text: v.string(), done: v.boolean() });

/** One block on a date. `key` is the rhythm block id it came from, or a random id for one-offs. */
export const block = v.object({
  key: v.string(),
  areaId: v.id('areas'),
  title: v.string(),
  start: v.number(),
  end: v.number(),
  kind: blockKind,
  /** Never pushed by "running late" (work hours, calls). */
  fixed: v.boolean(),
  intent: v.optional(v.string()),
  todos: v.optional(v.array(todo)),
  status: blockStatus,
  remindMin: v.optional(v.number()),
  itemId: v.optional(v.id('items')),
});
export type Block = Infer<typeof block>;

export const retiredScreenCheckIns = {
  seenAt: v.optional(v.number()),
  seenMode: v.optional(v.string()),
  seenFullscreen: v.optional(v.boolean()),
  hostSeenAt: v.optional(v.number()),
  hostBrightness: v.optional(v.number()),
};

export const plannerTables = {
  areas: defineTable({
    userId: v.id('users'),
    name: v.string(),
    /** Google Calendar colour id "1".."11"; the app uses the same palette. */
    colorId: v.string(),
    order: v.number(),
    archived: v.optional(v.boolean()),
  }).index('by_userId', ['userId']),

  rhythmBlocks: defineTable({
    userId: v.id('users'),
    /** 'standard' = your usual week; 'minimum' = the fallback for a bad day. */
    variant: v.union(v.literal('standard'), v.literal('minimum')),
    weekdays: v.array(v.number()), // 0 = Sunday
    start: v.number(),
    end: v.number(),
    areaId: v.id('areas'),
    title: v.string(),
    kind: blockKind,
    fixed: v.boolean(),
    /** Default "what exactly" for this block. */
    intent: v.optional(v.string()),
    remindMin: v.optional(v.number()),
  })
    .index('by_userId', ['userId'])
    .index('by_userId_and_variant', ['userId', 'variant']),

  /** Other events on the user's Google Calendar (read during sync), drawn as grey blocks. */
  calendarBusy: defineTable({
    userId: v.id('users'),
    date: v.string(),
    title: v.string(),
    startAt: v.number(),
    endAt: v.number(),
  }).index('by_userId_and_date', ['userId', 'date']),

  /** Read-only display link (/screen/<token>) for a monitor or TV. One per user; regenerating replaces it. */
  screenLinks: defineTable({
    userId: v.id('users'),
    token: v.string(),
    createdAt: v.number(),
    /** Remote control from the app: what the screen shows. */
    mode: v.optional(screenMode),
    /** Rotate views every N seconds; undefined = stay. */
    cycleSec: v.optional(v.number()),
    cycleModes: v.optional(v.array(screenMode)),
    brightness: v.optional(v.number()),
    theme: v.optional(screenTheme),
    /** A line shown big across the screen ("Deep work till 10"). */
    note: v.optional(v.string()),
    /** What kind of note: sets its colour and icon on the screen. */
    noteTone: v.optional(noteTone),
    /** When the note was put up, and when it ends by itself (undefined = until cleared). */
    noteSince: v.optional(v.number()),
    noteUntil: v.optional(v.number()),
    /** Ask open screens to go full screen (they need one tap/keypress there to do it). */
    fullscreen: v.optional(v.boolean()),
    /** Screens loaded before this time reload (e.g. to pick up a deploy). */
    reloadAt: v.optional(v.number()),
    /** Last change from the remote, so screens apply it once. */
    controlAt: v.optional(v.number()),
    ...retiredScreenCheckIns,
  })
    .index('by_token', ['token'])
    .index('by_userId', ['userId']),

  screenPresence: defineTable({
    userId: v.id('users'),
    linkId: v.id('screenLinks'),
    kind: v.union(v.literal('screen'), v.literal('host')),
    at: v.number(),
    mode: v.optional(v.string()),
    fullscreen: v.optional(v.boolean()),
    brightness: v.optional(v.number()),
  })
    .index('by_linkId_and_kind', ['linkId', 'kind'])
    .index('by_userId', ['userId']),

  planDays: defineTable({
    userId: v.id('users'),
    date: v.string(),
    mode: dayMode,
    blocks: v.array(block),
    /** Morning check-in, 1 (drained) .. 5 (great). */
    energy: v.optional(v.number()),
    note: v.optional(v.string()),
    /** What kind of note: sets its colour and icon on the screen. */
    noteTone: v.optional(
      v.union(v.literal('focus'), v.literal('call'), v.literal('gym'), v.literal('dnd'), v.literal('custom')),
    ),
    /** When the note was put up, and when it ends by itself (undefined = until cleared). */
    noteSince: v.optional(v.number()),
    noteUntil: v.optional(v.number()),
    /** Nightly closeout done. */
    closedAt: v.optional(v.number()),
  }).index('by_userId_and_date', ['userId', 'date']),
};
