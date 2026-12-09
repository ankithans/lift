import { HOUR, RateLimiter } from '@convex-dev/rate-limiter';
import { v } from 'convex/values';
import { components, internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { partnerCleanShares, partnerInitial, partnerNormalizeCode } from '../../shared/partners';
import { access } from '../lib/access';
import { defineAction, defineMutation, defineQuery } from '../lib/commands';
import { randomUrlSafe, sha256Hex } from '../lib/crypto';
import { fail, own, type Ctx } from '../lib/util';
import { boardView, buildBoard, checkedClock } from '../partners/board';
import { linkBetween, nameOf, sharesBetween } from '../partners/gate';
import { displaysOf, link, linksOf, unlink, verifiedEmail } from '../partners/links';
import {
  INVITE_TTL_MS,
  MAX_DISPLAYS,
  MAX_DISPLAY_PEOPLE,
  MAX_PARTNERS,
  MAX_PENDING_INVITES,
  partnerCategory,
} from '../partners/model';

const limits = new RateLimiter(components.rateLimiter, {
  partnerInvite: { kind: 'token bucket', rate: 10, period: HOUR, capacity: 10 },
  partnerCode: { kind: 'token bucket', rate: 20, period: HOUR, capacity: 20 },
});

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const SENT = { message: "If they have a Lift account, they'll see your invite." };
const GONE = 'That invite is no longer open.';

const appUrl = () => (process.env.SITE_URL ?? 'https://lift.ankithans.com').replace(/\/$/, '');

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const chars = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
}

const invitesOf = (ctx: Ctx, userId: Id<'users'>) =>
  ctx.db
    .query('partnerInvites')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .take(MAX_PENDING_INVITES * 4);

async function accountFor(ctx: Ctx, email: string) {
  const users = await ctx.db
    .query('users')
    .withIndex('email', (q) => q.eq('email', email))
    .take(5);
  return users.find((u) => u.emailVerificationTime !== undefined) ?? null;
}

async function incomingFor(ctx: Ctx, userId: Id<'users'>) {
  const email = verifiedEmail(await ctx.db.get(userId));
  if (!email) return [];
  const rows = await ctx.db
    .query('partnerInvites')
    .withIndex('by_toEmail', (q) => q.eq('toEmail', email))
    .take(50);
  const now = Date.now();
  return rows.filter((i) => i.status === 'pending' && i.expiresAt > now && i.userId !== userId);
}

async function dropExpired(ctx: MutationCtx, userId: Id<'users'>) {
  const now = Date.now();
  const live = [];
  for (const invite of await invitesOf(ctx, userId)) {
    if (invite.expiresAt > now) live.push(invite);
    else await ctx.db.delete(invite._id);
  }
  return live;
}

async function roomFor(ctx: Ctx, userId: Id<'users'>, partnerId: Id<'users'>) {
  if ((await linksOf(ctx, userId)).length >= MAX_PARTNERS)
    fail(`You can have ${MAX_PARTNERS} partners at most. Remove one to add another.`);
  if ((await linksOf(ctx, partnerId)).length >= MAX_PARTNERS) fail('They cannot add another partner right now.');
}

