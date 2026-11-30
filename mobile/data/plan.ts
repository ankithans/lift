// Plan's data: the sources screens/plan.contract asks for, each answered from Lift's MCP tools
// (convex/core/planner.ts). Days are read with get_day_plan / get_week_plan, the usual week with
// get_rhythm; every write that bends a date first keeps the date's snapshot, so the screen's
// toast can offer Undo (restore_day), as the web's useUndoable does.
import type { Result, Sources, Store } from '../app.contract.d.ts';
import { addDays, areaTint, currentZone, clock, duration, hm, isBake, localDay, MONTHS, legacyTool, WEEKDAYS, WEEKDAYS_LONG, whenLabel, ymd } from './core.ts';

// --- What the tools answer (convex/core/planner.ts) -------------------------------------------

type Todo = { text: string; done: boolean };
type AreaT = { _id: string; name: string; colorId: string; archived?: boolean; order?: number };
type BlockT = {
  key: string; title: string; areaId: string; area?: { _id: string; colorId: string; name: string } | null;
  start: number; end: number; kind: 'block' | 'workout' | 'ritual'; fixed: boolean; intent?: string | null;
  todos?: Todo[] | null; status: 'planned' | 'done' | 'skipped'; remindMin?: number | null;
  workout?: { programDayId: string | null; rest: boolean; workoutId: string | null; status: string | null } | null;
};
type BusyT = { start: number; end: number; title: string };
type Snapshot = { mode: string; blocks: unknown[] };
type DayT = {
  date: string; mode: 'normal' | 'minimum' | 'off'; custom: boolean; closedAt: number | null; energy: number | null;
  note: string | null; blocks: BlockT[]; busy: BusyT[]; snapshot?: Snapshot;
};
type WeekT = { start: string; days: DayT[]; scoreboard: { areaId: string; colorId: string; name: string; doneMin: number; plannedMin: number }[] };
type RhythmBlockT = {
  _id: string; areaId: string; title: string; start: number; end: number; kind: 'block' | 'workout' | 'ritual';
  fixed: boolean; intent?: string | null; remindMin?: number | null; variant: 'standard' | 'minimum'; weekdays: number[];
};
type RhythmT = { areas: AreaT[]; blocks: RhythmBlockT[] };
type SyncT = { connected: boolean; email: string | null; error: string | null; lastSyncedAt: number | null; status: string | null; syncing: boolean };

type Grid = Result<'planDay'>['grid'];
type Item = Grid['items'][number];

// --- Helpers ---------------------------------------------------------------------------------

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
const eyebrowOf = (date: string) => { const { m, d, weekday } = ymd(date); return `Plan · ${WEEKDAYS[weekday]}, ${MONTHS[m - 1]} ${d}`; };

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
    if (it.start >= clusterEnd) { flush(); clusterEnd = -1; }
    let lane = laneEnds.findIndex((e) => e <= it.start);
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(it.end); } else laneEnds[lane] = it.end;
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

function blockOf(b: BlockT): Result<'planDay'>['blocks'][number] {
  const w = b.kind === 'workout' ? b.workout ?? null : null;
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
    rhythm: !b.key.startsWith('x'),
    hasWorkout: !!w,
    wStatus: w?.status ?? '',
    workoutId: w?.workoutId ?? '',
    programDayId: w?.programDayId ?? '',
    rest: w?.rest ?? false,
  };
}

const EMPTY_DAY = (date: string, today: string): Result<'planDay'> => ({
  date, title: dayTitle(date, today), eyebrow: eyebrowOf(date), prev: addDays(date, -1), next: addDays(date, 1),
  tomorrow: addDays(date, 1), mode: 'normal', custom: false, closed: false, note: '', blocks: [],
  grid: grid([], 9 * 60, 18 * 60), skipped: [], liveCount: 0,
});

// --- The toast: what the last write did, and the snapshot that undoes it -----------------------

let noticeSeq = 0;
let notice: Result<'planNotice'> = { id: '', message: '', undo: false, error: false };
let undoTo: { date: string; snapshot: Snapshot } | null = null;
const say = (message: string, undo: { date: string; snapshot: Snapshot } | null = null, error = false) => {
  noticeSeq += 1;
  notice = { id: `n${noticeSeq}`, message, undo: !!undo, error };
  undoTo = undo;
};
const ok = { ok: true, error: '' };
const failed = (e: unknown) => {
  if (isBake(e)) throw e;
  const raw = (e as Error).message || 'Could not save. Check your connection.';
  const message = raw.includes('ConvexError: ') ? raw.split('ConvexError: ')[1].split('\n')[0] : raw;
  say(message, null, true);
  return { ok: false, error: message };
};

