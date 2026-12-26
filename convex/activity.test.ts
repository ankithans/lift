/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { sha256Hex } from './lib/crypto';
import { access, writes } from './lib/access';
import { defineQuery, runLoggedQuery } from './lib/commands';
import { addMark } from './lib/marks';
import { agentLabel, dayLabel } from './lib/sentence';
import { COMMANDS, TOOLS } from './tools/registry';
import { logsReads } from './agent';
import { v } from 'convex/values';

const modules = import.meta.glob('./**/*.ts');
const TOKEN = 'lift_activity-test-token';
const THU = '2026-12-03';
afterEach(() => {
  vi.useRealTimers();
});

async function fixture() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {});
    const other = await ctx.db.insert('users', {});
    const programId = await ctx.db.insert('programs', { userId, name: 'PPL' });
    await ctx.db.insert('profiles', {
      userId,
      unit: 'kg',
      weekStartsOn: 1,
      defaultRestSec: 120,
      activeProgramId: programId,
      onboardedAt: 1,
    });
    await ctx.db.insert('apiTokens', {
      userId,
      name: 'Claude Desktop',
      tokenHash: await sha256Hex(TOKEN),
      prefix: TOKEN.slice(0, 10),
      scopes: ['all'],
    });
    const ex = async (slug: string, name: string) =>
      ctx.db.insert('exercises', {
        slug,
        name,
        aliases: [],
        muscles: [],
        primaryGroups: ['Chest'],
        secondaryGroups: [],
        categories: [],
        equipment: [],
        kind: 'compound',
        tracking: 'weight_reps',
        unilateral: false,
        steps: [],
        cues: [],
        defaults: { sets: 3, repLow: 8, repHigh: 12, restSec: 90 },
        listed: true,
        searchText: slug,
        source: 'test',
      });
    const press = await ex('press', 'Bench Press');
    const fly = await ex('fly', 'Cable Fly');
    const squat = await ex('squat', 'Back Squat');
    const pushA = await ctx.db.insert('programDays', {
      userId,
      programId,
      order: 0,
      weekday: 1,
      title: 'Push A',
      kind: 'workout',
    });
    const legs = await ctx.db.insert('programDays', {
      userId,
      programId,
      order: 1,
      weekday: 4,
      title: 'Legs',
      kind: 'workout',
    });
    const slot = (programDayId: Id<'programDays'>, exerciseId: Id<'exercises'>, order: number) =>
      ctx.db.insert('programExercises', {
        userId,
        programDayId,
        exerciseId,
        order,
        sets: 3,
        repLow: 8,
        repHigh: 12,
        restSec: 120,
      });
    const pressSlot = await slot(pushA, press, 0);
    const flySlot = await slot(pushA, fly, 1);
    await slot(legs, squat, 0);
    return { userId, other, programId, press, fly, squat, pushA, legs, pressSlot, flySlot };
  });
  const user = t.withIdentity({ subject: `${ids.userId}|session` });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const body: { result: { isError: boolean; content: { text: string }[] } } = await res.json();
    const text = body.result.content[0].text;
    if (body.result.isError) throw new Error(`${name}: ${text}`);
    return JSON.parse(text);
  };
  const feed = async () => (await user.query(api.activity.feed, {})).items;
  const latest = async () => (await feed())[0];
  const undoLatest = async () => user.mutation(api.activity.undo, { id: (await latest())._id });
  return { t, user, call, feed, latest, undoLatest, ...ids };
}

