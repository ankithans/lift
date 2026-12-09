import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import { act, api, explain, isBake, mutate, read, refusal, whenLabel, write } from './core.ts';
import {
  PARTNER_CATEGORY_INFO,
  PARTNER_NEVER_SHARED,
  partnerCategoryInfo,
  partnerCleanShares,
  partnerInitial,
  partnerNormalizeCode,
} from './shared.gen.ts';

type Board = FunctionReturnType<typeof api.partners.scoreboard>;
type Person = Board['people'][number];
type Overview = FunctionReturnType<typeof api.partners.overview>;
type Card = Result<'partnersBoard'>['people'][number];

const LIVE_MS = 11 * 60_000;
const DAY_MS = 24 * 3600_000;

const isUser = (id: string): id is Id<'users'> => id.length > 0;
const isInvite = (id: string): id is Id<'partnerInvites'> => id.length > 0;
const isDisplay = (id: string): id is Id<'partnerDisplays'> => id.length > 0;

const sharesOf = (csv: string) => partnerCleanShares(csv.split(',').filter(Boolean));
const labelsOf = (keys: readonly string[]) =>
  PARTNER_CATEGORY_INFO.filter((c) => keys.includes(c.key))
    .map((c) => c.label)
    .join(', ');

function cardOf(board: Board, p: Person): Card {
  const counted = p.categories.filter((c) => c.shared && c.counted).length;
  return {
    id: p.id,
    me: p.me,
    name: p.name,
    initial: p.initial,
    ranked: p.ranked,
    rank: p.rank ?? 0,
    score: p.score === null ? '–' : `${p.score}`,
    leads: p.rank === 1 && p.score !== null,
    streak: p.streak ?? 0,
    note:
      p.score === null
        ? p.ranked
          ? 'No score yet today'
          : 'Nothing shared both ways'
        : `${counted} ${counted === 1 ? 'category' : 'categories'} counted`,
    cats: p.categories.map((c) => ({
      key: c.key,
      label: partnerCategoryInfo(c.key).label,
      shared: c.shared,
      counted: c.shared && c.counted,
      frac: c.shared && c.score !== null ? Math.max(0.03, c.score / 100) : 0,
      value: c.shared ? c.value : 'Not shared',
      detail: c.shared ? c.detail : '',
    })),
    weekRank: p.week.rank ?? 0,
    weekAvg: p.week.average === null ? '–' : `${p.week.average}`,
    wins: p.week.wins,
    bars: board.days.map((d) => {
      const score = d.scores.find((s) => s.id === p.id)?.score ?? null;
      return {
        date: d.date,
        frac: score === null ? 0 : Math.max(0.06, score / 100),
        tone: d.state === 'done' && d.winners.includes(p.id) ? 'won' : d.state === 'today' ? 'today' : 'plain',
      };
    }),
  };
}

function boardOf(board: Board): Result<'partnersBoard'> {
  const people = board.people.map((p) => cardOf(board, p));
  return {
    hint: board.hint ?? '',
    people,
    weekly: people.filter((p) => p.ranked).sort((a, b) => (a.weekRank || 99) - (b.weekRank || 99)),
    days: board.days.map((d) => {
      const winner = d.winners.length === 1 ? board.people.find((p) => p.id === d.winners[0]) : undefined;
      return {
        date: d.date,
        letter: d.letter,
        state: d.state,
        mark: d.state === 'future' ? '' : winner ? winner.initial : d.winners.length > 1 ? '=' : '–',
        won: winner !== undefined,
        label: winner
          ? `${winner.name} ${d.state === 'today' ? 'leads' : 'won'}`
          : d.state === 'future'
            ? 'Not yet'
            : d.winners.length > 1
              ? 'A tie'
              : 'No score',
      };
    }),
  };
}

