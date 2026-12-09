/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import type { FunctionReturnType, StorageActionWriter } from 'convex/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { PARTNER_CATEGORIES } from '../shared/partners';
import { sha256Hex } from './lib/crypto';
import { sharedDays } from './partners/gate';
import type { Category } from './partners/model';
import { TOOL_BY_NAME } from './tools/registry';

const modules = import.meta.glob('./**/*.ts');
const WED = '2026-12-09';
const NOON_IST = Date.parse(`${WED}T08:30:00Z`);
const ALL: Category[] = [...PARTNER_CATEGORIES];
const SECRET = 'SECRET';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOON_IST);
});
afterEach(() => {
  vi.useRealTimers();
});

type T = ReturnType<typeof convexTest>;
type Seed = MutationCtx & { storage: StorageActionWriter };

async function person(t: T, tag: string, timezone = 'Asia/Kolkata') {
  const name = tag.charAt(0).toUpperCase() + tag.slice(1);
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: `${tag}@example.com`, emailVerificationTime: 1, name });
    await ctx.db.insert('profiles', {
      userId,
      displayName: name,
      unit: 'kg',
      weekStartsOn: 1,
      timezone,
      defaultRestSec: 90,
      onboardedAt: 1,
    });
    return userId;
  });
}

async function fillDay(
  ctx: Seed,
  userId: Id<'users'>,
  tag: string,
  o: { whoop?: boolean; date?: string; at?: number; habitsDone?: number; workout?: boolean } = {},
) {
  const date = o.date ?? WED;
  const at = o.at ?? NOON_IST;
  const areaId = await ctx.db.insert('areas', { userId, name: `${tag}-${SECRET}-area`, colorId: '2', order: 0 });
  const block = (key: string, start: number, status: 'planned' | 'done' | 'skipped') => ({
    key,
    areaId,
    title: `${tag}-${SECRET}-block-${key}`,
    start,
    end: start + 60,
    kind: 'block' as const,
    fixed: false,
    status,
  });
  await ctx.db.insert('planDays', {
    userId,
    date,
    mode: 'normal',
    note: `${tag}-${SECRET}-day-note`,
    blocks: [
      block('a', 6 * 60, 'done'),
      {
        ...block('b', 9 * 60, 'planned'),
        todos: [
          { text: `${tag}-${SECRET}-todo`, done: true },
          { text: `${tag}-${SECRET}-todo-2`, done: false },
        ],
      },
      block('c', 11 * 60, 'skipped'),
      block('d', 20 * 60, 'planned'),
    ],
  });
  for (const [i, name] of ['read', 'walk'].entries()) {
    const habitId = await ctx.db.insert('habits', {
      userId,
      name: `${tag}-${SECRET}-habit-${name}`,
      icon: 'check',
      colorId: '2',
      order: i,
      schedule: { days: [0, 1, 2, 3, 4, 5, 6] },
      startDate: '2026-11-01',
    });
    if (i < (o.habitsDone ?? 1)) await ctx.db.insert('habitCheckins', { userId, habitId, date, at });
  }
  if (o.workout !== false)
    await ctx.db.insert('workouts', {
      userId,
      title: `${tag} push day`,
      status: 'completed',
      startedAt: at - 3 * 3600_000,
      finishedAt: at - 2 * 3600_000,
      notes: `${tag}-${SECRET}-workout-notes`,
      source: 'user',
      stats: { durationSec: 3600, sets: 14, reps: 120, volumeKg: 5000, prs: 1 },
    });
  await ctx.db.insert('items', {
    userId,
    source: 'app',
    sourceKey: `t:${tag}:1`,
    kind: 'task',
    title: `${tag}-${SECRET}-task`,
    occurredAt: at - 5 * 3600_000,
    status: 'done',
    importance: 'normal',
    links: [],
    triagedAt: at - 3600_000,
  });
  if (o.whoop !== false) {
    await ctx.db.insert('whoopConnections', {
      userId,
      whoopUserId: tag.length,
      accessToken: `${tag}-${SECRET}-whoop-access`,
      refreshToken: `${tag}-${SECRET}-whoop-refresh`,
      expiresAt: 9e15,
      scope: 'offline',
      status: 'connected',
      connectedAt: 1,
    });
    const woke = at - 6 * 3600_000;
    const base = { userId, updatedAt: woke, scoreState: 'SCORED' as const, cycleId: `${tag}-cycle` };
    await ctx.db.insert('whoopRecords', {
      ...base,
      kind: 'cycle',
      externalId: `${tag}-cycle`,
      startAt: woke - 8 * 3600_000,
      metrics: { strain: 12.3, kilojoule: 9000, avgHr: 61.25 },
    });
    await ctx.db.insert('whoopRecords', {
      ...base,
      kind: 'sleep',
      externalId: `${tag}-sleep`,
      startAt: woke - 8 * 3600_000,
      endAt: woke,
      metrics: { sleepPerformance: 88, sleepMs: 7 * 3600_000 + 12 * 60_000, remMs: 5400_000 },
    });
    await ctx.db.insert('whoopRecords', {
      ...base,
      kind: 'recovery',
      externalId: `${tag}-recovery`,
      startAt: woke - 8 * 3600_000,
      metrics: { recovery: 71, hrv: 55.55, rhr: 48.25, spo2: 97.75 },
    });
  }
}

