/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { sha256Hex } from './lib/crypto';
import { localToEpoch } from './calendar/render';
import { firstFree, guessKind } from './core/inbox';
import { TOOL_BY_NAME } from './tools/registry';

const modules = import.meta.glob('./**/*.ts');
const THU = '2026-12-03';
const FRI = '2026-12-04';
const TOKENS = { all: 'lift_inbox-all-token', read: 'lift_inbox-read-token', plan: 'lift_inbox-plan-token' };

afterEach(() => {
  vi.useRealTimers();
});

async function fixture() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {});
    const other = await ctx.db.insert('users', {});
    await ctx.db.insert('profiles', { userId, unit: 'kg', weekStartsOn: 1, defaultRestSec: 120, onboardedAt: 1 });
    const token = async (name: string, secret: string, scopes: string[]) =>
      ctx.db.insert('apiTokens', {
        userId,
        name,
        tokenHash: await sha256Hex(secret),
        prefix: secret.slice(0, 10),
        scopes,
      });
    await token('Claude Desktop', TOKENS.all, ['all']);
    await token('Reader', TOKENS.read, ['inbox:read']);
    await token('Planner bot', TOKENS.plan, ['plan:*']);
    return { userId, other };
  });
  const user = t.withIdentity({ subject: `${ids.userId}|session` });
  const stranger = t.withIdentity({ subject: `${ids.other}|session` });
  const mcp = async (name: string, args: Record<string, unknown> = {}, token = TOKENS.all) => {
    const res = await t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const body: { result?: { isError: boolean; content: { text: string }[] }; error?: { message: string } } =
      await res.json();
    if (body.error) throw new Error(`${name}: ${body.error.message}`);
    const text = body.result!.content[0].text;
    if (body.result!.isError) throw new Error(`${name}: ${text}`);
    return JSON.parse(text);
  };
  const raw = (id: Id<'items'>) => t.run((ctx) => ctx.db.get(id));
  const inbox = (view: 'inbox' | 'kept' | 'done' = 'inbox') => user.query(api.inbox.list, { view });
  const day = (date = THU) => user.query(api.planner.day, { date });
  return { t, user, stranger, mcp, raw, inbox, day, ...ids };
}

describe('capture', () => {
  test('a quick capture lands in the inbox at once, its words sealed at rest', async () => {
    const { user, raw, inbox } = await fixture();
    const r = await user.mutation(api.inbox.capture, { text: 'Call the dentist\nAsk about Thursday', kind: 'task' });
    expect(r).toMatchObject({ duplicate: false, status: 'inbox', kind: 'task' });
    const [item] = await inbox();
    expect(item).toMatchObject({
      _id: r.id,
      kind: 'task',
      title: 'Call the dentist',
      summary: 'Ask about Thursday',
      source: 'app',
      status: 'inbox',
      block: null,
    });
    const stored = await raw(r.id);
    expect(stored?.title.startsWith('enc1:')).toBe(true);
    expect(stored?.summary?.startsWith('enc1:')).toBe(true);
    expect(JSON.stringify(stored)).not.toMatch(/dentist|Thursday/);
  });

  test('the same words twice from the same source make one item; from another source, two', async () => {
    const { user, inbox } = await fixture();
    const first = await user.mutation(api.inbox.capture, { text: 'Buy milk' });
    const again = await user.mutation(api.inbox.capture, { text: '  buy   MILK. ' });
    expect(again).toMatchObject({ id: first.id, duplicate: true });
    expect(await inbox()).toHaveLength(1);
    const shared = await user.mutation(api.inbox.capture, { text: 'Buy milk', source: 'share' });
    expect(shared.duplicate).toBe(false);
    expect((await inbox()).map((i) => i.source).sort()).toEqual(['app', 'share']);
  });

  test("the same source id is one item forever; the same words again once it's done are a new one", async () => {
    const { user, inbox } = await fixture();
    const url = 'https://example.com/article';
    const a = await user.mutation(api.inbox.capture, { text: url, source: 'share' });
    expect((await inbox())[0]).toMatchObject({ kind: 'link', url, title: url });
    await user.mutation(api.inbox.triage, { id: a.id, to: 'done' });
    const b = await user.mutation(api.inbox.capture, { text: 'Read this later', url, source: 'share' });
    expect(b).toMatchObject({ id: a.id, duplicate: true, status: 'done' });
    const water = await user.mutation(api.inbox.capture, { text: 'Water the plants' });
    await user.mutation(api.inbox.triage, { id: water.id, to: 'done' });
    const next = await user.mutation(api.inbox.capture, { text: 'Water the plants' });
    expect(next.duplicate).toBe(false);
    expect(next.id).not.toBe(water.id);
  });

  test('nothing to capture, or a link that is not a web page, is refused with words', async () => {
    const { user } = await fixture();
    await expect(user.mutation(api.inbox.capture, { text: '   ' })).rejects.toThrow(/Write something/);
    await expect(user.mutation(api.inbox.capture, { text: 'x', url: 'javascript:alert(1)' })).rejects.toThrow(/http/);
  });

  test('the kind is guessed when nobody says', () => {
    expect(guessKind('https://lift.ankithans.com', undefined)).toBe('link');
    expect(guessKind('Remind me to stretch', undefined)).toBe('reminder');
    expect(guessKind('Stretch', 1)).toBe('reminder');
    expect(guessKind('todo: fix the bike', undefined)).toBe('task');
    expect(guessKind('An idea for the app', undefined)).toBe('note');
  });
});