function overviewOf(o: Overview, now: number): Result<'partnersOverview'> {
  const nameOf = (id: string) => o.partners.find((p) => p.id === id)?.name ?? 'Former partner';
  return {
    empty: o.partners.length === 0 && o.incoming.length === 0 && o.outgoing.length === 0,
    partners: o.partners.map((p) => ({
      id: p.id,
      name: p.name,
      initial: p.initial,
      since: `Partners since ${whenLabel(p.since)}`,
      youShare: p.youShare.join(','),
      theyShare: p.theyShare.length ? labelsOf(p.theyShare) : 'Nothing yet',
    })),
    incoming: o.incoming.map((i) => ({
      id: i.inviteId,
      name: i.fromName,
      initial: partnerInitial(i.fromName),
      sub: i.fromEmail ?? 'Wants to be your partner',
    })),
    outgoing: o.outgoing.map((i) => {
      const days = Math.max(1, Math.ceil((i.expiresAt - now) / DAY_MS));
      return { id: i.inviteId, to: i.to, sub: `Open for ${days} more ${days === 1 ? 'day' : 'days'}` };
    }),
    displays: o.displays.map((d) => {
      const live = d.seenAt !== null && now - d.seenAt < LIVE_MS;
      const who = d.partnerIds ? d.partnerIds.map(nameOf).join(', ') || 'Only you' : 'Every partner';
      return {
        id: d.displayId,
        name: d.name,
        live,
        sub: `${live ? 'Live' : d.seenAt ? 'Not open right now' : 'Never opened'} · ${who}`,
      };
    }),
    displaysFull: o.displays.length >= o.limits.displays,
  };
}

type Made = Result<'partnersLink'>;
const unmade = (error: string): Made => ({ ok: false, error, code: '', url: '' });

async function made(pending: Promise<{ code: string; url: string }>): Promise<Made> {
  try {
    const { code, url } = await pending;
    return { ok: true, error: '', code, url };
  } catch (e) {
    if (isBake(e)) throw e;
    return unmade(explain(e).message);
  }
}

export const sources: Pick<
  Sources,
  | 'partnersBoard'
  | 'partnersOverview'
  | 'partnersGuide'
  | 'partnersInvite'
  | 'partnersLink'
  | 'partnersJoin'
  | 'partnersAnswer'
  | 'partnersCancel'
  | 'partnersShare'
  | 'partnersRemove'
  | 'partnersDisplayCreate'
  | 'partnersDisplayRevoke'
> = {
  partnersBoard: ([rev, at]) => read(rev, api.partners.scoreboard, { at }, boardOf),

  partnersOverview: ([rev, now]) => read(rev, api.partners.overview, {}, (o) => overviewOf(o, now)),

  partnersGuide: () => ({
    categories: PARTNER_CATEGORY_INFO.map((c) => ({
      key: c.key,
      label: c.label,
      weight: `${c.weight}%`,
      rule: c.rule,
      caption: `${c.shares}; ${c.never}.`,
    })),
    never: `Never shared with anyone, and there is no switch for them: ${PARTNER_NEVER_SHARED.join(', ').toLowerCase()}.`,
  }),

  partnersInvite: async ([email]) => {
    if (email.trim() === '') return { ok: false, error: 'Enter the email address they use for Lift.', message: '' };
    try {
      const { message } = await mutate(api.partners.invite, { email });
      return { ok: true, error: '', message };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: explain(e).message, message: '' };
    }
  },

  partnersLink: () => made(act(api.partners.createLink, {})),

  partnersJoin: async ([code]) => {
    if (!partnerNormalizeCode(code)) return refusal('A code is 12 letters and numbers, like ABCD-EFGH-2345.');
    return await write(api.partners.acceptCode, { code });
  },

  partnersAnswer: ([id, accept, share]) =>
    isInvite(id)
      ? write(api.partners.answer, { inviteId: id, accept, share: sharesOf(share) })
      : Promise.resolve(refusal('That invite is no longer open.')),

  partnersCancel: ([id]) =>
    isInvite(id)
      ? write(api.partners.cancelInvite, { inviteId: id })
      : Promise.resolve(refusal('That invite is no longer open.')),

  partnersShare: ([id, share]) =>
    isUser(id)
      ? write(api.partners.share, { partnerId: id, share: sharesOf(share) })
      : Promise.resolve(refusal('Pick a partner first.')),

  partnersRemove: ([id]) =>
    isUser(id) ? write(api.partners.remove, { partnerId: id }) : Promise.resolve(refusal('Pick a partner first.')),

  partnersDisplayCreate: ([name]) =>
    made(
      act(api.partners.createDisplay, name.trim() ? { name: name.trim() } : {}).then(({ url }) => ({ code: '', url })),
    ),

  partnersDisplayRevoke: ([id]) =>
    isDisplay(id)
      ? write(api.partners.revokeDisplay, { displayId: id })
      : Promise.resolve(refusal('That screen is already off.')),
};
