// Today's data: the sources screens/today.contract asks for, each answered from Lift's MCP tools
// (convex/core/planner.ts, calendar.ts, whoop.ts, profile.ts, workouts.ts).
//
// Every day-bending write keeps the day's snapshot from just before it (as the web's useUndoable
// does) and records a toast for the Today screen: `todayToast` answers the latest one, so the
// screen that is showing when a write lands (often Today, after a block screen goes back) shows
// "Skipped DSA · Undo", and `todayUndo` puts the day back from that snapshot.
import type { Result, Sources, Store } from '../app.contract.d.ts';
import { addDays, areaTint, dayLabel, isBake, refusal, legacyTool, WEEKDAYS_LONG, ymd } from './core.ts';

type Status = 'planned' | 'done' | 'skipped';
type RawTodo = { text: string; done: boolean };
type RawBlock = {
  key: string; title: string; start: number; end: number; status: Status; kind: 'block' | 'workout' | 'ritual';
  fixed: boolean; intent?: string | null; todos?: RawTodo[]; areaId: string; remindMin?: number | null;
  area?: { _id: string; name: string; colorId: string } | null;
  workout?: { programDayId?: string | null; rest?: boolean; status?: string | null; workoutId?: string | null } | null;
};
type Snapshot = { mode: string; blocks: unknown[] };
type RawDay = {
  date: string; mode: 'normal' | 'minimum' | 'off'; energy: number | null; closedAt: number | null; custom: boolean;
  note: string | null; blocks: RawBlock[]; busy: { start: number; end: number; title: string }[]; snapshot?: Snapshot;
};
type RawArea = { _id: string; name: string; colorId: string; archived?: boolean };

type Block = Result<'todayPlan'>['day']['blocks'][number];
type Day = Result<'todayPlan'>['day'];
type Toast = Result<'todayToast'>;

// What the screen last saw of each date: the snapshot an Undo restores, and the blocks a save
// compares against so only what changed is sent (as the web's BlockSheet does).
const seen = new Map<string, RawDay>();
// The latest write's toast, and the snapshots each Undo can restore.
let toast: Toast = { id: 0, message: '', at: 0, undo: false, error: false };
const undos = new Map<number, { date: string; snapshot: Snapshot }>();

const block = (b: RawBlock): Block => ({
  key: b.key,
  title: b.title,
  start: b.start,
  end: b.end,
  status: b.status,
  kind: b.kind,
  fixed: b.fixed,
  intent: b.intent ?? '',
  todos: (b.todos ?? []).map((t) => ({ text: t.text, done: t.done })),
  areaId: b.areaId,
  areaName: b.area?.name ?? '',
  tint: areaTint(b.area?.colorId),
  remindMin: b.remindMin ?? -1,
  programDayId: b.workout?.programDayId ?? '',
  workoutId: b.workout?.workoutId ?? '',
  workoutStatus: b.workout?.status ?? '',
  rest: !!b.workout?.rest,
  // Keys of one-off blocks start with "x"; the rest come from the Rhythm.
  rhythm: !b.key.startsWith('x'),
  busy: false,
});

/** Another Google Calendar event that day, as an agenda item (drawn dashed, not tappable). */
const busyItem = (x: { start: number; end: number; title: string }, i: number): Block => ({
  key: `busy-${i}-${x.start}`, title: x.title, start: x.start, end: x.end, status: 'planned', kind: 'block', fixed: false,
  intent: '', todos: [], areaId: '', areaName: '', tint: 'edge', remindMin: -1, programDayId: '', workoutId: '',
  workoutStatus: '', rest: false, rhythm: false, busy: true,
});

function day(d: RawDay | null, date: string): Day {
  const { weekday } = ymd(date);
  const blocks = (d?.blocks ?? []).slice().sort((a, b) => a.start - b.start).map(block);
  const busy = (d?.busy ?? []).map(busyItem);
  return {
    date,
    label: dayLabel(date),
    weekday: WEEKDAYS_LONG[weekday],
    mode: d?.mode ?? 'normal',
    energy: d?.energy ?? 0,
    closed: !!d?.closedAt,
    custom: !!d?.custom,
    note: d?.note ?? '',
    blocks,
    busy,
    // The agenda's rows: blocks and other calendar events, in time order.
    items: [...blocks, ...busy].sort((a, b) => a.start - b.start),
  };
}

