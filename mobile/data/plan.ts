// The planner's data: Plan's screens (screens/plan.contract) and the screens Plan and Today share
// (screens/planner.contract: a block, Adjust the day, Close the day, the toast), from Lift's
// planner functions (convex/core/planner.ts) and Google Calendar's status.
//
// Every write that bends a date keeps that date's snapshot from just before it, as the web's
// useUndoable does, and leaves a notice: `planNotice` answers the latest, so whichever screen
// shows when the write lands (often Today or Plan, after a block screen goes back) says
// "Skipped DSA · Undo", and `planUndo` puts the date back from that snapshot.
import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import {
  act,
  addDays,
  api,
  areaTint,
  clock,
  currentZone,
  duration,
  explain,
  hm,
  isBake,
  localDay,
  localTime,
  offsetAt,
  MONTHS,
  mutate,
  ok,
  read,
  refusal,
  WEEKDAYS,
  WEEKDAYS_LONG,
  whenLabel,
  ymd,
  type Reply,
} from './core.ts';
import {
  parseQuickAdd,
  planQuickAdd,
  quickChips,
  quickDays,
  quickSummary,
  quickTaskDue,
  type QuickFix,
  type QuickKind,
} from './shared.gen.ts';
import { startWorkout } from './start.ts';

type RawDay = FunctionReturnType<typeof api.planner.day>;
type RawBlock = RawDay['blocks'][number];
type Snapshot = RawDay['snapshot'];
type Grid = Result<'planDay'>['grid'];
type Item = Grid['items'][number];
type Todo = { text: string; done: boolean };

const area = (id: string) => id as Id<'areas'>;

// --- What the screens last saw of each date ------------------------------------------------------
// The snapshot an Undo restores, and the blocks a save compares against so only what changed is
// sent (as the web's BlockSheet does). Every read of a date (Plan's and Today's) leaves it here, and
// every read of the usual week its blocks, which a drag on its grid moves.

const days = new Map<string, RawDay>();
export function remember(day: RawDay) {
  days.set(day.date, day);
}
let rhythm: FunctionReturnType<typeof api.planner.rhythm> | null = null;

// --- The notice: what the last write did, and the snapshot that undoes it ------------------------
// It is set before the write is sent: the write's reply arrives in the commit that shows it, and
// `planNotice` is asked again at that commit, so the notice must already be there. A refused write
// takes it back; the screen that sent it shows the reason.

let seq = 0;
let notice: Result<'planNotice'> = { id: '', message: '', undo: false };
let undoTo: { id: string; date: string; snapshot: Snapshot } | null = null;

function announce(message: string, undo: { date: string; snapshot: Snapshot } | null = null) {
  seq += 1;
  const id = `n${seq}`;
  notice = { id, message, undo: !!undo };
  undoTo = undo ? { id, ...undo } : null;
  return id;
}
function amend(id: string, message: string) {
  if (notice.id === id) notice = { ...notice, message };
}
function retract(id: string) {
  if (notice.id !== id) return;
  notice = { id: '', message: '', undo: false };
  undoTo = null;
}

export function forgetPlan() {
  days.clear();
  retract(notice.id);
}

const skippedText = (res: unknown) => {
  const skipped = (res as { skipped?: string[] } | null)?.skipped ?? [];
  if (!skipped.length) return '';
  return skipped.length === 1
    ? ` “${skipped[0]}” didn’t fit and was skipped.`
    : ` ${skipped.length} blocks didn’t fit and were skipped.`;
};

/** A write with a notice: Undo when it bends `date` and that date's snapshot is known. */
async function withNotice(message: string, undoDate: string, run: () => Promise<unknown>): Promise<Reply> {
  const snapshot = undoDate ? days.get(undoDate)?.snapshot : undefined;
  const id = message ? announce(message, snapshot ? { date: undoDate, snapshot } : null) : '';
  try {
    const res = await run();
    if (id) amend(id, message + skippedText(res));
    return ok;
  } catch (e) {
    if (isBake(e)) throw e;
    if (id) retract(id);
    return refusal(explain(e).message);
  }
}
const bend = (date: string, message: string, run: () => Promise<unknown>) => withNotice(message, date, run);
const plain = (message: string, run: () => Promise<unknown>) => withNotice(message, '', run);