async function fillPrivate(ctx: Seed, userId: Id<'users'>, tag: string) {
  const accountId = await ctx.db.insert('moneyAccounts', {
    userId,
    name: `${tag}-${SECRET}-savings`,
    institution: 'hdfc',
    kind: 'bank',
    last4: '9911',
    createdAt: 1,
  });
  await ctx.db.insert('moneyCategories', {
    userId,
    key: 'food',
    name: `${tag}-${SECRET}-category`,
    kind: 'spend',
    order: 0,
    tint: '2',
    builtIn: false,
  });
  await ctx.db.insert('notes', {
    userId,
    kind: 'journal',
    title: `${tag}-${SECRET}-note-title`,
    body: `${tag}-${SECRET}-journal-body`,
    date: WED,
    itemIds: [],
    energy: 4,
    words: 2,
    source: 'user',
    createdAt: 1,
    updatedAt: 1,
  });
  await ctx.db.insert('healthRecords', {
    userId,
    kind: 'lab',
    date: WED,
    title: `${tag}-${SECRET}-blood-panel`,
    createdAt: 1,
    updatedAt: 1,
    source: 'user',
  });
  await ctx.db.insert('nutritionEntries', {
    userId,
    date: WED,
    kind: 'meal',
    name: `${tag}-${SECRET}-lunch`,
    loggedAt: 1,
    calories: 600,
    proteinG: 45,
    source: 'user',
  });
  const storageId = await ctx.storage.store(new Blob([`${tag}-${SECRET}-photo`], { type: 'image/png' }));
  await ctx.db.insert('progressPhotos', {
    userId,
    date: WED,
    pose: 'front',
    storageId,
    contentType: 'image/png',
    bytes: 12,
    takenAt: 1,
    source: 'user',
  });
  return { accountId, storageId };
}

async function world() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const ann = await person(t, 'ann');
  const bob = await person(t, 'bob', 'America/New_York');
  const cat = await person(t, 'cat');
  const privateIds = await t.run(async (ctx) => {
    await fillDay(ctx, ann, 'ann');
    await fillDay(ctx, bob, 'bob', { whoop: false, habitsDone: 2 });
    await fillDay(ctx, cat, 'cat');
    await fillPrivate(ctx, bob, 'bob');
    return await fillPrivate(ctx, ann, 'ann');
  });
  const as = (userId: Id<'users'>) => t.withIdentity({ subject: `${userId}|session` });
  const befriend = async (a: Id<'users'>, aShares: Category[], b: Id<'users'>, bShares: Category[]) => {
    const email = (await t.run((ctx) => ctx.db.get(b)))?.email ?? '';
    await as(a).mutation(api.partners.invite, { email, share: aShares });
    const [invite] = (await as(b).query(api.partners.overview, {})).incoming;
    await as(b).mutation(api.partners.answer, { inviteId: invite.inviteId, accept: true, share: bShares });
  };
  const board = (userId: Id<'users'>, at = NOON_IST) => as(userId).query(api.partners.scoreboard, { at });
  return { t, ann, bob, cat, as, befriend, board, privateIds };
}

const cardOf = <P extends { id: Id<'users'> }>(b: { people: P[] }, id: Id<'users'>) =>
  b.people.find((p) => p.id === id);
const sharedKeys = (card: { categories: { key: string; shared: boolean }[] } | undefined) =>
  (card?.categories ?? []).filter((c) => c.shared).map((c) => c.key);