describe('every agent write is a sentence in the feed', () => {
  test('each command an agent can write with says what it did, not its name', () => {
    const silent = TOOLS.filter((c) => writes(c) && c.kind !== 'query' && !c.summarize).map((c) => c.name);
    expect(silent).toEqual([]);
  });

  test('an MCP write is in the feed as soon as the call returns, attributed to the agent', async () => {
    const { call, latest, pushA } = await fixture();
    const before = Date.now();
    await call('update_program_day', { dayId: pushA, weekday: 4 });
    const row = await latest();
    expect(row.sentence).toBe('Claude moved Push A to Thursday');
    expect(row.at - before).toBeLessThan(2000);
    expect(row).toMatchObject({ agent: true, by: 'Claude', undo: 'ready', module: 'training' });
  });

  test('a token named after another assistant is shown by that name', () => {
    expect(agentLabel('ChatGPT (work laptop)')).toBe('ChatGPT');
    expect(agentLabel('openai connector')).toBe('ChatGPT');
    expect(agentLabel('claude.ai')).toBe('Claude');
    expect(agentLabel('  My   script ')).toBe('My script');
    expect(agentLabel(undefined)).toBe('An agent');
    expect(dayLabel(THU)).toBe('Thu 3 Dec');
  });

  test("the person's own changes are in the full feed, and only agents' in the default one", async () => {
    const { user, call, pushA } = await fixture();
    await user.mutation(api.programs.rename, { name: 'Mine' });
    await call('update_program_day', { dayId: pushA, title: 'Chest day' });
    const agents = (await user.query(api.activity.feed, {})).items.map((i) => i.sentence);
    const all = (await user.query(api.activity.feed, { only: 'all' })).items.map((i) => i.sentence);
    expect(agents).toEqual(['Claude renamed Push A to “Chest day”']);
    expect(all).toEqual(['Claude renamed Push A to “Chest day”', 'You renamed the program to “Mine”']);
  });
});

