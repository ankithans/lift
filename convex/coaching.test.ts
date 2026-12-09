/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import type { FunctionArgs } from 'convex/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api, internal } from './_generated/api';
import { sha256Hex } from './lib/crypto';
import { SEALED } from './lib/vault';

const modules = import.meta.glob('./**/*.ts');
const TOKEN = 'lift_coaching-day5-token';
const READ_ONLY = 'lift_coaching-readonly-token';

afterEach(() => {
  vi.useRealTimers();
});

async function fixture() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const ids = await t.run(async (ctx) => {
    const me = await ctx.db.insert('users', { name: 'Ankit Hans', email: 'ankit@example.com' });
    const other = await ctx.db.insert('users', { name: 'Other', email: 'other@example.com' });
    await ctx.db.insert('profiles', {
      userId: me,
      displayName: 'Ankit',
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 120,
      timezone: 'Asia/Kolkata',
      goal: 'strength',
      onboardedAt: 1,
    });
    await ctx.db.insert('profiles', {
      userId: other,
      displayName: 'Other',
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 120,
      timezone: 'Asia/Kolkata',
      onboardedAt: 1,
    });
    await ctx.db.insert('apiTokens', {
      userId: me,
      name: 'Coach Bot',
      tokenHash: await sha256Hex(TOKEN),
      prefix: TOKEN.slice(0, 10),
      scopes: ['all'],
    });
    await ctx.db.insert('apiTokens', {
      userId: me,
      name: 'Read Bot',
      tokenHash: await sha256Hex(READ_ONLY),
      prefix: READ_ONLY.slice(0, 10),
      scopes: ['training:read', 'nutrition:read', 'medical:read', 'account:read', 'health:read'],
    });
    return { me, other };
  });
  const asMe = t.withIdentity({ subject: `${ids.me}|session` });
  const asOther = t.withIdentity({ subject: `${ids.other}|session` });
  const call = async (name: string, args: Record<string, unknown> = {}, token = TOKEN) => {
    const res = await t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const body = (await res.json()) as { result: { isError: boolean; content: { text: string }[] } };
    const text = body.result.content[0].text;
    return { isError: body.result.isError, text, data: body.result.isError ? null : JSON.parse(text) };
  };
  return { t, asMe, asOther, call, ...ids };
}

describe('profile basics and goal fields', () => {
  test('get_profile returns training goal, birthDate, computed age, heightCm, sex and goalDescription', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    const { call, asMe } = await fixture();
    const upd = await call('update_profile', {
      birthDate: '1996-05-15',
      heightCm: 178.5,
      sex: 'male',
      goal: 'muscle',
      goalDescription: 'Lean bulk to 78 kg at 14% body fat',
    });
    expect(upd.isError).toBe(false);

    const got = await call('get_profile');
    expect(got.isError).toBe(false);
    expect(got.data).toMatchObject({
      goal: 'muscle',
      goalDescription: 'Lean bulk to 78 kg at 14% body fat',
      birthDate: '1996-05-15',
      age: 30,
      heightCm: 178.5,
      sex: 'male',
    });
    expect(got.data.profile).toMatchObject({
      goal: 'muscle',
      goalDescription: 'Lean bulk to 78 kg at 14% body fat',
      birthDate: '1996-05-15',
      heightCm: 178.5,
      sex: 'male',
    });

    const feed = await asMe.query(api.activity.feed, {});
    expect(feed.items[0].sentence).toContain('Coach Bot');
    expect(feed.items[0].sentence).toContain('height');
    expect(feed.items[0].undo).toBe('ready');

    await asMe.mutation(api.activity.undo, { id: feed.items[0]._id });
    const afterUndo = await call('get_profile');
    expect(afterUndo.data.birthDate).toBeNull();
    expect(afterUndo.data.heightCm).toBeNull();
    expect(afterUndo.data.goal).toBe('strength');
  });

  test('update_profile validates birthDate and heightCm ranges', async () => {
    const { call } = await fixture();
    expect((await call('update_profile', { birthDate: 'not-a-date' })).isError).toBe(true);
    expect((await call('update_profile', { heightCm: 12 })).isError).toBe(true);
    expect((await call('update_profile', { heightCm: 350 })).isError).toBe(true);
  });
});