describe('who can see anything at all', () => {
  test('someone who is not a partner gets nothing: no card, no name, no data, through any door', async () => {
    const { t, ann, bob, cat, as, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);

    const mine = await board(cat);
    expect(mine.people.map((p) => p.id)).toEqual([cat]);
    expect(JSON.stringify(mine)).not.toMatch(/ann|Ann|bob|Bob/);
    expect((await as(cat).query(api.partners.overview, {})).partners).toEqual([]);

    const window = { at: NOON_IST, weekStart: '2026-12-07' };
    expect(await t.run((ctx) => sharedDays(ctx, { ownerId: ann, viewerId: cat }, window))).toBeNull();
    expect(await t.run((ctx) => sharedDays(ctx, { ownerId: ann, viewerId: ann }, window))).toBeNull();
    await expect(as(cat).mutation(api.partners.share, { partnerId: ann, share: ['habits'] })).rejects.toThrow(
      /not your partner/,
    );
    await expect(as(cat).mutation(api.partners.remove, { partnerId: ann })).rejects.toThrow(/not your partner/);
    await expect(t.query(api.partners.scoreboard, { at: NOON_IST })).rejects.toThrow(/Not signed in/);
    await expect(t.query(api.partners.overview, {})).rejects.toThrow(/Not signed in/);
  });

  test('half a link is no link: a single direction, however it came to exist, shows nothing', async () => {
    const { t, ann, cat, board } = await world();
    await t.run((ctx) => ctx.db.insert('partnerLinks', { userId: ann, partnerId: cat, shares: ALL, since: 1 }));
    expect((await board(cat)).people.map((p) => p.id)).toEqual([cat]);
    expect((await board(ann)).people.map((p) => p.id)).toEqual([ann]);
  });
});

describe('a partner sees exactly the categories switched on for them', () => {
  test('linking shares nothing until a switch is turned on', async () => {
    const { ann, bob, befriend, board } = await world();
    await befriend(ann, [], bob, []);
    const b = await board(bob);
    const card = cardOf(b, ann);
    expect(card?.categories).toEqual(PARTNER_CATEGORIES.map((key) => ({ key, shared: false })));
    expect(card).toMatchObject({ ranked: false, rank: null, score: null, streak: null });
    expect(b.hint).toMatch(/Nothing is shared both ways/);
  });

  test('a hidden category is { shared: false }, with no score, value or zero beside it', async () => {
    const { ann, bob, befriend, board } = await world();
    await befriend(ann, ['habits', 'sleep'], bob, ALL);
    const card = cardOf(await board(bob), ann);
    expect(sharedKeys(card)).toEqual(['sleep', 'habits']);
    for (const c of card?.categories ?? []) if (!c.shared) expect(Object.keys(c).sort()).toEqual(['key', 'shared']);
    expect(card?.categories.find((c) => c.key === 'sleep')).toMatchObject({
      score: 88,
      value: '88%',
      detail: '7h 12m asleep',
    });
    expect(card?.categories.find((c) => c.key === 'habits')).toMatchObject({ score: 50, value: '1/2' });
    expect(card?.streak).toBe(0);
  });

  test('each direction is its own choice, and each partner has their own switches', async () => {
    const { ann, bob, cat, befriend, board } = await world();
    await befriend(ann, ['plan'], bob, ['workouts', 'tasks']);
    await befriend(ann, ['recovery'], cat, []);
    expect(sharedKeys(cardOf(await board(bob), ann))).toEqual(['plan']);
    expect(sharedKeys(cardOf(await board(ann), bob))).toEqual(['workouts', 'tasks']);
    expect(sharedKeys(cardOf(await board(cat), ann))).toEqual(['recovery']);
    expect(sharedKeys(cardOf(await board(ann), cat))).toEqual([]);
    expect(cardOf(await board(bob), cat)).toBeUndefined();
  });

  test('switching a category off hides it at once, and on shows it again', async () => {
    const { ann, bob, as, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);
    expect(sharedKeys(cardOf(await board(bob), ann))).toEqual(ALL);
    await as(ann).mutation(api.partners.share, { partnerId: bob, share: ['plan'] });
    expect(sharedKeys(cardOf(await board(bob), ann))).toEqual(['plan']);
    await as(ann).mutation(api.partners.share, { partnerId: bob, share: [] });
    const card = cardOf(await board(bob), ann);
    expect(sharedKeys(card)).toEqual([]);
    expect(card?.score).toBeNull();
  });
});

