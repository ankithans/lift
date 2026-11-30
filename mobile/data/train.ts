// Train's data: the week (get_week), a day's preview (get_program_day), the program editor
// (get_program and the *_program_* tools), one-off days (override_day / clear_day_override),
// starting a workout (start_workout) and first-run program choice (list_program_templates,
// start_program_from_template, create_program). Every source calls Lift's MCP tools through
// data/core.ts; the view passes today's date key, as sources may not read the clock.
import type { Result, Sources, Store } from '../app.contract.d.ts';
import { addDays, dayKeyOf, isBake, localDay, midnightOf, MONTHS, ok, pad2, refusal, thousands, legacyTool, WEEKDAYS, WEEKDAYS_LONG, legacyWrite, legacyWriteWith, ymd,  } from './core.ts';

type Planned = { _id: string; title: string; kind: 'workout' | 'rest'; exerciseCount: number; estimatedMinutes: number; totalSets: number; date?: string };
type WeekDayT = {
  start: number; date: string; weekday: number; isToday: boolean;
  status: 'done' | 'active' | 'missed' | 'today' | 'upcoming' | 'rest';
  planned: Planned | null;
  usual: { _id: string | null; title: string; kind: string } | null;
  workout: { _id: string; title: string; status: string; startedAt: number; stats?: { durationSec: number; sets: number; volumeKg: number } } | null;
};
type WeekT = { program: { _id: string; name: string } | null; days: WeekDayT[] };
type SetT = { weightKg?: number | null; reps?: number | null; durationSec?: number | null };
type ExerciseT = { _id: string; slug: string; name: string; thumbnailUrl: string | null; primaryGroups: string[]; tracking: string };
type SlotT = { _id: string; exercise: ExerciseT; sets: number; repLow: number; repHigh: number; restSec: number; group?: string; last: { sets: SetT[]; at: number | null } | null };
type DayDetailT = {
  _id: string; title: string; kind: 'workout' | 'rest'; weekday?: number; date?: string;
  exercises: SlotT[]; targets: { group: string; share: number }[]; estimatedMinutes: number; totalSets: number;
};
type ProgramT = { _id: string; name: string; days: DayDetailT[] } | null;
type ProfileT = { profile?: { _creationTime?: number } | null };

const DAY_MS = 86400000;
const LB_PER_KG = 2.20462262185;

// --- Formatting, as the web's src/lib/format.ts ------------------------------------------------

