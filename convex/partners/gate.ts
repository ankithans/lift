import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import {
  PARTNER_CATEGORIES,
  PARTNER_STRAIN_HIGH,
  PARTNER_STRAIN_LOW,
  partnerHours,
  partnerPercentScore,
  partnerRatioScore,
  partnerStrainScore,
  partnerTaskScore,
  partnerWorkoutScore,
} from '../../shared/partners';
import { addDays, localToEpoch } from '../calendar/render';
import { getHabitWeek } from '../core/habits';
import { resolveRange, trainingByDate, withTraining } from '../core/planner';
import { getProfile } from '../core/profile';
import { loadWhoopDays } from '../core/whoop';
import { mondayOf } from '../habits/engine';
import { localDate, tzOffsetMs } from '../lib/time';
import type { Ctx } from '../lib/util';
import type { Category } from './model';

export type SharedCategory =
  | { key: Category; shared: false }
  | { key: Category; shared: true; score: number | null; value: string; detail: string };

export type SharedDay = { date: string; categories: SharedCategory[] };

export type SharedPerson = {
  id: Id<'users'>;
  name: string;
  today: string;
  streak: number | null;
  week: SharedDay[];
  now: SharedDay;
};

type Window = { at: number; weekStart: string };
type Filled = { score: number | null; value: string; detail: string };
type Fill = (date: string) => Filled;

const NO_DATA: Filled = { score: null, value: '–', detail: 'No data yet' };
const DONE_ITEMS_READ = 300;
const OPEN_ITEMS_READ = 200;

export async function linkBetween(ctx: Ctx, userId: Id<'users'>, partnerId: Id<'users'>) {
  return await ctx.db
    .query('partnerLinks')
    .withIndex('by_userId_and_partnerId', (q) => q.eq('userId', userId).eq('partnerId', partnerId))
    .unique();
}

export async function sharesBetween(ctx: Ctx, ownerId: Id<'users'>, viewerId: Id<'users'>) {
  if (ownerId === viewerId) return null;
  const theirs = await linkBetween(ctx, ownerId, viewerId);
  const mine = await linkBetween(ctx, viewerId, ownerId);
  if (!theirs || !mine) return null;
  return { ownerShares: theirs.shares, viewerShares: mine.shares, since: Math.max(theirs.since, mine.since) };
}

export async function nameOf(ctx: Ctx, userId: Id<'users'>) {
  const profile = await getProfile(ctx, userId);
  if (profile?.displayName?.trim()) return profile.displayName.trim();
  const user = await ctx.db.get(userId);
  return user?.name?.trim().split(/\s+/)[0] || user?.email?.split('@')[0] || 'Lift member';
}

export async function sharedDays(
  ctx: QueryCtx,
  who: { ownerId: Id<'users'>; viewerId: Id<'users'> },
  window: Window,
): Promise<(SharedPerson & { ownerShares: Category[]; viewerShares: Category[] }) | null> {
  const link = await sharesBetween(ctx, who.ownerId, who.viewerId);
  if (!link) return null;
  const person = await daysOf(ctx, who.ownerId, new Set(link.ownerShares), window);
  return { ...person, ownerShares: link.ownerShares, viewerShares: link.viewerShares };
}

export async function ownDays(
  ctx: QueryCtx,
  userId: Id<'users'>,
  window: Window,
  only: readonly Category[] = PARTNER_CATEGORIES,
): Promise<SharedPerson> {
  return await daysOf(ctx, userId, new Set(only), window);
}