describe('what can never be shared', () => {
  test('the categories are a closed set of seven: money, notes, journal, health records and photos are not among them', async () => {
    const { ann, bob, as, befriend } = await world();
    await befriend(ann, [], bob, []);
    expect([...PARTNER_CATEGORIES].sort()).toEqual([
      'habits',
      'plan',
      'recovery',
      'sleep',
      'strain',
      'tasks',
      'workouts',
    ]);
    for (const banned of ['money', 'notes', 'journal', 'medical', 'healthRecords', 'photos', 'nutrition', 'all', '*']) {
      const share = [banned] as unknown[] as Category[];
      await expect(as(ann).mutation(api.partners.share, { partnerId: bob, share })).rejects.toThrow();
      await expect(as(ann).mutation(api.partners.invite, { email: 'new@example.com', share })).rejects.toThrow();
    }
    expect((await as(ann).query(api.partners.overview, {})).partners[0].youShare).toEqual([]);
  });

  test('with every switch on, no payload holds money, notes, journal, health records, photos, or any title', async () => {
    const { t, ann, bob, as, befriend, board, privateIds } = await world();
    await befriend(ann, ALL, bob, ALL);
    const { url } = await as(bob).action(api.partners.createDisplay, { name: 'TV' });
    const token = url.split('/display/')[1];
    const payloads = {
      scoreboard: await board(bob),
      overview: await as(bob).query(api.partners.overview, {}),
      display: await t.query(api.partnersDisplay.view, { token, at: NOON_IST }),
      gate: await t.run((ctx) =>
        sharedDays(ctx, { ownerId: ann, viewerId: bob }, { at: NOON_IST, weekStart: '2026-12-07' }),
      ),
    };
    for (const [name, payload] of Object.entries(payloads)) {
      const json = JSON.stringify(payload);
      expect([name, json.includes(`ann-${SECRET}`)]).toEqual([name, false]);
      expect([name, json.includes(privateIds.accountId), json.includes(privateIds.storageId)]).toEqual([
        name,
        false,
        false,
      ]);
      for (const biometric of ['55.55', '48.25', '97.75', '61.25', '5400000', '9000'])
        expect([name, biometric, json.includes(biometric)]).toEqual([name, biometric, false]);
      expect(json).not.toMatch(/ann@example\.com/);
    }
    const card = cardOf(payloads.scoreboard, ann);
    expect(card?.categories.find((c) => c.key === 'workouts')).toMatchObject({
      value: 'Done',
      detail: 'ann push day · 60 min · 14 sets · 1 PR',
    });
  });
});

describe('ending it', () => {
  test('a removed partner loses access at once, in both directions, whoever removed whom', async () => {
    const { t, ann, bob, as, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);
    expect(cardOf(await board(bob), ann)).toBeDefined();
    await as(ann).mutation(api.partners.remove, { partnerId: bob });
    expect(cardOf(await board(bob), ann)).toBeUndefined();
    expect(cardOf(await board(ann), bob)).toBeUndefined();
    expect(await t.run((ctx) => ctx.db.query('partnerLinks').collect())).toEqual([]);
    await expect(as(bob).mutation(api.partners.share, { partnerId: ann, share: ALL })).rejects.toThrow(
      /not your partner/,
    );

    await befriend(ann, ALL, bob, ALL);
    await as(bob).mutation(api.partners.remove, { partnerId: ann });
    expect(cardOf(await board(ann), bob)).toBeUndefined();
    expect(cardOf(await board(bob), ann)).toBeUndefined();
  });

  test('deleting an account removes the partnership from the other side too, and invites addressed to it', async () => {
    const { t, ann, bob, cat, as, befriend, board } = await world();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    await befriend(ann, ALL, bob, ALL);
    await as(bob).action(api.partners.createDisplay, { name: 'TV', partnerIds: [ann] });
    await as(cat).mutation(api.partners.invite, { email: 'ann@example.com' });
    await as(ann).action(api.account.deleteAccount, { confirm: 'DELETE' });
    vi.unstubAllGlobals();
    const left = await t.run(async (ctx) => ({
      links: await ctx.db.query('partnerLinks').collect(),
      invites: await ctx.db.query('partnerInvites').collect(),
      displays: await ctx.db.query('partnerDisplays').collect(),
    }));
    expect(left.links).toEqual([]);
    expect(left.invites).toEqual([]);
    expect(left.displays.map((d) => d.partnerIds)).toEqual([[]]);
    expect((await board(bob)).people.map((p) => p.id)).toEqual([bob]);
  });
});

