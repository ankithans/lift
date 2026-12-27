import { convexTest } from 'convex-test';
import { makeFunctionReference, type FunctionReference } from 'convex/server';
import rateLimiter from '@convex-dev/rate-limiter/test';
import { vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import type { MutationCtx } from '../../convex/_generated/server';
import crons from '../../convex/crons';
import { cardOf } from '../../convex/lib/util';
import schema from '../../convex/schema';
import { marksArgs } from '../../src/components/activity/marks';
import { weekArgs } from '../../src/components/plan/weekAt';
import { Meter } from './meter';

const MIN = 60_000;
const DAY = 86_400_000;
const TZ = 'Asia/Kolkata';
const DATE = '2026-12-02';
const MIDNIGHT = Date.parse(`${DATE}T00:00:00+05:30`);
const TOKEN = 'screenTokenForUsage_0123456789';
const at = (h: number, m = 0) => h * 60 + m;
const words = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `word${(from + i) * 7919}`).join(' ');
const iso = (ms: number) => new Date(ms).toISOString();

export type Clients = {
  beatMinutes: number;
  hostMinutes: number;
  screen: { query: string; args: (nowMin: number, at: number) => Record<string, unknown> };
  forgottenTab: boolean;
};

export async function exercise(ctx: MutationCtx, i: number) {
  const id = await ctx.db.insert('exercises', {
    slug: `lift-${i}`,
    name: `Exercise number ${i}`,
    aliases: ['another name', 'a third name'],
    muscles: [],
    primaryGroups: ['chest'],
    secondaryGroups: ['shoulders'],
    categories: ['push'],
    equipment: ['barbell'],
    kind: 'compound',
    tracking: 'weight_reps',
    unilateral: false,
    steps: [words(35), words(35)],
    cues: [words(15)],
    defaults: { sets: 3, repLow: 8, repHigh: 12, restSec: 90 },
    listed: true,
    searchText: words(20),
    source: 'bws',
  });
  const exercise = await ctx.db.get(id);
  if (exercise) await ctx.db.insert('exerciseCards', cardOf(exercise));
  return id;
}

export async function person(ctx: MutationCtx, email: string, whoopUserId: number, exercises: Id<'exercises'>[]) {
  const userId = await ctx.db.insert('users', { name: 'Ann Lee', email });
  await ctx.db.insert('profiles', {
    userId,
    unit: 'kg',
    weekStartsOn: 1,
    defaultRestSec: 120,
    onboardedAt: 1,
    timezone: TZ,
  });
  const areas = [];
  for (let i = 0; i < 6; i++)
    areas.push(await ctx.db.insert('areas', { userId, name: `Area ${i}`, colorId: String(i + 1), order: i }));
  for (let i = 0; i < 40; i++)
    await ctx.db.insert('rhythmBlocks', {
      userId,
      variant: i < 34 ? 'standard' : 'minimum',
      weekdays: i % 6 === 0 ? [0, 1, 2, 3, 4, 5, 6] : i === 5 ? [1, 2, 3, 4, 5] : [i % 7, (i + 3) % 7],
      start: 360 + (i % 16) * 60,
      end: 410 + (i % 16) * 60,
      areaId: areas[i % 6],
      title: `A usual block, number ${i}`,
      kind: i === 5 ? 'workout' : 'block',
      fixed: false,
      intent: words(5),
    });
  const programId = await ctx.db.insert('programs', { userId, name: 'Push pull legs' });
  await ctx.db.patch(
    (await ctx.db
      .query('profiles')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .unique())!._id,
    {
      activeProgramId: programId,
    },
  );
  const dayIds = [];
  for (let d = 0; d < 5; d++) {
    const dayId = await ctx.db.insert('programDays', {
      userId,
      programId,
      order: d,
      weekday: d + 1,
      title: `Session ${d}`,
      kind: 'workout',
    });
    dayIds.push(dayId);
    for (let e = 0; e < 6; e++)
      await ctx.db.insert('programExercises', {
        userId,
        programDayId: dayId,
        exerciseId: exercises[d * 6 + e],
        order: e,
        sets: 3,
        repLow: 8,
        repHigh: 12,
        restSec: 120,
      });
  }
  const lastSets = Array.from({ length: 4 }, () => ({ weightKg: 60, reps: 10 }));
  for (const exerciseId of exercises)
    await ctx.db.insert('exerciseStats', { userId, exerciseId, lastSets, totalSets: 40 });
  for (let i = 1; i <= 35; i++)
    await ctx.db.insert('workouts', {
      userId,
      title: `Session ${i % 5}`,
      status: 'completed',
      startedAt: MIDNIGHT - i * 2 * DAY,
      finishedAt: MIDNIGHT - i * 2 * DAY + 3600_000,
      programDayId: dayIds[i % 5],
      source: 'user',
      notes: words(20),
      stats: { durationSec: 3600, sets: 18, reps: 180, volumeKg: 9000, prs: 1 },
    });
  for (let i = 0; i < 300; i++)
    await ctx.db.insert('activity', {
      userId,
      actor: 'agent',
      actorName: 'Claude',
      command: 'update_block',
      summary: words(6),
      at: MIDNIGHT - i * 140 * MIN,
      kind: 'write',
      module: 'plan',
      touched: [`k${i}abcdefghijk`, areas[i % 6], dayIds[i % 5]],
      undoable: true,
    });
  await ctx.db.insert('whoopConnections', {
    userId,
    whoopUserId,
    accessToken: 'a'.repeat(120),
    refreshToken: 'r'.repeat(120),
    expiresAt: MIDNIGHT + 30 * MIN,
    scope: 'offline',
    status: 'connected',
    connectedAt: 1,
    backfilledAt: 1,
    lastSyncedAt: MIDNIGHT - 30 * MIN,
  });
  await ctx.db.insert('calendarConnections', {
    userId,
    accessToken: 'a'.repeat(200),
    refreshToken: 'r'.repeat(100),
    expiresAt: MIDNIGHT + 30 * MIN,
    scope: 's',
    status: 'connected',
    connectedAt: 1,
  });
  return { userId, areas, dayIds };
}