// --- Shaping ---------------------------------------------------------------------------------------

const weekdayOf = (date: string) => ymd(date).weekday;
const weekStart = (date: string, startsOn: number) => addDays(date, -((weekdayOf(date) - startsOn + 7) % 7));
const span = (a: number, b: number) => `${clock(a)}–${clock(b)}`;
const hours = (min: number) => (min / 60).toFixed(1);

function dayTitle(date: string, today: string) {
  if (date === today) return 'Today';
  if (date === addDays(today, 1)) return 'Tomorrow';
  if (date === addDays(today, -1)) return 'Yesterday';
  return WEEKDAYS_LONG[weekdayOf(date)];
}
const eyebrowOf = (date: string) => {
  const { m, d, weekday } = ymd(date);
  return `Plan · ${WEEKDAYS[weekday]}, ${MONTHS[m - 1]} ${d}`;
};

/** Side-by-side lanes for overlapping items in one column (Timeline.tsx's `lanes`). */
function lanes<T extends { start: number; end: number }>(items: T[]) {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out = new Map<T, { lane: number; of: number }>();
  let cluster: T[] = [];
  let clusterEnd = -1;
  let laneEnds: number[] = [];
  const flush = () => {
    for (const it of cluster) out.set(it, { lane: out.get(it)!.lane, of: laneEnds.length });
    cluster = [];
    laneEnds = [];
  };
  for (const it of sorted) {
    if (it.start >= clusterEnd) {
      flush();
      clusterEnd = -1;
    }
    let lane = laneEnds.findIndex((e) => e <= it.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(it.end);
    } else laneEnds[lane] = it.end;
    out.set(it, { lane, of: 0 });
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.end);
  }
  flush();
  return out;
}

/** The hour grid for one column: its range trimmed to what it holds, and each item's lane. */
function grid(items: Omit<Item, 'lane' | 'of'>[], from: number, to: number): Grid {
  const first = Math.min(from, ...items.map((b) => b.start));
  const last = Math.max(to, ...items.map((b) => b.end));
  const startMin = Math.max(0, Math.floor(first / 60) * 60);
  const endMin = Math.min(24 * 60, Math.ceil(last / 60) * 60);
  const placed = lanes(items);
  const hrs: number[] = [];
  for (let m = startMin; m <= endMin; m += 60) hrs.push(m);
  const slots: number[] = [];
  for (let m = startMin; m < endMin; m += 30) slots.push(m);
  return {
    from: startMin,
    to: endMin,
    hours: hrs.map((m) => ({ at: m, label: m < 24 * 60 && m > startMin ? `${Math.floor(m / 60)}` : '' })),
    slots,
    items: items.map((it) => ({ ...it, ...placed.get(it)! })),
  };
}

function blockOf(b: RawBlock): Result<'planDay'>['blocks'][number] {
  const w = b.kind === 'workout' ? (b.workout ?? null) : null;
  return {
    key: b.key,
    title: b.title,
    baseTitle: b.kind === 'workout' ? b.title.split(' · ')[0] : b.title,
    session: b.title.split(' · ').slice(1).join(' · '),
    areaId: b.areaId,
    areaName: b.area?.name ?? '',
    tint: areaTint(b.area?.colorId),
    start: b.start,
    end: b.end,
    span: span(b.start, b.end),
    kind: b.kind,
    fixed: b.fixed,
    intent: b.intent ?? '',
    todos: (b.todos ?? []).map((t) => ({ text: t.text, done: t.done })),
    status: b.status,
    remindMin: b.remindMin ?? -1,
    // Keys of one-off blocks start with "x"; the rest come from the Rhythm.
    rhythm: !b.key.startsWith('x'),
    hasWorkout: !!w,
    wStatus: w?.status ?? '',
    workoutId: w?.workoutId ?? '',
    programDayId: w?.programDayId ?? '',
    rest: w?.rest ?? false,
  };
}

