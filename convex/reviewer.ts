// Run by scripts/seed-reviewer.mjs: https://github.com/ankithans/lift/blob/exact-app/docs/launch/connectors/reviewer-account.md
import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import type { Caller } from './lib/commands';
import { runMutationCommand } from './lib/commands';
import { fail } from './lib/util';
import { ensureProfileFor } from './core/profile';
import { loadDayDetail, programDays, startProgram } from './core/programs';
import { addBlock, setupPlanner } from './core/planner';
import { logBodyMetric } from './core/progress';
import { insertCompletedWorkout } from './core/workouts';

const DAY = 24 * 60 * 60 * 1000;
const TIMEZONE = 'America/Los_Angeles';

function localDate(ms: number) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ms);
}

function weekdayOf(ms: number) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: TIMEZONE, weekday: 'short' }).format(ms);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
}

async function pastWorkouts(ctx: MutationCtx, userId: Id<'users'>, programId: Id<'programs'>, now: number) {
  const days = (await programDays(ctx, programId)).filter((d) => d.kind === 'workout' && d.weekday !== undefined);
  let logged = 0;
  for (let back = 21; back >= 1; back--) {
    const at = now - back * DAY;
    const day = days.find((d) => d.weekday === weekdayOf(at));
    if (!day) continue;
    const externalId = `reviewer-seed-${localDate(at)}`;
    const exists = await ctx.db
      .query('workouts')
      .withIndex('by_userId_and_externalId', (q) => q.eq('userId', userId).eq('externalId', externalId))
      .first();
    if (exists) continue;
    const detail = await loadDayDetail(ctx, day);
    const week = Math.floor((21 - back) / 7);
    const startedAt = at - (at % DAY) + 15 * 60 * 60 * 1000;
    await insertCompletedWorkout(
      ctx,
      userId,
      {
        title: day.title,
        startedAt,
        finishedAt: startedAt + 62 * 60 * 1000,
        programDayId: day._id,
        externalId,
        exercises: detail.exercises.slice(0, 6).map((pe, i) => {
          const tracking = pe.exercise?.tracking ?? 'weight_reps';
          const base = 20 + ((i * 7) % 5) * 10 + week * 2.5;
          const set =
            tracking === 'duration'
              ? { durationSec: 45 + week * 5 }
              : tracking === 'reps'
                ? { reps: 10 + week }
                : { weightKg: tracking === 'weighted_bodyweight' ? 5 + week * 2.5 : base, reps: 8, rir: 2 };
          return { exerciseId: pe.exerciseId, sets: [set, set, set] };
        }),
      },
      'import',
    );
    logged++;
  }
  return logged;
}

export const seed = internalMutation({
  args: { email: v.string() },
  returns: v.string(),
  handler: async (ctx, { email }) => {
    const user = await ctx.db
      .query('users')
      .withIndex('email', (q) => q.eq('email', email.trim().toLowerCase()))
      .first();
    if (!user) fail(`No account for ${email}: sign it up first (scripts/seed-reviewer.mjs does).`);
    const userId = user._id;
    const caller: Caller = { userId, actor: 'import', actorName: 'Reviewer seed' };
    const profile = await ensureProfileFor(ctx, userId);
    await ctx.db.patch(profile._id, { timezone: TIMEZONE, displayName: profile.displayName ?? 'Riley' });

    let programId = profile.activeProgramId;
    if (!programId) programId = await runMutationCommand(ctx, startProgram, caller, { template: 'upper-lower' });
    const now = Date.now();
    const logged = await pastWorkouts(ctx, userId, programId, now);

    const weights = await ctx.db
      .query('bodyMetrics')
      .withIndex('by_userId_and_kind_and_measuredAt', (q) => q.eq('userId', userId).eq('kind', 'weight'))
      .take(1);
    if (weights.length === 0) {
      for (let i = 0; i < 8; i++) {
        await runMutationCommand(ctx, logBodyMetric, caller, {
          kind: 'weight',
          value: Math.round((78.6 - i * 0.15) * 10) / 10,
          measuredAt: now - (21 - i * 3) * DAY,
        });
      }
    }

    const areas = await ctx.db
      .query('areas')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .take(1);
    if (areas.length === 0) {
      await runMutationCommand(ctx, setupPlanner, caller, {});
      const [area] = await ctx.db
        .query('areas')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .take(1);
      const date = localDate(now);
      if (area) {
        const block = { date, areaId: area._id };
        await runMutationCommand(ctx, addBlock, caller, { ...block, title: 'Deep work', start: 540, end: 660 });
        await runMutationCommand(ctx, addBlock, caller, { ...block, title: 'Walk', start: 750, end: 780 });
      }
    }
    return `Ready: ${email} has a program, ${logged} new past workouts, body weight and a planner.`;
  },
});