function outside(url: string, init?: RequestInit) {
  const now = Date.now();
  const u = new URL(url);
  if (u.pathname.endsWith('/token'))
    return { access_token: 'n'.repeat(120), refresh_token: 'm'.repeat(120), expires_in: 3600, scope: 'offline' };
  if (u.hostname.includes('whoop')) {
    const today = Math.floor((now - MIDNIGHT) / DAY + 1);
    const minute = Math.floor((now - MIDNIGHT) / MIN);
    const records = [];
    for (let d = today; d > today - 4; d--) {
      const start = MIDNIGHT + (d - 1) * DAY - 60 * MIN;
      const last = d === today;
      const base = {
        id: `id-${d}`,
        cycle_id: `c${d}`,
        start: iso(start),
        created_at: iso(start),
        score_state: 'SCORED',
      };
      const woke = !last || minute > at(7);
      const updated = iso(last ? start + 2 * MIN : start + DAY);
      if (u.pathname.endsWith('/cycle'))
        records.push({
          ...base,
          id: `c${d}`,
          updated_at: last && woke ? iso(now) : updated,
          score: {
            strain: last && woke ? minute / 100 : 12,
            kilojoule: 9000,
            average_heart_rate: 70,
            max_heart_rate: 160,
          },
        });
      else if (u.pathname.endsWith('/recovery') && woke)
        records.push({
          ...base,
          sleep_id: `s${d}`,
          updated_at: updated,
          score: { recovery_score: 60 + d, hrv_rmssd_milli: 55, resting_heart_rate: 52 },
        });
      else if (u.pathname.endsWith('/sleep') && woke)
        records.push({ ...base, id: `s${d}`, end: iso(start + 8 * 60 * MIN), updated_at: updated, score: {} });
    }
    return { records };
  }
  if (!init?.method || init.method === 'GET') {
    const moved = [at(9), at(12), at(16)].filter((m) => now > MIDNIGHT + m * MIN).length;
    return {
      items: [10, 14, 17].map((h, i) => ({
        id: `meeting${i}`,
        summary: `Meeting ${i}`,
        start: { dateTime: iso(MIDNIGHT + at(h, i === 0 ? moved * 15 : 0) * MIN) },
        end: { dateTime: iso(MIDNIGHT + at(h + 1) * MIN) },
      })),
    };
  }
  return { htmlLink: 'https://www.google.com/calendar/event?eid=' + 'e'.repeat(60) };
}

