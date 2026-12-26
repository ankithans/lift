/**
 * The day planner (app + MCP). A Rhythm of coloured blocks per weekday; each
 * date is the Rhythm until you bend it, then it is its own copy.
 */
import { v } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { access } from '../lib/access';
import { blockTitle, dayLabel, quoted, timeLabel } from '../lib/sentence';
import { defineMutation, defineQuery } from '../lib/commands';
import { isDate, localDate, tzOffsetMs } from '../lib/time';
import { fail, own, type Ctx } from '../lib/util';
import { addDays, epochToLocal, localToEpoch } from '../calendar/render';
import { COLOR_IDS } from '../planner/colors';
import {
  DAY_END,
  SNAP,
  areaMinutes,
  byStart,
  clampMin,
  fromRhythm,
  newKey,
  nowAndNext,
  pushRest,
  resolveDay,
  snap,
  switchRest,
  validRange,
  weekdayOf,
  type ResolvedDay,
} from '../planner/engine';
import { block as blockValidator, blockKind, dayMode, todo, type Block, block } from '../planner/model';
import { activeProgram, oneOffDays, programDays } from './programs';
import { getProfile } from './profile';
import schema from '../schema';

const TITLE_MAX = 80;
const INTENT_MAX = 280;

// ---------------------------------------------------------------------------
// Loading

export async function loadAreas(ctx: Ctx, userId: Id<'users'>) {
  const rows = await ctx.db
    .query('areas')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .take(40);
  return rows.sort((a, b) => a.order - b.order);
}

const blocksOf = (ctx: Ctx, userId: Id<'users'>, variant: Doc<'rhythmBlocks'>['variant']) =>
  ctx.db
    .query('rhythmBlocks')
    .withIndex('by_userId_and_variant', (q) => q.eq('userId', userId).eq('variant', variant))
    .take(300);

const loadUsualWeek = (ctx: Ctx, userId: Id<'users'>) => blocksOf(ctx, userId, 'standard');

export async function loadRhythm(ctx: Ctx, userId: Id<'users'>) {
  const [usual, minimum] = [await loadUsualWeek(ctx, userId), await blocksOf(ctx, userId, 'minimum')];
  return [...usual, ...minimum].sort((a, b) => a._creationTime - b._creationTime);
}

async function dayRow(ctx: Ctx, userId: Id<'users'>, date: string) {
  return await ctx.db
    .query('planDays')
    .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).eq('date', date))
    .unique();
}

async function dayRows(ctx: Ctx, userId: Id<'users'>, from: string, to: string) {
  const rows = await ctx.db
    .query('planDays')
    .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).gte('date', from).lte('date', to))
    .take(60);
  return new Map(rows.map((r) => [r.date, r]));
}

export async function timezoneOf(ctx: Ctx, userId: Id<'users'>) {
  return (await getProfile(ctx, userId))?.timezone ?? 'UTC';
}

export function minuteOfDay(at: number, date: string, tz: string) {
  const local = epochToLocal(Math.round(at / 60_000) * 60_000, tz);
  if (local.date < date) return 0;
  if (local.date > date) return DAY_END;
  return Number(local.time.slice(0, 2)) * 60 + Number(local.time.slice(3, 5));
}

/** Minutes since local midnight now. */
function minutesNow(tz: string) {
  const now = Date.now();
  const local = new Date(now + tzOffsetMs(now, tz));
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}

/** Resolved days for a range (inclusive). */
export async function resolveRange(ctx: Ctx, userId: Id<'users'>, from: string, to: string) {
  const rows = await dayRows(ctx, userId, from, to);
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  const rhythm = dates.every((d) => rows.has(d)) ? [] : await loadUsualWeek(ctx, userId);
  return dates.map((d) => resolveDay(d, rhythm, rows.get(d) ?? null));
}

/** What Lift's training plan says about each date, and any workout logged on it. */
export async function trainingByDate(ctx: Ctx, userId: Id<'users'>, from: string, to: string, tz: string) {
  const program = await activeProgram(ctx, userId);
  const weekly = program ? await programDays(ctx, program._id) : [];
  const oneOffs = program ? await oneOffDays(ctx, program._id, from, to) : [];
  const workouts = (
    await ctx.db
      .query('workouts')
      .withIndex('by_userId_and_startedAt', (q) =>
        q
          .eq('userId', userId)
          .gte('startedAt', localToEpoch(from, '00:00', tz))
          .lt('startedAt', localToEpoch(addDays(to, 1), '00:00', tz)),
      )
      .take(60)
  ).filter((w) => w.status !== 'discarded');
  const out = new Map<string, { day: Doc<'programDays'> | null; workouts: Doc<'workouts'>[] }>();
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const day = oneOffs.find((o) => o.date === d) ?? weekly.find((w) => w.weekday === weekdayOf(d)) ?? null;
    const start = localToEpoch(d, '00:00', tz);
    const end = localToEpoch(addDays(d, 1), '00:00', tz);
    out.set(d, { day, workouts: workouts.filter((w) => w.startedAt >= start && w.startedAt < end) });
  }
  return out;
}