export const listPartners = defineQuery(access('partners', 'read'), {
  name: 'list_partners',
  description:
    "The person's partners (other Lift accounts they linked with for a daily scoreboard): each partner's name, when they linked, the categories the person shares with them (`youShare`) and the ones they share back (`theyShare`), out of plan, recovery, sleep, workouts, habits, strain, tasks and nutrition. Also invites waiting for an answer (`incoming`), invites the person sent (`outgoing`) and their big-screen displays. Money, notes, the journal, health records and photos are never shared with a partner.",
  args: {},
  returns: v.object({
    partners: v.array(
      v.object({
        id: v.id('users'),
        name: v.string(),
        initial: v.string(),
        since: v.number(),
        youShare: v.array(partnerCategory),
        theyShare: v.array(partnerCategory),
      }),
    ),
    incoming: v.array(
      v.object({
        inviteId: v.id('partnerInvites'),
        fromName: v.string(),
        fromEmail: v.union(v.null(), v.string()),
        createdAt: v.number(),
      }),
    ),
    outgoing: v.array(
      v.object({
        inviteId: v.id('partnerInvites'),
        kind: v.union(v.literal('email'), v.literal('link')),
        to: v.string(),
        shares: v.array(partnerCategory),
        createdAt: v.number(),
        expiresAt: v.number(),
      }),
    ),
    displays: v.array(
      v.object({
        displayId: v.id('partnerDisplays'),
        name: v.string(),
        createdAt: v.number(),
        seenAt: v.union(v.null(), v.number()),
        partnerIds: v.union(v.null(), v.array(v.id('users'))),
      }),
    ),
    limits: v.object({ partners: v.number(), invites: v.number(), displays: v.number() }),
  }),
  run: async (ctx, { userId }) => {
    const partners = [];
    for (const mine of await linksOf(ctx, userId)) {
      const shares = await sharesBetween(ctx, mine.partnerId, userId);
      if (!shares) continue;
      const name = await nameOf(ctx, mine.partnerId);
      partners.push({
        id: mine.partnerId,
        name,
        initial: partnerInitial(name),
        since: shares.since,
        youShare: partnerCleanShares(shares.viewerShares),
        theyShare: partnerCleanShares(shares.ownerShares),
      });
    }
    const incoming = [];
    for (const invite of await incomingFor(ctx, userId)) {
      if (await linkBetween(ctx, userId, invite.userId)) continue;
      incoming.push({
        inviteId: invite._id,
        fromName: await nameOf(ctx, invite.userId),
        fromEmail: (await ctx.db.get(invite.userId))?.email ?? null,
        createdAt: invite.createdAt,
      });
    }
    const now = Date.now();
    const outgoing = (await invitesOf(ctx, userId))
      .filter((i) => i.expiresAt > now)
      .map((i) => ({
        inviteId: i._id,
        kind: i.toEmail !== undefined ? ('email' as const) : ('link' as const),
        to: i.toEmail ?? 'Invite link',
        shares: i.shares,
        createdAt: i.createdAt,
        expiresAt: i.expiresAt,
      }));
    const displays = (await displaysOf(ctx, userId)).map((d) => ({
      displayId: d._id,
      name: d.name,
      createdAt: d.createdAt,
      seenAt: d.seenAt ?? null,
      partnerIds: d.partnerIds ?? null,
    }));
    return {
      partners: partners.sort((a, b) => a.since - b.since),
      incoming,
      outgoing,
      displays,
      limits: { partners: MAX_PARTNERS, invites: MAX_PENDING_INVITES, displays: MAX_DISPLAYS },
    };
  },
  summarize: (_a, r) => `looked at your partners (${r.partners.length})`,
});

export const getScoreboard = defineQuery(access('partners', 'read'), {
  name: 'get_partner_scoreboard',
  description:
    "The partner scoreboard, today and this week in one answer. `people` are ranked for today: each has `score` (0-100, null when nothing can be compared), `rank`, the habit `streak`, and `categories` (plan, recovery, sleep, workouts, habits, strain, tasks, nutrition). A category the partner has not shared is `{ shared: false }`: it is hidden, not zero, so never report it as a number. A shared one has `score`, a short `value` and `detail`, `counted` (whether it is in today's score), and today's real values: `lines` (rows such as Recovery, HRV, Resting HR, Asleep, Blocks done, Focus time, Tasks done, Session, Habits, Protein; `rank` is a comparable number, higher leads), `items` (today's blocks with times, task titles, habits ticked or not; `state` done|now|next|missed|open) and, for plan, `now` (the block they are in). Nutrition is shown but never scored. `counted` lists the categories in the score: only those everyone ranked shares both ways and has data for. For the week: `people[].week` has `average`, `wins` and `rank`; `days` has each day's `scores` and `winners`. Each person's day is their own local date. `at`: epoch ms of now (default: the server's clock).",
  args: { at: v.optional(v.number()) },
  returns: boardView,
  run: async (ctx, { userId }, { at }) => await buildBoard(ctx, userId, checkedClock(at ?? Date.now())),
  summarize: (_a, r) =>
    `looked at the partner scoreboard (${r.people.length} ${r.people.length === 1 ? 'person' : 'people'})`,
});