async function readDay(store: Store, date: string): Promise<RawDay> {
  const d = await legacyTool<RawDay>(store, 'get_day_plan', { date });
  seen.set(date, d);
  return d;
}

/** Run one day-bending write, keep the snapshot from before it, and leave a toast for Today. */
async function bend(store: Store, date: string, now: number, message: string, run: () => Promise<unknown>): Promise<Result<'todayAct'>> {
  let snapshot = seen.get(date)?.snapshot;
  try {
    if (!snapshot) snapshot = (await readDay(store, date)).snapshot;
  } catch (e) {
    if (isBake(e)) throw e;
  }
  try {
    const res = (await run()) as { skipped?: string[] } | null;
    const skipped = res?.skipped?.length
      ? ` ${res.skipped.length === 1 ? `“${res.skipped[0]}” didn’t fit and was skipped.` : `${res.skipped.length} blocks didn’t fit and were skipped.`}`
      : '';
    const id = toast.id + 1;
    if (snapshot) undos.set(id, { date, snapshot });
    toast = { id, message: message + skipped, at: now, undo: !!snapshot, error: false };
    return { ok: true, error: '' };
  } catch (e) {
    if (isBake(e)) throw e;
    const error = (e as Error).message || 'Could not save. Check your connection.';
    toast = { id: toast.id + 1, message: error, at: now, undo: false, error: true };
    return refusal(error);
  }
}

/** A plain write with a toast (no Undo). */
async function say(store: Store, now: number, message: string, run: () => Promise<unknown>): Promise<Result<'todayAct'>> {
  try {
    await run();
    if (message) toast = { id: toast.id + 1, message, at: now, undo: false, error: false };
    return { ok: true, error: '' };
  } catch (e) {
    if (isBake(e)) throw e;
    const error = (e as Error).message || 'Could not save. Check your connection.';
    toast = { id: toast.id + 1, message: error, at: now, undo: false, error: true };
    return refusal(error);
  }
}

