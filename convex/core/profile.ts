import { ConvexError, v } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { access } from '../lib/access';
import { defineMutation, defineQuery } from '../lib/commands';

const PROFILE_WORDS = {
  displayName: 'name',
  unit: 'unit',
  weekStartsOn: 'first day of the week',
  defaultRestSec: 'default rest',
  timezone: 'time zone',
  bodyweightKg: 'body weight',
  clockFace: 'clock face',
  screenFace: 'wall screen face',
};
import { fail, type Ctx } from '../lib/util';
import schema from '../schema';

export async function getProfile(ctx: Ctx, userId: Id<'users'>) {
  return await ctx.db
    .query('profiles')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .unique();
}

export async function ensureProfileFor(ctx: MutationCtx, userId: Id<'users'>) {
  const existing = await getProfile(ctx, userId);
  if (existing) return existing;
  const user = await ctx.db.get(userId);
  if (!user) fail('This account no longer exists.');
  const id = await ctx.db.insert('profiles', {
    userId,
    displayName: user?.name?.split(' ')[0] ?? undefined,
    unit: 'kg',
    weekStartsOn: 0,
    defaultRestSec: 120,
  });
  return (await ctx.db.get(id))!;
}

export const me = defineQuery(access('account', 'read'), {
  name: 'get_profile',
  description:
    'Who the user is: name, email, preferences (unit kg/lb, week start, default rest) and whether onboarding is complete.',
  args: {},
  returns: v.object({
    userId: v.id('users'),
    name: v.union(v.null(), v.string()),
    email: v.union(v.null(), v.string()),
    image: v.union(v.null(), v.string()),
    profile: v.union(v.null(), schema.doc('profiles')),
    activeWorkout: v.union(
      v.null(),
      v.object({
        _id: v.id('workouts'),
        title: v.string(),
        startedAt: v.number(),
        restEndsAt: v.union(v.null(), v.number()),
      }),
    ),
  }),
  run: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    const profile = await getProfile(ctx, userId);
    const active = await ctx.db
      .query('workouts')
      .withIndex('by_userId_and_status', (q) => q.eq('userId', userId).eq('status', 'active'))
      .first();
    return {
      userId,
      name: profile?.displayName ?? user?.name ?? null,
      email: user?.email ?? null,
      image: user?.image ?? null,
      profile,
      activeWorkout: active
        ? { _id: active._id, title: active.title, startedAt: active.startedAt, restEndsAt: active.restEndsAt ?? null }
        : null,
    };
  },
});

export const ensureProfile = defineMutation(access('account', 'none'), {
  name: 'ensure_profile',
  description: "Create the user's profile with defaults if it does not exist.",
  args: {},
  returns: v.id('profiles'),
  run: async (ctx, { userId }) => (await ensureProfileFor(ctx, userId))._id,
});

export const GOALS = ['strength', 'muscle', 'fitness', 'habit'];

export const finishOnboarding = defineMutation(access('account', 'none'), {
  name: 'finish_onboarding',
  description: 'Mark onboarding done, with or without a program, so the app opens on Today.',
  args: {},
  returns: v.null(),
  run: async (ctx, { userId }) => {
    const profile = await ensureProfileFor(ctx, userId);
    if (!profile.onboardedAt) await ctx.db.patch(profile._id, { onboardedAt: Date.now() });
    return null;
  },
});

export const updateProfile = defineMutation(access('account', 'write'), {
  name: 'update_profile',
  syncsCalendar: true,
  description:
    'Update preferences: display name, training goal (strength|muscle|fitness|habit), unit (kg|lb), week start (0=Sun,1=Mon), default rest seconds, body weight (kg), clock face on Today (clockFace) and on the wall screen (screenFace): classic, halo, island, origin, horizon, tape, focus, sentence or matrix.',
  args: {
    displayName: v.optional(v.string()),
    unit: v.optional(v.union(v.literal('kg'), v.literal('lb'))),
    weekStartsOn: v.optional(v.number()),
    defaultRestSec: v.optional(v.number()),
    timezone: v.optional(v.string()),
    bodyweightKg: v.optional(v.number()),
    clockFace: v.optional(v.string()),
    screenFace: v.optional(v.string()),
    goal: v.optional(v.string()),
  },
  returns: v.null(),
  run: async (ctx, { userId }, patch) => {
    const profile = await ensureProfileFor(ctx, userId);
    if (patch.goal !== undefined && !GOALS.includes(patch.goal)) fail(`Goal must be one of ${GOALS.join(', ')}`);
    const faces = ['classic', 'halo', 'island', 'origin', 'horizon', 'tape', 'focus', 'sentence', 'matrix'];
    if (
      (patch.clockFace !== undefined && !faces.includes(patch.clockFace)) ||
      (patch.screenFace !== undefined && !faces.includes(patch.screenFace))
    ) {
      throw new ConvexError(`Clock face must be one of ${faces.join(', ')}`);
    }
    if (patch.weekStartsOn !== undefined && ![0, 1, 6].includes(patch.weekStartsOn))
      throw new ConvexError('weekStartsOn must be 0, 1 or 6');
    if (patch.defaultRestSec !== undefined) patch.defaultRestSec = Math.max(0, Math.min(900, patch.defaultRestSec));
    await ctx.db.patch(profile._id, patch);
    return null;
  },
  summarize: (a) => {
    const what = Object.entries(PROFILE_WORDS)
      .filter(([k]) => k in a)
      .map(([, w]) => w);
    return what.length ? `changed your ${what.join(', ')}` : 'changed your profile';
  },
});