export const invitePartner = defineMutation(access('partners', 'write'), {
  name: 'invite_partner',
  description:
    "Invite another Lift account, by its email address, to be the person's partner. Nothing is shared until each side switches categories on in Lift → Partners (only the person can choose `share`; agents must leave it out). The answer is the same whether or not that address has a Lift account, so it cannot be used to find out who uses Lift.",
  args: { email: v.string(), share: v.optional(v.array(partnerCategory)) },
  returns: v.object({ message: v.string() }),
  run: async (ctx, { userId, actor }, a) => {
    const email = a.email.trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) fail('Enter the email address they use for Lift.');
    if (actor !== 'user' && a.share?.length)
      fail('Only the person can choose what to share. Leave `share` out; they switch it on in Lift, under Partners.');
    const me = await ctx.db.get(userId);
    if (me?.email?.trim().toLowerCase() === email) fail('That is your own address. Invite someone else.');
    const limited = await limits.limit(ctx, 'partnerInvite', { key: userId });
    if (!limited.ok) fail('That is a lot of invites. Try again in an hour.');
    const mine = await dropExpired(ctx, userId);
    if (mine.some((i) => i.toEmail === email)) return SENT;
    if (mine.length >= MAX_PENDING_INVITES)
      fail(`You have ${MAX_PENDING_INVITES} invites waiting. Cancel one before sending another.`);
    const them = await accountFor(ctx, email);
    if (them && (await linkBetween(ctx, userId, them._id))) return SENT;
    if (them && (await incomingFor(ctx, userId)).some((i) => i.userId === them._id))
      fail('They already invited you. Answer their invite on the Partners screen.');
    const now = Date.now();
    await ctx.db.insert('partnerInvites', {
      userId,
      toEmail: email,
      shares: partnerCleanShares(a.share ?? []),
      status: 'pending',
      createdAt: now,
      expiresAt: now + INVITE_TTL_MS,
    });
    return SENT;
  },
  irreversible: 'Cancel the invite in Lift, under Partners.',
  summarize: (a) => `invited ${a.email.trim().toLowerCase()} to be your partner`,
});

export const createPartnerLink = defineAction(access('partners', 'none'), {
  name: 'create_partner_link',
  description:
    'Make an invite link and code to send to one person (any older link stops working). It works once, for 14 days. Nothing is shared by joining.',
  args: {},
  returns: v.object({ code: v.string(), url: v.string(), expiresAt: v.number() }),
  run: async (ctx, { userId }): Promise<{ code: string; url: string; expiresAt: number }> => {
    const code = randomCode();
    const expiresAt: number = await ctx.runMutation(internal.partners.storeLink, {
      userId,
      codeHash: await sha256Hex(code),
    });
    return { code, url: `${appUrl()}/partners/join/${code}`, expiresAt };
  },
});

export async function storePartnerLink(ctx: MutationCtx, userId: Id<'users'>, codeHash: string) {
  const limited = await limits.limit(ctx, 'partnerInvite', { key: userId });
  if (!limited.ok) fail('That is a lot of invites. Try again in an hour.');
  const live = [];
  for (const invite of await dropExpired(ctx, userId)) {
    if (invite.codeHash === undefined) live.push(invite);
    else await ctx.db.delete(invite._id);
  }
  if (live.length >= MAX_PENDING_INVITES)
    fail(`You have ${MAX_PENDING_INVITES} invites waiting. Cancel one before making a link.`);
  const now = Date.now();
  const expiresAt = now + INVITE_TTL_MS;
  await ctx.db.insert('partnerInvites', { userId, codeHash, shares: [], status: 'pending', createdAt: now, expiresAt });
  return expiresAt;
}

async function inviteByCode(ctx: Ctx, raw: string) {
  const code = partnerNormalizeCode(raw);
  if (!code) return null;
  const codeHash = await sha256Hex(code);
  const invite = await ctx.db
    .query('partnerInvites')
    .withIndex('by_codeHash', (q) => q.eq('codeHash', codeHash))
    .unique();
  return invite && invite.status === 'pending' && invite.expiresAt > Date.now() ? invite : null;
}

