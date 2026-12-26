import { ConvexError, v } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { restOf } from '../lib/rest';
import { access } from '../lib/access';
import { defineMutation, defineQuery } from '../lib/commands';
import { isDate, localDate } from '../lib/time';
import { fail, round1, type Ctx } from '../lib/util';
import schema, { profileSex } from '../schema';

const PROFILE_WORDS: Record<string, string> = {
  displayName: 'name',
  unit: 'unit',
  weekStartsOn: 'first day of the week',
  defaultRestSec: 'default rest',
  timezone: 'time zone',
  bodyweightKg: 'body weight',
  clockFace: 'clock face',
  screenFace: 'wall screen face',
  goal: 'training goal',
  goalDescription: 'goal description',
  birthDate: 'birth date',
  heightCm: 'height',
  sex: 'sex',
};

export function ageOf(birthDate: string | undefined, today: string): number | null {
  if (!birthDate || !isDate(birthDate) || !isDate(today)) return null;
  const [y, m, d] = birthDate.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  const age = ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
  return age >= 0 && age <= 130 ? age : null;
}

function isTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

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
    'Who the user is: name, email, coaching basics (birthDate, computed age, heightCm, sex, training goal, goalDescription), preferences (unit kg/lb, week start, default rest, timezone) and whether onboarding is complete.',
  args: {},
  returns: v.object({
    userId: v.id('users'),
    name: v.union(v.null(), v.string()),
    email: v.union(v.null(), v.string()),
    image: v.union(v.null(), v.string()),
    goal: v.union(v.null(), v.string()),
    goalDescription: v.union(v.null(), v.string()),
    birthDate: v.union(v.null(), v.string()),
    age: v.union(v.null(), v.number()),
    heightCm: v.union(v.null(), v.number()),
    sex: v.union(v.null(), profileSex),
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
    const today = localDate(Date.now(), profile?.timezone ?? 'UTC');
    return {
      userId,
      name: profile?.displayName ?? user?.name ?? null,
      email: user?.email ?? null,
      image: user?.image ?? null,
      goal: profile?.goal ?? null,
      goalDescription: profile?.goalDescription ?? null,
      birthDate: profile?.birthDate ?? null,
      age: ageOf(profile?.birthDate, today),
      heightCm: profile?.heightCm ?? null,
      sex: profile?.sex ?? null,
      profile,
      activeWorkout: active
        ? {
            _id: active._id,
            title: active.title,
            startedAt: active.startedAt,
            restEndsAt: (await restOf(ctx, active)).restEndsAt ?? null,
          }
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
    'Update profile and preferences: display name, birthDate (YYYY-MM-DD, null clears), heightCm (50–280, null clears), sex (male|female|other, null clears), training goal (strength|muscle|fitness|habit, null clears), goalDescription (free-text coaching goal, null clears), unit (kg|lb), week start (0=Sun,1=Mon), default rest seconds, body weight (kg), clock face on Today (clockFace) and on the wall screen (screenFace): classic, halo, island, origin, horizon, tape, focus, sentence or matrix.',
  args: {
    displayName: v.optional(v.string()),
    unit: v.optional(v.union(v.literal('kg'), v.literal('lb'))),
    weekStartsOn: v.optional(v.number()),
    defaultRestSec: v.optional(v.number()),
    timezone: v.optional(v.string()),
    bodyweightKg: v.optional(v.number()),
    clockFace: v.optional(v.string()),
    screenFace: v.optional(v.string()),
    goal: v.optional(v.union(v.string(), v.null())),
    goalDescription: v.optional(v.union(v.string(), v.null())),
    birthDate: v.optional(v.union(v.string(), v.null())),
    heightCm: v.optional(v.union(v.number(), v.null())),
    sex: v.optional(v.union(profileSex, v.null())),
  },
  returns: v.null(),
  run: async (ctx, { userId }, raw) => {
    const profile = await ensureProfileFor(ctx, userId);
    const faces = ['classic', 'halo', 'island', 'origin', 'horizon', 'tape', 'focus', 'sentence', 'matrix'];
    if (
      (raw.clockFace !== undefined && !faces.includes(raw.clockFace)) ||
      (raw.screenFace !== undefined && !faces.includes(raw.screenFace))
    ) {
      throw new ConvexError(`Clock face must be one of ${faces.join(', ')}`);
    }
    if (raw.weekStartsOn !== undefined && ![0, 1, 6].includes(raw.weekStartsOn))
      throw new ConvexError('weekStartsOn must be 0, 1 or 6');
    if (raw.timezone !== undefined && !isTimeZone(raw.timezone))
      fail(
        `${JSON.stringify(raw.timezone.slice(0, 60))} is not a time zone Lift knows. Use an IANA name such as Asia/Kolkata, Europe/London or America/New_York.`,
      );
    const patch: Partial<{
      displayName: string;
      unit: 'kg' | 'lb';
      weekStartsOn: number;
      defaultRestSec: number;
      timezone: string;
      bodyweightKg: number;
      clockFace: string;
      screenFace: string;
      goal: string | undefined;
      goalDescription: string | undefined;
      birthDate: string | undefined;
      heightCm: number | undefined;
      sex: 'male' | 'female' | 'other' | undefined;
    }> = {};
    if (raw.displayName !== undefined) patch.displayName = raw.displayName;
    if (raw.unit !== undefined) patch.unit = raw.unit;
    if (raw.weekStartsOn !== undefined) patch.weekStartsOn = raw.weekStartsOn;
    if (raw.defaultRestSec !== undefined) patch.defaultRestSec = Math.max(0, Math.min(900, raw.defaultRestSec));
    if (raw.timezone !== undefined) patch.timezone = raw.timezone;
    if (raw.bodyweightKg !== undefined) patch.bodyweightKg = raw.bodyweightKg;
    if (raw.clockFace !== undefined) patch.clockFace = raw.clockFace;
    if (raw.screenFace !== undefined) patch.screenFace = raw.screenFace;
    if (raw.goal !== undefined) {
      if (raw.goal === null || raw.goal.trim() === '') patch.goal = undefined;
      else {
        if (!GOALS.includes(raw.goal)) fail(`Goal must be one of ${GOALS.join(', ')}`);
        patch.goal = raw.goal;
      }
    }
    if (raw.goalDescription !== undefined) {
      const trimmed = raw.goalDescription === null ? '' : raw.goalDescription.trim().slice(0, 1000);
      patch.goalDescription = trimmed === '' ? undefined : trimmed;
    }
    if (raw.birthDate !== undefined) {
      if (raw.birthDate === null || raw.birthDate.trim() === '') patch.birthDate = undefined;
      else {
        const bd = raw.birthDate.trim();
        if (!isDate(bd)) fail('birthDate must be YYYY-MM-DD.');
        const year = Number(bd.slice(0, 4));
        const today = localDate(Date.now(), raw.timezone ?? profile.timezone ?? 'UTC');
        if (year < 1900 || bd > today) fail('birthDate must be between 1900 and today.');
        patch.birthDate = bd;
      }
    }
    if (raw.heightCm !== undefined) {
      if (raw.heightCm === null) patch.heightCm = undefined;
      else {
        if (!Number.isFinite(raw.heightCm) || raw.heightCm < 50 || raw.heightCm > 280)
          fail('heightCm must be between 50 and 280 cm.');
        patch.heightCm = round1(raw.heightCm);
      }
    }
    if (raw.sex !== undefined) {
      patch.sex = raw.sex === null ? undefined : raw.sex;
    }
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