describe('progress photos in private storage', () => {
  test('upload, list, get signed URL, update, delete, and isolate by owner', async () => {
    const { call, asMe, asOther } = await fixture();
    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const added = await call('add_progress_photo', {
      date: '2026-12-01',
      pose: 'front',
      contentType: 'image/png',
      dataBase64: tinyPng,
      notes: 'Morning fasted lighting',
    });
    expect(added.isError).toBe(false);
    expect(added.data.photoId).toBeTruthy();
    expect(typeof added.data.url).toBe('string');
    expect(added.data.bytes).toBeGreaterThan(20);

    const listed = await call('list_progress_photos', { pose: 'front' });
    expect(listed.isError).toBe(false);
    expect(listed.data).toHaveLength(1);
    expect(listed.data[0]).toMatchObject({
      date: '2026-12-01',
      pose: 'front',
      notes: 'Morning fasted lighting',
    });
    expect(typeof listed.data[0].url).toBe('string');

    const one = await call('get_progress_photo', { photoId: added.data.photoId });
    expect(one.isError).toBe(false);
    expect(one.data.url).toBeTruthy();

    await expect(asOther.query(api.photos.get, { photoId: added.data.photoId })).rejects.toThrow();

    const updated = await call('update_progress_photo', {
      photoId: added.data.photoId,
      pose: 'side',
      notes: 'Updated angle',
    });
    expect(updated.isError).toBe(false);
    expect((await asMe.query(api.photos.get, { photoId: added.data.photoId })).pose).toBe('side');

    expect((await call('delete_progress_photo', { photoId: added.data.photoId }, READ_ONLY)).isError).toBe(true);

    const removed = await call('delete_progress_photo', { photoId: added.data.photoId });
    expect(removed.isError).toBe(false);
    expect((await call('list_progress_photos')).data).toHaveLength(0);
  });
});

describe('nutrition logging and targets', () => {
  test('logs meals, supplements, caffeine and alcohol; computes daily totals, remaining and multi-day averages; supports undo', async () => {
    const { call, asMe } = await fixture();
    const setT = await call('set_nutrition_targets', {
      calories: 2400,
      proteinG: 180,
      carbsG: 260,
      fatG: 70,
      caffeineMaxMg: 300,
    });
    expect(setT.isError).toBe(false);

    const meal = await call('log_nutrition_entry', {
      date: '2026-12-01',
      kind: 'meal',
      name: 'Chicken rice bowl',
      mealSlot: 'lunch',
      calories: 720,
      proteinG: 58,
      carbsG: 75,
      fatG: 18,
    });
    expect(meal.isError).toBe(false);
    await call('log_nutrition_entry', {
      date: '2026-12-01',
      kind: 'supplement',
      name: 'Creatine monohydrate',
      dose: '5 g',
    });
    await call('log_nutrition_entry', {
      date: '2026-12-01',
      kind: 'caffeine',
      name: 'Double espresso',
      caffeineMg: 150,
    });
    await call('log_nutrition_entry', {
      date: '2026-12-01',
      kind: 'alcohol',
      name: 'Craft IPA',
      alcoholDrinks: 1.5,
      calories: 210,
    });

    const day = await call('get_nutrition_day', { date: '2026-12-01' });
    expect(day.isError).toBe(false);
    expect(day.data.totals).toEqual({
      calories: 930,
      proteinG: 58,
      carbsG: 75,
      fatG: 18,
      fiberG: 0,
      caffeineMg: 150,
      alcoholDrinks: 1.5,
      mealCount: 1,
      supplementCount: 1,
    });
    expect(day.data.remaining).toMatchObject({
      calories: 1470,
      proteinG: 122,
      caffeineMg: 150,
    });

    const days = await call('list_nutrition_days', { from: '2026-11-30', to: '2026-12-01' });
    expect(days.data.days).toHaveLength(1);
    expect(days.data.days[0].supplements).toEqual(['Creatine monohydrate (5 g)']);
    expect(days.data.averages.calories).toBe(930);

    expect((await call('log_nutrition_entry', { kind: 'meal', name: 'Denied' }, READ_ONLY)).isError).toBe(true);

    const feed = await asMe.query(api.activity.feed, {});
    expect(feed.items[0].undo).toBe('ready');
    await asMe.mutation(api.activity.undo, { id: feed.items[0]._id });
    const afterUndo = await call('get_nutrition_day', { date: '2026-12-01' });
    expect(afterUndo.data.totals.alcoholDrinks).toBe(0);
    expect(afterUndo.data.totals.calories).toBe(720);
  });
});