/** A workout block reflects real training: actual times once started, done once finished. */
export function withTraining(
  b: Block,
  t: { day: Doc<'programDays'> | null; workouts: Doc<'workouts'>[] } | undefined,
  tz: string,
  date: string,
) {
  if (b.kind !== 'workout') return { block: b, workout: null };
  const w =
    t?.workouts.find((x) => x.status === 'active') ??
    t?.workouts.find((x) => t.day && x.programDayId === t.day._id) ??
    t?.workouts[0] ??
    null;
  const planned = t?.day?.kind === 'workout' ? t.day : null;
  // Rest only when the program says so for this date; with no program the slot is just "Gym".
  const rest = !w && t?.day?.kind === 'rest';
  const title = w ? w.title : planned ? planned.title : null;
  let out: Block = { ...b, title: title ? `${b.title.split(' · ')[0]} · ${title}` : b.title };
  if (w) {
    const start = minuteOfDay(w.startedAt, date, tz);
    const end = w.finishedAt ? minuteOfDay(w.finishedAt, date, tz) : Math.max(start + (b.end - b.start), start + 15);
    out = { ...out, start, end: Math.max(end, start + 10), status: w.status === 'completed' ? 'done' : out.status };
  }
  return {
    block: out,
    workout: { programDayId: planned?._id ?? null, rest, workoutId: w?._id ?? null, status: w?.status ?? null },
  };
}

// ---------------------------------------------------------------------------
// Writing a day (copy-on-write)

async function ensureDay(ctx: MutationCtx, userId: Id<'users'>, date: string) {
  if (!isDate(date)) fail('date must be YYYY-MM-DD');
  const row = await dayRow(ctx, userId, date);
  if (row) return row;
  const rhythm = await loadUsualWeek(ctx, userId);
  const id = await ctx.db.insert('planDays', {
    userId,
    date,
    mode: 'normal',
    blocks: fromRhythm(rhythm, weekdayOf(date), 'standard'),
  });
  return (await ctx.db.get(id))!;
}

async function writeBlocks(
  ctx: MutationCtx,
  row: Doc<'planDays'>,
  blocks: Block[],
  extra: Partial<Doc<'planDays'>> = {},
) {
  await ctx.db.patch(row._id, { blocks: [...blocks].sort(byStart), ...extra });
}

const linksToBlock = (item: Doc<'items'>, date: string, key: string) =>
  item.links.some((l) => l.kind === 'block' && l.date === date && l.key === key);

async function ownedItem(ctx: MutationCtx, userId: Id<'users'>, itemId: Id<'items'>) {
  const item = await ctx.db.get(itemId);
  return item && item.userId === userId ? item : null;
}

function withoutItem(b: Block): Block {
  const copy = { ...b };
  delete copy.itemId;
  return copy;
}

async function releaseOrFollowItem(
  ctx: MutationCtx,
  row: Doc<'planDays'>,
  was: Block,
  itemId: Id<'items'>,
  now: Block | undefined,
) {
  const item = await ownedItem(ctx, row.userId, itemId);
  if (!item) return;
  if (!now || now.itemId !== itemId) {
    if (item.status === 'scheduled')
      await ctx.db.patch(item._id, {
        status: 'inbox',
        links: item.links.filter((l) => !(l.kind === 'block' && l.date === row.date && l.key === was.key)),
      });
    return;
  }
  const becameDone = now.status === 'done' && was.status !== 'done';
  const becameUndone = was.status === 'done' && now.status !== 'done';
  if (becameDone && item.status === 'scheduled')
    await ctx.db.patch(item._id, { status: 'done', triagedAt: Date.now() });
  if (becameUndone && item.status === 'done' && linksToBlock(item, row.date, was.key))
    await ctx.db.patch(item._id, { status: 'scheduled', triagedAt: Date.now() });
}

async function relinkItem(ctx: MutationCtx, row: Doc<'planDays'>, b: Block, itemId: Id<'items'>) {
  const item = await ownedItem(ctx, row.userId, itemId);
  if (!item) return withoutItem(b);
  if (linksToBlock(item, row.date, b.key)) return b;
  const waiting = item.status === 'inbox' || item.status === 'kept';
  if (!waiting || item.links.some((l) => l.kind === 'block')) return withoutItem(b);
  await ctx.db.patch(item._id, {
    status: 'scheduled',
    triagedAt: Date.now(),
    links: [...item.links, { kind: 'block', date: row.date, key: b.key }],
  });
  return b;
}

async function reconcileLinkedItems(ctx: MutationCtx, row: Doc<'planDays'>, after: Block[]) {
  const afterByKey = new Map(after.map((b) => [b.key, b]));
  const itemBefore = new Map(row.blocks.map((b) => [b.key, b.itemId]));
  for (const was of row.blocks)
    if (was.itemId) await releaseOrFollowItem(ctx, row, was, was.itemId, afterByKey.get(was.key));
  const out: Block[] = [];
  for (const b of after)
    out.push(b.itemId && itemBefore.get(b.key) !== b.itemId ? await relinkItem(ctx, row, b, b.itemId) : b);
  return out;
}

async function saveBlocks(
  ctx: MutationCtx,
  row: Doc<'planDays'>,
  blocks: Block[],
  extra: Partial<Doc<'planDays'>> = {},
) {
  await writeBlocks(ctx, row, await reconcileLinkedItems(ctx, row, blocks), extra);
}

function findBlock(row: Doc<'planDays'>, key: string) {
  const b = row.blocks.find((x) => x.key === key);
  if (!b) fail('Block not found on that date');
  return b;
}

function cleanTitle(t: string) {
  const s = t.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
  if (!s) fail('Block needs a title');
  return s;
}
const cleanIntent = (t: string | null | undefined) =>
  t ? t.replace(/\s+/g, ' ').trim().slice(0, INTENT_MAX) || undefined : undefined;

function checkRange(start: number, end: number) {
  const s = snap(start),
    e = snap(end);
  if (!validRange(s, e))
    fail('Times must be minutes from midnight (0-1440), start before end, at least 5 minutes long');
  return { start: s, end: e };
}

async function checkArea(ctx: Ctx, userId: Id<'users'>, areaId: string) {
  return (await own(ctx, userId, 'areas', areaId))._id;
}

const dateArg = v.string();
const nowArg = v.optional(v.number());
const onItsDate = (a: { date: string }) => ({ date: a.date });
const DAY_SNAPSHOT = v.object({ mode: dayMode, blocks: v.array(blockValidator) });