export const sources: Pick<Sources,
  'todayPlan' | 'todayWeek' | 'todayWhoop' | 'todayCalendar' | 'todayToast' | 'todayAct' | 'todayUndo' | 'todayCheckIn'
  | 'todaySaveBlock' | 'todayAddBlock' | 'todayToggleStep' | 'todayCloseDay' | 'todayStartWorkout'
  | 'todayScreenLink' | 'todayScreenSend' | 'todayConnectCalendar'> = {
  // Today and tomorrow, the areas (none yet: the planner isn't set up) and the clock face.
  todayPlan: async ([date, tomorrow], store) => {
    type Rhythm = { areas: RawArea[] };
    type Profile = { profile?: { clockFace?: string | null } | null };
    const [rhythm, today, next, me] = await Promise.all([
      legacyTool<Rhythm>(store, 'get_rhythm'),
      readDay(store, date),
      readDay(store, tomorrow).catch((e) => { if (isBake(e)) throw e; return null; }),
      legacyTool<Profile>(store, 'get_profile').catch((e) => { if (isBake(e)) throw e; return null; }),
    ]);
    return {
      ready: true,
      face: me?.profile?.clockFace ?? 'classic',
      areas: rhythm.areas.map((a) => ({ id: a._id, name: a.name, colorId: a.colorId, tint: areaTint(a.colorId), archived: !!a.archived })),
      day: day(today, date),
      next: day(next, tomorrow),
    };
  },

  todayWeek: async ([start, today, nowMin], store) => {
    type W = { scoreboard: { areaId: string; name: string; colorId: string; doneMin: number; plannedMin: number }[] };
    const w = await legacyTool<W>(store, 'get_week_plan', { start, today, nowMin });
    return w.scoreboard
      .filter((r) => r.plannedMin > 0)
      .map((r) => ({ areaId: r.areaId, name: r.name, tint: areaTint(r.colorId), doneMin: r.doneMin, plannedMin: r.plannedMin }));
  },

  // WHOOP's readiness for the date: recovery, sleep and strain (none when it isn't linked).
  todayWhoop: async ([date], store) => {
    type D = { date: string; recovery?: number | null; sleepHours?: number | null; sleepPerformance?: number | null; strain?: number | null; hrvMs?: number | null; restingHr?: number | null };
    type W = { status?: string; days?: D[] };
    const w = await legacyTool<W>(store, 'get_whoop', { from: addDays(date, -1), to: date });
    const d = (w.days ?? []).find((x) => x.date === date) ?? null;
    const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : -1);
    return {
      connected: w.status !== 'disconnected',
      has: !!d && (n(d.recovery) >= 0 || n(d.sleepHours) >= 0),
      recovery: n(d?.recovery),
      sleepHours: n(d?.sleepHours),
      sleepPerformance: n(d?.sleepPerformance),
      strain: n(d?.strain),
      hrv: n(d?.hrvMs),
      restingHr: n(d?.restingHr),
    };
  },

  todayCalendar: async (_args, store) => {
    type C = { connected?: boolean; error?: string | null; status?: string; syncing?: boolean };
    const c = await legacyTool<C>(store, 'get_calendar_sync');
    return { connected: !!c.connected, attention: !!c.error || c.status === 'reconnect', syncing: !!c.syncing };
  },

  todayToast: async () => toast,

  // done / skip / back on, +15, push the day, minimum / off / normal, reset, swap, delete.
  todayAct: async ([kind, date, key, other, n, message, now], store) => {
    switch (kind) {
      case 'status': return bend(store, date, now, message, () => legacyTool(store, 'update_block', { date, key, status: other }));
      case 'extend': return bend(store, date, now, message, () => legacyTool(store, 'extend_block', { date, key, minutes: n }));
      case 'shift': return bend(store, date, now, message, () => legacyTool(store, 'shift_day', { date, minutes: n, fromMin: Number(other) }));
      case 'mode': return bend(store, date, now, message, () => legacyTool(store, 'set_day_mode', { date, mode: other, ...(n >= 0 ? { nowMin: n } : {}) }));
      case 'reset': return bend(store, date, now, message, () => legacyTool(store, 'reset_day', { date }));
      case 'swap': return bend(store, date, now, message, () => legacyTool(store, 'swap_blocks', { date, a: key, b: other }));
      case 'remove': return bend(store, date, now, message, () => legacyTool(store, 'remove_block', { date, key }));
      default: return refusal(`Unknown change ${kind}`);
    }
  },

  todayUndo: async ([id, now], store) => {
    const u = undos.get(id);
    if (!u) return refusal('Nothing to undo.');
    undos.delete(id);
    return say(store, now, 'Undone', () => legacyTool(store, 'restore_day', { date: u.date, snapshot: u.snapshot }));
  },

  todayCheckIn: async ([date, energy, now], store) => say(store, now, '', () => legacyTool(store, 'check_in', { date, energy })),

  // Save the block screen: only what changed is sent, as the web does.
  todaySaveBlock: async ([date, key, title, areaId, start, end, intent, todos, fixed, remindMin, alsoRhythm, now], store) => {
    const was = seen.get(date)?.blocks.find((b) => b.key === key);
    if (!was) return refusal('That block changed. Go back and try again.');
    const patch: Record<string, unknown> = { date, key };
    if (was.kind !== 'workout' && title.trim() !== was.title) patch.title = title.trim();
    if (areaId !== was.areaId) patch.areaId = areaId;
    if (start !== was.start || end !== was.end) Object.assign(patch, { start, end });
    if (intent.trim() !== (was.intent ?? '')) patch.intent = intent.trim() || null;
    const steps = todos.map((t) => ({ text: t.text, done: t.done }));
    if (JSON.stringify(steps) !== JSON.stringify((was.todos ?? []).map((t) => ({ text: t.text, done: t.done })))) patch.todos = steps;
    if (fixed !== was.fixed) patch.fixed = fixed;
    if (remindMin !== (was.remindMin ?? -1)) patch.remindMin = remindMin < 0 ? null : remindMin;
    if (alsoRhythm) patch.alsoRhythm = true;
    if (Object.keys(patch).length <= 2) return { ok: true, error: '' };
    return say(store, now, alsoRhythm ? 'Saved, and your usual week too' : 'Saved', () => legacyTool(store, 'update_block', patch));
  },

  todayAddBlock: async ([date, areaId, title, start, end, intent, todos, fixed, remindMin, now], store) =>
    say(store, now, `Added ${title.trim()}`, async () => {
      const key = await legacyTool<string>(store, 'add_block', {
        date, areaId, title: title.trim(), start, end, fixed,
        ...(intent.trim() ? { intent: intent.trim() } : {}),
        ...(remindMin >= 0 ? { remindMin } : {}),
      });
      if (todos.length && typeof key === 'string') {
        await legacyTool(store, 'update_block', { date, key, todos: todos.map((t) => ({ text: t.text, done: t.done })) });
      }
    }),

  // Tick one of a block's steps (the web's NowCard checklist).
  todayToggleStep: async ([date, key, index], store) => {
    const was = seen.get(date)?.blocks.find((b) => b.key === key);
    if (!was?.todos) return refusal('That block changed.');
    const todos = was.todos.map((t, i) => (i === index ? { text: t.text, done: !t.done } : { text: t.text, done: t.done }));
    was.todos = todos;
    try {
      await legacyTool(store, 'update_block', { date, key, todos });
      return { ok: true, error: '' };
    } catch (e) {
      if (isBake(e)) throw e;
      return refusal((e as Error).message);
    }
  },

  todayCloseDay: async ([date, skipped, intent, note, now], store) =>
    say(store, now, 'Day closed. Tomorrow is set.', () =>
      legacyTool(store, 'close_day', { date, skipped, ...(intent.trim() ? { tomorrowIntent: intent.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) })),

  todayStartWorkout: async ([programDayId], store) => {
    try {
      await legacyTool(store, 'start_workout', { programDayId });
      return { ok: true, error: '' };
    } catch (e) {
      if (isBake(e)) throw e;
      return refusal((e as Error).message || 'Could not start the workout.');
    }
  },

  // The display screen (a wall or TV view of the plan) and what the remote has it showing.
  todayScreenLink: async (_args, store) => {
    type L = {
      url: string; mode: string | null; cycleSec: number | null; dim: boolean; note: string | null; noteTone: string | null;
      noteSince: number | null; noteUntil: number | null; fullscreen: boolean; seenAt: number | null; seenMode: string | null; seenFullscreen: boolean;
    } | null;
    const l = await legacyTool<L>(store, 'get_screen_link');
    return {
      has: !!l,
      url: l?.url ?? '',
      mode: l?.mode ?? '',
      cycleSec: l?.cycleSec ?? -1,
      dim: !!l?.dim,
      note: l?.note ?? '',
      noteTone: l?.noteTone ?? 'custom',
      noteSince: l?.noteSince ?? 0,
      noteUntil: l?.noteUntil ?? 0,
      fullscreen: !!l?.fullscreen,
      seenAt: l?.seenAt ?? 0,
      seenMode: l?.seenMode ?? '',
      seenFullscreen: !!l?.seenFullscreen,
    };
  },

  // One remote command: mode, cycle (n seconds, -1 off), dim, fullscreen, reload, note (text,
  // tone, until epoch ms or 0), clear, create (a new link), revoke.
  todayScreenSend: async ([op, text, n, flag, tone, now], store) => {
    switch (op) {
      case 'create': return say(store, now, 'Screen link ready', () => legacyTool(store, 'create_screen_link'));
      case 'revoke': return say(store, now, 'Screen link turned off', () => legacyTool(store, 'revoke_screen_link'));
      case 'reload': return say(store, now, 'Reloading the screen', () => legacyTool(store, 'control_screen', { reload: true }));
      case 'mode': return say(store, now, '', () => legacyTool(store, 'control_screen', { mode: text }));
      case 'cycle': return say(store, now, '', () => legacyTool(store, 'control_screen', { cycleSec: n < 0 ? null : n }));
      case 'dim': return say(store, now, '', () => legacyTool(store, 'control_screen', { dim: flag }));
      case 'fullscreen': return say(store, now, '', () => legacyTool(store, 'control_screen', { fullscreen: flag }));
      case 'note': return say(store, now, '', () => legacyTool(store, 'control_screen', { note: text, noteTone: tone, noteUntil: n > 0 ? n : null }));
      case 'clear': return say(store, now, '', () => legacyTool(store, 'control_screen', { note: null }));
      default: return refusal(`Unknown command ${op}`);
    }
  },

  // A Google sign-in link that connects the calendar (opened in the in-app browser).
  todayConnectCalendar: async ([timezone], store) => {
    try {
      const r = await legacyTool<{ url: string }>(store, 'connect_google_calendar', timezone ? { timezone } : {});
      return { ok: true, error: '', url: r.url };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: (e as Error).message || 'Could not open Google. Try again shortly.', url: '' };
    }
  },
};