describe('sensitive health records: sealed at rest, read-logged, exported and erasable', () => {
  test('bloodwork, injuries and notes are sealed at rest, read-logged in Activity, unsealed on export and undoable', async () => {
    const { t, call, asMe, asOther } = await fixture();
    const added = await call('add_health_record', {
      kind: 'lab',
      date: '2026-11-28',
      title: 'Comprehensive Blood Panel',
      provider: 'Lal PathLabs',
      notes: 'Fasted 12h morning draw',
      labValues: [
        { marker: 'Vitamin D', value: 38.5, unit: 'ng/mL', refRange: '30-100', flag: 'normal' },
        { marker: 'HbA1c', value: 5.2, unit: '%', refRange: '<5.7', flag: 'normal' },
      ],
    });
    expect(added.isError).toBe(false);

    const rawRow = await t.run(async (ctx) => {
      const id = ctx.db.normalizeId('healthRecords', String(added.data));
      return id ? await ctx.db.get(id) : null;
    });
    expect(rawRow).toBeTruthy();
    expect(rawRow!.title.startsWith(SEALED)).toBe(true);
    expect(rawRow!.notes!.startsWith(SEALED)).toBe(true);
    expect(rawRow!.provider!.startsWith(SEALED)).toBe(true);
    expect(rawRow!.labValues![0].marker.startsWith(SEALED)).toBe(true);
    expect(rawRow!.labValues![0].value.startsWith(SEALED)).toBe(true);
    const rawJson = JSON.stringify(rawRow);
    expect(rawJson).not.toContain('Comprehensive Blood Panel');
    expect(rawJson).not.toContain('Vitamin D');
    expect(rawJson).not.toContain('38.5');
    expect(rawJson).not.toContain('Lal PathLabs');

    const audit = await t.query(internal.vault.audit, {});
    expect(audit.find((a) => a.table === 'healthRecords')).toEqual({
      table: 'healthRecords',
      rows: 1,
      plaintextFields: 0,
    });

    const listed = await call('list_health_records', { kind: 'lab' });
    expect(listed.isError).toBe(false);
    expect(listed.data).toHaveLength(1);
    expect(listed.data[0]).toMatchObject({
      title: 'Comprehensive Blood Panel',
      provider: 'Lal PathLabs',
      notes: 'Fasted 12h morning draw',
      labValues: [
        { marker: 'Vitamin D', value: 38.5, unit: 'ng/mL', refRange: '30-100', flag: 'normal' },
        { marker: 'HbA1c', value: 5.2, unit: '%', refRange: '<5.7', flag: 'normal' },
      ],
    });

    const feed = await asMe.query(api.activity.feed, {});
    expect(feed.items[0].kind).toBe('read');
    expect(feed.items[0].sentence).toContain('looked at your bloodwork records');
    expect(feed.items[0].sentence).not.toContain('Vitamin D');
    expect(feed.items[1].kind).toBe('write');
    expect(feed.items[1].sentence).not.toContain('Comprehensive Blood Panel');

    await expect(asOther.query(api.medical.get, { recordId: added.data })).rejects.toThrow();

    const exported = await asMe.action(api.account.exportData, {});
    const exportDoc = JSON.parse(exported.json) as { tables: { healthRecords: Record<string, unknown>[] } };
    const healthRows = exportDoc.tables.healthRecords;
    expect(healthRows).toHaveLength(1);
    expect(healthRows[0].title).toBe('Comprehensive Blood Panel');
    expect((healthRows[0].labValues as { marker: string }[])[0].marker).toBe('Vitamin D');

    const injury = await call('add_health_record', {
      kind: 'injury',
      date: '2026-12-01',
      title: 'Mild left rotator cuff impingement',
      bodyPart: 'Left shoulder',
      severity: 'mild',
      injuryStatus: 'active',
    });
    expect(injury.isError).toBe(false);
    expect(
      (await call('add_health_record', { kind: 'note', date: '2026-12-01', title: 'Denied' }, READ_ONLY)).isError,
    ).toBe(true);

    const latestWrite = (await asMe.query(api.activity.feed, {})).items.find((i) => i.kind === 'write')!;
    await asMe.mutation(api.activity.undo, { id: latestWrite._id });
    expect((await asMe.query(api.medical.list, { kind: 'injury' })).length).toBe(0);
  });
});