// ---------------------------------------------------------------------------
// Reading

type BusyView = { title: string; start: number; end: number };
/** Other calendar events, minus exact copies of a Lift block (e.g. the routine you used to add by hand). */
function dedupeBusy(busy: BusyView[], blocks: { start: number; end: number; status: string }[]) {
  return busy.filter((x) => !blocks.some((b) => b.status !== 'skipped' && b.start === x.start && b.end === x.end));
}

function view(
  day: ResolvedDay,
  areas: Map<string, Doc<'areas'>>,
  training: Awaited<ReturnType<typeof trainingByDate>>,
  tz: string,
) {
  const blocks = day.blocks
    .map((b) => {
      const { block, workout } = withTraining(b, training.get(day.date), tz, day.date);
      const area = areas.get(b.areaId);
      return { ...block, area: area ? { _id: area._id, name: area.name, colorId: area.colorId } : null, workout };
    })
    // A gym slot on a rest day in the program is free time, not an empty block.
    .filter((b) => !(b.kind === 'workout' && b.workout?.rest));
  return {
    date: day.date,
    mode: day.mode,
    custom: day.custom,
    energy: day.energy ?? null,
    closedAt: day.closedAt ?? null,
    note: day.note ?? null,
    blocks,
  };
}

type LoadedPlan = {
  tz: string;
  areaList: Doc<'areas'>[];
  days: Map<string, ReturnType<typeof view>>;
  stored: Map<string, ResolvedDay>;
  busy: Doc<'calendarBusy'>[];
};

export async function loadPlan(ctx: Ctx, userId: Id<'users'>, from: string, to: string): Promise<LoadedPlan> {
  const tz = await timezoneOf(ctx, userId);
  const resolved = await resolveRange(ctx, userId, from, to);
  const areaList = await loadAreas(ctx, userId);
  const areas = new Map(areaList.map((a) => [a._id as string, a]));
  const training = await trainingByDate(ctx, userId, from, to, tz);
  const busy = await ctx.db
    .query('calendarBusy')
    .withIndex('by_userId_and_date', (q) => q.eq('userId', userId).gte('date', from).lte('date', to))
    .take(400);
  return {
    tz,
    areaList,
    days: new Map(resolved.map((d) => [d.date, view(d, areas, training, tz)])),
    stored: new Map(resolved.map((d) => [d.date, d])),
    busy,
  };
}

function plannedDay(plan: LoadedPlan, date: string) {
  const day = plan.days.get(date) ?? fail('That date was not loaded');
  const busy = plan.busy
    .filter((b) => b.date === date)
    .map((b) => ({
      title: b.title,
      start: minuteOfDay(b.startAt, date, plan.tz),
      end: minuteOfDay(b.endAt, date, plan.tz),
    }));
  return { ...day, busy: dedupeBusy(busy, day.blocks) };
}

export function dayPlan(plan: LoadedPlan, date: string, nowMin: number) {
  const day = plannedDay(plan, date);
  const { now, next } = nowAndNext(day.blocks as Block[], nowMin);
  return { ...day, nowKey: now?.key ?? null, nextKey: next?.key ?? null };
}

export function weekPlan(plan: LoadedPlan, start: string, today: string, nowMin: number) {
  const days = Array.from({ length: 7 }, (_, i) => plannedDay(plan, addDays(start, i)));
  const minutes = areaMinutes(
    days.map((d) => ({ date: d.date, blocks: d.blocks as Block[] })),
    today,
    nowMin,
  );
  return {
    start,
    days,
    scoreboard: plan.areaList
      .filter((a) => !a.archived)
      .map((a) => ({
        areaId: a._id,
        name: a.name,
        colorId: a.colorId,
        plannedMin: minutes.get(a._id)?.planned ?? 0,
        doneMin: minutes.get(a._id)?.done ?? 0,
      })),
  };
}

export const getDay = defineQuery(access('plan', 'read'), {
  name: 'get_day_plan',
  description:
    "The user's plan for one date: day mode (normal | minimum | off), every time block (key, title, area, start/end as minutes from local midnight, status planned|done|skipped, intent = what exactly to do, todos, fixed = not pushed when running late), what's on now and next, other Google Calendar events that day (busy), and the morning energy check-in. `date` YYYY-MM-DD (user's local date); `nowMin` minutes since local midnight (optional).",
  args: { date: dateArg, nowMin: nowArg },
  returns: v.object({
    busy: v.array(v.object({ title: v.string(), start: v.number(), end: v.number() })),
    nowKey: v.union(v.null(), v.string()),
    nextKey: v.union(v.null(), v.string()),
    snapshot: v.object({ mode: dayMode, blocks: v.array(block) }),
    date: v.string(),
    mode: dayMode,
    custom: v.boolean(),
    energy: v.union(v.null(), v.number()),
    closedAt: v.union(v.null(), v.number()),
    note: v.union(v.null(), v.string()),
    blocks: v.array(
      block.extend({
        area: v.union(v.null(), v.object({ _id: v.id('areas'), name: v.string(), colorId: v.string() })),
        workout: v.union(
          v.null(),
          v.object({
            programDayId: v.union(v.null(), v.id('programDays')),
            rest: v.boolean(),
            workoutId: v.union(v.null(), v.id('workouts')),
            status: v.union(v.null(), v.literal('active'), v.literal('completed'), v.literal('discarded')),
          }),
        ),
      }),
    ),
  }),
  run: async (ctx, { userId, actor }, { date, nowMin }) => {
    if (!isDate(date)) fail('date must be YYYY-MM-DD');
    const plan = await loadPlan(ctx, userId, date, date);
    // The app passes nowMin (and works out now/next itself); agents get it from the clock.
    const m = nowMin ?? (actor !== 'user' && date === localDate(Date.now(), plan.tz) ? minutesNow(plan.tz) : -1);
    const stored = plan.stored.get(date) ?? fail('That date was not loaded');
    return {
      ...dayPlan(plan, date, m),
      /** Exactly what is stored, for undo (restore_day). */
      snapshot: { mode: stored.mode, blocks: stored.blocks },
    };
  },
});

