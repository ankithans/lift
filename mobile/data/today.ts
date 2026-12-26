// Today's data: what screens/today.contract asks for beyond the planner's own sources
// (data/plan.ts): the day as an agenda and a clock, the clock face, the week per area, WHOOP's
// readiness, the morning check-in and whether the display screen is live.
import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources, Write } from '../app.contract.d.ts';
import { addDays, api, areaTint, dayLabel, read, WEEKDAYS_LONG, write, ymd } from './core.ts';
import { remember, tickStep } from './plan.ts';
import { screenHosted } from './settings.ts';
import { withoutCopies } from './shared.gen.ts';

type RawDay = FunctionReturnType<typeof api.planner.day>;
type RawBlock = RawDay['blocks'][number];
type Day = Result<'todayDay'>;
type Block = Day['blocks'][number];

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
  key: `busy-${i}-${x.start}`,
  title: x.title,
  start: x.start,
  end: x.end,
  status: 'planned',
  kind: 'block',
  fixed: false,
  intent: '',
  todos: [],
  areaId: '',
  areaName: '',
  tint: 'edge',
  remindMin: -1,
  programDayId: '',
  workoutId: '',
  workoutStatus: '',
  rest: false,
  rhythm: false,
  busy: true,
});

const agendaOf = (blocks: Block[], busy: Block[]) => [...blocks, ...busy].sort((a, b) => a.start - b.start);

export function shapeDay(d: RawDay): Day {
  const blocks = d.blocks
    .slice()
    .sort((a, b) => a.start - b.start)
    .map(block);
  const busy = d.busy.map(busyItem);
  return {
    date: d.date,
    label: dayLabel(d.date),
    weekday: WEEKDAYS_LONG[ymd(d.date).weekday],
    mode: d.mode,
    energy: d.energy ?? 0,
    closed: d.closedAt !== null,
    custom: d.custom,
    note: d.note ?? '',
    blocks,
    busy,
    items: agendaOf(blocks, busy),
  };
}

function changeBlock(day: Day, key: string, change: (b: Block) => Block): Day {
  const blocks = day.blocks.map((b) => (b.key === key ? change(b) : b));
  const busy = withoutCopies(day.busy, blocks);
  return { ...day, blocks, busy, items: agendaOf(blocks, busy) };
}

export const overlays = {
  todayDay: (_args: unknown, answer: Day, writes: readonly Write[]): Day =>
    writes.reduce((day, sent) => {
      if (sent.source !== 'planStatus' && sent.source !== 'planTickStep') return day;
      if (sent.answered || sent.reply?.ok === false || sent.args[0] !== day.date) return day;
      if (sent.source === 'planStatus') {
        const [, key, status] = sent.args;
        return changeBlock(day, key, (b) => ({ ...b, status }));
      }
      const [, key, index, text, done] = sent.args;
      return changeBlock(day, key, (b) => ({ ...b, todos: tickStep(b.todos, index, text, done) ?? b.todos }));
    }, answer),
};

export const sources: Pick<
  Sources,
  'todayDay' | 'todayFace' | 'todayWeek' | 'todayWhoop' | 'todayCheckIn' | 'todayScreenLink'
> = {
  // One date as Today draws it: its blocks, other calendar events, and the two in time order.
  todayDay: ([date, rev]) =>
    read(rev, api.planner.day, { date }, (d) => {
      remember(d);
      return shapeDay(d);
    }),

  // The face picked in Settings → Clock style.
  todayFace: ([rev]) => read(rev, api.profile.me, {}, (me) => ({ face: me?.profile?.clockFace ?? 'classic' })),

  todayWeek: ([start, today, nowMin, rev]) =>
    read(rev, api.planner.week, { start, today, nowMin }, (w) =>
      w.scoreboard
        .filter((r) => r.plannedMin > 0)
        .map((r) => ({
          areaId: r.areaId,
          name: r.name,
          tint: areaTint(r.colorId),
          doneMin: r.doneMin,
          plannedMin: r.plannedMin,
        })),
    ),

  // WHOOP's readiness for the date: recovery, sleep and strain (none when it isn't linked).
  todayWhoop: ([date, rev]) =>
    read(rev, api.whoop.summary, { from: addDays(date, -1), to: date }, (w) => {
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

  // The display screen and what the remote has it showing, at the view's clock in epoch minutes.
  todayScreenLink: ([rev, minute]) =>
    read(rev, api.screen.myLink, {}, (l) => ({
      has: !!l,
      url: l?.url ?? '',
      mode: l?.mode ?? '',
      cycleSec: l?.cycleSec ?? -1,
      cycleModes: l?.cycleModes ?? [],
      brightness: l?.brightness ?? -1,
      hostBrightness: l?.hostBrightness ?? -1,
      hosted: screenHosted(l, minute),
      theme: l?.theme ?? 'dark',
      note: l?.note ?? '',
      noteTone: l?.noteTone ?? 'custom',
      noteSince: l?.noteSince ?? 0,
      noteUntil: l?.noteUntil ?? 0,
      fullscreen: !!l?.fullscreen,
      seenAt: l?.seenAt ?? 0,
      seenMode: l?.seenMode ?? '',
      seenFullscreen: !!l?.seenFullscreen,
    })),
};