describe('the big screen', () => {
  test('only a hash of the token is stored, and the link is the only way in', async () => {
    const { t, ann, bob, as, befriend } = await world();
    await befriend(ann, ALL, bob, ALL);
    const { url, displayId } = await as(ann).action(api.partners.createDisplay, { name: '  Living room TV ' });
    const token = url.split('/display/')[1];
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const row = await t.run((ctx) => ctx.db.get(displayId));
    expect(row).toMatchObject({ name: 'Living room TV', tokenHash: await sha256Hex(token) });
    expect(JSON.stringify(row)).not.toContain(token);
    expect(JSON.stringify(await as(ann).query(api.partners.overview, {}))).not.toContain(token);
    expect(await t.query(api.partnersDisplay.view, { token: `${token.slice(0, -1)}x`, at: NOON_IST })).toBeNull();
    expect(await t.query(api.partnersDisplay.view, { token: 'short', at: NOON_IST })).toBeNull();
    expect((await t.query(api.partnersDisplay.view, { token, at: NOON_IST }))?.name).toBe('Living room TV');
  });

  test("it shows each partner's column as they share it, and the owner's only where shared with everyone on it", async () => {
    const { t, ann, bob, cat, as, befriend } = await world();
    await befriend(ann, ['plan', 'habits', 'workouts'], bob, ['habits', 'tasks']);
    await befriend(ann, ['habits', 'sleep'], cat, ['habits', 'recovery']);
    const { url } = await as(ann).action(api.partners.createDisplay, {});
    const token = url.split('/display/')[1];
    const view = await t.query(api.partnersDisplay.view, { token, at: NOON_IST });
    expect(view?.owner).toBe('Ann');
    expect(sharedKeys(cardOf(view!.board, ann))).toEqual(['habits']);
    expect(sharedKeys(cardOf(view!.board, bob))).toEqual(['habits', 'tasks']);
    expect(sharedKeys(cardOf(view!.board, cat))).toEqual(['recovery', 'habits']);
    expect(view!.board.counted).toEqual(['habits']);
    expect(JSON.stringify(view)).not.toContain(SECRET);

    const solo = await as(ann).action(api.partners.createDisplay, { name: 'Desk', partnerIds: [bob] });
    const desk = await t.query(api.partnersDisplay.view, { token: solo.url.split('/display/')[1], at: NOON_IST });
    expect(desk!.board.people.map((p) => p.id).sort()).toEqual([ann, bob].sort());
    expect(sharedKeys(cardOf(desk!.board, ann))).toEqual(['plan', 'workouts', 'habits']);
  });

  test('a partner who shares nothing both ways is not put on a big screen at all', async () => {
    const { t, ann, bob, cat, as, befriend } = await world();
    await befriend(ann, ALL, bob, ALL);
    await befriend(ann, [], cat, ALL);
    const { url } = await as(ann).action(api.partners.createDisplay, {});
    const view = await t.query(api.partnersDisplay.view, { token: url.split('/display/')[1], at: NOON_IST });
    expect(view!.board.people.map((p) => p.id).sort()).toEqual([ann, bob].sort());
  });

  test('it follows sharing live and dies when turned off or when the partner is removed', async () => {
    const { t, ann, bob, as, befriend } = await world();
    await befriend(ann, ALL, bob, ALL);
    const { url, displayId } = await as(ann).action(api.partners.createDisplay, {});
    const token = url.split('/display/')[1];
    const see = () => t.query(api.partnersDisplay.view, { token, at: NOON_IST });
    expect(sharedKeys(cardOf((await see())!.board, bob))).toEqual(ALL);
    await as(bob).mutation(api.partners.share, { partnerId: ann, share: ['habits'] });
    expect(sharedKeys(cardOf((await see())!.board, bob))).toEqual(['habits']);
    await as(bob).mutation(api.partners.remove, { partnerId: ann });
    expect((await see())!.board.people.map((p) => p.id)).toEqual([ann]);
    expect(sharedKeys(cardOf((await see())!.board, ann))).toEqual([]);

    await expect(as(bob).mutation(api.partners.revokeDisplay, { displayId })).rejects.toThrow(/not found/);
    await as(ann).mutation(api.partners.revokeDisplay, { displayId });
    expect(await see()).toBeNull();
    await t.mutation(api.partnersDisplay.seen, { token });
  });

  test('a big screen can only be made for your own partners, five at most, and it checks in', async () => {
    const { t, ann, bob, cat, as, befriend } = await world();
    await befriend(ann, ALL, bob, ALL);
    await expect(as(ann).action(api.partners.createDisplay, { partnerIds: [cat] })).rejects.toThrow(
      /only show your partners/,
    );
    const first = await as(ann).action(api.partners.createDisplay, {});
    await t.mutation(api.partnersDisplay.seen, { token: first.url.split('/display/')[1] });
    const { seenAt } = (await as(ann).query(api.partners.overview, {})).displays[0];
    expect(Math.abs((seenAt ?? 0) - NOON_IST)).toBeLessThan(1000);
    for (let i = 0; i < 4; i++) await as(ann).action(api.partners.createDisplay, {});
    await expect(as(ann).action(api.partners.createDisplay, {})).rejects.toThrow(/5 big screens/);
  });
});

