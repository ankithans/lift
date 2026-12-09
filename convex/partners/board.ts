import { v, type Infer } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import {
  PARTNER_CATEGORIES,
  partnerCounted,
  partnerInitial,
  partnerRanks,
  partnerScore,
  partnerWinners,
  type PartnerScores,
} from '../../shared/partners';
import { addDays } from '../calendar/render';
import { getProfile } from '../core/profile';
import { WEEK_LETTERS, mondayOf } from '../habits/engine';
import { localDate } from '../lib/time';
import { fail } from '../lib/util';
import { ownDays, sharedDays, type SharedDay, type SharedPerson } from './gate';
import { MAX_PARTNERS, partnerCategory, type Category } from './model';

const CLOCK_SLACK_MS = 36 * 3600_000;

export function checkedClock(at: number) {
  if (!Number.isFinite(at) || Math.abs(at - Date.now()) > CLOCK_SLACK_MS)
    fail("That time is too far from now: the board shows today and this week, by this device's clock.");
  return at;
}

const categoryView = v.union(
  v.object({ key: partnerCategory, shared: v.literal(false) }),
  v.object({
    key: partnerCategory,
    shared: v.literal(true),
    score: v.union(v.null(), v.number()),
    value: v.string(),
    detail: v.string(),
    counted: v.boolean(),
    lines: v.array(
      v.object({ id: v.string(), label: v.string(), text: v.string(), rank: v.union(v.null(), v.number()) }),
    ),
    items: v.array(
      v.object({
        text: v.string(),
        at: v.string(),
        state: v.union(v.literal('done'), v.literal('now'), v.literal('next'), v.literal('missed'), v.literal('open')),
      }),
    ),
    now: v.union(v.null(), v.string()),
  }),
);

const personView = v.object({
  id: v.id('users'),
  me: v.boolean(),
  name: v.string(),
  initial: v.string(),
  date: v.string(),
  ranked: v.boolean(),
  rank: v.union(v.null(), v.number()),
  score: v.union(v.null(), v.number()),
  streak: v.union(v.null(), v.number()),
  categories: v.array(categoryView),
  week: v.object({
    rank: v.union(v.null(), v.number()),
    average: v.union(v.null(), v.number()),
    wins: v.number(),
  }),
});

export const boardView = v.object({
  at: v.number(),
  today: v.string(),
  weekStart: v.string(),
  counted: v.array(partnerCategory),
  hint: v.union(v.null(), v.string()),
  people: v.array(personView),
  days: v.array(
    v.object({
      date: v.string(),
      letter: v.string(),
      state: v.union(v.literal('done'), v.literal('today'), v.literal('future')),
      winners: v.array(v.id('users')),
      scores: v.array(v.object({ id: v.id('users'), score: v.union(v.null(), v.number()) })),
    }),
  ),
});
export type Board = Infer<typeof boardView>;

type Seat = { person: SharedPerson; me: boolean; mutual: Category[]; mine: Category[] };

const scoresOf = (day: SharedDay): PartnerScores =>
  Object.fromEntries(day.categories.map((c) => [c.key, c.shared ? c.score : null]));

const both = (a: readonly Category[], b: readonly Category[]) => a.filter((c) => b.includes(c));

function scoreDay(seats: Seat[], pick: (s: Seat) => SharedDay) {
  const scores = seats.map((s) => scoresOf(pick(s)));
  const counted = partnerCounted(
    seats.filter((s) => !s.me).map((s) => s.mutual),
    scores,
  );
  return { counted, scores: scores.map((s) => (counted.length ? partnerScore(s, counted) : null)) };
}

