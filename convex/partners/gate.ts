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
import { getNutritionDay } from '../core/nutrition';
import { resolveRange, trainingByDate, withTraining } from '../core/planner';
import { getProfile } from '../core/profile';
import { loadWhoopDays } from '../core/whoop';
import { mondayOf } from '../habits/engine';
import { localDate, tzOffsetMs } from '../lib/time';
import { openField } from '../lib/vault';
import type { Ctx } from '../lib/util';
import type { Category } from './model';

export type SharedLine = { id: string; label: string; text: string; rank: number | null };
export type SharedItem = { text: string; at: string; state: 'done' | 'now' | 'next' | 'missed' | 'open' };
export type SharedFacts = { lines: SharedLine[]; items: SharedItem[]; now: string | null };

export type SharedCategory =
  | { key: Category; shared: false }
  | {
      key: Category;
      shared: true;
      score: number | null;
      value: string;
      detail: string;
      facts: SharedFacts | null;
    };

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
type Fill = { day: (date: string) => Filled; facts: () => SharedFacts };

const NO_DATA: Filled = { score: null, value: '–', detail: 'No data yet' };
const DONE_ITEMS_READ = 300;
const OPEN_ITEMS_READ = 200;
const MAX_BLOCKS = 14;
const MAX_TASKS_DONE = 6;
const MAX_TASKS_OPEN = 4;
const MAX_HABITS = 10;
const MAX_TITLE = 60;