describe('triage', () => {
  test('done, keep and dismiss move an item between views, and back to the inbox undoes it', async () => {
    const { user, inbox } = await fixture();
    const a = await user.mutation(api.inbox.capture, { text: 'A' });
    const b = await user.mutation(api.inbox.capture, { text: 'B' });
    const c = await user.mutation(api.inbox.capture, { text: 'C' });
    expect(await user.mutation(api.inbox.triage, { id: a.id, to: 'done' })).toEqual({ status: 'done', was: 'inbox' });
    await user.mutation(api.inbox.triage, { id: b.id, to: 'kept' });
    await user.mutation(api.inbox.triage, { id: c.id, to: 'dismissed' });
    expect(await inbox()).toEqual([]);
    expect((await inbox('kept')).map((i) => i.title)).toEqual(['B']);
    expect((await inbox('done')).map((i) => i.title).sort()).toEqual(['A', 'C']);
    await user.mutation(api.inbox.triage, { id: c.id, to: 'inbox' });
    expect((await inbox()).map((i) => i.title)).toEqual(['C']);
    expect(await user.query(api.inbox.summary, {})).toMatchObject({ waiting: 1, kept: 1, more: false });
  });

  test("nobody else can see or triage a person's items", async () => {
    const { user, stranger } = await fixture();
    const a = await user.mutation(api.inbox.capture, { text: 'Private' });
    expect(await stranger.query(api.inbox.list, {})).toEqual([]);
    await expect(stranger.mutation(api.inbox.triage, { id: a.id, to: 'done' })).rejects.toThrow(/not found/);
    await expect(stranger.mutation(api.inbox.schedule, { id: a.id, date: THU })).rejects.toThrow(/not found/);
  });
});