export const getWeek = defineQuery(access('plan', 'read'), {
  name: 'get_week_plan',
  description:
    'Seven days of the plan starting at `start` (YYYY-MM-DD), each with its blocks (as get_day_plan), other Google Calendar events, and a scoreboard of planned vs done hours per area for those days. Pass `today` (YYYY-MM-DD) and `nowMin` so past blocks count as done.',
  args: { start: dateArg, today: v.optional(v.string()), nowMin: nowArg },
  returns: v.object({
    start: v.string(),
    days: v.array(
      v.object({
        busy: v.array(v.object({ title: v.string(), start: v.number(), end: v.number() })),
        date: v.string(),
        mode: dayMode,
        custom: v.boolean(),
        energy: v.union(v.null(), v.number()),
        closedAt: v.union(v.null(), v.number()),
        note: v.union(v.null(), v.string()),
        blocks: v.array(
          block.extend({
            area: v.union(v.null(), v.object({ _id: v.id('areas'), name: v.string(), colorId: v.string() })),
            workout: v.union(
              v.null(),
              v.object({
                programDayId: v.union(v.null(), v.id('programDays')),
                rest: v.boolean(),
                workoutId: v.union(v.null(), v.id('workouts')),
                status: v.union(v.null(), v.literal('active'), v.literal('completed'), v.literal('discarded')),
              }),
            ),
          }),
        ),
      }),
    ),
    scoreboard: v.array(
      v.object({
        areaId: v.id('areas'),
        name: v.string(),
        colorId: v.string(),
        plannedMin: v.number(),
        doneMin: v.number(),
      }),
    ),
  }),
  run: async (ctx, { userId }, { start, today, nowMin }) => {
    if (!isDate(start)) fail('start must be YYYY-MM-DD');
    const plan = await loadPlan(ctx, userId, start, addDays(start, 6));
    const t = today && isDate(today) ? today : localDate(Date.now(), plan.tz);
    return weekPlan(plan, start, t, nowMin ?? minutesNow(plan.tz));
  },
});

export const getRhythm = defineQuery(access('plan', 'read'), {
  name: 'get_rhythm',
  description:
    "The user's areas (name, Google colour id) and Rhythm: their usual week as time blocks (variant 'standard') plus the 'minimum' day fallback. Each rhythm block has weekdays (0=Sun..6=Sat), start/end in minutes from midnight, area, title, kind (block | workout | ritual), fixed, default intent and reminder.",
  args: {},
  returns: v.object({ areas: v.array(schema.doc('areas')), blocks: v.array(schema.doc('rhythmBlocks')) }),
  run: async (ctx, { userId }) => {
    const areas = await loadAreas(ctx, userId);
    const rhythm = (await loadRhythm(ctx, userId)).sort(byStart);
    return { areas, blocks: rhythm };
  },
});

// ---------------------------------------------------------------------------
// Bending one day

const cleanTodos = (todos: { text: string; done: boolean }[]) =>
  todos
    .slice(0, 8)
    .map((t) => ({ text: t.text.trim().slice(0, 140), done: t.done }))
    .filter((t) => t.text);

export async function placeBlock(
  ctx: MutationCtx,
  userId: Id<'users'>,
  a: {
    date: string;
    areaId: string;
    title: string;
    start: number;
    end: number;
    intent?: string;
    fixed?: boolean;
    kind?: Block['kind'];
    remindMin?: number;
    todos?: { text: string; done: boolean }[];
    itemId?: Id<'items'>;
  },
) {
  const row = await ensureDay(ctx, userId, a.date);
  const key = newKey();
  const { start, end } = checkRange(a.start, a.end);
  const b: Block = {
    key,
    areaId: await checkArea(ctx, userId, a.areaId),
    title: cleanTitle(a.title),
    start,
    end,
    kind: a.kind ?? 'block',
    fixed: a.fixed ?? false,
    status: 'planned',
    ...(cleanIntent(a.intent) ? { intent: cleanIntent(a.intent) } : {}),
    ...(a.remindMin !== undefined ? { remindMin: a.remindMin } : {}),
    ...(a.itemId ? { itemId: a.itemId } : {}),
  };
  const todos = cleanTodos(a.todos ?? []);
  if (todos.length) b.todos = todos;
  await writeBlocks(ctx, row, [...row.blocks, b]);
  return key;
}

export const addBlock = defineMutation(access('plan', 'write'), {
  name: 'add_block',
  syncsCalendar: true,
  calendarScope: onItsDate,
  description:
    'Add a one-off block to one date (start/end in minutes from local midnight), with its steps (todos) if any. Does not change the Rhythm.',
  args: {
    date: dateArg,
    areaId: v.id('areas'),
    title: v.string(),
    start: v.number(),
    end: v.number(),
    intent: v.optional(v.string()),
    fixed: v.optional(v.boolean()),
    kind: v.optional(blockKind),
    remindMin: v.optional(v.number()),
    todos: v.optional(v.array(todo)),
  },
  audit: true,
  returns: v.string(),
  run: async (ctx, { userId }, a) => await placeBlock(ctx, userId, a),
  summarize: (a) => `added ${quoted(a.title)} to ${dayLabel(a.date)} at ${timeLabel(a.start)}`,
  touches: (_a, key) => [key],
});

