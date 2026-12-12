import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import { act, api, clock, explain, isBake, localDay, mutate, read, refusal, whenLabel, write } from './core.ts';
import {
  PARTNER_BASICS,
  PARTNER_CATEGORY_INFO,
  PARTNER_NEVER_SHARED,
  type PartnerCategory,
  partnerCategoryInfo,
  partnerCleanShares,
  partnerLead,
  partnerNormalizeCode,
} from './shared.gen.ts';

type Board = FunctionReturnType<typeof api.partners.scoreboard>;
type Person = Board['people'][number];
type Shared = Extract<Person['categories'][number], { shared: true }>;
type Overview = FunctionReturnType<typeof api.partners.overview>;
type Pair = Result<'partnersBoard'>['pairs'][number];
type Side = Pair['left'];
type Section = Pair['sections'][number];
type Row = Section['rows'][number];
type Week = Result<'partnersBoard'>['weekly'][number];

type RowSpec = { key: PartnerCategory; only?: string[]; extra?: boolean };
type SectionSpec = { id: string; title: string; rows: RowSpec[]; list?: PartnerCategory; now?: boolean };

const SECTIONS: SectionSpec[] = [
  { id: 'schedule', title: 'Schedule', rows: [{ key: 'plan', only: ['plan.blocks'] }], list: 'plan', now: true },
  { id: 'body', title: 'Body', rows: [{ key: 'recovery' }, { key: 'sleep' }, { key: 'strain' }] },
  {
    id: 'work',
    title: 'Work done',
    rows: [{ key: 'tasks' }, { key: 'plan', only: ['plan.focus'], extra: true }],
    list: 'tasks',
  },
  { id: 'workout', title: 'Workout', rows: [{ key: 'workouts' }] },
  { id: 'habits', title: 'Habits', rows: [{ key: 'habits' }], list: 'habits' },
  { id: 'nutrition', title: 'Nutrition', rows: [{ key: 'nutrition' }] },
];

const isUser = (id: string): id is Id<'users'> => id.length > 0;
const isInvite = (id: string): id is Id<'partnerInvites'> => id.length > 0;
const isDisplay = (id: string): id is Id<'partnerDisplays'> => id.length > 0;

const sharesOf = (csv: string) => partnerCleanShares(csv.split(',').filter(Boolean));
const labelsOf = (keys: readonly string[]) =>
  PARTNER_CATEGORY_INFO.filter((c) => keys.includes(c.key))
    .map((c) => c.label)
    .join(', ');

function sharedOf(person: Person, key: PartnerCategory): Shared | null {
  const found = person.categories.find((c) => c.key === key);
  return found?.shared ? found : null;
}

function rowsOf(left: Person, right: Person, spec: RowSpec): Row[] {
  const l = sharedOf(left, spec.key);
  const r = sharedOf(right, spec.key);
  const lines = (l ?? r)?.lines.filter((line) => !spec.only || spec.only.includes(line.id));
  if (!lines)
    return spec.extra
      ? []
      : [
          {
            id: spec.key,
            label: partnerCategoryInfo(spec.key).label,
            left: '',
            right: '',
            leftShared: false,
            rightShared: false,
            leftDim: false,
            rightDim: false,
            lead: 'none',
          },
        ];
  return lines.map((line) => {
    const a = l ? (l.lines.find((x) => x.id === line.id) ?? null) : null;
    const b = r ? (r.lines.find((x) => x.id === line.id) ?? null) : null;
    const aRank = a?.rank ?? null;
    const bRank = b?.rank ?? null;
    return {
      id: line.id,
      label: line.label,
      left: l ? (a?.text ?? '–') : '',
      right: r ? (b?.text ?? '–') : '',
      leftShared: l !== null,
      rightShared: r !== null,
      leftDim: aRank === null,
      rightDim: bRank === null,
      lead: (l && r ? partnerLead(aRank, bRank) : null) ?? 'none',
    };
  });
}

function sectionOf(left: Person, right: Person, spec: SectionSpec): Section {
  const nowOf = (p: Person) => {
    const plan = spec.now ? sharedOf(p, 'plan') : null;
    return { shared: plan !== null, text: plan ? (plan.now ?? 'Nothing planned') : '' };
  };
  const listOf = (p: Person) => {
    const list = spec.list ? sharedOf(p, spec.list) : null;
    const seen = new Map<string, number>();
    return {
      shared: list !== null,
      items: (list ? list.items : []).map((item) => {
        const name = `${item.at} ${item.text}`;
        const nth = seen.get(name) ?? 0;
        seen.set(name, nth + 1);
        return { id: `${name} ${nth}`, text: item.text, at: item.at, state: item.state };
      }),
    };
  };
  return {
    id: spec.id,
    title: spec.title,
    rows: spec.rows.flatMap((row) => rowsOf(left, right, row)),
    hasNow: spec.now === true,
    nowLeft: nowOf(left),
    nowRight: nowOf(right),
    list: spec.list ?? '',
    listLeft: listOf(left),
    listRight: listOf(right),
  };
}

