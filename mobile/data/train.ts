// Train's data: the week (programs.week), a day's preview (programs.day), the program editor
// (programs.active and its edits), one-off days (programs.overrideDay / clearOverride), the week's
// WHOOP (whoop.summary), starting a workout (workouts.start) and choosing a program
// (programs.templates, startFromTemplate, createEmpty). Reads are live (`read` at the root's `rev`);
// the view passes today's date key, as sources may not read the clock.
import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import {
  addDays,
  api,
  dayKeyOf,
  explain,
  hoursMinutes,
  isBake,
  localDay,
  midnightOf,
  MONTHS,
  mutate,
  pad2,
  read,
  replyOf,
  thousands,
  WEEKDAYS,
  WEEKDAYS_LONG,
  write,
  ymd,
} from './core.ts';
import { startWorkout } from './start.ts';

type Week = FunctionReturnType<typeof api.programs.week>;
type WeekDay = Week['days'][number];
type ProgramDay = FunctionReturnType<typeof api.programs.day>;
type Whoop = FunctionReturnType<typeof api.whoop.summary>;
/** A logged set, as the program's `last` and the library's sessions carry one. */
type SetLike = { weightKg?: number | null; reps?: number | null; durationSec?: number | null };

const LB_PER_KG = 2.20462262185;
const dayId = (id: string) => id as Id<'programDays'>;
const slot = (id: string) => id as Id<'programExercises'>;

/** Two answers combined in the same turn when both are at hand, so a change stays one commit. */
function both<A, B, T>(a: A | Promise<A>, b: B | Promise<B>, f: (a: A, b: B) => T): T | Promise<T> {
  return a instanceof Promise || b instanceof Promise ? Promise.all([a, b]).then(([x, y]) => f(x, y)) : f(a, b);
}
/** An answer that may fail without failing the resource it is part of. */
function orNull<T>(ask: () => T | Promise<T>): T | null | Promise<T | null> {
  const none = (e: unknown) => {
    if (isBake(e)) throw e;
    return null;
  };
  try {
    const v = ask();
    return v instanceof Promise ? v.catch(none) : v;
  } catch (e) {
    return none(e);
  }
}

// --- Formatting, as the web's src/lib/format.ts ------------------------------------------------