describe('scheduling into the plan', () => {
  test('a meeting synced onto a full day is still in the way', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${THU}T06:00:00Z`));
    const { t, user, userId } = await fixture();
    await user.mutation(api.planner.setup, {});
    await t.run((ctx) =>
      ctx.db.insert('calendarConnections', {
        userId,
        accessToken: 'a',
        refreshToken: 'r',
        expiresAt: 9e15,
        scope: 's',
        status: 'connected',
        connectedAt: 1,
        lease: 'sync',
        leaseUntil: 9e15,
      }),
    );
    const at = (hhmm: string, plus = 0) => Date.parse(`${FRI}T${hhmm}:00Z`) + plus * 60_000;
    const afternoon = Array.from({ length: 50 }, (_, i) => ({
      date: FRI,
      title: `Call ${i}`,
      startAt: at('14:00', 5 * i),
      endAt: at('14:00', 5 * i + 5),
    }));
    const sync = (rows: typeof afternoon) =>
      t.mutation(internal.calendarSync.record, {
        userId,
        lease: 'sync',
        writes: [],
        busy: { as: 'seen', from: THU, to: '2026-12-10', rows },
      });
    await sync(afternoon);
    await sync([{ date: FRI, title: 'Early', startAt: at('09:00'), endAt: at('09:30') }, ...afternoon]);

    const item = await user.mutation(api.inbox.capture, { text: 'Renew passport' });
    const placed = await user.mutation(api.inbox.schedule, { id: item.id, date: FRI });
    expect(placed.start >= 9 * 60 + 30 || placed.end <= 9 * 60).toBe(true);
  });

  test('creates a planner block and links the two both ways', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${THU}T08:50:00Z`));
    const { user, inbox, day } = await fixture();
    await user.mutation(api.planner.setup, {});
    const areaId = (await user.query(api.planner.rhythm, {})).areas[0]._id;
    await user.mutation(api.planner.addBlock, { date: THU, areaId, title: 'Standup', start: 9 * 60, end: 10 * 60 });
    const item = await user.mutation(api.inbox.capture, { text: 'Renew passport\nForm and photos' });
    const placed = await user.mutation(api.inbox.schedule, { id: item.id, date: THU });
    expect(placed).toMatchObject({ date: THU, start: 10 * 60, end: 10 * 60 + 30 });
    const block = (await day()).blocks.find((b) => b.key === placed.key);
    expect(block).toMatchObject({ title: 'Renew passport', intent: 'Form and photos', itemId: item.id });
    expect(block?.area?.name).toBe('Personal');
    const [kept] = await inbox('kept');
    expect(kept).toMatchObject({ _id: item.id, status: 'scheduled', block: { date: THU, key: placed.key } });
    expect(await inbox()).toEqual([]);
  });

  test('done on the block is done on the item; done on the item is done on the block', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${THU}T06:00:00Z`));
    const { user, inbox, day } = await fixture();
    await user.mutation(api.planner.setup, {});
    const a = await user.mutation(api.inbox.capture, { text: 'Pay rent' });
    const b = await user.mutation(api.inbox.capture, { text: 'Book flights' });
    const pa = await user.mutation(api.inbox.schedule, { id: a.id, date: THU, start: 14 * 60, minutes: 15 });
    const pb = await user.mutation(api.inbox.schedule, { id: b.id, date: THU, start: 15 * 60 });
    await user.mutation(api.planner.updateBlock, { date: THU, key: pa.key, status: 'done' });
    expect((await inbox('done')).map((i) => i.title)).toEqual(['Pay rent']);
    await user.mutation(api.inbox.triage, { id: b.id, to: 'done' });
    expect((await day()).blocks.find((x) => x.key === pb.key)?.status).toBe('done');
  });

  test('removing the block, or unscheduling the item, puts the item back in the inbox', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${THU}T06:00:00Z`));
    const { user, inbox, day } = await fixture();
    await user.mutation(api.planner.setup, {});
    const a = await user.mutation(api.inbox.capture, { text: 'Call mum' });
    const p = await user.mutation(api.inbox.schedule, { id: a.id, date: THU, start: 12 * 60 });
    await user.mutation(api.planner.removeBlock, { date: THU, key: p.key });
    expect(await inbox()).toMatchObject([{ _id: a.id, status: 'inbox', block: null }]);
    const again = await user.mutation(api.inbox.schedule, { id: a.id, date: THU, start: 13 * 60 });
    await user.mutation(api.inbox.unschedule, { id: a.id });
    expect((await day()).blocks.some((x) => x.key === again.key)).toBe(false);
    expect(await inbox()).toMatchObject([{ _id: a.id, status: 'inbox' }]);
  });

  test('scheduling again moves the block; the past and a planner with no areas are refused', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${THU}T06:00:00Z`));
    const { user, day } = await fixture();
    const a = await user.mutation(api.inbox.capture, { text: 'Haircut' });
    await expect(user.mutation(api.inbox.schedule, { id: a.id, date: THU })).rejects.toThrow(/Set up your plan/);
    await user.mutation(api.planner.setup, {});
    await expect(user.mutation(api.inbox.schedule, { id: a.id, date: '2026-12-01' })).rejects.toThrow(
      /today or a later/,
    );
    const first = await user.mutation(api.inbox.schedule, { id: a.id, date: THU, start: 10 * 60 });
    const second = await user.mutation(api.inbox.schedule, { id: a.id, date: '2026-12-04', start: 11 * 60 });
    expect((await day()).blocks.some((x) => x.key === first.key)).toBe(false);
    expect((await day('2026-12-04')).blocks.some((x) => x.key === second.key)).toBe(true);
  });

  async function scheduled(text: string, date: string, start: number) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${THU}T06:00:00Z`));
    const f = await fixture();
    await f.user.mutation(api.planner.setup, {});
    const item = await f.user.mutation(api.inbox.capture, { text });
    const placed = await f.user.mutation(api.inbox.schedule, { id: item.id, date, start });
    return { ...f, item, placed };
  }

  test('closing the day marks the scheduled block done, and its item with it', async () => {
    const { user, inbox, day, placed } = await scheduled('Pay rent', THU, 14 * 60);
    await user.mutation(api.planner.closeout, { date: THU, skipped: [] });
    expect((await day()).blocks.find((b) => b.key === placed.key)?.status).toBe('done');
    expect((await inbox('done')).map((i) => i.title)).toEqual(['Pay rent']);
  });

  test('closing the day with the block skipped leaves its item scheduled', async () => {
    const { user, inbox, item, placed } = await scheduled('Pay rent', THU, 14 * 60);
    await user.mutation(api.planner.closeout, { date: THU, skipped: [placed.key] });
    expect(await inbox('kept')).toMatchObject([{ _id: item.id, status: 'scheduled' }]);
  });

  test('resetting the day, taking it off, or putting the usual week back sends its item back to the inbox', async () => {
    const reset = await scheduled('Call mum', FRI, 12 * 60);
    await reset.user.mutation(api.planner.resetDay, { date: FRI });
    expect(await reset.inbox()).toMatchObject([{ _id: reset.item.id, status: 'inbox', block: null }]);

    const off = await scheduled('Book flights', FRI, 12 * 60);
    await off.user.mutation(api.planner.setDayMode, { date: FRI, mode: 'off' });
    expect((await off.day(FRI)).blocks.some((b) => b.key === off.placed.key)).toBe(false);
    expect(await off.inbox()).toMatchObject([{ _id: off.item.id, status: 'inbox', block: null }]);

    const usual = await scheduled('Renew licence', FRI, 12 * 60);
    await usual.user.mutation(api.planner.applyRhythmToDay, { date: FRI });
    expect((await usual.day(FRI)).blocks.some((b) => b.key === usual.placed.key)).toBe(false);
    expect(await usual.inbox()).toMatchObject([{ _id: usual.item.id, status: 'inbox', block: null }]);
  });

  test('undoing a removed block (restore_day) schedules its item again, linked to the block', async () => {
    const { user, inbox, day, item, placed } = await scheduled('Renew passport', THU, 12 * 60);
    const before = await day();
    await user.mutation(api.planner.removeBlock, { date: THU, key: placed.key });
    await user.mutation(api.planner.restoreDay, { date: THU, snapshot: before.snapshot });
    expect((await day()).blocks.find((b) => b.key === placed.key)?.itemId).toBe(item.id);
    expect(await inbox()).toEqual([]);
    expect(await inbox('kept')).toMatchObject([
      { _id: item.id, status: 'scheduled', block: { date: THU, key: placed.key } },
    ]);
    await user.mutation(api.planner.updateBlock, { date: THU, key: placed.key, status: 'done' });
    expect((await inbox('done')).map((i) => i.title)).toEqual(['Renew passport']);
  });

  test('undoing a block marked done (restore_day) makes its item scheduled again', async () => {
    const { user, inbox, day, item, placed } = await scheduled('Pay rent', THU, 14 * 60);
    const before = await day();
    await user.mutation(api.planner.updateBlock, { date: THU, key: placed.key, status: 'done' });
    await user.mutation(api.planner.restoreDay, { date: THU, snapshot: before.snapshot });
    expect(await inbox('done')).toEqual([]);
    expect(await inbox('kept')).toMatchObject([{ _id: item.id, status: 'scheduled' }]);
  });

  test('a restored snapshot cannot attach a block to an item that has since been scheduled elsewhere', async () => {
    const { user, inbox, day, item, placed } = await scheduled('Haircut', THU, 10 * 60);
    const before = await day();
    const moved = await user.mutation(api.inbox.schedule, { id: item.id, date: FRI, start: 11 * 60 });
    await user.mutation(api.planner.restoreDay, { date: THU, snapshot: before.snapshot });
    expect((await day()).blocks.find((b) => b.key === placed.key)?.itemId).toBeUndefined();
    expect(await inbox('kept')).toMatchObject([{ _id: item.id, block: { date: FRI, key: moved.key } }]);
  });

  test('swapping a scheduled block with another trades their times, so the item stays with its own block', async () => {
    const { user, inbox, day, item, placed } = await scheduled('Pay rent', THU, 14 * 60);
    const areaId = (await user.query(api.planner.rhythm, {})).areas[0]._id;
    const standup = await user.mutation(api.planner.addBlock, {
      date: THU,
      areaId,
      title: 'Standup',
      start: 9 * 60,
      end: 10 * 60,
    });
    await user.mutation(api.planner.swapBlocks, { date: THU, a: placed.key, b: standup });
    const blocks = (await day()).blocks;
    expect(blocks.find((b) => b.title === 'Pay rent')).toMatchObject({ start: 9 * 60, end: 10 * 60, itemId: item.id });
    expect(blocks.find((b) => b.title === 'Standup')).toMatchObject({ start: 14 * 60, end: 14 * 60 + 30 });
    await user.mutation(api.planner.updateBlock, { date: THU, key: placed.key, status: 'done' });
    expect((await inbox('done')).map((i) => i.title)).toEqual(['Pay rent']);
  });

  test('dismissing or keeping a scheduled item takes its block out of the plan', async () => {
    for (const [to, view] of [
      ['dismissed', 'done'],
      ['kept', 'kept'],
    ] as const) {
      const { user, inbox, day, item } = await scheduled('Pay rent', THU, 14 * 60);
      await user.mutation(api.inbox.triage, { id: item.id, to });
      expect((await day()).blocks.some((b) => b.title === 'Pay rent')).toBe(false);
      expect((await inbox(view)).map((i) => [i.title, i.status, i.block])).toEqual([['Pay rent', to, null]]);
    }
  });

  test('the first free time ignores a gym slot hidden on a program rest day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${THU}T06:00:00Z`));
    const { t, user, userId, day } = await fixture();
    await user.mutation(api.planner.setup, {});
    const areaId = (await user.query(api.planner.rhythm, {})).areas[0]._id;
    await t.run(async (ctx) => {
      const programId = await ctx.db.insert('programs', { userId, name: 'P' });
      await ctx.db.insert('programDays', { userId, programId, order: 0, weekday: 5, title: 'Rest', kind: 'rest' });
      const profile = (await ctx.db
        .query('profiles')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .unique())!;
      await ctx.db.patch(profile._id, { activeProgramId: programId });
      await ctx.db.insert('rhythmBlocks', {
        userId,
        variant: 'standard',
        weekdays: [5],
        start: 9 * 60,
        end: 10 * 60 + 30,
        areaId,
        title: 'Morning gym',
        kind: 'workout',
        fixed: false,
      });
    });
    expect((await day(FRI)).blocks).toEqual([]);
    const item = await user.mutation(api.inbox.capture, { text: 'Haircut' });
    const placed = await user.mutation(api.inbox.schedule, { id: item.id, date: FRI });
    expect(placed.start).toBe(9 * 60);
  });

  test('on the day the clocks change, the first free time steps around a calendar event at its wall-clock time', async () => {
    const zone = 'America/New_York';
    const clocksForward = '2026-03-08';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-07T15:00:00Z'));
    const { t, user, userId } = await fixture();
    await user.mutation(api.planner.setup, {});
    await t.run(async (ctx) => {
      const profile = (await ctx.db
        .query('profiles')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .unique())!;
      await ctx.db.patch(profile._id, { timezone: zone });
      await ctx.db.insert('calendarBusy', {
        userId,
        date: clocksForward,
        title: 'Brunch',
        startAt: localToEpoch(clocksForward, '09:00', zone),
        endAt: localToEpoch(clocksForward, '10:00', zone),
      });
    });
    const item = await user.mutation(api.inbox.capture, { text: 'Call the bank' });
    const placed = await user.mutation(api.inbox.schedule, { id: item.id, date: clocksForward });
    expect(placed.start).toBe(10 * 60);
  });

  test('the first free slot steps around blocks and stops at midnight', () => {
    expect(firstFree([], 540, 30)).toBe(540);
    expect(
      firstFree(
        [
          { start: 540, end: 600 },
          { start: 610, end: 700 },
        ],
        540,
        30,
      ),
    ).toBe(700);
    expect(firstFree([{ start: 0, end: 1430 }], 0, 30)).toBeNull();
  });
});