export const updateBlock = defineMutation(access('plan', 'write'), {
  name: 'update_block',
  syncsCalendar: true,
  calendarScope: (a) => (a.alsoRhythm ? {} : { date: a.date }),
  description:
    "Change one block on one date: title, areaId, start/end (minutes), intent (what exactly; null clears), todos, fixed, status (planned | done | skipped), remindMin. `alsoRhythm: true` also applies title/area/times/intent/fixed to the Rhythm block it came from (every weekday it's on). Only today's copy changes otherwise.",
  args: {
    date: dateArg,
    key: v.string(),
    title: v.optional(v.string()),
    areaId: v.optional(v.id('areas')),
    start: v.optional(v.number()),
    end: v.optional(v.number()),
    intent: v.optional(v.union(v.string(), v.null())),
    todos: v.optional(v.array(todo)),
    fixed: v.optional(v.boolean()),
    status: v.optional(v.union(v.literal('planned'), v.literal('done'), v.literal('skipped'))),
    remindMin: v.optional(v.union(v.number(), v.null())),
    alsoRhythm: v.optional(v.boolean()),
  },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, a) => {
    const row = await ensureDay(ctx, userId, a.date);
    const b = findBlock(row, a.key);
    const next: Block = { ...b };
    if (a.title !== undefined) next.title = cleanTitle(a.title);
    if (a.areaId !== undefined) next.areaId = await checkArea(ctx, userId, a.areaId);
    if (a.start !== undefined || a.end !== undefined)
      Object.assign(next, checkRange(a.start ?? b.start, a.end ?? b.end));
    if (a.intent !== undefined) {
      const i = cleanIntent(a.intent);
      if (i) next.intent = i;
      else delete next.intent;
    }
    if (a.todos !== undefined) next.todos = cleanTodos(a.todos);
    if (a.fixed !== undefined) next.fixed = a.fixed;
    if (a.status !== undefined) next.status = a.status;
    if (a.remindMin !== undefined) {
      if (a.remindMin === null) delete next.remindMin;
      else next.remindMin = Math.max(0, Math.min(120, a.remindMin));
    }
    await saveBlocks(
      ctx,
      row,
      row.blocks.map((x) => (x.key === a.key ? next : x)),
    );
    if (a.alsoRhythm) {
      const id = ctx.db.normalizeId('rhythmBlocks', a.key);
      const r = id ? await ctx.db.get(id) : null;
      if (r && r.userId === userId) {
        await ctx.db.patch(r._id, {
          title: next.kind === 'workout' ? r.title : next.title,
          areaId: next.areaId,
          fixed: next.fixed,
          ...(next.kind === 'workout' && a.start === undefined ? {} : { start: next.start, end: next.end }),
          ...(a.intent !== undefined ? { intent: next.intent } : {}),
        });
      }
    }
    return null;
  },
  summarize: async (a, _r, look) => {
    const title = await blockTitle(look, a.date, a.key);
    const day = dayLabel(a.date);
    const rhythm = a.alsoRhythm ? ', and in the usual week' : '';
    if (a.status === 'done') return `marked ${title} done on ${day}`;
    if (a.status === 'skipped') return `skipped ${title} on ${day}`;
    if (a.start !== undefined) return `moved ${title} on ${day} to ${timeLabel(a.start)}${rhythm}`;
    if (a.title !== undefined) return `renamed ${title} to ${quoted(a.title)} on ${day}${rhythm}`;
    if (a.intent) return `set ${title} on ${day} to “${a.intent}”`;
    return `changed ${title} on ${day}${rhythm}`;
  },
  touches: (a) => [a.key],
});

export const removeBlock = defineMutation(access('plan', 'write'), {
  name: 'remove_block',
  syncsCalendar: true,
  calendarScope: onItsDate,
  description:
    'Remove a block from one date. A Rhythm block that is just not happening today can instead stay, marked skipped with update_block.',
  args: { date: dateArg, key: v.string() },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { date, key }) => {
    const row = await ensureDay(ctx, userId, date);
    findBlock(row, key);
    await saveBlocks(
      ctx,
      row,
      row.blocks.filter((b) => b.key !== key),
    );
    return null;
  },
  summarize: async (a, _r, look) => `removed ${await blockTitle(look, a.date, a.key)} from ${dayLabel(a.date)}`,
});

export async function splitOffPlan(ctx: Ctx, userId: Id<'users'>, date: string, tz: string, blocks: Block[]) {
  const training = (await trainingByDate(ctx, userId, date, date, tz)).get(date);
  const restDayGym = (b: Block) => withTraining(b, training, tz, date).workout?.rest === true;
  return { onPlan: blocks.filter((b) => !restDayGym(b)), offPlan: blocks.filter(restDayGym) };
}

export const shiftDay = defineMutation(access('plan', 'write'), {
  name: 'shift_day',
  syncsCalendar: true,
  calendarScope: onItsDate,
  description:
    'Running late / something overran: push every planned, non-fixed block that starts at or after `fromMin` (minutes from midnight; default now) by `minutes`. Blocks keep their order, jump past fixed blocks, and anything pushed past 23:30 is skipped (listed in the result).',
  args: { date: dateArg, minutes: v.number(), fromMin: v.optional(v.number()) },
  audit: true,
  returns: v.object({ skipped: v.array(v.string()) }),
  run: async (ctx, { userId }, { date, minutes, fromMin }) => {
    const row = await ensureDay(ctx, userId, date);
    const tz = await timezoneOf(ctx, userId);
    const from = fromMin ?? (date === localDate(Date.now(), tz) ? minutesNow(tz) : 0);
    if (!Number.isFinite(from) || from < 0 || from > DAY_END) fail('Choose a start time within the day.');
    if (!Number.isFinite(minutes) || Math.abs(minutes) > DAY_END) fail('Shift by at most one day.');
    const { onPlan, offPlan } = await splitOffPlan(ctx, userId, date, tz, row.blocks);
    const { blocks, overflow } = pushRest(onPlan, snap(from), snap(minutes));
    await saveBlocks(ctx, row, [...blocks, ...offPlan, ...overflow.map((b) => ({ ...b, status: 'skipped' as const }))]);
    return { skipped: overflow.map((b) => b.title) };
  },
  summarize: (a) => `pushed the rest of ${dayLabel(a.date)} back ${Math.round(a.minutes)} min`,
});

