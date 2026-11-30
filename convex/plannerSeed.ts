/**
 * Seed a ready-made Rhythm for a user (by email): the owner's agreed week.
 * Run: npx convex run plannerSeed:seedRoutine '{"email":"…"}' [--prod]
 * Refuses if the user already has areas, unless `replace` is set.
 */
import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { internalMutation } from './_generated/server';
import { requestCalendarSync } from './calendar/trigger';

const H = (h: number, m = 0) => h * 60 + m;
const WEEKDAYS = [1, 2, 3, 4, 5];
const ALL = [0, 1, 2, 3, 4, 5, 6];

type Seed = {
  area: string;
  title: string;
  days: number[];
  start: number;
  end: number;
  kind?: 'block' | 'workout' | 'ritual';
  fixed?: boolean;
  intent?: string;
  remind?: number | null;
  variant?: 'standard' | 'minimum';
};

const AREAS = [
  { key: 'prep', name: 'Interview prep', colorId: '3' },
  { key: 'uplauz', name: 'Uplauz', colorId: '6' },
  { key: 'tessell', name: 'Tessell', colorId: '9' },
  { key: 'gym', name: 'Gym', colorId: '10' },
  { key: 'rituals', name: 'Rituals', colorId: '5' },
  { key: 'personal', name: 'Personal', colorId: '8' },
];

const ROUTINE: Seed[] = [
  {
    area: 'rituals',
    title: 'Wake up · glance at the plan',
    days: ALL,
    start: H(6, 30),
    end: H(7),
    kind: 'ritual',
    remind: 0,
    intent: 'Water, light, look at today. No phone feeds.',
  },
  {
    area: 'prep',
    title: 'DSA',
    days: [1, 2, 4],
    start: H(7, 30),
    end: H(10),
    intent:
      'Next 2–3 problems on your list: 25 min each, then read the solution and re-solve from scratch. Log the mistake.',
  },
  {
    area: 'prep',
    title: 'System design',
    days: [3],
    start: H(7, 30),
    end: H(10),
    intent: 'Next topic on the list (rate limiter → URL shortener → chat → feed → KV store). Write the design out.',
  },
  {
    area: 'prep',
    title: 'DSA · mistakes + timed mock',
    days: [5],
    start: H(7, 30),
    end: H(10),
    intent: "Redo this week's mistakes, then one timed mock.",
  },
  {
    area: 'uplauz',
    title: 'Uplauz quick replies',
    days: WEEKDAYS,
    start: H(10),
    end: H(10, 30),
    intent: 'Reply to your co-founder, unblock them, check messages.',
  },
  { area: 'tessell', title: 'Tessell', days: WEEKDAYS, start: H(10, 30), end: H(15, 30), fixed: true, remind: null },
  {
    area: 'gym',
    title: 'Gym',
    days: [1, 2, 3, 4, 5, 6],
    start: H(15, 30),
    end: H(17, 30),
    kind: 'workout',
    remind: 15,
  },
  {
    area: 'gym',
    title: 'Gym',
    days: [0],
    start: H(15, 30),
    end: H(17),
    kind: 'workout',
    remind: 15,
    intent: 'Lighter day: mobility or cardio if you feel it.',
  },
  {
    area: 'uplauz',
    title: 'Co-founder sync · plan the Uplauz week',
    days: [1],
    start: H(17, 30),
    end: H(19, 30),
    fixed: true,
  },
  {
    area: 'prep',
    title: 'System design',
    days: [2, 4],
    start: H(17, 30),
    end: H(19, 30),
    intent: 'Continue the topic list. Use Tessell DB/infra work as examples.',
  },
  {
    area: 'uplauz',
    title: 'Uplauz growth',
    days: [3],
    start: H(17, 30),
    end: H(19, 30),
    intent: 'Send 10 outreach messages or do 2 user calls.',
  },
  {
    area: 'uplauz',
    title: 'Uplauz weekly wrap',
    days: [5],
    start: H(17, 30),
    end: H(18, 30),
    intent: 'What shipped, what is stuck, top 3 for next week. Then you are off.',
  },
  {
    area: 'uplauz',
    title: 'Uplauz build',
    days: [1, 3],
    start: H(19, 45),
    end: H(21, 15),
    intent: "Top item in the Uplauz backlog. Don't choose, take the top one.",
  },
  {
    area: 'uplauz',
    title: 'Uplauz build (or Tessell spillover)',
    days: [2, 4],
    start: H(19, 45),
    end: H(21, 15),
    intent: 'Tessell only if truly urgent; otherwise the top Uplauz backlog item.',
  },
  {
    area: 'rituals',
    title: 'Nightly closeout',
    days: WEEKDAYS,
    start: H(21, 15),
    end: H(21, 30),
    kind: 'ritual',
    remind: 0,
    intent: "Close the day in Lift: write tomorrow's 7:30 task down to the problem link.",
  },
  {
    area: 'uplauz',
    title: 'Uplauz maker block',
    days: [6],
    start: H(7, 30),
    end: H(11, 30),
    intent: "The week's biggest Uplauz task. Phone away.",
  },
  {
    area: 'prep',
    title: 'LeetCode weekly contest',
    days: [0],
    start: H(8),
    end: H(9, 30),
    fixed: true,
    intent: 'Timed, like a real interview.',
  },
  {
    area: 'prep',
    title: 'Upsolve the contest',
    days: [0],
    start: H(9, 30),
    end: H(10, 30),
    intent: 'Every problem you missed, from scratch.',
  },
  {
    area: 'rituals',
    title: 'Weekly reset',
    days: [0],
    start: H(10, 30),
    end: H(11),
    kind: 'ritual',
    intent:
      "Review last week's hours in Lift. Pick this week's DSA problems, design topic, top 3 Uplauz items, Tessell deadlines.",
  },
  {
    area: 'prep',
    title: 'System design · full design',
    days: [0],
    start: H(11, 30),
    end: H(13, 30),
    intent: 'One full design, written out end to end.',
  },
  // The minimum day: the smallest version that keeps the streak.
  {
    area: 'prep',
    title: 'DSA · 20 minutes',
    days: ALL,
    start: H(7, 30),
    end: H(7, 50),
    variant: 'minimum',
    intent: 'One problem, or review one past mistake.',
  },
  {
    area: 'uplauz',
    title: 'One async message to co-founder',
    days: ALL,
    start: H(10),
    end: H(10, 15),
    variant: 'minimum',
  },
  {
    area: 'gym',
    title: 'Gym · 30 minutes',
    days: ALL,
    start: H(15, 30),
    end: H(16),
    kind: 'workout',
    variant: 'minimum',
    remind: 15,
    intent: 'Short and easy: just show up.',
  },
  {
    area: 'rituals',
    title: 'Nightly closeout',
    days: ALL,
    start: H(21, 15),
    end: H(21, 25),
    kind: 'ritual',
    variant: 'minimum',
    remind: 0,
  },
];