function dayOf(d: RawDay, today: string): Result<'planDay'> {
  const date = d.date;
  const live = d.blocks.filter((b) => b.status !== 'skipped');
  const spans = [...live, ...d.busy];
  const first = spans.length ? Math.min(...spans.map((b) => b.start)) : 9 * 60;
  const last = spans.length ? Math.max(...spans.map((b) => b.end)) : 18 * 60;
  const items: Omit<Item, 'lane' | 'of'>[] = [
    ...live.map((b) => ({
      id: b.key,
      busy: false,
      title: b.title,
      detail: b.intent ?? '',
      tint: areaTint(b.area?.colorId),
      start: b.start,
      end: b.end,
      span: span(b.start, b.end),
      done: b.status === 'done',
      fixed: b.fixed,
      workout: b.kind === 'workout',
      movable: !(b.kind === 'workout' && !!b.workout?.workoutId) && date >= today,
    })),
    ...d.busy.map((x, i) => ({
      id: `busy-${i}`,
      busy: true,
      title: x.title,
      detail: '',
      tint: 'faint',
      start: x.start,
      end: x.end,
      span: span(x.start, x.end),
      done: false,
      fixed: true,
      workout: false,
      movable: false,
    })),
  ];
  const blocks = [...d.blocks].sort((a, b) => a.start - b.start).map(blockOf);
  return {
    date,
    title: dayTitle(date, today),
    eyebrow: eyebrowOf(date),
    prev: addDays(date, -1),
    next: addDays(date, 1),
    tomorrow: addDays(date, 1),
    mode: d.mode,
    custom: d.custom,
    closed: d.closedAt !== null,
    note: d.note ?? '',
    blocks,
    grid: grid(items, Math.max(0, first - 30), Math.min(24 * 60, last + 30)),
    skipped: blocks.filter((b) => b.status === 'skipped'),
    liveCount: live.length,
  };
}

export function tickStep<T extends Todo>(todos: T[], index: number, text: string, done: boolean): T[] | null {
  if (todos[index]?.text !== text) return null;
  return todos.map((t, i) => (i === index ? { ...t, done } : t));
}

/** The steps last sent for a block, until its write lands. */
const ticked = new Map<string, { todos: Todo[]; n: number }>();

/** A new block, with its steps, in one write: a retry never adds it twice. */
async function addBlock(
  date: string,
  areaId: string,
  title: string,
  start: number,
  end: number,
  intent: string,
  steps: Todo[],
  fixed: boolean,
  remind: number | null,
): Promise<Reply> {
  const name = title.trim();
  const id = announce(`Added ${name}`);
  try {
    await mutate(api.planner.addBlock, {
      date,
      areaId: area(areaId),
      title: name,
      start,
      end,
      fixed,
      ...(intent.trim() ? { intent: intent.trim() } : {}),
      ...(remind === null ? {} : { remindMin: remind }),
      ...(steps.length ? { todos: steps } : {}),
    });
    return ok;
  } catch (e) {
    if (isBake(e)) throw e;
    retract(id);
    return refusal(explain(e).message);
  }
}

// --- Sources -----------------------------------------------------------------------------------------

type PlanSources =
  | 'planDay'
  | 'planWeek'
  | 'planRhythm'
  | 'planRhythmGrid'
  | 'planSync'
  | 'planNotice'
  | 'planStatus'
  | 'planSwap'
  | 'planShift'
  | 'planExtend'
  | 'planMode'
  | 'planReset'
  | 'planRemove'
  | 'planMove'
  | 'planTickStep'
  | 'planSaveBlock'
  | 'planUndo'
  | 'planClose'
  | 'planSaveRhythm'
  | 'planMoveRhythm'
  | 'planRemoveRhythm'
  | 'planSaveArea'
  | 'planSetup'
  | 'planSyncNow'
  | 'planStartWorkout'
  | 'planConnectCalendar'
  | 'planQuick'
  | 'planQuickAdd';