/** A write that bends one date: its snapshot first, then the write, then a toast with Undo. */
async function bend(store: Store, date: string, message: string, name: string, args: Record<string, unknown>) {
  try {
    const before = await legacyTool<DayT>(store, 'get_day_plan', { date });
    const res = await legacyTool<{ skipped?: string[] } | null>(store, name, args);
    const sk = res && Array.isArray(res.skipped) && res.skipped.length
      ? (res.skipped.length === 1 ? ` “${res.skipped[0]}” didn't fit and was skipped.` : ` ${res.skipped.length} blocks didn't fit and were skipped.`)
      : '';
    say(message + sk, before.snapshot ? { date, snapshot: before.snapshot } : null);
    return ok;
  } catch (e) {
    return failed(e);
  }
}

async function plain(store: Store, message: string, name: string, args: Record<string, unknown>) {
  try {
    await legacyTool(store, name, args);
    if (message) say(message);
    return ok;
  } catch (e) {
    return failed(e);
  }
}

// --- Sources ---------------------------------------------------------------------------------

type PlanSources =
  | 'planDay' | 'planWeek' | 'planRhythm' | 'planRhythmGrid' | 'planSync' | 'planNotice'
  | 'planStatus' | 'planSwap' | 'planShift' | 'planMode' | 'planReset' | 'planRemove' | 'planMove'
  | 'planSaveBlock' | 'planUndo' | 'planClose' | 'planSaveRhythm' | 'planMoveRhythm' | 'planRemoveRhythm' | 'planSaveArea'
  | 'planSetup' | 'planSyncNow' | 'planStartWorkout' | 'planConnectCalendar';