const line = (id: string, label: string, text: string, rank: number | null): SharedLine => ({ id, label, text, rank });
const blank = (id: string, label: string) => line(id, label, '–', null);
const short = (text: string) => (text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 1).trimEnd()}…` : text);
const clock = (min: number) => {
  const m = Math.max(0, Math.min(1439, Math.round(min)));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const left = (min: number) => (min < 60 ? `${Math.max(1, Math.round(min))} min left` : `${partnerHours(min)} left`);
const grouped = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',');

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
  if (allowed.has('nutrition')) fills.set('nutrition', await nutritionFill(ctx, span));

  const dayOn = (date: string, full: boolean): SharedDay => ({
    date,
    categories: PARTNER_CATEGORIES.map((key): SharedCategory => {
      const fill = fills.get(key);
      if (!fill) return { key, shared: false };
      return { key, shared: true, ...(date > today ? NO_DATA : fill.day(date)), facts: full ? fill.facts() : null };
    }),
  });
  return {
    id: ownerId,
    name: await nameOf(ctx, ownerId),
    today,
    streak,
    week: Array.from({ length: 7 }, (_, i) => dayOn(addDays(weekStart, i), false)),
    now: dayOn(today, true),
  };
}

type Span = { ownerId: Id<'users'>; tz: string; today: string; from: string; to: string; nowMin: number; at: number };
type Training = Awaited<ReturnType<typeof trainingByDate>>;
type Days = Awaited<ReturnType<typeof resolveRange>>;

function planFill(days: Days, training: Training, span: Span): Fill {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const blocksOn = (date: string) => {
    const day = byDate.get(date);
    if (!day) return null;
    const over = (end: number) => date < span.today || end <= span.nowMin;
    return day.blocks
      .map((b) => withTraining(b, training.get(date), span.tz, date))
      .filter((b) => !(b.block.kind === 'workout' && b.workout?.rest))
      .map(({ block, workout }) => {
        const done =
          block.kind === 'workout'
            ? block.status === 'done' || workout?.status === 'completed'
            : block.status === 'done' || (block.status === 'planned' && over(block.end));
        const running = !done && block.status !== 'skipped' && date === span.today && block.start <= span.nowMin;
        const state: SharedItem['state'] = done
          ? 'done'
          : block.status === 'skipped' || over(block.end)
            ? 'missed'
            : running
              ? 'now'
              : 'next';
        return { block, done, state };
      })
      .sort((a, b) => a.block.start - b.block.start);
  };
  const minutes = (blocks: { block: { start: number; end: number } }[]) =>
    blocks.reduce((sum, { block }) => sum + Math.max(0, block.end - block.start), 0);
  return {
    day: (date) => {
      const blocks = blocksOn(date);
      if (!blocks) return NO_DATA;
      const done = blocks.filter((b) => b.done);
      const score = partnerRatioScore(done.length, blocks.length);
      if (score === null) return { ...NO_DATA, detail: 'Nothing planned' };
      return { score, value: `${done.length}/${blocks.length}`, detail: `${partnerHours(minutes(done))} done` };
    },
    facts: () => {
      const blocks = blocksOn(span.today) ?? [];
      if (blocks.length === 0)
        return {
          lines: [blank('plan.blocks', 'Blocks done'), blank('plan.focus', 'Focus time')],
          items: [],
          now: null,
        };
      const done = blocks.filter((b) => b.done);
      const focus = minutes(done.filter((b) => b.block.kind === 'block'));
      const current = blocks.find((b) => b.state === 'now');
      const next = blocks.find((b) => b.state === 'next');
      return {
        lines: [
          line('plan.blocks', 'Blocks done', `${done.length}/${blocks.length}`, done.length),
          line('plan.focus', 'Focus time', partnerHours(focus), focus),
        ],
        items: blocks.slice(0, MAX_BLOCKS).map(({ block, state }) => ({
          text: short(block.title),
          at: `${clock(block.start)}–${clock(block.end)}`,
          state,
        })),
        now: current
          ? `${short(current.block.title)} · ${left(current.block.end - span.nowMin)}`
          : next
            ? `Next: ${short(next.block.title)} at ${clock(next.block.start)}`
            : 'Done for the day',
      };
    },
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
  const on = (date: string) => {
    const todos = (byDate.get(date)?.blocks ?? []).flatMap((b) => b.todos ?? []);
    const at = (when: number | undefined) => when !== undefined && localDate(when, span.tz) === date;
    return {
      doneItems: finished.filter((i) => at(i.triagedAt)),
      openItems: open.filter((i) => at(i.dueAt)),
      doneTodos: todos.filter((t) => t.done),
      openTodos: todos.filter((t) => !t.done),
    };
  };
  const titles = async (items: Doc<'items'>[], most: number) =>
    await Promise.all(
      items
        .filter((i) => i.kind === 'task' || i.kind === 'reminder')
        .slice(0, most)
        .map(async (i) => (await openField(ctx, span.ownerId, 'items', 'title', i.title)) ?? ''),
    );
  const now = on(span.today);
  const doneTitles = await titles(now.doneItems, MAX_TASKS_DONE);
  const openTitles = await titles(now.openItems, MAX_TASKS_OPEN);
  return {
    day: (date) => {
      const t = on(date);
      const done = t.doneItems.length + t.doneTodos.length;
      const open = t.openItems.length + t.openTodos.length;
      const score = partnerTaskScore(done, open);
      if (score === null) return { ...NO_DATA, detail: 'No tasks today' };
      return { score, value: String(done), detail: open > 0 ? `${open} still open` : 'All clear' };
    },
    facts: () => {
      const t = now;
      const done = t.doneItems.length + t.doneTodos.length;
      const open = t.openItems.length + t.openTodos.length;
      if (done + open === 0)
        return { lines: [blank('tasks.done', 'Tasks done'), blank('tasks.open', 'Still open')], items: [], now: null };
      const titled = (titles: string[], state: 'done' | 'open', most: number): SharedItem[] =>
        titles.slice(0, most).map((text) => ({ text: short(text), at: '', state }));
      return {
        lines: [
          line('tasks.done', 'Tasks done', String(done), done),
          line('tasks.open', 'Still open', String(open), -open),
        ],
        items: [
          ...titled([...doneTitles, ...t.doneTodos.map((x) => x.text)], 'done', MAX_TASKS_DONE),
          ...titled([...openTitles, ...t.openTodos.map((x) => x.text)], 'open', MAX_TASKS_OPEN),
        ],
        now: null,
      };
    },
  };
}

function workoutsFill(training: Training, span: Span): Fill {
  const read = (date: string) => {
    const t = training.get(date);
    const done = (t?.workouts ?? []).filter((w) => w.status === 'completed');
    const planned = t?.day?.kind === 'workout';
    const rest = t?.day?.kind === 'rest';
    return { t, done, planned, rest, score: partnerWorkoutScore({ done: done.length, planned, rest }) };
  };
  const minutesOf = (w: Doc<'workouts'>) => (w.stats ? Math.max(1, Math.round(w.stats.durationSec / 60)) : null);
  return {
    day: (date) => {
      const { t, done, planned, rest, score } = read(date);
      if (done.length > 0) {
        const w = done[0];
        const bits = [w.title];
        if (w.stats) {
          bits.push(`${minutesOf(w)} min`, `${w.stats.sets} sets`);
          if (w.stats.prs > 0) bits.push(w.stats.prs === 1 ? '1 PR' : `${w.stats.prs} PRs`);
        }
        return { score, value: 'Done', detail: bits.join(' · ') };
      }
      if (planned)
        return { score, value: date < span.today ? 'Missed' : 'To do', detail: t?.day?.title ?? 'Planned session' };
      if (rest) return { score, value: 'Rest', detail: 'Rest day, as planned' };
      return { ...NO_DATA, detail: 'Nothing planned' };
    },
    facts: () => {
      const { t, done, planned, rest } = read(span.today);
      const w = done[0];
      const session = w
        ? line('workouts.session', 'Session', short(w.title), 1)
        : planned
          ? line('workouts.session', 'Session', `${short(t?.day?.title ?? 'Session')} · to do`, 0)
          : rest
            ? line('workouts.session', 'Session', 'Rest day', null)
            : blank('workouts.session', 'Session');
      const mins = w ? minutesOf(w) : null;
      return {
        lines: [
          session,
          mins === null ? blank('workouts.time', 'Duration') : line('workouts.time', 'Duration', `${mins} min`, mins),
          w?.stats
            ? line(
                'workouts.volume',
                'Sets · volume',
                `${w.stats.sets} · ${grouped(w.stats.volumeKg)} kg`,
                Math.round(w.stats.volumeKg),
              )
            : blank('workouts.volume', 'Sets · volume'),
          w?.stats ? line('workouts.prs', 'PRs', String(w.stats.prs), w.stats.prs) : blank('workouts.prs', 'PRs'),
        ],
        items: [],
        now: null,
      };
    },
  };
}

async function habitsFill(ctx: QueryCtx, span: Span): Promise<{ fill: Fill; streak: number }> {
  const caller = { userId: span.ownerId, actor: 'user' as const };
  const current = await getHabitWeek.run(ctx, caller, { date: span.today, today: span.today });
  const weeks = [current];
  for (const date of [span.from, span.to])
    if (!weeks.some((w) => w.weekStart === mondayOf(date)))
      weeks.push(await getHabitWeek.run(ctx, caller, { date, today: span.today }));
  const byDate = new Map(weeks.flatMap((w) => w.days).map((d) => [d.date, d]));
  const streak = current.streak;
  return {
    streak,
    fill: {
      day: (date) => {
        const d = byDate.get(date);
        const score = d ? partnerRatioScore(d.done, d.due) : null;
        if (!d || score === null) return { ...NO_DATA, detail: d?.status === 'rest' ? 'Rest day' : 'No habits due' };
        const tail = date === span.today && streak > 0 ? ` · ${streak}-day streak` : '';
        return {
          score,
          value: `${d.done}/${d.due}`,
          detail: `${d.done === d.due ? 'All done' : 'In progress'}${tail}`,
        };
      },
      facts: () => {
        const d = byDate.get(span.today);
        const due = current.habits.filter((h) => h.due);
        return {
          lines: [
            d && d.due > 0
              ? line('habits.done', 'Habits', `${d.done}/${d.due}`, d.done)
              : blank('habits.done', 'Habits'),
            line('habits.streak', 'Streak', streak === 1 ? '1 day' : `${streak} days`, streak),
          ],
          items: due
            .slice(0, MAX_HABITS)
            .map((h): SharedItem => ({ text: short(h.name), at: '', state: h.done ? 'done' : 'open' })),
          now: null,
        };
      },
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
  const today = () => byDate.get(span.today)?.metrics;
  const whole = (id: string, label: string, value: number | undefined, unit: string, sign: 1 | -1 = 1) =>
    value === undefined || !Number.isFinite(value)
      ? blank(id, label)
      : line(id, label, `${Math.round(value)}${unit}`, sign * Math.round(value));
  return {
    recovery: {
      day: (date) => {
        const score = partnerPercentScore(byDate.get(date)?.metrics.recovery);
        if (score === null) return none;
        return { score, value: `${score}%`, detail: score >= 67 ? 'Green' : score >= 34 ? 'Yellow' : 'Red' };
      },
      facts: () => ({
        lines: [
          whole('recovery.percent', 'Recovery', today()?.recovery, '%'),
          whole('recovery.hrv', 'HRV', today()?.hrv, ' ms'),
          whole('recovery.rhr', 'Resting HR', today()?.rhr, ' bpm', -1),
        ],
        items: [],
        now: null,
      }),
    },
    sleep: {
      day: (date) => {
        const m = byDate.get(date)?.metrics;
        const score = partnerPercentScore(m?.sleepPerformance);
        if (score === null) return none;
        const asleep = m?.sleepMs !== undefined ? `${partnerHours(m.sleepMs / 60_000)} asleep` : 'Sleep scored';
        return { score, value: `${score}%`, detail: asleep };
      },
      facts: () => {
        const asleep = today()?.sleepMs;
        return {
          lines: [
            asleep === undefined
              ? blank('sleep.hours', 'Asleep')
              : line('sleep.hours', 'Asleep', partnerHours(asleep / 60_000), Math.round(asleep / 60_000)),
            whole('sleep.performance', 'Sleep performance', today()?.sleepPerformance, '%'),
          ],
          items: [],
          now: null,
        };
      },
    },
    strain: {
      day: (date) => {
        const strain = byDate.get(date)?.metrics.strain;
        const score = partnerStrainScore(strain);
        if (score === null || strain === undefined) return none;
        const band =
          strain < PARTNER_STRAIN_LOW ? 'Building' : strain <= PARTNER_STRAIN_HIGH ? 'In the band' : 'All out';
        return { score, value: strain.toFixed(1), detail: band };
      },
      facts: () => {
        const strain = today()?.strain;
        return {
          lines: [
            strain === undefined
              ? blank('strain.day', 'Strain')
              : line('strain.day', 'Strain', strain.toFixed(1), Math.round(strain * 10)),
          ],
          items: [],
          now: null,
        };
      },
    },
  };
}

async function nutritionFill(ctx: QueryCtx, span: Span): Promise<Fill> {
  const day = await getNutritionDay.run(ctx, { userId: span.ownerId, actor: 'user' }, { date: span.today });
  const logged = day.entries.length > 0;
  const protein = Math.round(day.totals.proteinG);
  const calories = Math.round(day.totals.calories);
  const against = (
    id: string,
    label: string,
    got: number,
    target: number | null | undefined,
    unit: string,
    tail: string,
    rank: number,
  ) =>
    !logged
      ? line(id, label, 'No data', null)
      : line(id, label, target ? `${grouped(got)}/${grouped(target)}${tail}` : `${grouped(got)} ${unit}`, rank);
  const proteinTarget = day.targets?.proteinG;
  const calorieTarget = day.targets?.calories;
  return {
    day: (date) =>
      date === span.today && logged
        ? { score: null, value: `${protein} g`, detail: `${grouped(calories)} kcal` }
        : { ...NO_DATA, detail: 'Nothing logged' },
    facts: () => ({
      lines: [
        against(
          'nutrition.protein',
          'Protein',
          protein,
          proteinTarget,
          'g',
          ' g',
          proteinTarget ? Math.round(Math.min(1, protein / proteinTarget) * 100) : protein,
        ),
        against(
          'nutrition.calories',
          'Calories',
          calories,
          calorieTarget,
          'kcal',
          '',
          calorieTarget ? Math.round(100 - Math.min(1, Math.abs(calories - calorieTarget) / calorieTarget) * 100) : 0,
        ),
      ],
      items: [],
      now: null,
    }),
  };
}