describe('inviting', () => {
  test('an address with no account answers exactly as one with an account, and yourself is refused', async () => {
    const { t, ann, bob, as } = await world();
    const known = await as(ann).mutation(api.partners.invite, { email: ' Bob@Example.com ' });
    const unknown = await as(ann).mutation(api.partners.invite, { email: 'nobody@example.com' });
    expect(known).toEqual(unknown);
    expect(known.message).toBe("If they have a Lift account, they'll see your invite.");
    expect((await as(bob).query(api.partners.overview, {})).incoming).toMatchObject([
      { fromName: 'Ann', fromEmail: 'ann@example.com' },
    ]);
    await expect(as(ann).mutation(api.partners.invite, { email: 'ANN@example.com' })).rejects.toThrow(/your own/);
    await expect(as(ann).mutation(api.partners.invite, { email: 'not-an-email' })).rejects.toThrow(/email address/);
    expect(await t.run((ctx) => ctx.db.query('partnerLinks').collect())).toEqual([]);
  });

  test('an address nobody has proved does not receive invites meant for it', async () => {
    const { t, ann, as } = await world();
    const squatter = await t.run((ctx) => ctx.db.insert('users', { email: 'dee@example.com' }));
    await as(ann).mutation(api.partners.invite, { email: 'dee@example.com' });
    expect((await as(squatter).query(api.partners.overview, {})).incoming).toEqual([]);
    await t.run((ctx) => ctx.db.patch(squatter, { emailVerificationTime: 5 }));
    expect((await as(squatter).query(api.partners.overview, {})).incoming).toHaveLength(1);
  });

  test('the same person is asked once: repeats, and a decline, look the same to the sender', async () => {
    const { t, ann, bob, as } = await world();
    await as(ann).mutation(api.partners.invite, { email: 'bob@example.com' });
    await as(ann).mutation(api.partners.invite, { email: 'bob@example.com' });
    expect(await t.run((ctx) => ctx.db.query('partnerInvites').collect())).toHaveLength(1);
    const [invite] = (await as(bob).query(api.partners.overview, {})).incoming;
    const before = (await as(ann).query(api.partners.overview, {})).outgoing;
    await as(bob).mutation(api.partners.answer, { inviteId: invite.inviteId, accept: false });
    expect((await as(bob).query(api.partners.overview, {})).incoming).toEqual([]);
    expect((await as(ann).query(api.partners.overview, {})).outgoing).toEqual(before);
    expect(await as(ann).mutation(api.partners.invite, { email: 'bob@example.com' })).toEqual({
      message: "If they have a Lift account, they'll see your invite.",
    });
    expect((await as(bob).query(api.partners.overview, {})).incoming).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('partnerLinks').collect())).toEqual([]);
  });

  test('only the person invited can answer; the sender can cancel; an invite ends after 14 days', async () => {
    const { ann, bob, cat, as } = await world();
    await as(ann).mutation(api.partners.invite, { email: 'bob@example.com' });
    const [invite] = (await as(bob).query(api.partners.overview, {})).incoming;
    await expect(as(cat).mutation(api.partners.answer, { inviteId: invite.inviteId, accept: true })).rejects.toThrow(
      /no longer open/,
    );
    await expect(as(bob).mutation(api.partners.cancelInvite, { inviteId: invite.inviteId })).rejects.toThrow(
      /not found/,
    );
    vi.setSystemTime(NOON_IST + 15 * 24 * 3600_000);
    expect((await as(bob).query(api.partners.overview, {})).incoming).toEqual([]);
    await expect(as(bob).mutation(api.partners.answer, { inviteId: invite.inviteId, accept: true })).rejects.toThrow(
      /no longer open/,
    );
    vi.setSystemTime(NOON_IST);
    await as(ann).mutation(api.partners.cancelInvite, { inviteId: invite.inviteId });
    expect((await as(bob).query(api.partners.overview, {})).incoming).toEqual([]);
  });

  test('invites are rate-limited and capped', async () => {
    const { ann, as } = await world();
    for (let i = 0; i < 10; i++) await as(ann).mutation(api.partners.invite, { email: `p${i}@example.com` });
    await expect(as(ann).mutation(api.partners.invite, { email: 'p10@example.com' })).rejects.toThrow(/lot of invites/);
    vi.setSystemTime(NOON_IST + 2 * 3600_000);
    await expect(as(ann).mutation(api.partners.invite, { email: 'p11@example.com' })).rejects.toThrow(
      /10 invites waiting/,
    );
  });

  test('a link works once, for someone else, shares nothing by itself, and a new link replaces the old', async () => {
    const { t, ann, bob, cat, as, board } = await world();
    const old = await as(ann).action(api.partners.createLink, {});
    const made = await as(ann).action(api.partners.createLink, {});
    expect(made.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(made.url).toBe(`https://lift.ankithans.com/partners/join/${made.code}`);
    const rows = await t.run((ctx) => ctx.db.query('partnerInvites').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].codeHash).toBe(await sha256Hex(made.code));
    expect(JSON.stringify(rows)).not.toContain(made.code);

    expect(await as(bob).query(api.partners.preview, { code: old.code })).toBeNull();
    expect(await as(bob).query(api.partners.preview, { code: 'AAAA-BBBB-CCCC' })).toBeNull();
    expect(await as(ann).query(api.partners.preview, { code: made.code })).toMatchObject({ own: true });
    await expect(as(ann).mutation(api.partners.acceptCode, { code: made.code })).rejects.toThrow(/your own invite/);
    expect(await as(bob).query(api.partners.preview, { code: made.code.toLowerCase().replace(/-/g, ' ') })).toEqual({
      fromName: 'Ann',
      initial: 'A',
      own: false,
      already: false,
    });
    await as(bob).mutation(api.partners.acceptCode, { code: made.code, share: ['habits'] });
    expect(sharedKeys(cardOf(await board(ann), bob))).toEqual(['habits']);
    expect(sharedKeys(cardOf(await board(bob), ann))).toEqual([]);
    await expect(as(cat).mutation(api.partners.acceptCode, { code: made.code })).rejects.toThrow(/not open/);
  });
});