/** "1:30" for 90 s. */
const clockText = (sec: number) => {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${pad2(s % 60)}`;
};
/** "6–10", "8". */
const repsText = (lo: number, hi: number) =>
  !lo && !hi ? '' : lo && hi && lo !== hi ? `${lo}–${hi}` : String(hi || lo);
/** "58 min", "1h 4m". */
const durationText = (sec: number) => {
  const s = Math.max(0, Math.round(sec)),
    h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : m ? `${m} min` : '<1 min';
};
const num = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
const weightText = (kg: number, unit: string) =>
  num(unit === 'lb' ? Math.round(kg * LB_PER_KG * 2) / 2 : Math.round(kg * 100) / 100);
const setText = (s: SetLike, tracking: string, unit: string) => {
  if (tracking === 'duration' || (s.durationSec && !s.reps)) return `${num(s.durationSec ?? 0)}s`;
  const reps = s.reps ?? '—';
  if (tracking === 'reps') return `${reps}`;
  if (!s.weightKg) return `BW×${reps}`;
  return `${tracking === 'weighted_bodyweight' ? '+' : ''}${weightText(s.weightKg, unit)}×${reps}`;
};
/** "8 Oct" for an instant, in the person's zone. */
const shortDate = (ms: number) => {
  const { d, m } = localDay(ms);
  return `${d} ${MONTHS[m - 1]}`;
};
/** "Monday 30 Nov" for a date key. */
const longDate = (date: string) => {
  const { d, m, weekday } = ymd(date);
  return `${WEEKDAYS_LONG[weekday]} ${d} ${MONTHS[m - 1]}`;
};
/** "23–29 Nov", "29 Nov – 5 Dec". */
function rangeText(first: string, last: string) {
  const a = ymd(first),
    b = ymd(last);
  return a.m === b.m ? `${a.d}–${b.d} ${MONTHS[a.m - 1]}` : `${a.d} ${MONTHS[a.m - 1]} – ${b.d} ${MONTHS[b.m - 1]}`;
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The first day of the week `offset` weeks from the one holding `today`. */
function weekStart(today: string, weekStartsOn: number, offset: number) {
  const back = (ymd(today).weekday - weekStartsOn + 7) % 7;
  return addDays(today, -back + 7 * offset);
}

/** Done, in-progress and past days can't move: they happened. One-off days belong to their date. */
const movable = (d: WeekDay, today: string) =>
  !d.usual && d.status !== 'done' && d.status !== 'active' && d.date >= today;

// --- The shapes ---------------------------------------------------------------------------------

type TrainDay = Result<'trainWeek'>['days'][number];
function weekOf(week: Week, joinedAt: number, first: string, today: string): Result<'trainWeek'> {
  // Days before the account existed are plain, neither "missed" nor "upcoming".
  const joinedDay = joinedAt ? dayKeyOf(joinedAt) : '';
  const days: TrainDay[] = week.days.map((d, index) => {
    const rest = !d.planned || d.planned.kind === 'rest';
    const status = d.date < joinedDay && d.status !== 'done' ? 'before' : d.status;
    const stats = d.workout?.stats;
    const detail =
      d.workout && stats
        ? `${durationText(stats.durationSec)} · ${plural(stats.sets, 'set', 'sets')} · ${thousands(stats.volumeKg)} kg`
        : rest || !d.planned
          ? ''
          : d.planned.exerciseCount
            ? `${plural(d.planned.exerciseCount, 'exercise', 'exercises')} · ~${d.planned.estimatedMinutes} min`
            : 'No exercises yet';
    const { d: dn, weekday } = ymd(d.date);
    const planTitle = rest || !d.planned ? 'Rest' : d.planned.title;
    return {
      index,
      date: d.date,
      weekday,
      short: WEEKDAYS[weekday],
      num: String(dn),
      long: WEEKDAYS_LONG[weekday],
      isToday: d.isToday,
      status,
      plannedId: d.planned?._id ?? '',
      rest,
      title: d.workout?.title ?? planTitle,
      planTitle,
      detail,
      oneOff: d.usual !== null,
      workoutId: d.workout?._id ?? '',
      workoutDone: d.workout?.status === 'completed',
      movable: movable(d, today),
    };
  });
  const planned = days.filter((d) => !d.rest && d.status !== 'before').length;
  const done = days.filter((d) => d.status === 'done').length;

  // Today's hero (only meaningful for this week).
  const ti = days.findIndex((d) => d.isToday);
  const t = ti >= 0 ? week.days[ti] : null;
  let heroKind = 'none',
    heroTitle = '',
    heroSupport = '',
    heroDayId = '',
    heroWorkoutId = '',
    nextId = '',
    nextTitle = '';
  if (t) {
    const p = t.planned;
    if (t.status === 'done' && t.workout) {
      heroKind = 'done';
      heroTitle = t.workout.title;
      heroWorkoutId = t.workout._id;
      heroSupport = t.workout.stats
        ? `Done · ${durationText(t.workout.stats.durationSec)} · ${plural(t.workout.stats.sets, 'set', 'sets')}`
        : 'Done';
    } else if (!p || p.kind === 'rest') {
      heroKind = 'rest';
      heroTitle = 'Rest day';
      const next = week.days.slice(ti + 1).find((d) => d.planned?.kind === 'workout');
      if (next?.planned) {
        nextId = next.planned._id;
        nextTitle = next.planned.title;
      }
      heroSupport = next?.planned
        ? `Up next · ${next.planned.title} · ${WEEKDAYS_LONG[ymd(next.date).weekday]}`
        : 'No more workouts planned this week.';
    } else {
      heroKind = 'start';
      heroTitle = p.title;
      heroDayId = p._id;
      heroSupport = `${plural(p.exerciseCount, 'exercise', 'exercises')} · about ${p.estimatedMinutes} min${t.usual ? ' · just today' : ''}`;
    }
  }
  return {
    hasProgram: week.program !== null,
    programName: week.program?.name ?? '',
    range: rangeText(first, addDays(first, 6)),
    summary: planned ? `${done} of ${planned} sessions` : '',
    todayLabel: `${WEEKDAYS[ymd(today).weekday]} ${ymd(today).d} ${MONTHS[ymd(today).m - 1]}`,
    days,
    heroKind,
    heroTitle,
    heroSupport,
    heroDayId,
    heroWorkoutId,
    nextId,
    nextTitle,
  };
}

function whoopOf(w: Whoop, todays: Whoop | null, first: string, today: string): Result<'trainWhoop'> {
  const last = addDays(first, 6);
  const none = {
    connected: false,
    label: '',
    avgRecovery: '—',
    avgStrain: '—',
    avgSleep: '—',
    heroRecovery: -1,
    heroBand: 'muted',
    heroLine: '',
    days: [],
  };
  if (w.status === 'disconnected') return none;
  const val = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? n : null);
  const band = (n: number | null) => (n === null ? 'muted' : n >= 67 ? 'success' : n >= 34 ? 'warning' : 'danger');
  const sleep = (hours: number | null) => {
    if (hours === null) return '—';
    const { h, m } = hoursMinutes(hours * 60);
    return `${h}h ${m}m`;
  };
  const avg = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x !== null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(first, i);
    const d = w.days.find((x) => x.date === date);
    const rec = val(d?.recovery),
      str = val(d?.strain),
      slp = val(d?.sleepHours);
    const future = date > today;
    return {
      date,
      letter: WEEKDAYS[ymd(date).weekday].slice(0, 1),
      isToday: date === today,
      future,
      recovery: rec === null ? -1 : Math.round(rec),
      band: band(rec),
      strain: str ?? -1,
      line:
        future || !d
          ? ''
          : `${rec === null ? '—' : `${Math.round(rec)}%`} · strain ${str === null ? '—' : str.toFixed(1)}${date === today ? ' so far' : ''} · ${sleep(slp)} sleep`,
    };
  });
  const past = w.days.filter((d) => d.date >= first && d.date <= last && d.date <= today);
  const r = avg(past.map((d) => val(d.recovery))),
    st = avg(past.map((d) => val(d.strain))),
    sl = avg(past.map((d) => val(d.sleepHours)));
  const t = (todays ?? w).days.find((d) => d.date === today);
  const tr = val(t?.recovery);
  const advice =
    tr === null
      ? t?.recoveryState === 'UNSCORABLE'
        ? 'not enough data'
        : 'score pending'
      : tr <= 33
        ? 'consider a lighter session'
        : tr < 67
          ? 'keep 2–3 reps in reserve'
          : 'follow your plan';
  return {
    connected: true,
    label: first > today ? 'WHOOP · upcoming week' : last < today ? 'WHOOP · week summary' : 'WHOOP · week so far',
    avgRecovery: r === null ? '—' : `${Math.round(r)}%`,
    avgStrain: st === null ? '—' : st.toFixed(1),
    avgSleep: sleep(sl),
    heroRecovery: tr === null ? -1 : Math.round(tr),
    heroBand: band(tr),
    heroLine: `${tr === null ? '—' : `${Math.round(tr)}%`} recovery · ${advice}`,
    days,
  };
}

function dayOf(day: ProgramDay, today: string, unit: string): Result<'trainDay'> {
  // A one-off day belongs to its date; a weekly day to its next occurrence.
  const at = day.date ?? (day.weekday !== undefined ? addDays(today, (day.weekday - ymd(today).weekday + 7) % 7) : '');
  const when = at ? longDate(at) : '';
  const exercises = day.exercises.map((e, i) => {
    const prev = day.exercises[i - 1],
      next = day.exercises[i + 1];
    const inGroup = !!(e.group && (prev?.group === e.group || next?.group === e.group));
    let k = 0;
    if (inGroup) for (let j = i - 1; j >= 0 && day.exercises[j].group === e.group; j--) k++;
    const letter = inGroup ? String.fromCharCode(65 + k) : '';
    const rounds =
      letter === 'A' ? Math.max(...day.exercises.filter((x) => x.group === e.group).map((x) => x.sets)) : 0;
    const reps = repsText(e.repLow, e.repHigh);
    return {
      id: e._id,
      exerciseId: e.exercise._id,
      slug: e.exercise.slug,
      name: e.exercise.name,
      thumb: e.exercise.thumbnailUrl ?? '',
      plan: `${plural(e.sets, 'set', 'sets')}${reps ? ` · ${reps} reps` : ''} · rest ${clockText(e.restSec)}`,
      letter,
      rounds,
      last: e.last?.sets.length
        ? `Last: ${e.last.sets.map((s) => setText(s, e.exercise.tracking, unit)).join(' · ')}${e.last.at ? ` · ${shortDate(e.last.at)}` : ''}`
        : '',
    };
  });
  return {
    id: day._id,
    title: day.title,
    rest: day.kind === 'rest',
    oneOff: !!day.date,
    date: at,
    when,
    eyebrow: day.date ? `${when} only` : when || 'Workout',
    usualDay: day.date ? when : day.weekday !== undefined ? WEEKDAYS_LONG[day.weekday] : '—',
    subtitle: `${plural(day.exercises.length, 'exercise', 'exercises')} · ${plural(day.totalSets, 'set', 'sets')} · about ${day.estimatedMinutes} min`,
    totalSets: day.totalSets,
    exercises,
    targets: day.targets.map((t) => ({ group: t.group, share: t.share, pct: `${Math.round(t.share * 100)}%` })),
  };
}

function planDayOf(d: ProgramDay): Result<'trainProgram'>['days'][number] {
  const wd = d.weekday ?? -1;
  return {
    id: d._id,
    label: d.date ? `${ymd(d.date).d} ${MONTHS[ymd(d.date).m - 1]}` : wd >= 0 ? WEEKDAYS[wd] : '—',
    long: d.date ? longDate(d.date) : wd >= 0 ? WEEKDAYS_LONG[wd] : d.title,
    title: d.kind === 'rest' ? 'Rest' : d.title,
    name: d.title,
    rest: d.kind === 'rest',
    oneOff: !!d.date,
    weekday: wd,
    detail:
      d.kind === 'rest'
        ? ''
        : d.exercises.length
          ? `${plural(d.exercises.length, 'exercise', 'exercises')} · ~${d.estimatedMinutes} min`
          : 'No exercises yet',
    exercises: d.exercises.map((s, i) => {
      const prev = d.exercises[i - 1],
        next = d.exercises[i + 1];
      const grouped = !!(s.group && d.exercises.filter((x) => x.group === s.group).length > 1);
      return {
        id: s._id,
        index: i,
        exerciseId: s.exercise._id,
        name: s.exercise.name,
        thumb: s.exercise.thumbnailUrl ?? '',
        sets: s.sets,
        repLow: s.repLow,
        repHigh: s.repHigh,
        restSec: s.restSec,
        plan: `${s.sets} × ${repsText(s.repLow, s.repHigh) || '—'} · rest ${clockText(s.restSec)}`,
        group: grouped ? (s.group ?? '') : '',
        grouped,
        groupTop: grouped && prev?.group !== s.group,
        groupBottom: grouped && next?.group !== s.group,
        nextName: next?.exercise.name ?? '',
        last: i === d.exercises.length - 1,
      };
    }),
  };
}

// --- Sources -----------------------------------------------------------------------------------

export const sources: Pick<
  Sources,
  | 'trainWeek'
  | 'trainWhoop'
  | 'trainLast'
  | 'trainDay'
  | 'trainProgram'
  | 'trainTemplates'
  | 'trainStart'
  | 'trainStartReminded'
  | 'trainSwapDays'
  | 'trainOverride'
  | 'trainClearOverride'
  | 'trainAddExercise'
  | 'trainSwapExercise'
  | 'trainUpdateSlot'
  | 'trainLinkSlot'
  | 'trainUnlinkSlot'
  | 'trainMoveSlot'
  | 'trainRemoveSlot'
  | 'trainDayKind'
  | 'trainRenameDay'
  | 'trainDayWeekday'
  | 'trainRenameProgram'
  | 'trainChooseProgram'
> = {
  // The week `offset` weeks from this one, with a status per day, and today's hero.
  trainWeek: ([offset, weekStartsOn, today, rev]) => {
    const first = weekStart(today, weekStartsOn, offset);
    const boundaries = Array.from({ length: 8 }, (_, i) => midnightOf(addDays(first, i)));
    return both(
      read(rev, api.programs.week, { boundaries, now: midnightOf(today) }, (w) => w),
      orNull(() => read(rev, api.profile.me, {}, (me) => me?.profile?._creationTime ?? 0)),
      (week, joinedAt) => weekOf(week, joinedAt ?? 0, first, today),
    );
  },

  // WHOOP for the shown week (recovery, strain, sleep per day; the week's averages) and today's
  // readiness for the hero. `connected` is false when WHOOP isn't linked.
  trainWhoop: ([offset, weekStartsOn, today, rev]) => {
    const first = weekStart(today, weekStartsOn, offset),
      last = addDays(first, 6);
    const inWeek = today >= first && today <= last;
    return both(
      read(rev, api.whoop.summary, { from: first, to: last }, (w) => w),
      inWeek ? null : read(rev, api.whoop.summary, { from: today, to: today }, (w) => w),
      (w, t) => whoopOf(w, t, first, today),
    );
  },

  // The most recent finished session, one quiet row.
  trainLast: ([rev]) =>
    read(rev, api.workouts.list, { paginationOpts: { numItems: 1, cursor: null } }, (r) => {
      const w = r.page[0];
      if (!w) return { has: false, id: '', title: '', detail: '' };
      const { d, m, weekday } = localDay(w.startedAt);
      return {
        has: true,
        id: w._id,
        title: w.title,
        detail: `${WEEKDAYS[weekday]} ${d} ${MONTHS[m - 1]}${w.stats ? ` · ${durationText(w.stats.durationSec)}` : ''}`,
      };
    }),

  // One program day, to preview before starting it.
  trainDay: ([id, today, unit, rev]) =>
    read(rev, api.programs.day, { dayId: dayId(id) }, (day) => dayOf(day, today, unit)),

  // The active program, days by weekday; `focus` adds a one-off day being edited on top.
  trainProgram: ([focus, rev]) =>
    both(
      read(rev, api.programs.active, {}, (p) => p),
      focus ? orNull(() => read(rev, api.programs.day, { dayId: dayId(focus) }, (d) => d)) : null,
      (program, one) => {
        if (!program) return { has: false, name: '', training: 0, days: [] };
        let days = [...program.days].sort((a, b) => (a.weekday ?? 9) - (b.weekday ?? 9));
        if (one?.date && !days.some((d) => d._id === one._id)) days = [one, ...days];
        return {
          has: true,
          name: program.name,
          training: program.days.filter((d) => d.kind === 'workout').length,
          days: days.map(planDayOf),
        };
      },
    ),

  trainTemplates: ([rev]) =>
    read(rev, api.programs.templates, {}, (list) =>
      list.map((t) => ({
        key: t.key,
        name: t.name,
        meta: `${t.goal} · ${t.level}`,
        description: t.description,
        daysPerWeek: t.daysPerWeek,
        week: [0, 1, 2, 3, 4, 5, 6].map((wd) => {
          const d = t.days.find((x) => x.weekday === wd);
          const work = d?.kind === 'workout';
          return {
            weekday: wd,
            letter: WEEKDAYS[wd].slice(0, 1),
            label: work ? d.title.split(/[ ·(]/)[0] : '',
            title: work ? d.title : 'Rest',
            exercises: work ? d.exercises : 0,
            work,
          };
        }),
      })),
    ),

  // --- Writes ---

  trainStart: ([id]) => startWorkout(id ? { programDayId: dayId(id) } : {}),
  trainStartReminded: ([id, waitedMs]) => startWorkout(id ? { programDayId: dayId(id) } : {}, waitedMs),

  // Swap what is planned on two days of the shown week: `ids` and `weekdays` are its days', in order.
  trainSwapDays: ([ids, weekdays, a, b]) => {
    const swapped = ids.map((id, i) => (i === a ? ids[b] : i === b ? ids[a] : id));
    return write(api.programs.arrangeWeek, {
      slots: weekdays.map((weekday, i) => ({ weekday, dayId: swapped[i] ? dayId(swapped[i]) : null })),
    });
  },

  trainOverride: async ([date]) => {
    try {
      return { ok: true, error: '', id: await mutate(api.programs.overrideDay, { date }) };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: explain(e).message, id: '' };
    }
  },
  trainClearOverride: ([date]) => write(api.programs.clearOverride, { date }),

  trainAddExercise: ([day, exerciseId]) =>
    write(api.programs.addExercise, { dayId: dayId(day), exerciseId: exerciseId as Id<'exercises'> }),
  trainSwapExercise: ([slotId, exerciseId]) =>
    write(api.programs.swapExercise, { slotId: slot(slotId), exerciseId: exerciseId as Id<'exercises'> }),
  trainUpdateSlot: ([slotId, sets, repLow, repHigh, restSec]) =>
    write(api.programs.updateExercise, {
      slotId: slot(slotId),
      sets,
      repLow,
      repHigh: Math.max(repLow, repHigh),
      restSec,
    }),
  trainLinkSlot: ([slotId]) => write(api.programs.updateExercise, { slotId: slot(slotId), linkNext: true }),
  // Out of a superset; a partner left alone (`partnerId`, from the view) leaves it too.
  trainUnlinkSlot: ([slotId, partnerId]) =>
    replyOf(
      (async () => {
        await mutate(api.programs.updateExercise, { slotId: slot(slotId), group: null });
        if (partnerId) await mutate(api.programs.updateExercise, { slotId: slot(partnerId), group: null });
      })(),
    ),
  trainMoveSlot: ([slotId, position]) => write(api.programs.moveExercise, { slotId: slot(slotId), position }),
  trainRemoveSlot: ([slotId]) => write(api.programs.removeExercise, { slotId: slot(slotId) }),
  trainDayKind: ([day, kind, title]) =>
    write(api.programs.updateDay, {
      dayId: dayId(day),
      kind: kind === 'rest' ? 'rest' : 'workout',
      ...(kind !== 'rest' && title === 'Rest' ? { title: 'Workout' } : {}),
    }),
  trainRenameDay: ([day, title]) => write(api.programs.updateDay, { dayId: dayId(day), title }),
  trainDayWeekday: ([day, weekday]) => write(api.programs.updateDay, { dayId: dayId(day), weekday }),
  trainRenameProgram: ([name]) => write(api.programs.rename, { name }),
  trainChooseProgram: ([key]) =>
    key === 'empty'
      ? write(api.programs.createEmpty, { name: 'My program' })
      : write(api.programs.startFromTemplate, { template: key }),
};