describe('agents', () => {
  test('a capture over MCP is a sentence in What your AI did, marked by Claude, and Undo takes it out', async () => {
    const { user, mcp, inbox } = await fixture();
    const r = await mcp('capture_to_inbox', { text: 'Pick up the parcel', kind: 'task' });
    expect(r).toMatchObject({ duplicate: false, kind: 'task' });
    expect((await inbox())[0]).toMatchObject({ title: 'Pick up the parcel', source: 'agent' });
    const [row] = (await user.query(api.activity.feed, {})).items;
    expect(row).toMatchObject({ sentence: 'Claude added a task to your inbox', undo: 'ready', module: 'inbox' });
    expect(row.sentence).not.toMatch(/parcel/);
    expect((await user.query(api.activity.marks, {})).map((m) => m.id)).toContain(r.id);
    const undone = await user.mutation(api.activity.undo, { id: row._id });
    expect(undone.sentence).toBe('You undid Claude’s change: added a task to your inbox');
    expect(await inbox()).toEqual([]);
  });

  test("a capture the person already triaged can't be undone out from under them", async () => {
    const { user, mcp } = await fixture();
    const r = await mcp('capture_to_inbox', { text: 'Send the invoice' });
    await user.mutation(api.inbox.triage, { id: r.id, to: 'kept' });
    const [row] = (await user.query(api.activity.feed, {})).items;
    await expect(user.mutation(api.activity.undo, { id: row._id })).rejects.toThrow(/changed again since/);
  });

  test('capturing the same thing twice is one item, and the feed says nothing was added', async () => {
    const { user, mcp, inbox } = await fixture();
    await mcp('capture_to_inbox', { text: 'Thread', sourceId: 'mail-123' });
    const again = await mcp('capture_to_inbox', { text: 'Thread (forwarded)', sourceId: 'mail-123' });
    expect(again.duplicate).toBe(true);
    expect(await inbox()).toHaveLength(1);
    const [row] = (await user.query(api.activity.feed, {})).items;
    expect(row).toMatchObject({
      sentence: 'Claude found a note already in your inbox, so added nothing',
      undo: 'never',
    });
  });

  test('reading the inbox is logged; triage and scheduling stay with the person', async () => {
    const { user, mcp } = await fixture();
    await user.mutation(api.inbox.capture, { text: 'Mine' });
    const list = await mcp('list_inbox');
    expect(list.map((i: { title: string }) => i.title)).toEqual(['Mine']);
    const [row] = (await user.query(api.activity.feed, {})).items;
    expect(row).toMatchObject({ kind: 'read', sentence: 'Claude looked at your inbox (1 item)' });
    for (const name of ['triage_inbox_item', 'schedule_inbox_item', 'unschedule_inbox_item'])
      expect(TOOL_BY_NAME.has(name)).toBe(false);
    await expect(mcp('triage_inbox_item', { id: list[0]._id, to: 'done' })).rejects.toThrow();
  });

  test('scopes: inbox:read reads but cannot capture, plan:* gets neither', async () => {
    const { mcp } = await fixture();
    await expect(mcp('list_inbox', {}, TOKENS.read)).resolves.toEqual([]);
    await expect(mcp('capture_to_inbox', { text: 'x' }, TOKENS.read)).rejects.toThrow(/inbox:write/);
    await expect(mcp('list_inbox', {}, TOKENS.plan)).rejects.toThrow(/inbox:read/);
  });
});

describe('export and the vault', () => {
  test("the export holds the person's own words, opened; the audit finds nothing in the clear", async () => {
    const { t, user, userId } = await fixture();
    await user.mutation(api.inbox.capture, { text: 'Gift ideas\nA book', url: 'https://example.com/b' });
    const page = await t.query(internal.account.exportPage, { userId, table: 'items', cursor: null });
    expect(page.rows[0]).toMatchObject({ title: 'Gift ideas', summary: 'A book' });
    expect(page.rows[0].links).toEqual([{ kind: 'url', url: 'https://example.com/b' }]);
    const audit = await t.query(internal.vault.audit, {});
    expect(audit.find((a) => a.table === 'items')).toEqual({ table: 'items', rows: 1, plaintextFields: 0 });
  });
});