export async function runDay(glob: Record<string, unknown>, clients: Clients) {
  vi.useFakeTimers({ now: MIDNIGHT - DAY / 2 });
  vi.stubGlobal('fetch', (url: string | URL, init?: RequestInit) =>
    Promise.resolve(new Response(JSON.stringify(outside(String(url), init)), { status: 200 })),
  );
  for (const [k, v] of Object.entries({
    WHOOP_CLIENT_ID: 'id',
    WHOOP_CLIENT_SECRET: 's',
    GCAL_CLIENT_ID: 'id',
    GCAL_CLIENT_SECRET: 's',
    GCAL_APP_URL: 'https://lift.test',
    GCAL_REDIRECT_URI: 'https://lift.test/cb',
  }))
    vi.stubEnv(k, v);
  const meter = new Meter();
  const t = convexTest(schema, meter.modules(glob));
  rateLimiter.register(t);
  const { ann, tokenId } = await t.run(async (ctx) => {
    const exercises = [];
    for (let i = 0; i < 30; i++) exercises.push(await exercise(ctx, i));
    const ann = await person(ctx, 'ann@example.com', 1, exercises);
    await person(ctx, 'bob@example.com', 2, exercises);
    await ctx.db.insert('screenLinks', { userId: ann.userId, token: TOKEN, createdAt: 1 });
    const tokenId = await ctx.db.insert('apiTokens', {
      userId: ann.userId,
      name: 'Claude',
      tokenHash: 'h',
      prefix: 'lift_',
      scopes: ['plan:read', 'plan:write'],
      lastUsedAt: 1,
    });
    return { ann, tokenId };
  });
  const me = t.withIdentity({ subject: `${ann.userId}|session` });
  type Q = FunctionReference<'query'>;
  type M = FunctionReference<'mutation'>;
  const live = (who: 'screen' | 'me' | 'phone', name: string, args: Record<string, unknown>) =>
    meter.subscribe(name, args, who, () =>
      (who === 'screen' ? t : me).query(makeFunctionReference<'query'>(name) as Q, args),
    );
  const system = (name: string, args: Record<string, unknown>) =>
    t.mutation(makeFunctionReference<'mutation'>(name) as unknown as M, args);

  const jobs = Object.values(
    crons.crons as Record<string, { name: string; schedule: { minutes?: number; hours?: number } }>,
  );
  if (Reflect.has(await import('../../convex/activity'), 'backfillMarks')) await system('activity:backfillMarks', {});
  const pass = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
    await meter.settle();
  };
  for (let i = 0; i < 12; i++) {
    for (const j of jobs) await system(j.name, {});
    for (let k = 0; k < 6; k++) await pass(10_000);
    await pass(59 * MIN);
  }
  vi.setSystemTime(MIDNIGHT);
  const noteText = words(330);
  const { id: noteId } = await me.mutation(api.notes.create, { title: 'A long note', body: noteText });
  await meter.settle();
  meter.tally.clear();

  const weekFrom = MIDNIGHT - 2 * DAY;
  const bounds = (from: number) => Array.from({ length: 8 }, (_, i) => from + i * DAY);
  const phone = async (m: number) => {
    const stops: (() => void)[] = [];
    for (const [name, args] of [
      ['profile:me', {}],
      ['workouts:active', {}],
      ['planner:day', { date: DATE }],
      ['planner:day', { date: '2026-12-03' }],
      ['programs:week', { boundaries: bounds(weekFrom), now: MIDNIGHT }],
      ['programs:week', { boundaries: bounds(weekFrom + 7 * DAY), now: MIDNIGHT }],
      ['programs:active', {}],
      ['whoop:summary', { from: '2026-11-03', to: '2026-12-03' }],
      ['progress:muscles', { from: weekFrom, to: weekFrom + 7 * DAY }],
      ['progress:prs', { limit: 12 }],
      ['progress:summary', { weekEnd: weekFrom, weeks: 1 }],
      ['progress:bodyMetrics', { kind: 'weight', limit: 60 }],
      ['planner:rhythm', {}],
      ['activity:marks', {}],
      ['planner:week', { start: '2026-11-30', today: DATE, nowMin: Math.floor(m / 30) * 30 }],
      ['whoop:summary', { from: '2026-12-01', to: DATE }],
      ['calendar:status', {}],
      ['screen:myLink', {}],
      ['habits:week', { today: DATE }],
      ['inbox:summary', {}],
      ['notes:forDay', { date: DATE }],
      ['planner:week', { start: DATE }],
    ] as const)
      stops.push(await live('phone', name, args));
    return () => stops.forEach((stop) => stop());
  };

  const page = async (m: number) => {
    const marks = marksArgs(Math.floor((MIDNIGHT + m * MIN) / DAY));
    const stops: (() => void)[] = [];
    for (const [name, args] of [
      ['profile:me', {}],
      ['planner:rhythm', {}],
      ['planner:day', { date: DATE }],
      ['planner:day', { date: '2026-12-03' }],
      ['planner:week', weekArgs('2026-11-30', DATE)],
      ['habits:week', { today: DATE }],
      ['inbox:summary', {}],
      ['notes:forDay', { date: DATE }],
      ['activity:marks', marks.earlier],
      ['activity:marks', marks.today],
      ['whoop:week', { start: MIDNIGHT - 2 * DAY, end: MIDNIGHT + 5 * DAY, timezone: TZ, todayAt: MIDNIGHT }],
    ] as const)
      stops.push(await live('me', name, args));
    return () => stops.forEach((stop) => stop());
  };

  const meta = [
    await live('screen', 'screenView:meta', { token: TOKEN }),
    await live('screen', 'screenView:meta', { token: TOKEN }),
  ];
  let view: (() => void) | undefined;
  let viewKey = '';
  let tab: (() => void) | undefined;
  let pocket: (() => void) | undefined;
  let visit: (() => void) | undefined;
  let workoutId: Id<'workouts'> | undefined;
  let gym: (() => void) | undefined;
  let writing: (() => void) | undefined;
  let blocks = 0;
  const agent = { tokenId, userId: ann.userId };

  for (let m = 0; m < 1440; m++) {
    vi.setSystemTime(MIDNIGHT + m * MIN);
    const quarter = Math.floor(m / 15) * 15;
    const args = clients.screen.args(quarter, MIDNIGHT + quarter * MIN);
    if (JSON.stringify(args) !== viewKey) {
      viewKey = JSON.stringify(args);
      const old = view;
      view = await live('screen', clients.screen.query, { token: TOKEN, date: DATE, ...args });
      old?.();
    }
    if (Math.ceil(m / clients.beatMinutes) * clients.beatMinutes < m + 1)
      await system('screenView:heartbeat', { token: TOKEN, mode: 'clock' });
    if (m % clients.hostMinutes === 0) await system('screenView:hostReport', { token: TOKEN, brightness: 40 });
    if (clients.forgottenTab && m % 2 === 0) {
      tab?.();
      tab = await page(m);
    }
    for (const j of jobs) {
      const every = (j.schedule.minutes ?? 0) + (j.schedule.hours ?? 0) * 60;
      if (m % every === 7 % every) await system(j.name, {});
    }
    if (m % 24 === 5)
      await t.query(makeFunctionReference<'query'>('agent:runQueryTool') as Q, {
        ...agent,
        tool: 'get_day_plan',
        args: { date: DATE },
      });
    if (m >= at(9) && m < at(21) && m % 180 === 11)
      await system('agent:runMutationTool', {
        ...agent,
        actorName: 'Claude',
        tool: 'add_block',
        args: {
          date: DATE,
          areaId: ann.areas[1],
          title: `From an agent ${m}`,
          start: 1200 + ++blocks * 10,
          end: 1210 + blocks * 10,
        },
      });
    const visiting = m >= at(7) && m < at(22) && m % 90 < 8;
    const onPhone = (m >= at(7) && m < at(23) && m % 120 < 6) || (m >= at(18) && m <= at(19));
    if (onPhone && !pocket) pocket = await phone(m);
    if (!onPhone && pocket) {
      pocket();
      pocket = undefined;
    }
    if (visiting && !visit) visit = await page(m);
    if (!visiting && visit) {
      visit();
      visit = undefined;
    }
    if (visiting && m % 180 === 93)
      await me.mutation(api.planner.addBlock, {
        date: DATE,
        areaId: ann.areas[0],
        title: `Mine ${m}`,
        start: 1200 + (m % 100),
        end: 1230 + (m % 100),
      });
    if (m === at(13)) writing = await live('me', 'notes:get', { id: noteId });
    if (m === at(13, 10)) writing?.();
    if (m >= at(13) && m < at(13, 10))
      await me.mutation(api.notes.update, { id: noteId, body: `${noteText} ${words(1 + m - at(13), 5000)}` });
    if (m === at(18)) workoutId = await me.mutation(api.workouts.start, { programDayId: ann.dayIds[2] });
    if (m === at(18)) gym = await live('me', 'workouts:active', {});
    if (workoutId && m > at(18) && m < at(19) && m % 3 === 0) {
      const set = await t.run(async (ctx) =>
        (await ctx.db.query('sets').collect()).find((s) => s.workoutId === workoutId && !s.done),
      );
      if (set) await me.mutation(api.workouts.completeSet, { setId: set._id, weightKg: 60, reps: 10 });
    }
    if (m === at(19) && workoutId) {
      await me.mutation(api.workouts.finish, { workoutId });
      gym?.();
    }
    await meter.settle();
    for (let s = 0; s < 6; s++) await pass(10_000);
  }
  [...meta, view, tab, visit, pocket].forEach((stop) => stop?.());
  const limits = meter.tally.get('whoopStore:budget')?.calls ?? 0;
  meter.add('rate limiter', { read: limits * 350, written: limits * 350 });
  const MCP_REQUESTS = 1600;
  meter.add('http:mcp and token checks', { calls: MCP_REQUESTS * 2, read: MCP_REQUESTS * 40 });
  return meter.tally;
}

export function total(tally: Awaited<ReturnType<typeof runDay>>) {
  const rows = [...tally].map(([name, x]) => ({ name, calls: x.calls, kb: (x.read + x.written) / 1000 }));
  rows.sort((a, b) => b.kb - a.kb);
  return {
    calls: rows.reduce((n, r) => n + r.calls, 0),
    mb: rows.reduce((n, r) => n + r.kb, 0) / 1000,
    table: rows.map((r) => `${r.kb.toFixed(0).padStart(8)} KB ${String(r.calls).padStart(6)}  ${r.name}`).join('\n'),
  };
}