/** "1:30" for 90 s. */
const clockText = (sec: number) => { const s = Math.max(0, Math.ceil(sec)); return `${Math.floor(s / 60)}:${pad2(s % 60)}`; };
/** "6–10", "8". */
const repsText = (lo: number, hi: number) => (!lo && !hi ? '' : lo && hi && lo !== hi ? `${lo}–${hi}` : String(hi || lo));
/** "58 min", "1h 4m". */
const durationText = (sec: number) => { const s = Math.max(0, Math.round(sec)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}h ${m}m` : m ? `${m} min` : '<1 min'; };
const num = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
const weightText = (kg: number, unit: string) => num(unit === 'lb' ? Math.round(kg * LB_PER_KG * 2) / 2 : Math.round(kg * 100) / 100);
const setText = (s: SetT, tracking: string, unit: string) => {
  if (tracking === 'duration' || (s.durationSec && !s.reps)) return `${num(s.durationSec ?? 0)}s`;
  const reps = s.reps ?? '—';
  if (tracking === 'reps') return `${reps}`;
  if (!s.weightKg) return `BW×${reps}`;
  return `${tracking === 'weighted_bodyweight' ? '+' : ''}${weightText(s.weightKg, unit)}×${reps}`;
};
/** "8 Oct" for an instant, in the person's zone. */
const shortDate = (ms: number) => { const { d, m } = localDay(ms); return `${d} ${MONTHS[m - 1]}`; };
/** "Monday 30 Nov" for a date key. */
const longDate = (date: string) => { const { d, m, weekday } = ymd(date); return `${WEEKDAYS_LONG[weekday]} ${d} ${MONTHS[m - 1]}`; };
/** "23–29 Nov", "29 Nov – 5 Dec". */
function rangeText(first: string, last: string) {
  const a = ymd(first), b = ymd(last);
  return a.m === b.m ? `${a.d}–${b.d} ${MONTHS[a.m - 1]}` : `${a.d} ${MONTHS[a.m - 1]} – ${b.d} ${MONTHS[b.m - 1]}`;
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The first day of the week `offset` weeks from the one holding `today`. */
function weekStart(today: string, weekStartsOn: number, offset: number) {
  const back = (ymd(today).weekday - weekStartsOn + 7) % 7;
  return addDays(today, -back + 7 * offset);
}

async function loadWeek(store: Store, offset: number, weekStartsOn: number, today: string) {
  const first = weekStart(today, weekStartsOn, offset);
  const boundaries = Array.from({ length: 8 }, (_, i) => midnightOf(addDays(first, i)));
  return { first, week: await legacyTool<WeekT>(store, 'get_week', { boundaries, now: midnightOf(today) }) };
}

/** Done, in-progress and past days can't move: they happened. One-off days belong to their date. */
const movable = (d: WeekDayT, today: string) => !d.usual && d.status !== 'done' && d.status !== 'active' && d.date >= today;

// --- Sources -----------------------------------------------------------------------------------

type TrainDay = Result<'trainWeek'>['days'][number];
export const sources: Pick<Sources,
  | 'trainWeek' | 'trainWhoop' | 'trainLast' | 'trainDay' | 'trainProgram' | 'trainTemplates'
  | 'trainStart' | 'trainSwapDays' | 'trainOverride' | 'trainClearOverride'
  | 'trainAddExercise' | 'trainSwapExercise' | 'trainUpdateSlot' | 'trainLinkSlot' | 'trainUnlinkSlot' | 'trainMoveSlot' | 'trainRemoveSlot'
  | 'trainDayKind' | 'trainRenameDay' | 'trainDayWeekday' | 'trainRenameProgram' | 'trainChooseProgram' | 'trainSetUnit'
> = {
  // The week `offset` weeks from this one, with a status per day, and today's hero.
  trainWeek: async ([offset, weekStartsOn, today], store) => {
    const [{ first, week }, me] = await Promise.all([
      loadWeek(store, offset, weekStartsOn, today),
      legacyTool<ProfileT>(store, 'get_profile').catch((e) => { if (isBake(e)) throw e; return null; }),
    ]);
    // Days before the account existed are plain, neither "missed" nor "upcoming".
    const joinedDay = me?.profile?._creationTime ? midnightOf(dayKeyOf(me.profile._creationTime)) : 0;
    const days: TrainDay[] = week.days.map((d, index) => {
      const rest = !d.planned || d.planned.kind === 'rest';
      const status = d.start + DAY_MS <= joinedDay && d.status !== 'done' ? 'before' : d.status;
      const stats = d.workout?.stats;
      const detail = d.workout && stats
        ? `${durationText(stats.durationSec)} · ${plural(stats.sets, 'set', 'sets')} · ${thousands(stats.volumeKg)} kg`
        : rest || !d.planned ? '' : d.planned.exerciseCount ? `${plural(d.planned.exerciseCount, 'exercise', 'exercises')} · ~${d.planned.estimatedMinutes} min` : 'No exercises yet';
      const { d: dn, weekday } = ymd(d.date);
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
        title: d.workout?.title ?? (rest ? 'Rest' : d.planned!.title),
        planTitle: rest ? 'Rest' : d.planned!.title,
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
    let heroKind = 'none', heroTitle = '', heroSupport = '', heroDayId = '', heroWorkoutId = '', nextId = '', nextTitle = '';
    if (t) {
      const p = t.planned;
      if (t.status === 'done' && t.workout) {
        heroKind = 'done';
        heroTitle = t.workout.title;
        heroWorkoutId = t.workout._id;
        heroSupport = t.workout.stats ? `Done · ${durationText(t.workout.stats.durationSec)} · ${plural(t.workout.stats.sets, 'set', 'sets')}` : 'Done';
      } else if (!p || p.kind === 'rest') {
        heroKind = 'rest';
        heroTitle = 'Rest day';
        const next = week.days.slice(ti + 1).find((d) => d.planned?.kind === 'workout');
        if (next?.planned) { nextId = next.planned._id; nextTitle = next.planned.title; }
        heroSupport = next?.planned ? `Next: ${next.planned.title} · ${WEEKDAYS_LONG[ymd(next.date).weekday]}` : 'Recovery is where you grow.';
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
      heroKind, heroTitle, heroSupport, heroDayId, heroWorkoutId, nextId, nextTitle,
    };
  },

  // WHOOP for the shown week (recovery, strain, sleep per day; the week's averages) and today's
  // readiness for the hero. `connected` is false when WHOOP isn't linked.
  trainWhoop: async ([offset, weekStartsOn, today], store) => {
    type W = { status: string; days: { date: string; recovery?: number | null; strain?: number | null; sleepHours?: number | null; recoveryState?: string }[] };
    const first = weekStart(today, weekStartsOn, offset), last = addDays(first, 6);
    const inWeek = today >= first && today <= last;
    const [w, t] = await Promise.all([
      legacyTool<W>(store, 'get_whoop', { from: first, to: last }),
      inWeek ? Promise.resolve(null) : legacyTool<W>(store, 'get_whoop', { from: today, to: today }),
    ]);
    const none = { connected: false, label: '', avgRecovery: '—', avgStrain: '—', avgSleep: '—', heroRecovery: -1, heroBand: 'muted', heroLine: '', days: [] };
    if (w.status === 'disconnected') return none;
    const val = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? n : null);
    const band = (n: number | null) => (n === null ? 'muted' : n >= 67 ? 'success' : n >= 34 ? 'warning' : 'danger');
    const sleep = (h: number | null) => (h === null ? '—' : `${Math.floor(h)}h ${Math.round((h % 1) * 60)}m`);
    const avg = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x !== null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(first, i);
      const d = w.days.find((x) => x.date === date);
      const rec = val(d?.recovery), str = val(d?.strain), slp = val(d?.sleepHours);
      const future = date > today;
      return {
        date,
        letter: WEEKDAYS[ymd(date).weekday].slice(0, 1),
        isToday: date === today,
        future,
        recovery: rec === null ? -1 : Math.round(rec),
        band: band(rec),
        strain: str ?? -1,
        line: future || (!d) ? '' : `${rec === null ? '—' : `${Math.round(rec)}%`} · strain ${str === null ? '—' : str.toFixed(1)}${date === today ? ' so far' : ''} · ${sleep(slp)} sleep`,
      };
    });
    const past = w.days.filter((d) => d.date >= first && d.date <= last && d.date <= today);
    const r = avg(past.map((d) => val(d.recovery))), st = avg(past.map((d) => val(d.strain))), sl = avg(past.map((d) => val(d.sleepHours)));
    const todays = (inWeek ? w : t)?.days.find((d) => d.date === today);
    const tr = val(todays?.recovery);
    const advice = tr === null ? (todays?.recoveryState === 'UNSCORABLE' ? 'not enough data' : 'score pending') : tr <= 33 ? 'consider a lighter session' : tr < 67 ? 'keep 2–3 reps in reserve' : 'follow your plan';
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
  },

  // The most recent finished session, one quiet row.
  trainLast: async (_args, store) => {
    type Page = { page: { _id: string; title: string; startedAt: number; stats?: { durationSec: number } }[] };
    const r = await legacyTool<Page>(store, 'list_workouts', { paginationOpts: { numItems: 1, cursor: null } });
    const w = r.page[0];
    if (!w) return { has: false, id: '', title: '', detail: '' };
    const { d, m, weekday } = localDay(w.startedAt);
    return { has: true, id: w._id, title: w.title, detail: `${WEEKDAYS[weekday]} ${d} ${MONTHS[m - 1]}${w.stats ? ` · ${durationText(w.stats.durationSec)}` : ''}` };
  },

  // One program day, to preview before starting it.
  trainDay: async ([id, today, unit], store) => {
    const day = await legacyTool<DayDetailT>(store, 'get_program_day', { dayId: id });
    // A one-off day belongs to its date; a weekly day to its next occurrence.
    const at = day.date ?? (day.weekday !== undefined && day.weekday !== null ? addDays(today, (day.weekday - ymd(today).weekday + 7) % 7) : '');
    const when = at ? longDate(at) : '';
    const exercises = day.exercises.map((e, i) => {
      const prev = day.exercises[i - 1], next = day.exercises[i + 1];
      const inGroup = !!(e.group && (prev?.group === e.group || next?.group === e.group));
      let k = 0;
      if (inGroup) for (let j = i - 1; j >= 0 && day.exercises[j].group === e.group; j--) k++;
      const letter = inGroup ? String.fromCharCode(65 + k) : '';
      const rounds = letter === 'A' ? Math.max(...day.exercises.filter((x) => x.group === e.group).map((x) => x.sets)) : 0;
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
      usualDay: day.date ? when : day.weekday !== undefined && day.weekday !== null ? WEEKDAYS_LONG[day.weekday] : '—',
      subtitle: `${plural(day.exercises.length, 'exercise', 'exercises')} · ${plural(day.totalSets, 'set', 'sets')} · about ${day.estimatedMinutes} min`,
      totalSets: day.totalSets,
      exercises,
      targets: day.targets.map((t) => ({ group: t.group, share: t.share, pct: `${Math.round(t.share * 100)}%` })),
    };
  },

  // The active program, days by weekday; `focus` adds a one-off day being edited on top.
  trainProgram: async ([focus], store) => {
    const program = await legacyTool<ProgramT>(store, 'get_program');
    if (!program) return { has: false, name: '', training: 0, days: [] };
    let days = [...program.days].sort((a, b) => (a.weekday ?? 9) - (b.weekday ?? 9));
    if (focus && !days.some((d) => d._id === focus)) {
      const one = await legacyTool<DayDetailT>(store, 'get_program_day', { dayId: focus }).catch((e) => { if (isBake(e)) throw e; return null; });
      if (one?.date) days = [one, ...days];
    }
    return {
      has: true,
      name: program.name,
      training: program.days.filter((d) => d.kind === 'workout').length,
      days: days.map((d) => {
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
          detail: d.kind === 'rest' ? '' : d.exercises.length ? `${plural(d.exercises.length, 'exercise', 'exercises')} · ~${d.estimatedMinutes} min` : 'No exercises yet',
          exercises: d.exercises.map((s, i) => {
            const prev = d.exercises[i - 1], next = d.exercises[i + 1];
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
              grouped,
              groupTop: grouped && prev?.group !== s.group,
              groupBottom: grouped && next?.group !== s.group,
              nextName: next?.exercise.name ?? '',
              last: i === d.exercises.length - 1,
            };
          }),
        };
      }),
    };
  },

  trainTemplates: async (_args, store) => {
    type T = { key: string; name: string; goal: string; level: string; description: string; daysPerWeek: number; days: { title: string; weekday: number | null; kind: string; exercises: number }[] };
    const list = await legacyTool<T[]>(store, 'list_program_templates');
    return list.map((t) => ({
      key: t.key,
      name: t.name,
      meta: `${t.goal} · ${t.level}`,
      description: t.description,
      daysPerWeek: t.daysPerWeek,
      week: [0, 1, 2, 3, 4, 5, 6].map((wd) => {
        const d = t.days.find((x) => x.weekday === wd);
        const work = d?.kind === 'workout';
        return { weekday: wd, letter: WEEKDAYS[wd].slice(0, 1), label: work ? d!.title.split(/[ ·(]/)[0] : '', title: work ? d!.title : 'Rest', exercises: work ? d!.exercises : 0, work };
      }),
    }));
  },

  // --- Writes ---

  trainStart: ([dayId], store) => legacyWrite(store, 'start_workout', dayId ? { programDayId: dayId } : {}),

  // Swap what is planned on two days of the shown week (arrange_week moves the weekly days).
  trainSwapDays: async ([offset, weekStartsOn, today, a, b], store) => {
    try {
      const { week } = await loadWeek(store, offset, weekStartsOn, today);
      const da = week.days[a], db = week.days[b];
      if (!da || !db || a === b) return refusal('Those days can’t swap.');
      if (!movable(da, today) || !movable(db, today)) return refusal('That day already happened.');
      const ids = week.days.map((d) => d.planned?._id ?? null);
      [ids[a], ids[b]] = [ids[b], ids[a]];
      await legacyTool(store, 'arrange_week', { slots: week.days.map((d, i) => ({ weekday: d.weekday, dayId: ids[i] })) });
      return ok;
    } catch (e) {
      if (isBake(e)) throw e;
      return refusal('Couldn’t save. Week restored.');
    }
  },

  trainOverride: async ([date], store) => {
    const r = await legacyWriteWith<string>(store, 'override_day', { date });
    return r.ok ? { ok: true, error: '', id: r.value } : { ok: false, error: 'Could not change that day. Check your connection.', id: '' };
  },

  trainClearOverride: async ([date], store) => {
    const r = await legacyWrite(store, 'clear_day_override', { date });
    return r.ok ? r : refusal(/already started/.test(r.error) ? 'A workout was already started from this day.' : 'Could not undo the change.');
  },

  trainAddExercise: ([dayId, exerciseId], store) => legacyWrite(store, 'add_program_exercise', { dayId, exerciseId }),
  trainSwapExercise: ([slotId, exerciseId], store) => legacyWrite(store, 'swap_program_exercise', { slotId, exerciseId }),
  trainUpdateSlot: ([slotId, sets, repLow, repHigh, restSec], store) =>
    legacyWrite(store, 'update_program_exercise', { slotId, sets, repLow, repHigh: Math.max(repLow, repHigh), restSec }),
  trainLinkSlot: ([slotId], store) => legacyWrite(store, 'update_program_exercise', { slotId, linkNext: true }),
  // Out of a superset; a partner left alone leaves it too.
  trainUnlinkSlot: async ([dayId, slotId], store) => {
    try {
      const day = await legacyTool<DayDetailT>(store, 'get_program_day', { dayId });
      const slot = day.exercises.find((s) => s._id === slotId);
      await legacyTool(store, 'update_program_exercise', { slotId, group: null });
      const rest = slot?.group ? day.exercises.filter((x) => x.group === slot.group && x._id !== slotId) : [];
      if (rest.length === 1) await legacyTool(store, 'update_program_exercise', { slotId: rest[0]._id, group: null });
      return ok;
    } catch (e) {
      if (isBake(e)) throw e;
      return refusal((e as Error).message || 'That didn’t save. Try again.');
    }
  },
  trainMoveSlot: ([slotId, position], store) => legacyWrite(store, 'move_program_exercise', { slotId, position }),
  trainRemoveSlot: ([slotId], store) => legacyWrite(store, 'remove_program_exercise', { slotId }),
  trainDayKind: ([dayId, kind, title], store) =>
    legacyWrite(store, 'update_program_day', { dayId, kind, ...(kind === 'workout' && title === 'Rest' ? { title: 'Workout' } : {}) }),
  trainRenameDay: ([dayId, title], store) => legacyWrite(store, 'update_program_day', { dayId, title }),
  trainDayWeekday: ([dayId, weekday], store) => legacyWrite(store, 'update_program_day', { dayId, weekday }),
  trainRenameProgram: ([name], store) => legacyWrite(store, 'rename_program', { name }),
  trainChooseProgram: ([key], store) =>
    key === 'empty' ? legacyWrite(store, 'create_program', { name: 'My program' }) : legacyWrite(store, 'start_program_from_template', { template: key }),
  trainSetUnit: ([unit], store) => legacyWrite(store, 'update_profile', { unit }),
};

