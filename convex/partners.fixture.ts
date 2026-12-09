/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import type { StorageActionWriter } from 'convex/server';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { PARTNER_CATEGORIES } from '../shared/partners';
import { seal } from './lib/vault';
import type { Category } from './partners/model';

const modules = import.meta.glob('./**/*.ts');
export const WED = '2026-12-09';
export const NOON_IST = Date.parse(`${WED}T08:30:00Z`);
export const ALL: Category[] = [...PARTNER_CATEGORIES];
export const SECRET = 'SECRET';
export const NAMED = 'NAMED';

export type T = ReturnType<typeof convexTest>;
export type Seed = MutationCtx & { storage: StorageActionWriter };

export async function person(t: T, tag: string, timezone = 'Asia/Kolkata') {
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

export async function fillDay(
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
    title: `${tag}-${NAMED}-block-${key}`,
    intent: `${tag}-${SECRET}-intent-${key}`,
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
          { text: `${tag}-${NAMED}-todo`, done: true },
          { text: `${tag}-${NAMED}-todo-2`, done: false },
        ],
      },
      block('c', 11 * 60, 'skipped'),
      block('d', 20 * 60, 'planned'),
    ],
  });
  for (const [i, name] of ['read', 'walk'].entries()) {
    const habitId = await ctx.db.insert('habits', {
      userId,
      name: `${tag}-${NAMED}-habit-${name}`,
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
    title: await seal(ctx, userId, 'items', 'title', `${tag}-${NAMED}-task`),
    occurredAt: at - 5 * 3600_000,
    status: 'done',
    importance: 'normal',
    links: [],
    triagedAt: at - 3600_000,
  });
  await ctx.db.insert('items', {
    userId,
    source: 'app',
    sourceKey: `n:${tag}:1`,
    kind: 'note',
    title: await seal(ctx, userId, 'items', 'title', `${tag}-${SECRET}-inbox-note`),
    occurredAt: at - 5 * 3600_000,
    status: 'kept',
    importance: 'normal',
    links: [],
    dueAt: at + 3600_000,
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

export async function fillPrivate(ctx: Seed, userId: Id<'users'>, tag: string) {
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

export async function world() {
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

export const cardOf = <P extends { id: Id<'users'> }>(b: { people: P[] }, id: Id<'users'>) =>
  b.people.find((p) => p.id === id);
export const sharedKeys = (card: { categories: { key: string; shared: boolean }[] } | undefined) =>
  (card?.categories ?? []).filter((c) => c.shared).map((c) => c.key);