const QUICK_KINDS: QuickKind[] = ['date', 'time', 'duration', 'area'];

function quickView(
  text: string,
  today: string,
  epochMinute: number,
  areas: Result<'planRhythm'>['areas'],
  ignore: string[],
  fixKind: string,
  fixDate: string,
  fixStart: number,
  fixMinutes: number,
  fixArea: string,
): Result<'planQuick'> {
  const ctx = {
    today,
    nowMin: localDay(epochMinute * 60000).minutes,
    areas: areas.map((a) => ({ id: a.id, name: a.name, archived: a.archived })),
    ignore: QUICK_KINDS.filter((k) => ignore.includes(k)),
  };
  const parsed = parseQuickAdd(text, ctx);
  const fix: QuickFix = {
    ...(fixKind === 'block' || fixKind === 'task' ? { kind: fixKind } : {}),
    ...(fixDate === 'none' ? { date: null } : fixDate ? { date: fixDate } : {}),
    ...(fixStart >= 0 ? { start: fixStart } : {}),
    ...(fixMinutes > 0 ? { minutes: fixMinutes } : {}),
    ...(fixArea ? { areaId: fixArea } : {}),
  };
  const plan = planQuickAdd(parsed, ctx, fix);
  return {
    title: plan.title,
    kind: plan.kind,
    date: plan.date,
    start: plan.kind === 'task' && plan.dueMin !== null ? plan.dueMin : plan.start,
    end: plan.end,
    areaId: plan.areaId,
    tint: areaTint(areas.find((a) => a.id === plan.areaId)?.colorId),
    dueAt:
      plan.dueMin === null
        ? 0
        : quickTaskDue(localTime(plan.date, plan.dueMin), epochMinute * 60000, (ms) => offsetAt(currentZone(), ms)),
    chips: quickChips(parsed, plan, ctx, fix),
    read: [...new Set(parsed.tokens.map((t) => t.kind))],
    days: quickDays(today),
    summary: quickSummary(plan, today),
  };
}

