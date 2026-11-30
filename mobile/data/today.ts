// Today's data: what screens/today.contract asks for beyond the planner's own sources
// (data/plan.ts): the day as an agenda and a clock, the clock face, the week per area, WHOOP's
// readiness, the morning check-in and the display screen's remote.
import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import { act, addDays, api, areaTint, dayLabel, explain, isBake, mutate, ok, read, refusal, WEEKDAYS_LONG, write, ymd, type Reply } from './core.ts';
import { remember } from './plan.ts';

type RawDay = FunctionReturnType<typeof api.planner.day>;
type RawBlock = RawDay['blocks'][number];
type Block = Result<'todayDay'>['blocks'][number];
type Toast = Result<'todayToast'>;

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

// The remote's last command, for its toast ("Screen link ready"). Set before the command is sent:
// its reply arrives in the commit that shows it, where `todayToast` is asked again.
let toast: Toast = { id: 0, message: '', undo: false, error: false };
async function say(message: string, run: () => Promise<unknown>): Promise<Reply> {
  const was = toast;
  if (message) toast = { id: toast.id + 1, message, undo: false, error: false };
  try {
    await run();
    return ok;
  } catch (e) {
    if (isBake(e)) throw e;
    const error = explain(e).message;
    toast = message ? was : toast;
    return refusal(error);
  }
}
const screen = (args: Parameters<typeof mutate<typeof api.native.screenControl>>[1]) => () => mutate(api.native.screenControl, args);

export const sources: Pick<Sources,
  'todayDay' | 'todayFace' | 'todayWeek' | 'todayWhoop' | 'todayCheckIn' | 'todayToast' | 'todayScreenLink' | 'todayScreenSend'> = {
  // One date as Today draws it: its blocks, other calendar events, and the two in time order.
  todayDay: ([date, rev]) => read(rev, api.planner.day, { date }, (d) => {
    remember(d);
    const blocks = d.blocks.slice().sort((a, b) => a.start - b.start).map(block);
    const busy = d.busy.map(busyItem);
    return {
      date,
      label: dayLabel(date),
      weekday: WEEKDAYS_LONG[ymd(date).weekday],
      mode: d.mode,
      energy: d.energy ?? 0,
      closed: d.closedAt !== null,
      custom: d.custom,
      note: d.note ?? '',
      blocks,
      busy,
      items: [...blocks, ...busy].sort((a, b) => a.start - b.start),
    };
  }),

  // The face picked in Settings → Clock style.
  todayFace: ([rev]) => read(rev, api.profile.me, {}, (me) => ({ face: me?.profile?.clockFace ?? 'classic' })),

  todayWeek: ([start, today, nowMin, rev]) => read(rev, api.planner.week, { start, today, nowMin }, (w) => w.scoreboard
    .filter((r) => r.plannedMin > 0)
    .map((r) => ({ areaId: r.areaId, name: r.name, tint: areaTint(r.colorId), doneMin: r.doneMin, plannedMin: r.plannedMin }))),

  // WHOOP's readiness for the date: recovery, sleep and strain (none when it isn't linked).
  todayWhoop: ([date, rev]) => read(rev, api.native.whoopSummary, { from: addDays(date, -1), to: date }, (w) => {
    const d = w.days.find((x) => x.date === date) ?? null;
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
  }),

  todayCheckIn: ([date, energy]) => write(api.planner.checkIn, { date, energy }),

  todayToast: () => toast,

  // The display screen (a wall or TV view of the plan) and what the remote has it showing.
  todayScreenLink: ([rev]) => read(rev, api.native.screenLink, {}, (l) => ({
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
  })),

  // One remote command: mode, cycle (n seconds, -1 off), dim, fullscreen, reload, note (text,
  // tone, until epoch ms or 0), clear, create (a new link), revoke.
  todayScreenSend: async ([op, text, n, flag, tone]) => {
    const mode = text === 'day' ? 'day' : text === 'week' ? 'week' : 'clock';
    const noteTone = tone === 'focus' || tone === 'call' || tone === 'gym' || tone === 'dnd' ? tone : 'custom';
    switch (op) {
      case 'create': return say('Screen link ready', () => act(api.native.screenLinkCreate, {}));
      case 'revoke': return say('Screen link turned off', () => mutate(api.native.screenLinkRevoke, {}));
      case 'reload': return say('Reloading the screen', screen({ reload: true }));
      case 'mode': return say('', screen({ mode }));
      case 'cycle': return say('', screen({ cycleSec: n < 0 ? null : n }));
      case 'dim': return say('', screen({ dim: flag }));
      case 'fullscreen': return say('', screen({ fullscreen: flag }));
      case 'note': return say('', screen({ note: text, noteTone, noteUntil: n > 0 ? n : null }));
      case 'clear': return say('', screen({ note: null }));
      default: return refusal(`Unknown command ${op}`);
    }
  },
};