export const sources: Pick<Sources, PlanSources> = {
  // Google's sign-in link for the calendar (connect_google_calendar), opened in the in-app browser.
  planConnectCalendar: async (_args, store) => {
    try {
      const r = await legacyTool<{ url: string }>(store, 'connect_google_calendar', { timezone: currentZone() });
      return { ok: true, url: r.url, error: '' };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, url: '', error: (e as Error).message };
    }
  },
  planDay: async ([date, today], store) => {
    if (!date) return EMPTY_DAY(today || '2026-01-01', today || '2026-01-01');
    const d = await legacyTool<DayT>(store, 'get_day_plan', { date });
    const live = d.blocks.filter((b) => b.status !== 'skipped');
    const spans = [...live, ...d.busy];
    const first = spans.length ? Math.min(...spans.map((b) => b.start)) : 9 * 60;
    const last = spans.length ? Math.max(...spans.map((b) => b.end)) : 18 * 60;
    const items: Omit<Item, 'lane' | 'of'>[] = [
      ...live.map((b) => ({
        id: b.key, busy: false, title: b.title, detail: b.intent ?? '', tint: areaTint(b.area?.colorId), start: b.start, end: b.end,
        span: span(b.start, b.end), done: b.status === 'done', fixed: b.fixed, workout: b.kind === 'workout',
        movable: !(b.kind === 'workout' && !!b.workout?.workoutId) && date >= today,
      })),
      ...d.busy.map((x, i) => ({
        id: `busy-${i}`, busy: true, title: x.title, detail: '', tint: 'faint', start: x.start, end: x.end, span: span(x.start, x.end),
        done: false, fixed: true, workout: false, movable: false,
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
      closed: d.closedAt !== null && d.closedAt !== undefined,
      note: d.note ?? '',
      blocks,
      grid: grid(items, Math.max(0, first - 30), Math.min(24 * 60, last + 30)),
      skipped: blocks.filter((b) => b.status === 'skipped'),
      liveCount: live.length,
    };
  },

  planWeek: async ([date, today, nowMin, startsOn], store) => {
    if (!date) return { start: '', days: [], pulse: [], total: '' };
    const start = weekStart(date, startsOn);
    const w = await legacyTool<WeekT>(store, 'get_week_plan', { start, today, nowMin });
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
          segs: d.mode === 'off' ? [] : [...live].sort((a, b) => a.start - b.start).map((b) => ({ tint: areaTint(b.area?.colorId), grow: (b.end - b.start) / total })),
        };
      }),
      pulse: rows.map((r) => ({
        areaId: r.areaId, name: r.name, tint: areaTint(r.colorId),
        frac: Math.min(1, r.doneMin / Math.max(1, r.plannedMin)),
        label: `${hours(r.doneMin)} / ${hours(r.plannedMin)}h`,
      })),
      total: rows.length ? `${duration(done)} of ${duration(planned)}` : '',
    };
  },

  planRhythm: async (_args, store) => {
    const r = await legacyTool<RhythmT>(store, 'get_rhythm');
    const sumFor = (areaId: string, variant: string) =>
      r.blocks.filter((b) => b.variant === variant && b.areaId === areaId).reduce((n, b) => n + (b.end - b.start) * b.weekdays.length, 0);
    const h = (min: number) => `${(min / 60).toFixed(1).replace('.0', '')}h`;
    const areas = [...r.areas].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const colorOf = new Map(areas.map((a) => [a._id, a.colorId]));
    return {
      loaded: true,
      areas: areas.map((a) => ({
        id: a._id, name: a.name, colorId: a.colorId, tint: areaTint(a.colorId), archived: !!a.archived,
        stdHours: h(sumFor(a._id, 'standard')), minHours: h(sumFor(a._id, 'minimum')),
      })),
      blocks: r.blocks.map((b) => ({
        id: b._id, variant: b.variant, weekdays: [...b.weekdays].sort(), start: b.start, end: b.end, areaId: b.areaId,
        tint: areaTint(colorOf.get(b.areaId)), title: b.title, kind: b.kind, fixed: b.fixed, intent: b.intent ?? '',
        remindMin: b.remindMin === null || b.remindMin === undefined ? -1 : b.remindMin,
      })),
    };
  },

  planRhythmGrid: async ([variant, weekday], store) => {
    const r = await legacyTool<RhythmT>(store, 'get_rhythm');
    const colorOf = new Map(r.areas.map((a) => [a._id, a.colorId]));
    const shown = r.blocks.filter((b) => b.variant === variant && b.weekdays.includes(weekday));
    return {
      key: `${variant}.${weekday}`,
      count: r.blocks.filter((b) => b.variant === variant).length,
      grid: grid(
        shown.map((b) => ({
          id: b._id, busy: false, title: b.title,
          detail: b.intent || (b.weekdays.length > 1 ? [...b.weekdays].sort().map((d) => WEEKDAYS[d].slice(0, 2)).join(' ') : ''),
          tint: areaTint(colorOf.get(b.areaId)), start: b.start, end: b.end, span: span(b.start, b.end),
          done: false, fixed: b.fixed, workout: b.kind === 'workout', movable: true,
        })),
        6 * 60, 23 * 60,
      ),
    };
  },

  planSync: async (_args, store) => {
    const s = await legacyTool<SyncT>(store, 'get_calendar_sync');
    return {
      loaded: true,
      connected: s.connected,
      email: s.email ?? '',
      reconnect: s.status === 'reconnect',
      error: s.error ?? '',
      syncing: s.syncing,
      last: s.lastSyncedAt ? `Last synced ${whenLabel(s.lastSyncedAt)}, ${hm(localDay(s.lastSyncedAt).minutes)}` : '',
    };
  },

  planNotice: async () => notice,

  // --- Bending a date ---
  planStatus: ([date, key, status, title], store) =>
    bend(store, date, status === 'done' ? `${title} done` : status === 'skipped' ? `Skipped ${title}` : `${title} is back on`, 'update_block', { date, key, status }),
  planSwap: ([date, a, b, aTitle, bTitle], store) => bend(store, date, `Swapped ${aTitle} and ${bTitle}`, 'swap_blocks', { date, a, b }),
  planShift: ([date, minutes, fromMin], store) => bend(store, date, `Pushed the rest of the day by ${duration(minutes)}`, 'shift_day', { date, minutes, fromMin }),
  planMode: ([date, mode, nowMin], store) =>
    bend(store, date, mode === 'minimum' ? 'Minimum day. Small wins count.' : mode === 'off' ? 'Day off. Rest well.' : 'Back to the full plan', 'set_day_mode',
      nowMin >= 0 ? { date, mode, nowMin } : { date, mode }),
  planReset: ([date], store) => bend(store, date, 'Day reset to your usual week', 'reset_day', { date }),
  planRemove: ([date, key, title], store) => bend(store, date, `Removed ${title}`, 'remove_block', { date, key }),
  planMove: ([date, key, start, end, title], store) => bend(store, date, `${title} moved to ${span(start, end)}`, 'update_block', { date, key, start, end }),

  planSaveBlock: async ([date, key, title, areaId, start, end, intent, todos, fixed, remindMin, alsoRhythm], store) => {
    const remind = remindMin < 0 ? null : remindMin;
    const clean = todos.filter((t) => t.text.trim()).map((t) => ({ text: t.text.trim(), done: t.done }));
    if (!key) {
      try {
        const made = await legacyTool<string>(store, 'add_block', {
          date, areaId, title: title.trim(), start, end, fixed, ...(intent.trim() ? { intent: intent.trim() } : {}), ...(remind === null ? {} : { remindMin: remind }),
        });
        // add_block takes no steps: the new block's steps follow by its key.
        if (clean.length && typeof made === 'string') await legacyTool(store, 'update_block', { date, key: made, todos: clean });
        say(`Added ${title.trim()}`);
        return ok;
      } catch (e) {
        return failed(e);
      }
    }
    try {
      const day = await legacyTool<DayT>(store, 'get_day_plan', { date });
      const b = day.blocks.find((x) => x.key === key);
      if (!b) return failed(new Error('That block is gone. Pull to refresh.'));
      const workout = b.kind === 'workout';
      const patch: Record<string, unknown> = { date, key };
      if (!workout && title.trim() !== b.title) patch.title = title.trim();
      if (areaId !== b.areaId) patch.areaId = areaId;
      if (start !== b.start || end !== b.end) Object.assign(patch, { start, end });
      if (intent !== (b.intent ?? '')) patch.intent = intent.trim() || null;
      if (JSON.stringify(clean) !== JSON.stringify((b.todos ?? []).map((t) => ({ text: t.text, done: t.done })))) patch.todos = clean;
      if (fixed !== b.fixed) patch.fixed = fixed;
      if (remind !== (b.remindMin ?? null)) patch.remindMin = remind;
      if (alsoRhythm) patch.alsoRhythm = true;
      if (Object.keys(patch).length > 2) await legacyTool(store, 'update_block', patch);
      return ok;
    } catch (e) {
      return failed(e);
    }
  },

  planUndo: async ([id], store) => {
    if (!undoTo || notice.id !== id) return ok;
    const u = undoTo;
    undoTo = null;
    try {
      await legacyTool(store, 'restore_day', { date: u.date, snapshot: u.snapshot });
      say('Undone');
      return ok;
    } catch (e) {
      return failed(e);
    }
  },

  planClose: ([date, skipped, intent, note], store) =>
    plain(store, 'Day closed. Tomorrow is set.', 'close_day', {
      date, skipped, ...(intent.trim() ? { tomorrowIntent: intent.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}),
    }),

  // --- The usual week ---
  planSaveRhythm: ([id, variant, weekdays, start, end, areaId, title, kind, fixed, intent, remindMin], store) =>
    plain(store, '', 'set_rhythm_block', {
      ...(id ? { id } : {}), variant, weekdays, start, end, areaId, title: title.trim(), kind, fixed,
      intent: intent.trim() || null, remindMin: remindMin < 0 ? null : remindMin,
    }),
  planMoveRhythm: async ([id, start, end], store) => {
    try {
      const r = await legacyTool<RhythmT>(store, 'get_rhythm');
      const b = r.blocks.find((x) => x._id === id);
      if (!b) return failed(new Error('That block is gone.'));
      await legacyTool(store, 'set_rhythm_block', {
        id, variant: b.variant, weekdays: b.weekdays, start, end, areaId: b.areaId, title: b.title, kind: b.kind, fixed: b.fixed,
        intent: b.intent ?? null, remindMin: b.remindMin ?? null,
      });
      say(`${b.title} now ${span(start, end)}${b.weekdays.length > 1 ? ` on ${b.weekdays.length} days` : ''}`);
      return ok;
    } catch (e) {
      return failed(e);
    }
  },
  planRemoveRhythm: ([id, title], store) => plain(store, `Removed ${title} from your usual week`, 'remove_rhythm_block', { id }),
  planSaveArea: ([id, name, colorId, archived], store) =>
    plain(store, '', 'set_area', { ...(id ? { id } : {}), name: name.trim(), colorId, ...(id ? { archived } : {}) }),

  planSetup: (_args, store) => plain(store, '', 'setup_planner', {}),
  planSyncNow: (_args, store) => plain(store, 'Syncing with Google Calendar.', 'sync_calendar', {}),
  planStartWorkout: ([programDayId], store) => plain(store, '', 'start_workout', { programDayId }),
};