describe('a profile with no time zone yet', () => {
  test('nutrition and WHOOP use the same today as the journal (UTC)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-10T20:00:00Z'));
    const { t, asMe, me } = await fixture();
    await t.run(async (ctx) => {
      const profile = await ctx.db
        .query('profiles')
        .withIndex('by_userId', (q) => q.eq('userId', me))
        .unique();
      await ctx.db.patch(profile!._id, { timezone: undefined });
    });

    expect((await asMe.mutation(api.notes.appendJournal, { text: 'Dinner was dal and rice.' })).date).toBe(
      '2026-06-10',
    );
    await asMe.mutation(api.nutrition.log, { kind: 'meal', name: 'Dal and rice', calories: 600 });
    expect(await asMe.query(api.nutrition.day, {})).toMatchObject({ date: '2026-06-10', totals: { calories: 600 } });
    expect(await asMe.query(api.nutrition.days, {})).toMatchObject({ from: '2026-06-04', to: '2026-06-10' });
    expect((await asMe.query(api.whoop.summary, {})).timezone).toBe('UTC');
  });

  test('with a time zone, a meal logged without a date lands on the local day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-10T20:00:00Z'));
    const { asMe } = await fixture();
    await asMe.mutation(api.nutrition.log, { kind: 'meal', name: 'Late snack', calories: 200 });
    expect((await asMe.query(api.nutrition.day, {})).date).toBe('2026-06-11');
    expect((await asMe.query(api.whoop.summary, {})).timezone).toBe('Asia/Kolkata');
  });
});

describe('listing health records by injury status', () => {
  test('the status narrows the records before the limit counts them', async () => {
    const { asMe } = await fixture();
    for (const [date, title, injuryStatus] of [
      ['2026-01-10', 'Left shoulder impingement', 'active'],
      ['2026-02-10', 'Right knee tendinopathy', 'active'],
      ['2026-02-20', 'Ankle sprain', 'resolved'],
    ] as const)
      await asMe.mutation(api.medical.add, { kind: 'injury', date, title, injuryStatus });
    for (const date of ['2026-03-01', '2026-04-01', '2026-05-01'])
      await asMe.mutation(api.medical.add, { kind: 'lab', date, title: `Panel ${date}` });

    const titles = async (args: FunctionArgs<typeof api.medical.list>) =>
      (await asMe.query(api.medical.list, args)).map((r) => r.title);
    expect(await titles({ injuryStatus: 'active', limit: 2 })).toEqual([
      'Right knee tendinopathy',
      'Left shoulder impingement',
    ]);
    expect(await titles({ injuryStatus: 'active', limit: 1 })).toEqual(['Right knee tendinopathy']);
    expect(await titles({ kind: 'injury', injuryStatus: 'resolved', limit: 1 })).toEqual(['Ankle sprain']);
    expect(await titles({ injuryStatus: 'active', to: '2026-01-31' })).toEqual(['Left shoulder impingement']);
    expect(await titles({ kind: 'lab', injuryStatus: 'active' })).toEqual([]);
    expect(await titles({ limit: 2 })).toEqual(['Panel 2026-05-01', 'Panel 2026-04-01']);
  });
});