describe('the score', () => {
  test('only categories both share and both have data for count, so no WHOOP is no penalty, and both see the same scores', async () => {
    const { ann, bob, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);
    const mine = await board(ann);
    const theirs = await board(bob);
    expect(mine.counted).toEqual(['plan', 'workouts', 'habits', 'tasks']);
    expect(theirs.counted).toEqual(mine.counted);
    const scores = (b: typeof mine) => Object.fromEntries(b.people.map((p) => [p.name, p.score]));
    expect(scores(mine)).toEqual(scores(theirs));
    expect(scores(mine)).toEqual({ Ann: 65, Bob: 70 });
    expect(mine.people.map((p) => [p.name, p.rank])).toEqual([
      ['Bob', 1],
      ['Ann', 2],
    ]);
    const annCard = cardOf(mine, ann);
    expect(annCard?.categories.find((c) => c.key === 'recovery')).toMatchObject({ score: 71, counted: false });
    expect(annCard?.categories.find((c) => c.key === 'plan')).toMatchObject({ score: 50, value: '2/4', counted: true });
    expect(cardOf(mine, bob)?.categories.find((c) => c.key === 'recovery')).toMatchObject({
      shared: true,
      score: null,
      detail: 'No WHOOP connected',
    });
  });

  test('hiding a category takes it out of the score for both, not down to zero for one', async () => {
    const { ann, bob, as, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);
    await as(bob).mutation(api.partners.share, { partnerId: ann, share: ['habits', 'tasks'] });
    const b = await board(ann);
    expect(b.counted).toEqual(['habits', 'tasks']);
    expect(Object.fromEntries(b.people.map((p) => [p.name, p.score]))).toEqual({ Ann: 57, Bob: 87 });
  });

  test("each person's day is their own local date", async () => {
    const { ann, bob, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);
    const lateIst = Date.parse('2026-12-09T20:00:00Z');
    vi.setSystemTime(lateIst);
    const b = await board(ann, lateIst);
    expect(b.today).toBe('2026-12-10');
    expect(cardOf(b, ann)).toMatchObject({ date: '2026-12-10' });
    expect(cardOf(b, bob)).toMatchObject({ date: '2026-12-09' });
    expect(b.days.find((d) => d.date === WED)).toMatchObject({ state: 'done', winners: [bob] });
    expect(cardOf(b, bob)?.week).toMatchObject({ wins: 1 });
    expect(b.days.find((d) => d.date === '2026-12-07')).toMatchObject({ state: 'done', winners: [] });
  });

  test('a clock far from now is refused, so the board cannot be walked back through history', async () => {
    const { ann, bob, befriend, board } = await world();
    await befriend(ann, ALL, bob, ALL);
    await expect(board(bob, NOON_IST - 30 * 24 * 3600_000)).rejects.toThrow(/too far from now/);
    await expect(board(bob, NOON_IST + 3 * 24 * 3600_000)).rejects.toThrow(/too far from now/);
  });
});