export const seedRoutine = internalMutation({
  args: { email: v.string(), replace: v.optional(v.boolean()) },
  returns: v.string(),
  handler: async (ctx, { email, replace }) => {
    const user = await ctx.db
      .query('users')
      .withIndex('email', (q) => q.eq('email', email))
      .first();
    if (!user) return 'No user with that email';
    const userId = user._id;
    const existing = await ctx.db
      .query('areas')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .take(50);
    if (existing.length && !replace) return 'User already has a planner; pass replace: true to start over';
    if (replace) {
      for (const a of existing) await ctx.db.delete(a._id);
      for (const r of await ctx.db
        .query('rhythmBlocks')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .take(300))
        await ctx.db.delete(r._id);
      for (const d of await ctx.db
        .query('planDays')
        .withIndex('by_userId_and_date', (q) => q.eq('userId', userId))
        .take(300))
        await ctx.db.delete(d._id);
    }
    const ids = new Map<string, Id<'areas'>>();
    for (const [order, a] of AREAS.entries())
      ids.set(a.key, await ctx.db.insert('areas', { userId, name: a.name, colorId: a.colorId, order }));
    for (const s of ROUTINE) {
      await ctx.db.insert('rhythmBlocks', {
        userId,
        variant: s.variant ?? 'standard',
        weekdays: s.days,
        start: s.start,
        end: s.end,
        areaId: ids.get(s.area)!,
        title: s.title,
        kind: s.kind ?? 'block',
        fixed: s.fixed ?? false,
        ...(s.intent ? { intent: s.intent } : {}),
        ...(s.remind === null ? {} : { remindMin: s.remind ?? 5 }),
      });
    }
    await requestCalendarSync(ctx, userId, 0);
    return `Seeded ${AREAS.length} areas and ${ROUTINE.length} blocks`;
  },
});