export const extendBlock = defineMutation(access('plan', 'write'), {
  name: 'extend_block',
  syncsCalendar: true,
  calendarScope: onItsDate,
  description:
    'A block is running over: make it `minutes` longer and push every later planned, non-fixed block by the same amount (fixed blocks stay; anything pushed past 23:30 is skipped).',
  args: { date: dateArg, key: v.string(), minutes: v.number() },
  audit: true,
  returns: v.object({ skipped: v.array(v.string()) }),
  run: async (ctx, { userId }, { date, key, minutes }) => {
    const row = await ensureDay(ctx, userId, date);
    const b = findBlock(row, key);
    const delta = snap(minutes);
    if (delta < SNAP)
      fail(`minutes must be ${SNAP} or more; to make a block shorter, change its end with update_block`);
    const longer = { ...b, end: clampMin(b.end + delta) };
    const tz = await timezoneOf(ctx, userId);
    const others = row.blocks.filter((x) => x.key !== key);
    const { onPlan, offPlan } = await splitOffPlan(ctx, userId, date, tz, others);
    const { blocks, overflow } = pushRest([...onPlan, { ...longer, fixed: true }], b.end, delta);
    const result = blocks.map((x) => (x.key === key ? longer : x));
    await saveBlocks(ctx, row, [...result, ...offPlan, ...overflow.map((o) => ({ ...o, status: 'skipped' as const }))]);
    return { skipped: overflow.map((o) => o.title) };
  },
  summarize: async (a, _r, look) =>
    `gave ${await blockTitle(look, a.date, a.key)} ${Math.round(a.minutes)} more minutes on ${dayLabel(a.date)}`,
  touches: (a) => [a.key],
});

export const setDayMode = defineMutation(access('plan', 'write'), {
  name: 'set_day_mode',
  syncsCalendar: true,
  calendarScope: onItsDate,
  description:
    "Bend the rest of a date: 'minimum' swaps what's ahead for the minimum-day plan (bad day, low energy), 'off' clears what's ahead (sick, travel, day off), 'normal' brings the usual Rhythm back for what's ahead. What already happened stays. `nowMin` minutes since midnight (default now; 0 for a future date).",
  args: { date: dateArg, mode: dayMode, nowMin: nowArg },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { date, mode, nowMin }) => {
    const row = await ensureDay(ctx, userId, date);
    const tz = await timezoneOf(ctx, userId);
    const today = localDate(Date.now(), tz);
    const at = date > today ? 0 : date < today ? 24 * 60 : (nowMin ?? minutesNow(tz));
    const rhythm = await loadRhythm(ctx, userId);
    const replacement =
      mode === 'off' ? [] : fromRhythm(rhythm, weekdayOf(date), mode === 'minimum' ? 'minimum' : 'standard');
    // A minimum day keeps fixed commitments (work, calls) from the usual plan.
    const fixed =
      mode === 'minimum'
        ? fromRhythm(rhythm, weekdayOf(date), 'standard').filter(
            (b) => b.fixed && !replacement.some((r) => r.start < b.end && r.end > b.start),
          )
        : [];
    const rhythmKeys = new Set<string>(rhythm.map((r) => r._id));
    const ownCommitments =
      mode === 'off'
        ? []
        : row.blocks.filter((b) => b.fixed && b.status !== 'skipped' && b.start >= at && !rhythmKeys.has(b.key));
    const clearOfCommitments = (b: Block) => !ownCommitments.some((c) => c.start < b.end && c.end > b.start);
    const rest = switchRest(
      row.blocks.filter((b) => !ownCommitments.includes(b)),
      [...replacement, ...fixed].filter(clearOfCommitments),
      at,
    );
    await saveBlocks(ctx, row, [...rest, ...ownCommitments], { mode });
    return null;
  },
  summarize: (a) =>
    a.mode === 'minimum'
      ? `made ${dayLabel(a.date)} a minimum day`
      : a.mode === 'off'
        ? `took ${dayLabel(a.date)} off`
        : `brought the usual plan back on ${dayLabel(a.date)}`,
});

export const resetDay = defineMutation(access('plan', 'write'), {
  name: 'reset_day',
  syncsCalendar: true,
  calendarScope: onItsDate,
  description:
    'Throw away every change to one date: it becomes the Rhythm again (statuses, intents and check-in for that date are lost).',
  args: { date: dateArg },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { date }) => {
    const row = await dayRow(ctx, userId, date);
    if (!row) return null;
    await reconcileLinkedItems(ctx, row, []);
    await ctx.db.delete(row._id);
    return null;
  },
  summarize: (a) => `reset ${dayLabel(a.date)} to the usual week`,
});