describe('agents', () => {
  const TOKEN = 'lift_partners-read-token';
  const WRITER = 'lift_partners-write-token';

  async function agents() {
    const w = await world();
    await w.befriend(w.ann, ['habits'], w.bob, ALL);
    await w.t.run(async (ctx) => {
      for (const [token, scopes] of [
        [TOKEN, ['partners:read']],
        [WRITER, ['all']],
      ] as const)
        await ctx.db.insert('apiTokens', {
          userId: w.bob,
          name: 'Claude',
          tokenHash: await sha256Hex(token),
          prefix: token.slice(0, 10),
          scopes: [...scopes],
        });
    });
    const call = async (token: string, name: string, args: object = {}) => {
      const res = await w.t.fetch('/mcp', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      });
      const { result } = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
      return { isError: Boolean(result.isError), text: result.content[0].text };
    };
    return { ...w, call };
  }

  test('the MCP tools read through the same gate: shared categories only, nothing private', async () => {
    const { call, ann } = await agents();
    const listed = await call(TOKEN, 'list_partners');
    expect(listed.isError).toBe(false);
    expect(JSON.parse(listed.text).partners).toMatchObject([{ name: 'Ann', theyShare: ['habits'], youShare: ALL }]);
    const board = await call(TOKEN, 'get_partner_scoreboard');
    expect(board.isError).toBe(false);
    const answer: FunctionReturnType<typeof api.partners.scoreboard> = JSON.parse(board.text);
    expect(sharedKeys(cardOf(answer, ann))).toEqual(['habits']);
    expect(listed.text + board.text).not.toContain(SECRET);
  });

  test('an agent can invite, but can never accept, share, remove or make a big screen', async () => {
    const { call, t } = await agents();
    for (const name of [
      'set_partner_sharing',
      'remove_partner',
      'answer_partner_invite',
      'accept_partner_code',
      'create_partner_link',
      'create_partner_display',
      'revoke_partner_display',
      'cancel_partner_invite',
      'get_partner_invite',
    ])
      expect([name, TOOL_BY_NAME.has(name)]).toEqual([name, false]);
    expect((await call(TOKEN, 'invite_partner', { email: 'cat@example.com' })).isError).toBe(true);
    const shared = await call(WRITER, 'invite_partner', { email: 'cat@example.com', share: ['habits'] });
    expect(shared).toMatchObject({ isError: true });
    expect(shared.text).toMatch(/Only the person can choose what to share/);
    const sent = await call(WRITER, 'invite_partner', { email: 'cat@example.com' });
    expect(sent.isError).toBe(false);
    expect(await t.run((ctx) => ctx.db.query('partnerInvites').collect())).toMatchObject([
      { toEmail: 'cat@example.com', shares: [] },
    ]);
  });
});