async function daysOf(
  ctx: QueryCtx,
  ownerId: Id<'users'>,
  allowed: ReadonlySet<Category>,
  { at, weekStart }: Window,
): Promise<SharedPerson> {
  const tz = (await getProfile(ctx, ownerId))?.timezone ?? 'UTC';
  const today = localDate(at, tz);
  const weekEnd = addDays(weekStart, 6);
  const from = today < weekStart ? today : weekStart;
  const to = today > weekEnd ? today : weekEnd;
  const local = new Date(at + tzOffsetMs(at, tz));
  const span = { ownerId, tz, today, from, to, nowMin: local.getUTCHours() * 60 + local.getUTCMinutes(), at };

  const fills = new Map<Category, Fill>();
  let streak: number | null = null;
  const needsDays = allowed.has('plan') || allowed.has('tasks');
  const days = needsDays ? await resolveRange(ctx, ownerId, from, to) : [];
  const training =
    allowed.has('plan') || allowed.has('workouts') ? await trainingByDate(ctx, ownerId, from, to, tz) : new Map();
  if (allowed.has('plan')) fills.set('plan', planFill(days, training, span));
  if (allowed.has('tasks')) fills.set('tasks', await tasksFill(ctx, days, span));
  if (allowed.has('workouts')) fills.set('workouts', workoutsFill(training, span));
  if (allowed.has('habits')) {
    const habits = await habitsFill(ctx, span);
    fills.set('habits', habits.fill);
    streak = habits.streak;
  }
  if (allowed.has('recovery') || allowed.has('sleep') || allowed.has('strain')) {
    const whoop = await whoopFills(ctx, span);
    for (const key of ['recovery', 'sleep', 'strain'] as const) if (allowed.has(key)) fills.set(key, whoop[key]);
  }

  const dayOn = (date: string): SharedDay => ({
    date,
    categories: PARTNER_CATEGORIES.map((key): SharedCategory => {
      const fill = fills.get(key);
      if (!fill) return { key, shared: false };
      return { key, shared: true, ...(date > today ? NO_DATA : fill(date)) };
    }),
  });
  return {
    id: ownerId,
    name: await nameOf(ctx, ownerId),
    today,
    streak,
    week: Array.from({ length: 7 }, (_, i) => dayOn(addDays(weekStart, i))),
    now: dayOn(today),
  };
}

type Span = { ownerId: Id<'users'>; tz: string; today: string; from: string; to: string; nowMin: number; at: number };
type Training = Awaited<ReturnType<typeof trainingByDate>>;
type Days = Awaited<ReturnType<typeof resolveRange>>;

function planFill(days: Days, training: Training, span: Span): Fill {
  const byDate = new Map(days.map((d) => [d.date, d]));
  return (date) => {
    const day = byDate.get(date);
    if (!day) return NO_DATA;
    const blocks = day.blocks
      .map((b) => withTraining(b, training.get(date), span.tz, date))
      .filter((b) => !(b.block.kind === 'workout' && b.workout?.rest));
    const over = (end: number) => date < span.today || end <= span.nowMin;
    const done = blocks.filter(({ block, workout }) =>
      block.kind === 'workout'
        ? block.status === 'done' || workout?.status === 'completed'
        : block.status === 'done' || (block.status === 'planned' && over(block.end)),
    );
    const score = partnerRatioScore(done.length, blocks.length);
    if (score === null) return { ...NO_DATA, detail: 'Nothing planned' };
    const minutes = done.reduce((sum, { block }) => sum + Math.max(0, block.end - block.start), 0);
    return { score, value: `${done.length}/${blocks.length}`, detail: `${partnerHours(minutes)} done` };
  };
}

async function tasksFill(ctx: QueryCtx, days: Days, span: Span): Promise<Fill> {
  const start = localToEpoch(span.from, '00:00', span.tz);
  const end = localToEpoch(addDays(span.to, 1), '00:00', span.tz);
  const finished = (
    await ctx.db
      .query('items')
      .withIndex('by_userId_and_status_and_occurredAt', (q) => q.eq('userId', span.ownerId).eq('status', 'done'))
      .order('desc')
      .take(DONE_ITEMS_READ)
  ).filter((i) => i.triagedAt !== undefined && i.triagedAt >= start && i.triagedAt < end);
  const open: Doc<'items'>[] = [];
  for (const status of ['inbox', 'kept', 'scheduled'] as const)
    open.push(
      ...(
        await ctx.db
          .query('items')
          .withIndex('by_userId_and_status_and_occurredAt', (q) => q.eq('userId', span.ownerId).eq('status', status))
          .order('desc')
          .take(OPEN_ITEMS_READ)
      ).filter((i) => i.dueAt !== undefined && i.dueAt >= start && i.dueAt < end),
    );
  const byDate = new Map(days.map((d) => [d.date, d]));
  return (date) => {
    const todos = (byDate.get(date)?.blocks ?? []).flatMap((b) => b.todos ?? []);
    const on = (at: number | undefined) => at !== undefined && localDate(at, span.tz) === date;
    const done = finished.filter((i) => on(i.triagedAt)).length + todos.filter((t) => t.done).length;
    const left = open.filter((i) => on(i.dueAt)).length + todos.filter((t) => !t.done).length;
    const score = partnerTaskScore(done, left);
    if (score === null) return { ...NO_DATA, detail: 'No tasks today' };
    return { score, value: String(done), detail: left > 0 ? `${left} still open` : 'All clear' };
  };
}