export const swapBlocks = defineMutation(access('plan', 'write'), {
  name: 'swap_blocks',
  syncsCalendar: true,
  calendarScope: onItsDate,
  description: 'Swap what two blocks on one date are about (title, area, intent, todos); their time slots stay put.',
  args: { date: dateArg, a: v.string(), b: v.string() },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { date, a, b }) => {
    const row = await ensureDay(ctx, userId, date);
    const x = findBlock(row, a),
      y = findBlock(row, b);
    const movesWithItsTime = (k: Block) => k.kind === 'workout' || k.itemId !== undefined;
    if (movesWithItsTime(x) || movesWithItsTime(y)) {
      await saveBlocks(
        ctx,
        row,
        row.blocks.map((k) =>
          k.key === a ? { ...x, start: y.start, end: y.end } : k.key === b ? { ...y, start: x.start, end: x.end } : k,
        ),
      );
      return null;
    }
    const content = (k: Block) => ({
      title: k.title,
      areaId: k.areaId,
      intent: k.intent,
      todos: k.todos,
      kind: k.kind,
    });
    await saveBlocks(
      ctx,
      row,
      row.blocks.map((k) => (k.key === a ? { ...x, ...content(y) } : k.key === b ? { ...y, ...content(x) } : k)),
    );
    return null;
  },
  summarize: async (a, _r, look) =>
    `swapped ${await blockTitle(look, a.date, a.a)} and ${await blockTitle(look, a.date, a.b)} on ${dayLabel(a.date)}`,
  touches: (a) => [a.a, a.b],
});

export const restoreDay = defineMutation(access('plan', 'write'), {
  name: 'restore_day',
  syncsCalendar: true,
  calendarScope: onItsDate,
  description: 'Undo: put a date back exactly as a previous snapshot (mode + blocks) from get_day_plan.',
  args: { date: dateArg, snapshot: DAY_SNAPSHOT },
  returns: v.null(),
  run: async (ctx, { userId }, { date, snapshot }) => {
    const row = await ensureDay(ctx, userId, date);
    for (const b of snapshot.blocks) await checkArea(ctx, userId, b.areaId);
    await saveBlocks(ctx, row, snapshot.blocks, { mode: snapshot.mode });
    return null;
  },
  summarize: (a) => `put ${dayLabel(a.date)} back as it was`,
});

export const checkIn = defineMutation(access('plan', 'write'), {
  name: 'check_in',
  description: 'Morning energy check-in for a date: 1 (drained) to 5 (great). get_day_plan returns it as `energy`.',
  args: { date: dateArg, energy: v.number() },
  returns: v.null(),
  run: async (ctx, { userId }, { date, energy }) => {
    const row = await ensureDay(ctx, userId, date);
    await ctx.db.patch(row._id, { energy: Math.max(1, Math.min(5, Math.round(energy))) });
    return null;
  },
  summarize: (a) => `logged your energy as ${Math.round(a.energy)} of 5 on ${dayLabel(a.date)}`,
});

export const closeout = defineMutation(access('plan', 'write'), {
  name: 'close_day',
  syncsCalendar: true,
  description:
    "Nightly shutdown for `date`: `skipped` lists block keys that didn't happen (everything else that ended counts as done), `tomorrowIntent` sets what exactly the first block tomorrow is for, `note` is a line about the day.",
  args: {
    date: dateArg,
    skipped: v.array(v.string()),
    tomorrowIntent: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { date, skipped, tomorrowIntent, note }) => {
    const row = await ensureDay(ctx, userId, date);
    const skip = new Set(skipped);
    await saveBlocks(
      ctx,
      row,
      row.blocks.map((b) =>
        skip.has(b.key)
          ? { ...b, status: 'skipped' as const }
          : b.status === 'planned'
            ? { ...b, status: 'done' as const }
            : b,
      ),
      { closedAt: Date.now(), ...(note?.trim() ? { note: note.trim().slice(0, 500) } : {}) },
    );
    if (tomorrowIntent !== undefined) {
      if (tomorrowIntent.trim().length > INTENT_MAX) fail(`Shorten tomorrow’s first move to ${INTENT_MAX} characters.`);
      const intent = cleanIntent(tomorrowIntent);
      const tomorrow = await ensureDay(ctx, userId, addDays(date, 1));
      const tz = await timezoneOf(ctx, userId);
      const { onPlan } = await splitOffPlan(ctx, userId, tomorrow.date, tz, tomorrow.blocks);
      const first = [...onPlan].sort(byStart).find((b) => b.status === 'planned' && b.kind !== 'ritual' && !b.fixed);
      if (!first && intent) fail('Tomorrow has no flexible block. Clear the first move or add a block and try again.');
      if (first)
        await saveBlocks(
          ctx,
          tomorrow,
          tomorrow.blocks.map((b) => (b.key === first.key ? { ...b, intent } : b)),
        );
    }
    return null;
  },
  summarize: (a) => `closed out ${dayLabel(a.date)}`,
});

// ---------------------------------------------------------------------------
// The Rhythm and areas