export const getPartnerInvite = defineQuery(access('partners', 'none'), {
  name: 'get_partner_invite',
  description: 'Who an invite code or link is from, before accepting it. null when the code is not open.',
  args: { code: v.string() },
  returns: v.union(
    v.null(),
    v.object({ fromName: v.string(), initial: v.string(), own: v.boolean(), already: v.boolean() }),
  ),
  run: async (ctx, { userId }, { code }) => {
    const invite = await inviteByCode(ctx, code);
    if (!invite) return null;
    const fromName = await nameOf(ctx, invite.userId);
    return {
      fromName,
      initial: partnerInitial(fromName),
      own: invite.userId === userId,
      already: (await linkBetween(ctx, userId, invite.userId)) !== null,
    };
  },
});

export const acceptPartnerCode = defineMutation(access('partners', 'none'), {
  name: 'accept_partner_code',
  description:
    'Accept an invite link or code and become partners. `share`: the categories to share with them from now (default none).',
  args: { code: v.string(), share: v.optional(v.array(partnerCategory)) },
  returns: v.object({ partnerId: v.id('users'), name: v.string() }),
  run: async (ctx, { userId }, { code, share }) => {
    const limited = await limits.limit(ctx, 'partnerCode', { key: userId });
    if (!limited.ok) fail('Too many tries. Wait an hour, then try the code again.');
    const invite = (await inviteByCode(ctx, code)) ?? fail('That code is not open. Ask them for a new link.');
    if (invite.userId === userId) fail('That is your own invite. Send it to someone else.');
    if (!(await linkBetween(ctx, userId, invite.userId))) await roomFor(ctx, userId, invite.userId);
    await link(
      ctx,
      { userId, shares: partnerCleanShares(share ?? []) },
      { userId: invite.userId, shares: (await linkBetween(ctx, invite.userId, userId))?.shares ?? [] },
    );
    await ctx.db.delete(invite._id);
    return { partnerId: invite.userId, name: await nameOf(ctx, invite.userId) };
  },
  audit: true,
  summarize: (_a, r) => `became partners with ${r.name}`,
});

export const answerPartnerInvite = defineMutation(access('partners', 'none'), {
  name: 'answer_partner_invite',
  description:
    'Answer an invite sent to the person: `accept` true makes you partners and shares `share` (the categories you choose, default none) with them; false declines without telling them.',
  args: { inviteId: v.id('partnerInvites'), accept: v.boolean(), share: v.optional(v.array(partnerCategory)) },
  returns: v.object({ partnerId: v.union(v.null(), v.id('users')), name: v.string() }),
  run: async (ctx, { userId }, { inviteId, accept, share }) => {
    const invite = (await incomingFor(ctx, userId)).find((i) => i._id === inviteId) ?? fail(GONE);
    const name = await nameOf(ctx, invite.userId);
    if (!accept) {
      await ctx.db.patch(invite._id, { status: 'declined' });
      return { partnerId: null, name };
    }
    if (!(await linkBetween(ctx, userId, invite.userId))) await roomFor(ctx, userId, invite.userId);
    await link(
      ctx,
      { userId, shares: partnerCleanShares(share ?? []) },
      { userId: invite.userId, shares: partnerCleanShares(invite.shares) },
    );
    await ctx.db.delete(invite._id);
    return { partnerId: invite.userId, name };
  },
  audit: true,
  summarize: (a, r) => (a.accept ? `became partners with ${r.name}` : `declined ${r.name}'s partner invite`),
});

export const cancelPartnerInvite = defineMutation(access('partners', 'none'), {
  name: 'cancel_partner_invite',
  description: 'Take back an invite the person sent, or turn off their invite link.',
  args: { inviteId: v.id('partnerInvites') },
  returns: v.null(),
  run: async (ctx, { userId }, { inviteId }) => {
    const invite = await own(ctx, userId, 'partnerInvites', inviteId);
    await ctx.db.delete(invite._id);
    return null;
  },
});