export const sources: Pick<Sources, PlanSources> = {
  planDay: ([date, today, rev]) =>
    read(rev, api.planner.day, { date }, (d) => {
      remember(d);
      return dayOf(d, today);
    }),

  planWeek: ([date, today, nowMin, startsOn, rev]) => {
    const start = weekStart(date, startsOn);
    return read(rev, api.planner.week, { start, today, nowMin }, (w) => {
      const rows = w.scoreboard.filter((r) => r.plannedMin > 0);
      const done = rows.reduce((n, r) => n + r.doneMin, 0);
      const planned = rows.reduce((n, r) => n + r.plannedMin, 0);
      return {
        start,
        days: w.days.map((d) => {
          const live = d.blocks.filter((b) => b.status !== 'skipped');
          const total = live.reduce((n, b) => n + (b.end - b.start), 0) || 1;
          const { d: num, weekday } = ymd(d.date);
          return {
            date: d.date,
            letters: WEEKDAYS[weekday].slice(0, 2),
            num: `${num}`,
            off: d.mode === 'off',
            segs:
              d.mode === 'off'
                ? []
                : [...live]
                    .sort((a, b) => a.start - b.start)
                    .map((b) => ({ tint: areaTint(b.area?.colorId), grow: (b.end - b.start) / total })),
          };
        }),
        pulse: rows.map((r) => ({
          areaId: r.areaId,
          name: r.name,
          tint: areaTint(r.colorId),
          frac: Math.min(1, r.doneMin / Math.max(1, r.plannedMin)),
          label: `${hours(r.doneMin)} / ${hours(r.plannedMin)}h`,
        })),
        total: rows.length ? `${duration(done)} of ${duration(planned)}` : '',
      };
    });
  },

  planRhythm: ([rev]) =>
    read(rev, api.planner.rhythm, {}, (r) => {
      rhythm = r;
      const sumFor = (areaId: string, variant: string) =>
        r.blocks
          .filter((b) => b.variant === variant && b.areaId === areaId)
          .reduce((n, b) => n + (b.end - b.start) * b.weekdays.length, 0);
      const h = (min: number) => `${(min / 60).toFixed(1).replace('.0', '')}h`;
      const areas = [...r.areas].sort((a, b) => a.order - b.order);
      const colorOf = new Map<string, string>(areas.map((a) => [a._id, a.colorId]));
      return {
        loaded: true,
        areas: areas.map((a) => ({
          id: a._id,
          name: a.name,
          colorId: a.colorId,
          tint: areaTint(a.colorId),
          archived: !!a.archived,
          stdHours: h(sumFor(a._id, 'standard')),
          minHours: h(sumFor(a._id, 'minimum')),
        })),
        blocks: r.blocks.map((b) => ({
          id: b._id,
          variant: b.variant,
          weekdays: [...b.weekdays].sort(),
          start: b.start,
          end: b.end,
          areaId: b.areaId,
          tint: areaTint(colorOf.get(b.areaId)),
          title: b.title,
          kind: b.kind,
          fixed: b.fixed,
          intent: b.intent ?? '',
          remindMin: b.remindMin ?? -1,
        })),
      };
    }),

  planRhythmGrid: ([variant, weekday, rev]) =>
    read(rev, api.planner.rhythm, {}, (r) => {
      rhythm = r;
      const colorOf = new Map<string, string>(r.areas.map((a) => [a._id, a.colorId]));
      const shown = r.blocks.filter((b) => b.variant === variant && b.weekdays.includes(weekday));
      return {
        key: `${variant}.${weekday}`,
        count: r.blocks.filter((b) => b.variant === variant).length,
        grid: grid(
          shown.map((b) => ({
            id: b._id,
            busy: false,
            title: b.title,
            detail:
              b.intent ||
              (b.weekdays.length > 1
                ? [...b.weekdays]
                    .sort()
                    .map((d) => WEEKDAYS[d].slice(0, 2))
                    .join(' ')
                : ''),
            tint: areaTint(colorOf.get(b.areaId)),
            start: b.start,
            end: b.end,
            span: span(b.start, b.end),
            done: false,
            fixed: b.fixed,
            workout: b.kind === 'workout',
            movable: true,
          })),
          6 * 60,
          23 * 60,
        ),
      };
    }),

  planSync: ([rev]) =>
    read(rev, api.calendar.status, {}, (s) => ({
      loaded: true,
      connected: s.connected,
      email: s.email ?? '',
      reconnect: s.status === 'reconnect',
      error: s.error ?? '',
      syncing: s.syncing,
      last: s.lastSyncedAt ? `Last synced ${whenLabel(s.lastSyncedAt)}, ${hm(localDay(s.lastSyncedAt).minutes)}` : '',
    })),

  planNotice: () => notice,

  // --- Bending a date ---
  planStatus: ([date, key, status, title]) =>
    bend(
      date,
      status === 'done' ? `${title} done` : status === 'skipped' ? `Skipped ${title}` : `${title} is back on`,
      () =>
        mutate(api.planner.updateBlock, {
          date,
          key,
          status: status === 'done' ? 'done' : status === 'skipped' ? 'skipped' : 'planned',
        }),
    ),
  planSwap: ([date, a, b, aTitle, bTitle]) =>
    bend(date, `Swapped ${aTitle} and ${bTitle}`, () => mutate(api.planner.swapBlocks, { date, a, b })),
  planShift: ([date, minutes, fromMin]) =>
    bend(date, `Pushed the rest of the day by ${duration(minutes)}`, () =>
      mutate(api.planner.shiftDay, { date, minutes, fromMin }),
    ),
  planExtend: ([date, key, minutes, title]) =>
    bend(date, `${title} +${minutes} min, the rest of the day moved`, () =>
      mutate(api.planner.extendBlock, { date, key, minutes }),
    ),
  planMode: ([date, mode, nowMin]) => {
    const to = mode === 'minimum' ? 'minimum' : mode === 'off' ? 'off' : 'normal';
    return bend(
      date,
      to === 'minimum'
        ? 'Minimum day. Small wins count.'
        : to === 'off'
          ? 'Day off. Rest well.'
          : 'Back to the full plan',
      () => mutate(api.planner.setDayMode, nowMin >= 0 ? { date, mode: to, nowMin } : { date, mode: to }),
    );
  },
  planReset: ([date]) => bend(date, 'Day reset to your usual week', () => mutate(api.planner.resetDay, { date })),
  planRemove: ([date, key, title]) =>
    bend(date, `Removed ${title}`, () => mutate(api.planner.removeBlock, { date, key })),
  planMove: ([date, key, start, end, title]) =>
    bend(date, `${title} moved to ${span(start, end)}`, () =>
      mutate(api.planner.updateBlock, { date, key, start, end }),
    ),

  // Tick one of a block's steps (the web's NowCard checklist). A tap builds on the one before it,
  // which the live day may not show yet.
  planTickStep: async ([date, key, index, text, done]) => {
    const day = days.get(date);
    const was = day?.blocks.find((b) => b.key === key);
    const id = `${date}/${key}`;
    const base = ticked.get(id)?.todos ?? (was?.todos ?? []).map((t) => ({ text: t.text, done: t.done }));
    const todos = was ? tickStep(base, index, text, done) : null;
    if (!day || !todos) return refusal('That block changed. Try again.');
    const n = (ticked.get(id)?.n ?? 0) + 1;
    ticked.set(id, { todos, n });
    const reply = await plain('', () => mutate(api.planner.updateBlock, { date, key, todos }));
    if (ticked.get(id)?.n === n) ticked.delete(id);
    if (reply.ok && days.get(date) === day)
      days.set(date, { ...day, blocks: day.blocks.map((b) => (b.key === key ? { ...b, todos } : b)) });
    return reply;
  },

  // A block's screen: a new block (no `key`), or only what changed of one, as the web does.
  planSaveBlock: async ([
    _sheet,
    date,
    key,
    title,
    areaId,
    start,
    end,
    intent,
    todos,
    fixed,
    remindMin,
    alsoRhythm,
  ]) => {
    const remind = remindMin < 0 ? null : remindMin;
    const steps = todos.map((t) => ({ text: t.text.trim(), done: t.done })).filter((t) => t.text);
    if (!key) return addBlock(date, areaId, title, start, end, intent, steps, fixed, remind);
    const b = days.get(date)?.blocks.find((x) => x.key === key);
    if (!b) return refusal('That block isn’t on the day any more.');
    const patch: Parameters<typeof mutate<typeof api.planner.updateBlock>>[1] = { date, key };
    if (b.kind !== 'workout' && title.trim() !== b.title) patch.title = title.trim();
    if (areaId !== b.areaId) patch.areaId = area(areaId);
    if (start !== b.start || end !== b.end) Object.assign(patch, { start, end });
    if (intent.trim() !== (b.intent ?? '')) patch.intent = intent.trim() || null;
    if (JSON.stringify(steps) !== JSON.stringify((b.todos ?? []).map((t) => ({ text: t.text, done: t.done }))))
      patch.todos = steps;
    if (fixed !== b.fixed) patch.fixed = fixed;
    if (remind !== (b.remindMin ?? null)) patch.remindMin = remind;
    if (alsoRhythm) patch.alsoRhythm = true;
    if (Object.keys(patch).length <= 2) return ok;
    return plain(alsoRhythm ? 'Saved, and your usual week too' : 'Saved', () => mutate(api.planner.updateBlock, patch));
  },

  planUndo: async ([id]) => {
    const u = undoTo;
    if (!u || u.id !== id) return ok;
    const was = notice;
    const now = announce('Undone');
    try {
      await mutate(api.planner.restoreDay, { date: u.date, snapshot: u.snapshot });
      return ok;
    } catch (e) {
      if (isBake(e)) throw e;
      if (notice.id === now) {
        notice = was;
        undoTo = u;
      }
      return refusal(explain(e).message);
    }
  },

  planClose: ([date, skipped, intent, energy, win, change, note]) =>
    plain('Day closed. Tomorrow is set.', () =>
      mutate(api.planner.closeout, {
        date,
        skipped,
        ...(intent !== null ? { tomorrowIntent: intent.trim() } : {}),
        journal: {
          ...(energy >= 0 ? { energy: energy || null } : {}),
          ...(win !== null ? { win: win.trim() } : {}),
          ...(change !== null ? { change: change.trim() } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        },
      }),
    ),

  // --- The usual week ---
  planSaveRhythm: ([id, variant, weekdays, start, end, areaId, title, kind, fixed, intent, remindMin]) =>
    plain('', () =>
      mutate(api.planner.setRhythmBlock, {
        ...(id ? { id: id as Id<'rhythmBlocks'> } : {}),
        variant: variant === 'minimum' ? 'minimum' : 'standard',
        weekdays,
        start,
        end,
        areaId: area(areaId),
        title: title.trim(),
        kind: kind === 'workout' ? 'workout' : kind === 'ritual' ? 'ritual' : 'block',
        fixed,
        intent: intent.trim() || null,
        remindMin: remindMin < 0 ? null : remindMin,
      }),
    ),
  // A drag on the usual week's grid: the block as it is, at its new time.
  planMoveRhythm: async ([id, start, end]) => {
    const b = rhythm?.blocks.find((x) => x._id === id);
    if (!b) return refusal('That block isn’t in your usual week any more.');
    return plain(
      `${b.title} now ${span(start, end)}${b.weekdays.length > 1 ? ` on ${b.weekdays.length} days` : ''}`,
      () =>
        mutate(api.planner.setRhythmBlock, {
          id: b._id,
          variant: b.variant,
          weekdays: b.weekdays,
          start,
          end,
          areaId: b.areaId,
          title: b.title,
          kind: b.kind,
          fixed: b.fixed,
          intent: b.intent ?? null,
          remindMin: b.remindMin ?? null,
        }),
    );
  },
  planRemoveRhythm: ([id, title]) =>
    plain(`Removed ${title} from your usual week`, () =>
      mutate(api.planner.removeRhythmBlock, { id: id as Id<'rhythmBlocks'> }),
    ),
  planSaveArea: ([id, name, colorId, archived]) =>
    plain('', () =>
      mutate(api.planner.setArea, { ...(id ? { id: area(id), archived } : {}), name: name.trim(), colorId }),
    ),

  planSetup: () => plain('', () => mutate(api.planner.setup, {})),
  planSyncNow: () => plain('Syncing with Google Calendar.', () => mutate(api.calendar.syncNow, {})),
  planStartWorkout: ([programDayId]) => startWorkout({ programDayId: programDayId as Id<'programDays'> }),

  planQuick: ([text, today, epochMinute, areas, ignore, fixKind, fixDate, fixStart, fixMinutes, fixArea]) =>
    quickView(text, today, epochMinute, areas, ignore, fixKind, fixDate, fixStart, fixMinutes, fixArea),
  planQuickAdd: async ([title, date, start, end, areaId]) => {
    if (!title.trim()) return refusal('Give it a name first.');
    if (!areaId && rhythm?.areas.length !== 0) return refusal('Pick an area for the block.');
    try {
      await mutate(api.planner.addBlock, {
        date,
        areaId: areaId ? area(areaId) : null,
        title: title.trim(),
        start,
        end,
        remindMin: 5,
      });
      return ok;
    } catch (e) {
      if (isBake(e)) throw e;
      return refusal(explain(e).message);
    }
  },

  // Google's sign-in link for the calendar, opened in the in-app browser.
  planConnectCalendar: async () => {
    try {
      const r = await act(api.calendar.connect, { timezone: currentZone() });
      return { ok: true, url: r.url, error: '' };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, url: '', error: explain(e).message };
    }
  },
};