describe('body-metric targets and WHOOP wake-up date attribution in IST', () => {
  test('body-metric targets pair with latest measurement and compute delta', async () => {
    const { call } = await fixture();
    await call('log_body_metric', { kind: 'weight', value: 78.4 });
    await call('log_body_metric', { kind: 'waist', value: 84.5 });
    await call('set_body_metric_target', { kind: 'weight', targetValue: 75, targetDate: '2027-03-01' });
    await call('set_body_metric_target', { kind: 'waist', targetValue: 80 });
    await call('set_body_metric_target', { kind: 'bodyFat', targetValue: 14 });

    const targets = await call('list_body_metric_targets');
    expect(targets.isError).toBe(false);
    const byKind = new Map(targets.data.map((x: { kind: string }) => [x.kind, x]));
    expect(byKind.get('weight')).toMatchObject({
      targetValue: 75,
      latestValue: 78.4,
      delta: 3.4,
      targetDate: '2027-03-01',
    });
    expect(byKind.get('waist')).toMatchObject({ targetValue: 80, latestValue: 84.5, delta: 4.5 });
    expect(byKind.get('bodyFat')).toMatchObject({ targetValue: 14, latestValue: null, delta: null });

    await call('delete_body_metric_target', { kind: 'bodyFat' });
    expect((await call('list_body_metric_targets')).data).toHaveLength(2);
  });

  test('WHOOP cycle/recovery starting before midnight IST is attributed to the wake-up date in IST', async () => {
    const { t, call, me } = await fixture();
    await t.run(async (ctx) => {
      await ctx.db.insert('whoopConnections', {
        userId: me,
        whoopUserId: 42,
        accessToken: 'a',
        refreshToken: 'r',
        expiresAt: 9e15,
        scope: 'offline',
        status: 'connected',
        connectedAt: 1,
      });
      const bedMon = Date.parse('2026-11-30T17:45:00Z');
      const wakeTue = Date.parse('2026-12-01T01:45:00Z');
      await ctx.db.insert('whoopRecords', {
        userId: me,
        kind: 'cycle',
        externalId: 'c-tue',
        startAt: bedMon,
        updatedAt: wakeTue,
        scoreState: 'SCORED',
        metrics: { strain: 11.4 },
      });
      await ctx.db.insert('whoopRecords', {
        userId: me,
        kind: 'sleep',
        cycleId: 'c-tue',
        externalId: 's-tue',
        startAt: bedMon,
        endAt: wakeTue,
        updatedAt: wakeTue,
        scoreState: 'SCORED',
        metrics: { sleepMs: 7.5 * 3600e3, sleepPerformance: 88 },
      });
      await ctx.db.insert('whoopRecords', {
        userId: me,
        kind: 'recovery',
        cycleId: 'c-tue',
        sleepId: 's-tue',
        externalId: 'c-tue',
        startAt: bedMon,
        updatedAt: wakeTue,
        scoreState: 'SCORED',
        metrics: { recovery: 82, hrv: 64, rhr: 54 },
      });
      const bedSun = Date.parse('2026-11-29T18:00:00Z');
      const wakeMon = Date.parse('2026-11-30T01:30:00Z');
      await ctx.db.insert('whoopRecords', {
        userId: me,
        kind: 'cycle',
        externalId: 'c-mon',
        startAt: bedSun,
        updatedAt: wakeMon,
        scoreState: 'SCORED',
        metrics: { strain: 9.2 },
      });
      await ctx.db.insert('whoopRecords', {
        userId: me,
        kind: 'sleep',
        cycleId: 'c-mon',
        externalId: 's-mon',
        startAt: bedSun,
        endAt: wakeMon,
        updatedAt: wakeMon,
        scoreState: 'SCORED',
        metrics: { sleepMs: 7 * 3600e3, sleepPerformance: 79 },
      });
      await ctx.db.insert('whoopRecords', {
        userId: me,
        kind: 'recovery',
        cycleId: 'c-mon',
        sleepId: 's-mon',
        externalId: 'c-mon',
        startAt: bedSun,
        updatedAt: wakeMon,
        scoreState: 'SCORED',
        metrics: { recovery: 61, hrv: 51, rhr: 58 },
      });
    });

    const res = await call('get_whoop', { from: '2026-11-30', to: '2026-12-01' });
    expect(res.isError).toBe(false);
    const mon = res.data.days.find((d: { date: string }) => d.date === '2026-11-30');
    const tue = res.data.days.find((d: { date: string }) => d.date === '2026-12-01');
    expect(mon).toMatchObject({ date: '2026-11-30', recovery: 61, strain: 9.2, bedtime: '23:30', wakeTime: '07:00' });
    expect(tue).toMatchObject({ date: '2026-12-01', recovery: 82, strain: 11.4, bedtime: '23:15', wakeTime: '07:15' });
  });
});