describe('undo, for each command group', () => {
  test('plan: an added block goes away, and a later edit by the person to another block stays', async () => {
    const { t, user, call, latest, undoLatest, userId } = await fixture();
    await user.mutation(api.planner.setup, {});
    const areas = await t.run((ctx) =>
      ctx.db
        .query('areas')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    );
    const mine = await user.mutation(api.planner.addBlock, {
      date: THU,
      areaId: areas[0]._id,
      title: 'Reading',
      start: 7 * 60,
      end: 8 * 60,
    });
    const key: string = await call('add_block', {
      date: THU,
      areaId: areas[0]._id,
      title: 'Deep work',
      start: 9 * 60,
      end: 11 * 60,
    });
    expect((await latest()).sentence).toBe('Claude added “Deep work” to Thu 3 Dec at 9:00');
    const marks = await user.query(api.activity.marks, {});
    expect(marks.map((m) => m.id)).toContain(key);
    await user.mutation(api.planner.updateBlock, { date: THU, key: mine, status: 'done' });
    await undoLatest();
    const day = await user.query(api.planner.day, { date: THU });
    const titles = day.blocks.map((b) => `${b.title}:${b.status}`);
    expect(titles).toContain('Reading:done');
    expect(titles.some((x) => x.startsWith('Deep work'))).toBe(false);
    expect((await user.query(api.activity.marks, {})).map((m) => m.id)).not.toContain(key);
    const all = (await user.query(api.activity.feed, { only: 'all' })).items;
    expect(all[0].sentence).toBe('You undid Claude’s change: added “Deep work” to Thu 3 Dec at 9:00');
    expect(all.find((i) => i.agent)?.undo).toBe('done');
  });

  test('plan: undo is refused, with the reason, when the person changed the same block since', async () => {
    const { t, user, call, latest, userId } = await fixture();
    await user.mutation(api.planner.setup, {});
    const [area] = await t.run((ctx) =>
      ctx.db
        .query('areas')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    );
    const key = await user.mutation(api.planner.addBlock, {
      date: THU,
      areaId: area._id,
      title: 'Write',
      start: 9 * 60,
      end: 10 * 60,
    });
    await call('update_block', { date: THU, key, start: 10 * 60, end: 11 * 60 });
    const moved = await latest();
    expect(moved.sentence).toBe('Claude moved “Write” on Thu 3 Dec to 10:00');
    await user.mutation(api.planner.updateBlock, { date: THU, key, title: 'Write the post' });
    await expect(user.mutation(api.activity.undo, { id: moved._id })).rejects.toThrow(/changed again since/);
  });

  test('plan: the older of two agent changes to one block names the newer one to undo first', async () => {
    const { t, user, call, feed, userId } = await fixture();
    await user.mutation(api.planner.setup, {});
    const [area] = await t.run((ctx) =>
      ctx.db
        .query('areas')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    );
    const key = await user.mutation(api.planner.addBlock, {
      date: THU,
      areaId: area._id,
      title: 'Write',
      start: 9 * 60,
      end: 10 * 60,
    });
    await call('update_block', { date: THU, key, start: 10 * 60, end: 11 * 60 });
    await call('update_block', { date: THU, key, status: 'done' });
    const [newer, older] = await feed();
    await expect(user.mutation(api.activity.undo, { id: older._id })).rejects.toThrow(
      /Undo “Claude marked “Write” done on Thu 3 Dec” first/,
    );
    await user.mutation(api.activity.undo, { id: newer._id });
    await user.mutation(api.activity.undo, { id: older._id });
    const day = await user.query(api.planner.day, { date: THU });
    expect(day.blocks.find((b) => b.key === key)).toMatchObject({ start: 9 * 60, status: 'planned' });
  });

  test('training: moving a program day back also moves the day it displaced', async () => {
    const { t, call, undoLatest, pushA, legs } = await fixture();
    await call('update_program_day', { dayId: pushA, weekday: 4 });
    expect(await t.run(async (ctx) => [(await ctx.db.get(pushA))?.weekday, (await ctx.db.get(legs))?.weekday])).toEqual(
      [4, 1],
    );
    await undoLatest();
    expect(await t.run(async (ctx) => [(await ctx.db.get(pushA))?.weekday, (await ctx.db.get(legs))?.weekday])).toEqual(
      [1, 4],
    );
  });

  test('training: a removed exercise comes back in its place', async () => {
    const { t, call, latest, undoLatest, pushA, pressSlot } = await fixture();
    await call('remove_program_exercise', { slotId: pressSlot });
    expect((await latest()).sentence).toBe('Claude removed Bench Press from Push A');
    await undoLatest();
    const slots = await t.run((ctx) =>
      ctx.db
        .query('programExercises')
        .withIndex('by_programDayId_and_order', (q) => q.eq('programDayId', pushA))
        .collect(),
    );
    expect(slots.map((s) => [s.order, s.sets])).toEqual([
      [0, 3],
      [1, 3],
    ]);
  });

  test('training: a deleted workout comes back with its exercises and sets, linked to each other', async () => {
    const { t, user, call, latest, undoLatest, press } = await fixture();
    const workoutId = await user.mutation(api.workouts.log, {
      workout: {
        title: 'Push A',
        startedAt: Date.parse('2026-11-30T08:00:00Z'),
        finishedAt: Date.parse('2026-11-30T09:00:00Z'),
        exercises: [
          {
            exerciseId: press,
            sets: [
              { weightKg: 80, reps: 8 },
              { weightKg: 82.5, reps: 6 },
            ],
          },
        ],
      },
    });
    await call('delete_workout', { workoutId });
    expect((await latest()).sentence).toBe('Claude deleted the workout “Push A”');
    await undoLatest();
    const back = await t.run(async (ctx) => {
      const [w] = await ctx.db.query('workouts').collect();
      const exercises = await ctx.db
        .query('workoutExercises')
        .withIndex('by_workoutId_and_order', (q) => q.eq('workoutId', w._id))
        .collect();
      const sets = await ctx.db
        .query('sets')
        .withIndex('by_workoutId', (q) => q.eq('workoutId', w._id))
        .collect();
      return { w, exercises, sets };
    });
    expect(back.w).toMatchObject({ title: 'Push A', status: 'completed' });
    expect(back.exercises).toHaveLength(1);
    expect(back.sets.map((s) => [s.weightKg, s.workoutExerciseId === back.exercises[0]._id])).toEqual([
      [80, true],
      [82.5, true],
    ]);
  });

  test('training: an agent-logged workout and body weight go away', async () => {
    const { t, call, latest, undoLatest, squat } = await fixture();
    await call('log_workout', {
      workout: {
        title: 'Legs',
        startedAt: Date.parse('2026-11-29T08:00:00Z'),
        exercises: [{ exerciseId: squat, sets: [{ weightKg: 100, reps: 5 }] }],
      },
    });
    await undoLatest();
    await call('log_body_metric', { kind: 'weight', value: 78.4 });
    expect((await latest()).sentence).toBe('Claude logged your body weight as 78.4');
    await undoLatest();
    expect(
      await t.run(async (ctx) => ({
        workouts: (await ctx.db.query('workouts').collect()).length,
        sets: (await ctx.db.query('sets').collect()).length,
        stats: (await ctx.db.query('exerciseStats').collect()).length,
        metrics: (await ctx.db.query('bodyMetrics').collect()).length,
      })),
    ).toEqual({ workouts: 0, sets: 0, stats: 0, metrics: 0 });
  });

  test('training: a workout an agent started stays while it holds sets the person logged', async () => {
    const { user, call, latest, press } = await fixture();
    const workoutId = await call('start_workout', { title: 'Quick push' });
    const row = await latest();
    const we = await user.mutation(api.workouts.addExercise, { workoutId, exerciseId: press });
    await user.mutation(api.workouts.addSet, { workoutExerciseId: we });
    await expect(user.mutation(api.activity.undo, { id: row._id })).rejects.toThrow(/changed again since/);
    expect(await user.query(api.workouts.get, { workoutId })).not.toBeNull();
  });

  test('training: an agent’s edit to a finished workout can be undone while a calendar is connected', async () => {
    const { t, user, call, latest, undoLatest, userId, press } = await fixture();
    await t.run((ctx) =>
      ctx.db.insert('calendarConnections', {
        userId,
        accessToken: 'access',
        refreshToken: 'refresh',
        expiresAt: 9e15,
        scope: 'calendar',
        status: 'connected',
        connectedAt: 1,
        planned: 'as synced',
      }),
    );
    const workoutId = await user.mutation(api.workouts.start, {});
    await user.mutation(api.workouts.addExercise, { workoutId, exerciseId: press, sets: 1 });
    const setId = (await user.query(api.workouts.active, {}))!.exercises[0].sets[0]._id;
    await user.mutation(api.workouts.completeSet, { setId, weightKg: 60, reps: 8 });
    await user.mutation(api.workouts.finish, { workoutId });
    await call('update_set', { setId, weightKg: 70 });
    expect((await latest()).undo).toBe('ready');
    await undoLatest();
    expect((await t.run((ctx) => ctx.db.get(setId)))!.weightKg).toBe(60);
  });

  const pressed = async (
    { user, press }: Pick<Awaited<ReturnType<typeof fixture>>, 'user' | 'press'>,
    weightKg: number,
    finish: (workoutId: Id<'workouts'>) => Promise<unknown> = (workoutId) =>
      user.mutation(api.workouts.finish, { workoutId }),
  ) => {
    const workoutId = await user.mutation(api.workouts.start, {});
    await user.mutation(api.workouts.addExercise, { workoutId, exerciseId: press, sets: 1 });
    const setId = (await user.query(api.workouts.active, {}))!.exercises[0].sets[0]._id;
    await user.mutation(api.workouts.completeSet, { setId, weightKg, reps: 5 });
    await finish(workoutId);
    return setId;
  };

  test('training: undoing an agent’s finish puts the exercise stats back exactly', async () => {
    const f = await fixture();
    const stats = () => f.t.run((ctx) => ctx.db.query('exerciseStats').collect());
    await pressed(f, 100);
    const before = await stats();
    await pressed(f, 120, (workoutId) => f.call('finish_workout', { workoutId }));
    expect(await stats()).toMatchObject([{ bestWeightKg: 120, totalSets: 2 }]);
    await f.undoLatest();
    expect(await stats()).toEqual(before);
  });

  test('training: a record set after an agent’s edit to an older workout still counts once that edit is undone', async () => {
    const f = await fixture();
    const best = async () => (await f.t.run((ctx) => ctx.db.query('exerciseStats').first()))!.bestWeightKg;
    const setId = await pressed(f, 100);
    await pressed(f, 80);
    await f.call('update_set', { setId, weightKg: 110 });
    const edited = await f.latest();
    const record = await pressed(f, 105);
    await f.user.mutation(api.activity.undo, { id: edited._id });
    await pressed(f, 90);
    expect(await best()).toBe(105);
    expect(await f.t.run((ctx) => ctx.db.get(record))).toMatchObject({ isPr: true });
  });

  test('training: undoing an agent’s finish counts an older workout edited since, and gives no false record', async () => {
    const f = await fixture();
    const first = await pressed(f, 100);
    const reopened = await pressed(f, 120, (workoutId) => f.call('finish_workout', { workoutId }));
    await f.user.mutation(api.workouts.updateSet, { setId: first, weightKg: 110 });
    await f.undoLatest();
    const { _id: workoutId } = (await f.user.query(api.workouts.active, {}))!;
    await f.user.mutation(api.workouts.updateSet, { setId: reopened, weightKg: 90 });
    await f.user.mutation(api.workouts.finish, { workoutId });
    const last = await pressed(f, 105);
    const [row, set] = await f.t.run(async (ctx) => [
      await ctx.db.query('exerciseStats').first(),
      await ctx.db.get(last),
    ]);
    expect(row).toMatchObject({ bestWeightKg: 110, totalSets: 3 });
    expect(set).not.toMatchObject({ isPr: true });
  });

  test('training: a set an agent ticked off cannot be undone once the workout is finished', async () => {
    const { t, user, call, latest, press } = await fixture();
    const workoutId = await user.mutation(api.workouts.start, {});
    await user.mutation(api.workouts.addExercise, { workoutId, exerciseId: press, sets: 1 });
    const setId = (await user.query(api.workouts.active, {}))!.exercises[0].sets[0]._id;
    await call('complete_set', { setId, weightKg: 60, reps: 8 });
    const ticked = await latest();
    await user.mutation(api.workouts.finish, { workoutId });
    await expect(user.mutation(api.activity.undo, { id: ticked._id })).rejects.toThrow('changed again since');
    expect((await t.run((ctx) => ctx.db.get(setId)))!.done).toBe(true);
  });

  test('training: a workout an agent started stays while the person’s rest timer runs in it', async () => {
    const { t, user, call, latest } = await fixture();
    const workoutId: Id<'workouts'> = await call('start_workout');
    const started = await latest();
    await user.mutation(api.workouts.rest, { workoutId, addSec: 30 });
    await expect(user.mutation(api.activity.undo, { id: started._id })).rejects.toThrow('changed again since');
    expect(await t.run((ctx) => ctx.db.get(workoutId))).not.toBeNull();
  });

  test('training: undoing an agent’s finish is refused once the workout is deleted', async () => {
    const { t, user, call, latest } = await fixture();
    const workoutId = await user.mutation(api.workouts.start, {});
    await user.mutation(api.workouts.rest, { workoutId, addSec: 30 });
    await call('finish_workout', { workoutId });
    const finished = await latest();
    await user.mutation(api.workouts.remove, { workoutId });
    await expect(user.mutation(api.activity.undo, { id: finished._id })).rejects.toThrow('no longer there');
    expect(await t.run((ctx) => ctx.db.query('restTimers').collect())).toEqual([]);
  });

  test('training: a set ticked off before timers had their own record stays once its rest was extended', async () => {
    const { t, user, call, latest, press } = await fixture();
    const workoutId = await user.mutation(api.workouts.start, {});
    await user.mutation(api.workouts.addExercise, { workoutId, exerciseId: press, sets: 1 });
    const setId = (await user.query(api.workouts.active, {}))!.exercises[0].sets[0]._id;
    await call('complete_set', { setId, weightKg: 60, reps: 8 });
    const ticked = await latest();
    await t.run(async (ctx) => {
      const timer = (await ctx.db.query('restTimers').first())!;
      const change = (await ctx.db.query('activityChanges').collect()).find((c) => c.docId === timer._id)!;
      const before = (await ctx.db.get(workoutId))!;
      const rest = { restEndsAt: timer.restEndsAt, restTotalSec: timer.restTotalSec };
      await ctx.db.patch(workoutId, rest);
      await ctx.db.patch(change._id, { table: 'workouts', docId: workoutId, before, after: { ...before, ...rest } });
      await ctx.db.delete(timer._id);
    });
    await user.mutation(api.workouts.rest, { workoutId, addSec: 30 });
    await expect(user.mutation(api.activity.undo, { id: ticked._id })).rejects.toThrow('changed again since');
    expect((await t.run((ctx) => ctx.db.get(setId)))!.done).toBe(true);
  });

  test('training: a custom exercise an agent made goes away', async () => {
    const { t, call, undoLatest } = await fixture();
    await call('create_custom_exercise', { name: 'Landmine Press', primaryGroups: ['Shoulders'] });
    await undoLatest();
    const names = await t.run(async (ctx) => (await ctx.db.query('exercises').collect()).map((e) => e.name));
    expect(names).not.toContain('Landmine Press');
  });

  test('training: an older change can still be undone after a later delete of the same thing was undone', async () => {
    const { t, user, call, feed, pushA, pressSlot } = await fixture();
    const firstSlot = async () =>
      (
        await t.run((ctx) =>
          ctx.db
            .query('programExercises')
            .withIndex('by_programDayId_and_order', (q) => q.eq('programDayId', pushA))
            .collect(),
        )
      )[0];
    await call('update_program_exercise', { slotId: pressSlot, sets: 5 });
    await call('remove_program_exercise', { slotId: pressSlot });
    const [removed, updated] = await feed();
    await user.mutation(api.activity.undo, { id: removed._id });
    const back = await firstSlot();
    expect(back._id).not.toBe(pressSlot);
    expect(back.sets).toBe(5);
    await user.mutation(api.activity.undo, { id: updated._id });
    expect((await firstSlot()).sets).toBe(3);
    expect((await feed()).filter((i) => i.undo === 'done')).toHaveLength(2);
  });

  test('training: undo is refused, and not marked done, when what it changed is gone', async () => {
    const { t, user, call, latest, pressSlot } = await fixture();
    await call('update_program_exercise', { slotId: pressSlot, sets: 5 });
    const updated = await latest();
    await t.run((ctx) => ctx.db.delete(pressSlot));
    await expect(user.mutation(api.activity.undo, { id: updated._id })).rejects.toThrow(
      'What this changed is no longer there, so there is nothing to put back.',
    );
    expect((await latest()).undo).toBe('ready');
  });

  test('plan: a block an agent added to a day nobody had opened goes away, and what the person added since stays', async () => {
    const { t, user, call, latest, userId } = await fixture();
    await user.mutation(api.planner.setup, {});
    const [area] = await t.run((ctx) =>
      ctx.db
        .query('areas')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    );
    const usual = (await user.query(api.planner.day, { date: THU })).blocks.map((b) => b.key);
    expect(usual.length).toBeGreaterThan(0);
    const key: string = await call('add_block', {
      date: THU,
      areaId: area._id,
      title: 'Deep work',
      start: 21 * 60,
      end: 22 * 60,
    });
    const added = await latest();
    const mine = await user.mutation(api.planner.addBlock, {
      date: THU,
      areaId: area._id,
      title: 'Reading',
      start: 22 * 60,
      end: 23 * 60,
    });
    await user.mutation(api.activity.undo, { id: added._id });
    const keys = (await user.query(api.planner.day, { date: THU })).blocks.map((b) => b.key);
    expect(keys).not.toContain(key);
    expect([...keys].sort()).toEqual([...usual, mine].sort());
  });

  test('plan: undo of an agent’s block on a day its call opened is refused once the person changed that block', async () => {
    const { t, user, call, latest, userId } = await fixture();
    await user.mutation(api.planner.setup, {});
    const [area] = await t.run((ctx) =>
      ctx.db
        .query('areas')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .collect(),
    );
    const key: string = await call('add_block', {
      date: THU,
      areaId: area._id,
      title: 'Deep work',
      start: 21 * 60,
      end: 22 * 60,
    });
    const added = await latest();
    await user.mutation(api.planner.updateBlock, { date: THU, key, title: 'Deep work on the post' });
    await expect(user.mutation(api.activity.undo, { id: added._id })).rejects.toThrow(/changed again since/);
  });

  test('account: profile settings go back', async () => {
    const { user, call, latest, undoLatest } = await fixture();
    await call('update_profile', { unit: 'lb', defaultRestSec: 90 });
    expect((await latest()).sentence).toBe('Claude changed your unit, default rest');
    await undoLatest();
    expect((await user.query(api.profile.me, {})).profile).toMatchObject({ unit: 'kg', defaultRestSec: 120 });
  });

  test('screen: a note an agent put up comes down', async () => {
    const { t, call, latest, undoLatest, userId } = await fixture();
    const link = await t.run((ctx) =>
      ctx.db.insert('screenLinks', { userId, token: 'screen-secret', createdAt: 1, mode: 'clock' }),
    );
    await call('control_screen', { note: 'Deep work till 10' });
    expect((await latest()).sentence).toBe('Claude put “Deep work till 10” up on the wall screen');
    await undoLatest();
    expect(await t.run((ctx) => ctx.db.get(link))).toMatchObject({ token: 'screen-secret', mode: 'clock' });
    expect((await t.run((ctx) => ctx.db.get(link)))?.note).toBeUndefined();
    const stored = await t.run((ctx) => ctx.db.query('activityChanges').collect());
    expect(JSON.stringify(stored)).not.toContain('screen-secret');
  });

  test('health, calendar, music and tokens: what cannot be taken back says so and how to fix it', async () => {
    const { t, user, call, latest, userId } = await fixture();
    await t.run((ctx) =>
      ctx.db.insert('whoopConnections', {
        userId,
        whoopUserId: 1,
        accessToken: 'a',
        refreshToken: 'r',
        expiresAt: 9e15,
        scope: 'offline',
        status: 'connected',
        connectedAt: 1,
      }),
    );
    await call('disconnect_whoop');
    const row = await latest();
    expect(row).toMatchObject({
      sentence: 'Claude disconnected WHOOP',
      undo: 'never',
      reason: 'Connect WHOOP again from Settings.',
    });
    await expect(user.mutation(api.activity.undo, { id: row._id })).rejects.toThrow(/Connect WHOOP again/);
    expect(await t.run((ctx) => ctx.db.query('activityChanges').collect())).toEqual([]);
  });

  test('after 24 hours a change can no longer be undone', async () => {
    const { t, user, call, latest, pushA } = await fixture();
    await call('update_program_day', { dayId: pushA, title: 'Push' });
    const { _id } = await latest();
    await t.run((ctx) => ctx.db.patch(_id, { at: Date.now() - 25 * 3600_000 }));
    const row = await latest();
    expect(row).toMatchObject({ undo: 'expired', reason: 'Changes can be undone for 24 hours.' });
    await expect(user.mutation(api.activity.undo, { id: row._id })).rejects.toThrow(/24 hours/);
  });

  test('an undo happens once, and only for the person whose change it was', async () => {
    const { t, user, call, latest, pushA, other } = await fixture();
    await call('update_program_day', { dayId: pushA, title: 'Push' });
    const row = await latest();
    const stranger = t.withIdentity({ subject: `${other}|session` });
    await expect(stranger.mutation(api.activity.undo, { id: row._id })).rejects.toThrow(/not found/);
    await user.mutation(api.activity.undo, { id: row._id });
    await expect(user.mutation(api.activity.undo, { id: row._id })).rejects.toThrow(/already undone/);
  });

  test('the reverse changes are forgotten after two days', async () => {
    const { t, call, pushA, legs } = await fixture();
    await call('update_program_day', { dayId: pushA, title: 'Push' });
    await call('update_program_day', { dayId: legs, title: 'Lower' });
    const [first] = await t.run((ctx) => ctx.db.query('activityChanges').collect());
    await t.run((ctx) => ctx.db.patch(first._id, { at: Date.now() - 49 * 3600_000 }));
    await t.mutation(internal.activity.prune, {});
    const kept = await t.run((ctx) => ctx.db.query('activityChanges').collect());
    expect(kept.map((c) => c.docId)).toEqual([legs]);
  });
});