export async function buildBoard(
  ctx: QueryCtx,
  viewerId: Id<'users'>,
  at: number,
  display?: { partnerIds?: Id<'users'>[]; seats: number },
): Promise<Board> {
  const profile = await getProfile(ctx, viewerId);
  const today = localDate(at, profile?.timezone ?? 'UTC');
  const weekStart = mondayOf(today);
  const window = { at, weekStart };

  const links = await ctx.db
    .query('partnerLinks')
    .withIndex('by_userId_and_partnerId', (q) => q.eq('userId', viewerId))
    .take(MAX_PARTNERS);
  const partners: Seat[] = [];
  for (const link of links) {
    if (display?.partnerIds && !display.partnerIds.includes(link.partnerId)) continue;
    const shared = await sharedDays(ctx, { ownerId: link.partnerId, viewerId }, window);
    if (shared)
      partners.push({
        person: shared,
        me: false,
        mutual: both(shared.ownerShares, shared.viewerShares),
        mine: shared.viewerShares,
      });
  }
  const ranked = partners.filter((p) => p.mutual.length > 0).slice(0, display ? display.seats - 1 : MAX_PARTNERS);
  const shown = display ? ranked : partners;
  const ownView = display
    ? PARTNER_CATEGORIES.filter((c) => ranked.length > 0 && ranked.every((p) => p.mine.includes(c)))
    : PARTNER_CATEGORIES;
  const me: Seat = { person: await ownDays(ctx, viewerId, window, ownView), me: true, mutual: [], mine: [] };
  const seats = [me, ...ranked];

  const now = scoreDay(seats, (s) => s.person.now);
  const ranks = partnerRanks(now.scores);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(weekStart, i);
    const state = date < today ? ('done' as const) : date === today ? ('today' as const) : ('future' as const);
    const scored =
      state === 'future'
        ? seats.map(() => null)
        : state === 'today'
          ? now.scores
          : scoreDay(seats, (s) => s.person.week[i]).scores;
    const scores = seats.map((s, n) => ({ id: s.person.id, score: scored[n] }));
    return { date, letter: WEEK_LETTERS[i], state, winners: state === 'future' ? [] : partnerWinners(scores), scores };
  });

  const weekOf = (n: number) => {
    const scored = days.map((d) => d.scores[n].score).filter((s): s is number => s !== null);
    const id = seats[n].person.id;
    return {
      average: scored.length ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length) : null,
      wins: days.filter((d) => d.state === 'done' && d.winners.includes(id)).length,
    };
  };
  const weeks = seats.map((_, n) => weekOf(n));
  const weekRanks = partnerRanks(weeks.map((w) => w.average));

  const card = (seat: Seat, n: number | null) => ({
    id: seat.person.id,
    me: seat.me,
    name: seat.person.name,
    initial: partnerInitial(seat.person.name),
    date: seat.person.today,
    ranked: n !== null,
    rank: n === null ? null : ranks[n],
    score: n === null ? null : now.scores[n],
    streak: seat.person.streak,
    categories: seat.person.now.categories.map((c) =>
      c.shared
        ? {
            key: c.key,
            shared: true as const,
            score: c.score,
            value: c.value,
            detail: c.detail,
            counted: n !== null && now.counted.includes(c.key) && c.score !== null,
            lines: c.facts?.lines ?? [],
            items: c.facts?.items ?? [],
            now: c.facts?.now ?? null,
          }
        : c,
    ),
    week: n === null ? { rank: null, average: null, wins: 0 } : { rank: weekRanks[n], ...weeks[n] },
  });
  const people = [
    ...seats.map((s, n) => card(s, n)),
    ...shown.filter((p) => !ranked.includes(p)).map((p) => card(p, null)),
  ].sort(
    (a, b) => (a.rank ?? 99) - (b.rank ?? 99) || Number(b.ranked) - Number(a.ranked) || Number(b.me) - Number(a.me),
  );

  const hint =
    partners.length === 0
      ? 'Invite a partner to start a scoreboard.'
      : ranked.length === 0
        ? 'Nothing is shared both ways yet. Choose what to share with a partner to start a score.'
        : now.counted.length === 0
          ? 'No category has data from everyone yet today, so there is no score to compare.'
          : null;
  return { at, today, weekStart, counted: now.counted, hint, people, days };
}