function workoutsFill(training: Training, span: Span): Fill {
  return (date) => {
    const t = training.get(date);
    const done = (t?.workouts ?? []).filter((w) => w.status === 'completed');
    const planned = t?.day?.kind === 'workout';
    const rest = t?.day?.kind === 'rest';
    const score = partnerWorkoutScore({ done: done.length, planned, rest });
    if (done.length > 0) {
      const w = done[0];
      const bits = [w.title];
      if (w.stats) {
        bits.push(`${Math.max(1, Math.round(w.stats.durationSec / 60))} min`, `${w.stats.sets} sets`);
        if (w.stats.prs > 0) bits.push(w.stats.prs === 1 ? '1 PR' : `${w.stats.prs} PRs`);
      }
      return { score, value: 'Done', detail: bits.join(' · ') };
    }
    if (planned)
      return { score, value: date < span.today ? 'Missed' : 'To do', detail: t?.day?.title ?? 'Planned session' };
    if (rest) return { score, value: 'Rest', detail: 'Rest day, as planned' };
    return { ...NO_DATA, detail: 'Nothing planned' };
  };
}

async function habitsFill(ctx: QueryCtx, span: Span): Promise<{ fill: Fill; streak: number }> {
  const caller = { userId: span.ownerId, actor: 'user' as const };
  const weeks = [await getHabitWeek.run(ctx, caller, { date: span.from, today: span.today })];
  if (mondayOf(span.to) !== weeks[0].weekStart)
    weeks.push(await getHabitWeek.run(ctx, caller, { date: span.to, today: span.today }));
  const byDate = new Map(weeks.flatMap((w) => w.days).map((d) => [d.date, d]));
  const streak = weeks[0].streak;
  return {
    streak,
    fill: (date) => {
      const d = byDate.get(date);
      const score = d ? partnerRatioScore(d.done, d.due) : null;
      if (!d || score === null) return { ...NO_DATA, detail: d?.status === 'rest' ? 'Rest day' : 'No habits due' };
      const tail = date === span.today && streak > 0 ? ` · ${streak}-day streak` : '';
      return { score, value: `${d.done}/${d.due}`, detail: `${d.done === d.due ? 'All done' : 'In progress'}${tail}` };
    },
  };
}

async function whoopFills(ctx: QueryCtx, span: Span): Promise<Record<'recovery' | 'sleep' | 'strain', Fill>> {
  const whoop = await loadWhoopDays(ctx, span.ownerId, {
    start: localToEpoch(span.from, '00:00', span.tz),
    end: localToEpoch(addDays(span.to, 1), '00:00', span.tz),
    timezone: span.tz,
    todayAt: span.at,
  });
  const byDate = new Map(whoop.days.map((d) => [d.date, d]));
  if (whoop.today) byDate.set(whoop.today.date, whoop.today);
  const none = { ...NO_DATA, detail: whoop.status === 'disconnected' ? 'No WHOOP connected' : 'Not scored yet' };
  return {
    recovery: (date) => {
      const value = byDate.get(date)?.metrics.recovery;
      const score = partnerPercentScore(value);
      if (score === null) return none;
      return { score, value: `${score}%`, detail: score >= 67 ? 'Green' : score >= 34 ? 'Yellow' : 'Red' };
    },
    sleep: (date) => {
      const m = byDate.get(date)?.metrics;
      const score = partnerPercentScore(m?.sleepPerformance);
      if (score === null) return none;
      const asleep = m?.sleepMs !== undefined ? `${partnerHours(m.sleepMs / 60_000)} asleep` : 'Sleep scored';
      return { score, value: `${score}%`, detail: asleep };
    },
    strain: (date) => {
      const strain = byDate.get(date)?.metrics.strain;
      const score = partnerStrainScore(strain);
      if (score === null || strain === undefined) return none;
      const band = strain < PARTNER_STRAIN_LOW ? 'Building' : strain <= PARTNER_STRAIN_HIGH ? 'In the band' : 'All out';
      return { score, value: strain.toFixed(1), detail: band };
    },
  };
}