describe('agent reads of sensitive data are logged', () => {
  const statements = defineQuery(access('money', 'read'), {
    name: 'list_statements',
    description: 'test',
    args: {},
    returns: v.array(v.string()),
    run: async () => ['nov'],
    summarize: () => 'looked at your November statements',
  });

  test('a money read goes through the logged path and lands in the feed', async () => {
    expect(logsReads(statements)).toBe(true);
    expect(COMMANDS.filter((c) => logsReads(c)).every((c) => c.kind === 'query')).toBe(true);
    const { t, user, userId } = await fixture();
    await t.run((ctx) => runLoggedQuery(ctx, statements, { userId, actor: 'agent', actorName: 'ChatGPT' }, {}));
    expect(await user.query(api.activity.feed, {})).toMatchObject({
      items: [{ sentence: 'ChatGPT looked at your November statements', kind: 'read', undo: null }],
    });
  });
});

describe('the by-Claude chips', () => {
  const chips = async (user: Awaited<ReturnType<typeof fixture>>['user']) =>
    (await user.query(api.activity.marks, {})).map((m) => m.id).sort();

  test('a chip names what an agent changed, not what the person did or an agent only read', async () => {
    const { user, call, pushA, legs, other, t } = await fixture();
    await user.mutation(api.programs.rename, { name: 'Mine' });
    await call('get_program');
    expect(await chips(user)).toEqual([]);
    await call('update_program_day', { dayId: pushA, title: 'Push' });
    await call('update_program_day', { dayId: legs, title: 'Lower' });
    expect(await chips(user)).toEqual([pushA, legs].sort());
    expect(await chips(t.withIdentity({ subject: `${other}|session` }))).toEqual([]);
  });

  test('undoing the latest change leaves the chip of the one before it', async () => {
    const { user, call, pushA, undoLatest } = await fixture();
    await call('update_program_day', { dayId: pushA, title: 'Push' });
    const [before] = await user.query(api.activity.marks, {});
    await call('update_program_day', { dayId: pushA, title: 'Chest' });
    await undoLatest();
    expect(await user.query(api.activity.marks, {})).toEqual([before]);
    const first = (await user.query(api.activity.feed, {})).items.find((i) => i.undo === 'ready')!;
    await user.mutation(api.activity.undo, { id: first._id });
    expect(await chips(user)).toEqual([]);
  });

  test('the backfill gives the chips the log already implies, once however often it runs', async () => {
    const { t, user, call, pushA, legs, undoLatest } = await fixture();
    await call('update_program_day', { dayId: pushA, title: 'Push' });
    await call('update_program_day', { dayId: legs, title: 'Lower' });
    await undoLatest();
    const live = await user.query(api.activity.marks, {});
    const wipe = () =>
      t.run(async (ctx) => {
        for (const m of await ctx.db.query('agentMarks').collect()) await ctx.db.delete(m._id);
      });
    await wipe();
    expect(await chips(user)).toEqual([]);
    await t.mutation(internal.activity.backfillMarks, {});
    await t.mutation(internal.activity.backfillMarks, {});
    expect(await user.query(api.activity.marks, {})).toEqual(live);
    expect((await t.run((ctx) => ctx.db.query('agentMarks').collect()))[0].entries).toHaveLength(1);
  });

  test('on a day with more changes than a row keeps, undo still falls back to the change before', async () => {
    const { t, user, userId, call, pushA, legs, undoLatest } = await fixture();
    await call('update_program_day', { dayId: pushA, title: 'Push' });
    const before = (await user.query(api.activity.marks, {})).find((m) => m.id === pushA)!;
    await t.run(async (ctx) => {
      const day = (await ctx.db.query('agentMarks').collect())[0];
      const filler = { activityId: day.entries[0].activityId, by: 'Claude' };
      const later = Array.from({ length: 100 }, (_, i) => ({ ...filler, at: before.at - 1, ids: [`${legs}-${i}`] }));
      await ctx.db.patch(day._id, { entries: later });
      expect(day.userId).toBe(userId);
    });
    const day = async () => (await t.run((ctx) => ctx.db.query('agentMarks').collect()))[0];
    await call('update_program_day', { dayId: pushA, title: 'Chest' });
    expect(await day()).toMatchObject({ trimmed: true });
    expect((await day()).entries).toHaveLength(100);
    await undoLatest();
    expect(await user.query(api.activity.marks, {})).toEqual([before]);
  });

  test('a crowded day keeps the same chips in whatever order its changes are read', async () => {
    const { t, userId } = await fixture();
    const sizes = [1, ...Array.from({ length: 10 }, () => 60), 30];
    const rows = await t.run((ctx) =>
      Promise.all(
        sizes.map(async (_, i) => {
          const at = Date.UTC(2026, 11, 3) + Math.floor(i / 2);
          const row = { userId, actor: 'agent' as const, command: 'x', summary: 'x', at };
          return { _id: await ctx.db.insert('activity', row), userId, at, actorName: 'Claude' };
        }),
      ),
    );
    const kept = async (order: (rows: number[]) => number[]) =>
      await t.run(async (ctx) => {
        for (const m of await ctx.db.query('agentMarks').collect()) await ctx.db.delete(m._id);
        for (const i of order(sizes.map((_, n) => n))) {
          const ids = Array.from({ length: sizes[i] }, (_, n) => `${i}-${n}`);
          await addMark(ctx, rows[i], ids);
        }
        const [day] = await ctx.db.query('agentMarks').collect();
        expect(day.trimmed).toBe(true);
        return day.entries.flatMap((e) => e.ids);
      });
    const live = await kept((rows) => rows);
    expect(live).toHaveLength(600);
    expect(await kept((rows) => rows.reverse())).toEqual(live);
  });

  test('a chip is gone after 30 days', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-03T06:00:00Z') });
    const { t, user, call, pushA } = await fixture();
    await call('update_program_day', { dayId: pushA, title: 'Push' });
    const [row] = await t.run((ctx) => ctx.db.query('agentMarks').collect());
    await t.run((ctx) => ctx.db.patch(row._id, { day: row.day - 30 }));
    await t.mutation(internal.activity.prune, {});
    expect(await chips(user)).toEqual([pushA]);
    await t.run((ctx) => ctx.db.patch(row._id, { day: row.day - 31 }));
    await t.mutation(internal.activity.prune, {});
    expect(await chips(user)).toEqual([]);
  });
});