export const setPartnerSharing = defineMutation(access('partners', 'none'), {
  name: 'set_partner_sharing',
  description:
    'Choose exactly which categories the person shares with one partner (plan, recovery, sleep, workouts, habits, strain, tasks, nutrition). An empty list shares nothing. It takes effect at once on their screens.',
  args: { partnerId: v.id('users'), share: v.array(partnerCategory) },
  returns: v.object({ share: v.array(partnerCategory), name: v.string() }),
  run: async (ctx, { userId }, { partnerId, share }) => {
    if (!(await sharesBetween(ctx, partnerId, userId))) fail('They are not your partner.');
    const mine = (await linkBetween(ctx, userId, partnerId)) ?? fail('They are not your partner.');
    const next = partnerCleanShares(share);
    await ctx.db.patch(mine._id, { shares: next });
    return { share: next, name: await nameOf(ctx, partnerId) };
  },
  audit: true,
  summarize: (_a, r) =>
    r.share.length ? `now share ${r.share.join(', ')} with ${r.name}` : `stopped sharing with ${r.name}`,
});

export const removePartner = defineMutation(access('partners', 'none'), {
  name: 'remove_partner',
  description:
    'Stop being partners with someone. Both sides lose access to what the other shared, at once, on every screen and big screen.',
  args: { partnerId: v.id('users') },
  returns: v.object({ name: v.string() }),
  run: async (ctx, { userId }, { partnerId }) => {
    const name = await nameOf(ctx, partnerId);
    if ((await unlink(ctx, userId, partnerId)) === 0) fail('They are not your partner.');
    return { name };
  },
  audit: true,
  summarize: (_a, r) => `removed ${r.name} as a partner`,
});

export const createPartnerDisplay = defineAction(access('partners', 'none'), {
  name: 'create_partner_display',
  description:
    'Make a big-screen link for a TV or monitor: it shows the scoreboard with no sign-in. The link is shown once. `partnerIds` picks who is on it (default: every partner you share with, three at most beside you).',
  args: { name: v.optional(v.string()), partnerIds: v.optional(v.array(v.id('users'))) },
  returns: v.object({ displayId: v.id('partnerDisplays'), token: v.string(), url: v.string() }),
  run: async (
    ctx,
    { userId },
    { name, partnerIds },
  ): Promise<{ displayId: Id<'partnerDisplays'>; token: string; url: string }> => {
    const token = randomUrlSafe(24);
    const displayId: Id<'partnerDisplays'> = await ctx.runMutation(internal.partners.storeDisplay, {
      userId,
      name: name ?? '',
      tokenHash: await sha256Hex(token),
      ...(partnerIds ? { partnerIds } : {}),
    });
    return { displayId, token, url: `${appUrl()}/display/${token}` };
  },
});

export async function storePartnerDisplay(
  ctx: MutationCtx,
  a: { userId: Id<'users'>; name: string; tokenHash: string; partnerIds?: Id<'users'>[] },
) {
  if ((await displaysOf(ctx, a.userId)).length >= MAX_DISPLAYS)
    fail(`You can have ${MAX_DISPLAYS} big screens. Turn one off to add another.`);
  const partnerIds = a.partnerIds ? [...new Set(a.partnerIds)].slice(0, MAX_DISPLAY_PEOPLE - 1) : undefined;
  for (const id of partnerIds ?? [])
    if (!(await sharesBetween(ctx, id, a.userId))) fail('A big screen can only show your partners.');
  return await ctx.db.insert('partnerDisplays', {
    userId: a.userId,
    name: a.name.replace(/\s+/g, ' ').trim().slice(0, 40) || 'Big screen',
    tokenHash: a.tokenHash,
    ...(partnerIds ? { partnerIds } : {}),
    createdAt: Date.now(),
  });
}

export const revokePartnerDisplay = defineMutation(access('partners', 'none'), {
  name: 'revoke_partner_display',
  description: 'Turn off a big-screen link. An open screen stops showing the scoreboard at once.',
  args: { displayId: v.id('partnerDisplays') },
  returns: v.null(),
  run: async (ctx, { userId }, { displayId }) => {
    const display = await own(ctx, userId, 'partnerDisplays', displayId);
    await ctx.db.delete(display._id);
    return null;
  },
});