function sideOf(p: Person): Side {
  const won = p.week.wins;
  return {
    name: p.me ? 'You' : p.name,
    rank: p.rank ?? 0,
    score: p.score === null ? '–' : `${p.score}`,
    leads: p.rank === 1 && p.score !== null,
    streak: p.streak ?? 0,
    sub: won > 0 ? (won === 1 ? '1 day won' : `${won} days won`) : p.me ? p.name : 'Manage sharing',
  };
}

function pairsOf(board: Board): Pair[] {
  const me = board.people.find((p) => p.me);
  if (!me) return [];
  return board.people
    .filter((p) => !p.me)
    .map((them) => ({
      id: them.id,
      left: sideOf(me),
      right: sideOf(them),
      sections: SECTIONS.map((spec) => sectionOf(me, them, spec)),
    }));
}

function weekOf(board: Board, p: Person): Week {
  return {
    id: p.id,
    me: p.me,
    name: p.name,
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
  return {
    hint: board.hint ?? '',
    pairs: pairsOf(board),
    weekly: board.people
      .filter((p) => p.ranked)
      .map((p) => weekOf(board, p))
      .sort((a, b) => (a.weekRank || 99) - (b.weekRank || 99)),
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
  const outgoing = o.outgoing.filter((i) => i.expiresAt > now);
  return {
    isEmpty: o.partners.length === 0 && o.incoming.length === 0 && outgoing.length === 0,
    linkExpires: outgoing.find((i) => i.kind === 'link')?.expiresAt ?? 0,
    partners: o.partners.map((p) => ({
      id: p.id,
      name: p.name,
      since: `Partners since ${whenLabel(p.since)}`,
      youShare: p.youShare.join(','),
      theyShare: p.theyShare.length ? labelsOf(p.theyShare) : 'Nothing yet',
    })),
    incoming: o.incoming.map((i) => ({
      id: i.inviteId,
      name: i.fromName,
      sub: i.fromEmail ?? 'Wants to be your partner',
    })),
    outgoing: outgoing.map((i) => ({
      id: i.inviteId,
      name: i.to,
      sub: `Expires ${whenLabel(i.expiresAt)} · ${i.shares.length ? `Will share ${labelsOf(i.shares)}` : 'No categories selected'}`,
    })),
    displays: o.displays.map((d) => {
      const seen =
        d.seenAt === null
          ? 'No activity reported'
          : `Last seen ${whenLabel(d.seenAt)} at ${clock(localDay(d.seenAt).minutes)}`;
      const who = d.partnerIds ? d.partnerIds.map(nameOf).join(', ') || 'Only you' : 'Up to 3 partners';
      return {
        id: d.displayId,
        name: d.name,
        sub: `${seen} · ${who}`,
      };
    }),
    displaysFull: o.displays.length >= o.limits.displays,
  };
}

type Made = Result<'partnersLink'>;
const unmade = (error: string): Made => ({ ok: false, error, code: '', url: '', expiresAt: 0, displayId: '' });

async function made(
  pending: Promise<{ code?: string; url: string; expiresAt?: number; displayId?: string }>,
): Promise<Made> {
  try {
    const { code = '', url, expiresAt = 0, displayId = '' } = await pending;
    return { ok: true, error: '', code, url, expiresAt, displayId };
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
  | 'partnersPreview'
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
    basics: PARTNER_BASICS.join(','),
    categories: PARTNER_CATEGORY_INFO.map((c) => ({
      key: c.key,
      label: c.label,
      weight: c.weight > 0 ? `${c.weight}%` : 'Not scored',
      rule: c.rule,
      caption: `${c.shares}${c.key === 'plan' ? ', plus focus time' : ''}. ${c.never.charAt(0).toUpperCase()}${c.never.slice(1)}.`,
    })),
    never: `${PARTNER_NEVER_SHARED.join(', ')} stay private in Partners.`,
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

  partnersPreview: ([rev, raw]) => {
    const code = partnerNormalizeCode(raw);
    if (!code) return { name: '', error: 'A code is 12 letters and numbers, like ABCD-EFGH-2345.' };
    return read(rev, api.partners.preview, { code }, (invite) => {
      if (!invite) return { name: '', error: 'That code is not open. Ask them for a new link.' };
      if (invite.own) return { name: '', error: 'That is your own invite. Send it to someone else.' };
      if (invite.already) return { name: '', error: `You and ${invite.fromName} are already partners.` };
      return { name: invite.fromName, error: '' };
    });
  },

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

  partnersDisplayCreate: ([name]) => made(act(api.partners.createDisplay, name.trim() ? { name: name.trim() } : {})),

  partnersDisplayRevoke: ([id]) =>
    isDisplay(id)
      ? write(api.partners.revokeDisplay, { displayId: id })
      : Promise.resolve(refusal('That screen is already off.')),
};