export const upsertRhythmBlock = defineMutation(access('plan', 'write'), {
  name: 'set_rhythm_block',
  syncsCalendar: true,
  description:
    "Create or change a block of the usual week (Rhythm). Omit `id` to create. `variant` 'standard' (usual week) or 'minimum' (bad-day fallback). `weekdays` 0=Sun..6=Sat; start/end minutes from midnight; kind 'workout' = the gym slot (title and exercises come from the training program), 'ritual' = closeout/reset/wake-up; `fixed` = never pushed when running late; `intent` = default what-exactly; `remindMin` = popup reminder minutes before (null none). Untouched days pick it up immediately; days already changed keep their copy.",
  args: {
    id: v.optional(v.id('rhythmBlocks')),
    variant: v.optional(v.union(v.literal('standard'), v.literal('minimum'))),
    weekdays: v.array(v.number()),
    start: v.number(),
    end: v.number(),
    areaId: v.id('areas'),
    title: v.string(),
    kind: v.optional(blockKind),
    fixed: v.optional(v.boolean()),
    intent: v.optional(v.union(v.string(), v.null())),
    remindMin: v.optional(v.union(v.number(), v.null())),
  },
  audit: true,
  returns: v.id('rhythmBlocks'),
  run: async (ctx, { userId }, a) => {
    const weekdays = [...new Set(a.weekdays)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
    if (!weekdays.length) fail('Pick at least one weekday');
    const { start, end } = checkRange(a.start, a.end);
    const doc = {
      userId,
      variant: a.variant ?? 'standard',
      weekdays,
      start,
      end,
      areaId: await checkArea(ctx, userId, a.areaId),
      title: cleanTitle(a.title),
      kind: a.kind ?? 'block',
      fixed: a.fixed ?? false,
      ...(cleanIntent(a.intent) ? { intent: cleanIntent(a.intent) } : {}),
      ...(a.remindMin !== undefined && a.remindMin !== null
        ? { remindMin: Math.max(0, Math.min(120, a.remindMin)) }
        : {}),
    } as const;
    if (a.id) {
      const r = await own(ctx, userId, 'rhythmBlocks', a.id);
      await ctx.db.replace(r._id, { ...doc, variant: a.variant ?? r.variant });
      return r._id;
    }
    return await ctx.db.insert('rhythmBlocks', doc);
  },
  summarize: (a) =>
    a.id
      ? `changed ${quoted(a.title)} in the usual week`
      : `added ${quoted(a.title)} to the usual week at ${timeLabel(a.start)}`,
});

export const removeRhythmBlock = defineMutation(access('plan', 'write'), {
  name: 'remove_rhythm_block',
  syncsCalendar: true,
  description: 'Delete a block from the usual week (Rhythm). Days already changed keep their copy.',
  args: { id: v.id('rhythmBlocks') },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { id }) => {
    const r = await own(ctx, userId, 'rhythmBlocks', id);
    await ctx.db.delete(r._id);
    return null;
  },
  summarize: async (a, _r, look) => `removed ${quoted((await look.get(a.id))?.title)} from the usual week`,
});

export const applyRhythmToDay = defineMutation(access('plan', 'write'), {
  name: 'apply_rhythm_to_day',
  syncsCalendar: true,
  calendarScope: onItsDate,
  description:
    "Re-apply the current Rhythm to what's ahead on a date that was already changed (keeps what already happened).",
  args: { date: dateArg, nowMin: nowArg },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, { date, nowMin }) => {
    const row = await dayRow(ctx, userId, date);
    if (!row) return null;
    const tz = await timezoneOf(ctx, userId);
    const today = localDate(Date.now(), tz);
    const at = date > today ? 0 : (nowMin ?? minutesNow(tz));
    const rhythm = await loadUsualWeek(ctx, userId);
    await saveBlocks(ctx, row, switchRest(row.blocks, fromRhythm(rhythm, weekdayOf(date), 'standard'), at), {
      mode: 'normal',
    });
    return null;
  },
  summarize: (a) => `put the usual week back on ${dayLabel(a.date)}`,
});

export const upsertArea = defineMutation(access('plan', 'write'), {
  name: 'set_area',
  syncsCalendar: true,
  description: `Create or change an area of life (e.g. Interview prep, Work, Gym): name and Google Calendar colour id (${COLOR_IDS.join(', ')}: 1 Lavender, 2 Sage, 3 Grape, 4 Flamingo, 5 Banana, 6 Tangerine, 7 Peacock, 8 Graphite, 9 Blueberry, 10 Basil, 11 Tomato). Omit id to create.`,
  args: {
    id: v.optional(v.id('areas')),
    name: v.string(),
    colorId: v.string(),
    order: v.optional(v.number()),
    archived: v.optional(v.boolean()),
  },
  audit: true,
  returns: v.id('areas'),
  run: async (ctx, { userId }, a) => {
    if (!COLOR_IDS.includes(a.colorId)) fail('colorId must be "1".."11"');
    const name = a.name.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) fail('Area needs a name');
    if (a.id) {
      const area = await own(ctx, userId, 'areas', a.id);
      await ctx.db.patch(area._id, {
        name,
        colorId: a.colorId,
        ...(a.order !== undefined ? { order: a.order } : {}),
        ...(a.archived !== undefined ? { archived: a.archived } : {}),
      });
      return area._id;
    }
    const count = (await loadAreas(ctx, userId)).length;
    if (count >= 30) fail('Too many areas');
    return await ctx.db.insert('areas', { userId, name, colorId: a.colorId, order: a.order ?? count });
  },
  summarize: (a) => `${a.id ? 'changed' : 'added'} the area ${quoted(a.name)}`,
});

const STARTER: { name: string; colorId: string }[] = [
  { name: 'Deep work', colorId: '3' },
  { name: 'Work', colorId: '9' },
  { name: 'Side project', colorId: '6' },
  { name: 'Gym', colorId: '10' },
  { name: 'Rituals', colorId: '5' },
  { name: 'Personal', colorId: '8' },
];

export const setupPlanner = defineMutation(access('plan', 'write'), {
  name: 'setup_planner',
  syncsCalendar: true,
  description:
    'First run: create starter areas (and a gym slot tied to the training program at 18:00 on weekdays) if the user has none.',
  args: {},
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }) => {
    if ((await loadAreas(ctx, userId)).length) return null;
    const ids: Id<'areas'>[] = [];
    for (const [order, a] of STARTER.entries()) ids.push(await ctx.db.insert('areas', { userId, ...a, order }));
    await ctx.db.insert('rhythmBlocks', {
      userId,
      variant: 'standard',
      weekdays: [1, 2, 3, 4, 5],
      start: 18 * 60,
      end: 19 * 60 + 30,
      areaId: ids[3],
      title: 'Gym',
      kind: 'workout',
      fixed: false,
      remindMin: 15,
    });
    return null;
  },
  summarize: () => 'set up the planner',
});

// Exposed for tests.
export const _internals = { ensureDay };
export type DayView = ReturnType<typeof view>;
