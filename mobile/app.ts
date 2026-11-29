// Lift's data, for every host: each source calls one of Lift's MCP tools (the same ones
// any agent uses, convex/tools/registry.ts) over HTTPS with this device's own API token.
// The token comes from device pairing (convex/pairing.ts): the app shows a code, the
// person approves it on lift.ankithans.com while signed in, and the app collects it.
import type { Answer, Result, Sources, Store } from './app.contract.d.ts';

// The Convex deployment's HTTP origin (its `.convex.site`), where /mcp and /app/pair live.
// Production unless a build sets LIFT_SITE (e.g. the dev deployment, to test writes safely).
const SITE = import.meta.env.LIFT_SITE ?? 'https://ardent-butterfly-982.convex.site';
const TOKEN = 'lift.token';
const PAIR = 'lift.pairing';

export const grants = [`net.fetch ${SITE}`, `secret.keep ${TOKEN}`, `secret.keep ${PAIR}`].join('\n');

type Reply = Result<'signInWithToken'>;
const ok: Reply = { ok: true, error: '' };
const refusal = (error: string): Reply => ({ ok: false, error });

// What a failed resource shows as `failure(x).code`.
class LiftError extends Error {
  constructor(readonly reason: string, message: string) { super(message); }
}
const isBake = (e: unknown) => (e as { code?: string } | null)?.code === 'bake';

function tokenOf(store: Store): string | null {
  try { return store.get(TOKEN); } catch { return null; }
}

let rpc = 0;
async function tool<T>(store: Store, name: string, args: Record<string, unknown> = {}, token = tokenOf(store)): Promise<T> {
  if (!token) throw new LiftError('signed-out', 'Sign in first.');
  let res: Response;
  try {
    res = await fetch(`${SITE}/mcp`, {
      method: 'POST',
      exactTimeout: 20000,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpc, method: 'tools/call', params: { name, arguments: args } }),
    });
  } catch (e) {
    if (isBake(e)) throw e;
    throw new LiftError('offline', 'Can’t reach Lift. Check your connection and try again.');
  }
  if (res.status === 401) throw new LiftError('signed-out', 'This device was signed out. Sign in again.');
  const body = (await res.json().catch(() => null)) as
    | { error?: { message?: string }; result?: { isError?: boolean; content?: { text?: string }[] } }
    | null;
  if (!res.ok || !body) throw new LiftError('server', 'Lift had a problem. Try again.');
  if (body.error) throw new LiftError('server', body.error.message ?? 'Lift had a problem. Try again.');
  const text = body.result?.content?.[0]?.text ?? 'null';
  if (body.result?.isError) throw new LiftError('refused', text);
  return JSON.parse(text) as T;
}

/** A write's reply: ok, or the reason in words (a sheet keeps what was typed). */
async function write(store: Store, name: string, args: Record<string, unknown>): Promise<Reply> {
  try {
    await tool(store, name, args);
    return ok;
  } catch (e) {
    if (isBake(e)) throw e;
    return refusal((e as Error).message || 'That didn’t save. Try again.');
  }
}

async function post<T>(path: string, body: unknown): Promise<{ status: number; body: T | null }> {
  const res = await fetch(`${SITE}${path}`, {
    method: 'POST',
    exactTimeout: 15000,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as T | null };
}

// --- Time, in the person's own time zone (their Lift profile's, as the web app uses) ----------

let zone = 'Asia/Calcutta';
let zoneOffset = 330;

/** Minutes east of UTC in `tz` at `ms`. */
function offsetAt(tz: string, ms: number): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    }).formatToParts(new Date(ms));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
    return Math.round((local - Math.floor(ms / 60000) * 60000) / 60000);
  } catch {
    return zoneOffset;
  }
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function ymd(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}
/** The local calendar day of `ms`, as the person's zone has it. */
function localDay(ms: number) {
  const t = new Date(ms + offsetAt(zone, ms) * 60000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), weekday: t.getUTCDay() };
}
const dayLabel = (date: string) => { const { m, d, weekday } = ymd(date); return `${WEEKDAYS_LONG[weekday]}, ${d} ${MONTHS_LONG[m - 1]}`; };
const shortDay = (date: string) => { const { d, weekday } = ymd(date); return `${WEEKDAYS[weekday]} ${d}`; };
function whenLabel(ms: number) {
  const { m, d, weekday } = localDay(ms);
  return `${WEEKDAYS[weekday]} ${d} ${MONTHS[m - 1]}`;
}
const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);
const hm = (min: number) => `${pad2(Math.floor(min / 60) % 24)}:${pad2(Math.round(min) % 60)}`;
const restText = (sec: number) => `${Math.floor(sec / 60)}:${pad2(sec % 60)}`;
const thousands = (n: number) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const kg = (n: number | null | undefined) => (n === null || n === undefined ? '' : `${Math.round(n * 100) / 100}`);
const minutesText = (sec: number) => (sec >= 3600 ? `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min` : `${Math.round(sec / 60)} min`);

// Google Calendar's colour ids (the planner's areas) as the platform's own hues.
const TINTS: Record<string, string> = {
  '1': '-exact-system-indigo', '2': '-exact-system-mint', '3': '-exact-system-purple', '4': '-exact-system-pink',
  '5': '-exact-system-yellow', '6': '-exact-system-orange', '7': '-exact-system-teal', '8': '-exact-system-gray',
  '9': '-exact-system-blue', '10': '-exact-system-green', '11': '-exact-system-red',
};

// --- What the tools answer (only the fields read here) ---------------------------------------

type ProfileT = { name?: string | null; email?: string | null; activeWorkout?: { _id: string } | null; profile?: { timezone?: string; unit?: string; displayName?: string } | null };
type BlockT = {
  key: string; title: string; start: number; end: number; status: string; kind: string; intent?: string | null; fixed?: boolean;
  area?: { name?: string; colorId?: string } | null;
  workout?: { programDayId?: string | null; rest?: boolean; status?: string | null; workoutId?: string | null } | null;
};
type DayT = { date: string; mode: string; blocks: BlockT[]; busy?: { start: number; end: number; title: string }[] };
type SetT = { _id: string; done: boolean; weightKg?: number | null; reps?: number | null; kind?: string; isPr?: boolean; doneAt?: number; order: number };
type WorkoutExT = {
  _id: string; exercise?: { name?: string; thumbnailUrl?: string | null } | null; sets: SetT[]; previous?: { weightKg?: number | null; reps?: number | null }[];
  repLow?: number; repHigh?: number; restSec?: number;
};
type WorkoutT = {
  _id: string; title: string; startedAt: number; finishedAt?: number; status: string; exercises: WorkoutExT[];
  stats?: { durationSec: number; sets: number; volumeKg: number; prs: number };
};

function setLabels(sets: SetT[]) {
  let n = 0;
  return sets.map((s) => (s.kind === 'warmup' ? 'W' : s.kind === 'drop' ? 'D' : `${++n}`));
}
function target(x: { repLow?: number; repHigh?: number; restSec?: number }, sets?: number) {
  const reps = x.repLow && x.repHigh ? (x.repLow === x.repHigh ? `${x.repLow}` : `${x.repLow}–${x.repHigh}`) : '';
  const head = sets ? `${sets} × ${reps || '?'} reps` : reps ? `${reps} reps` : '';
  return [head, x.restSec ? `rest ${restText(x.restSec)}` : ''].filter(Boolean).join(' · ');
}
const setText = (s: { weightKg?: number | null; reps?: number | null }) =>
  s.weightKg !== null && s.weightKg !== undefined ? `${kg(s.weightKg)} kg × ${s.reps ?? 0}` : `${s.reps ?? 0} reps`;
const statsText = (s?: WorkoutT['stats']) =>
  s ? [minutesText(s.durationSec), `${s.sets} sets`, `${thousands(s.volumeKg)} kg`].join(' · ') : '';

function number(text: string): number | null | 'bad' {
  const t = text.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n < 10000 ? n : 'bad';
}

// --- Sources -------------------------------------------------------------------------------

const sources: Sources = {
  // Who is signed in on this device. `hour` (the view's clock, in hours) re-reads the zone's offset.
  account: async ([, hour], store) => {
    const at = hour * 3600000;
    const signedOut: Result<'account'> = { signedIn: false, name: '', email: '', timezone: zone, offset: offsetAt(zone, at), unit: 'kg', activeId: '' };
    let me: ProfileT;
    try {
      me = await tool<ProfileT>(store, 'get_profile');
    } catch (e) {
      if (isBake(e)) throw e;
      if ((e as LiftError).reason === 'signed-out') return signedOut;
      throw e; // offline: keep showing who was signed in
    }
    zone = me.profile?.timezone || zone;
    zoneOffset = offsetAt(zone, at);
    return {
      signedIn: true,
      name: me.profile?.displayName || me.name || 'You',
      email: me.email ?? '',
      timezone: zone,
      offset: zoneOffset,
      unit: me.profile?.unit ?? 'kg',
      activeId: me.activeWorkout?._id ?? '',
    };
  },

  dayPlan: async ([date], store) => {
    const day = await tool<DayT>(store, 'get_day_plan', { date });
    const blocks = day.blocks.map((b) => ({
      key: b.key,
      title: b.title,
      area: b.area?.name ?? '',
      tint: TINTS[b.area?.colorId ?? ''] ?? '-exact-system-gray',
      intent: b.intent ?? '',
      kind: b.kind,
      start: b.start,
      end: b.end,
      time: `${hm(b.start)}–${hm(b.end)}`,
      status: b.status,
      fixed: b.fixed ?? false,
      dayId: b.workout && !b.workout.rest ? b.workout.programDayId ?? '' : '',
    }));
    const gym = day.blocks.find((b) => b.kind === 'workout' && b.workout && !b.workout.rest);
    return {
      date: day.date,
      label: dayLabel(day.date),
      mode: day.mode,
      blocks,
      busy: (day.busy ?? []).map((x) => ({ title: x.title, time: `${hm(x.start)}–${hm(x.end)}` })),
      workoutTitle: gym ? gym.title.replace(/^Gym · /, '') : '',
      workoutDayId: gym?.workout?.programDayId ?? '',
      workoutTime: gym ? hm(gym.start) : '',
      workoutStart: gym?.start ?? 0,
      workoutDone: gym?.workout?.status === 'completed' || gym?.status === 'done',
    };
  },

  readiness: async ([date], store) => {
    type W = { status: string; days: { date: string; recovery?: number | null; hrvMs?: number | null; restingHr?: number | null; sleepHours?: number | null; sleepPerformance?: number | null; strain?: number | null }[] };
    const w = await tool<W>(store, 'get_whoop', { from: date, to: date });
    const d = w.days.find((x) => x.date === date);
    const n = (v: number | null | undefined, unit: string, digits = 0) => (v === null || v === undefined ? '–' : `${v.toFixed(digits)}${unit}`);
    const hours = d?.sleepHours;
    return {
      connected: w.status === 'connected',
      recovery: d?.recovery ?? -1,
      hrv: n(d?.hrvMs, ' ms'),
      restingHr: n(d?.restingHr, ' bpm'),
      sleep: hours === null || hours === undefined ? '–' : `${Math.floor(hours)} h ${pad2(Math.round((hours % 1) * 60))} m`,
      sleepScore: d?.sleepPerformance ?? -1,
      strain: n(d?.strain, '', 1),
    };
  },

  week: async (_args, store) => {
    type D = {
      date: string; status: string; isToday: boolean;
      planned?: { _id: string; title: string; kind: string; exerciseCount: number; estimatedMinutes: number } | null;
      workout?: { _id: string; title?: string } | null;
    };
    const w = await tool<{ program?: { name: string } | null; days: D[] }>(store, 'get_week');
    return {
      program: w.program?.name ?? '',
      days: w.days.map((d) => ({
        date: d.date,
        label: shortDay(d.date),
        title: d.workout?.title ?? d.planned?.title ?? 'Rest',
        status: d.status,
        kind: d.planned?.kind ?? 'rest',
        dayId: d.planned && d.planned.kind !== 'rest' ? d.planned._id : '',
        detail: d.planned && d.planned.kind !== 'rest' ? `${d.planned.exerciseCount} exercises · ${d.planned.estimatedMinutes} min` : '',
        workoutId: d.workout?._id ?? '',
        isToday: d.isToday,
      })),
    };
  },

  programDay: async ([id], store) => {
    type X = { _id: string; sets: number; repLow?: number; repHigh?: number; restSec?: number; exercise?: { name?: string; thumbnailUrl?: string | null }; last?: { sets: { weightKg?: number | null; reps?: number | null }[] } | null };
    const d = await tool<{ _id: string; title: string; estimatedMinutes: number; totalSets: number; exercises: X[] }>(store, 'get_program_day', { dayId: id });
    return {
      id: d._id,
      title: d.title,
      detail: `${d.exercises.length} exercises · ${d.totalSets} sets · about ${d.estimatedMinutes} min`,
      exercises: d.exercises.map((x) => ({
        id: x._id,
        name: x.exercise?.name ?? 'Exercise',
        thumb: x.exercise?.thumbnailUrl ?? '',
        target: target(x, x.sets),
        last: x.last?.sets.length ? `Last: ${x.last.sets.map(setText).join(', ')}` : '',
      })),
    };
  },

  activeWorkout: async (_args, store) => {
    const w = await tool<WorkoutT | null>(store, 'get_active_workout');
    if (!w) return { has: false, id: '', title: '', startedAt: 0, lastDoneAt: 0, doneSets: 0, totalSets: 0, volume: '', exercises: [] };
    let done = 0, total = 0, volume = 0, lastDoneAt = 0;
    const exercises = w.exercises.map((x) => {
      const sets = [...x.sets].sort((a, b) => a.order - b.order);
      const labels = setLabels(sets);
      return {
        id: x._id,
        name: x.exercise?.name ?? 'Exercise',
        thumb: x.exercise?.thumbnailUrl ?? '',
        target: target(x),
        doneCount: sets.filter((s) => s.done).length,
        sets: sets.map((s, i) => {
          total++;
          if (s.done) {
            done++;
            volume += (s.weightKg ?? 0) * (s.reps ?? 0);
            lastDoneAt = Math.max(lastDoneAt, s.doneAt ?? 0);
          }
          const prev = x.previous?.[i];
          return {
            id: s._id,
            label: labels[i],
            weight: kg(s.weightKg),
            reps: s.reps === null || s.reps === undefined ? '' : `${s.reps}`,
            done: s.done,
            previous: prev ? setText(prev) : '',
            pr: s.isPr ?? false,
            doneAt: s.doneAt ?? 0,
          };
        }),
      };
    });
    return { has: true, id: w._id, title: w.title, startedAt: w.startedAt, lastDoneAt, doneSets: done, totalSets: total, volume: `${thousands(volume)} kg`, exercises };
  },

  history: async (_args, store) => {
    type Item = WorkoutT & { exercises: { name: string; thumbnailUrl?: string | null }[] };
    const page = await tool<{ page: Item[] }>(store, 'list_workouts', { paginationOpts: { numItems: 40, cursor: null } });
    return {
      items: page.page.map((w) => ({
        id: w._id,
        title: w.title,
        when: whenLabel(w.startedAt),
        detail: statsText(w.stats),
        prs: w.stats?.prs ?? 0,
        thumb: w.exercises[0]?.thumbnailUrl ?? '',
      })),
    };
  },

  pastWorkout: async ([id], store) => {
    const w = await tool<WorkoutT>(store, 'get_workout', { workoutId: id });
    return {
      id: w._id,
      title: w.title,
      when: whenLabel(w.startedAt),
      detail: statsText(w.stats),
      prs: w.stats?.prs ?? 0,
      exercises: w.exercises.map((x) => {
        const sets = [...x.sets].filter((s) => s.done).sort((a, b) => a.order - b.order);
        const labels = setLabels(sets);
        return {
          id: x._id,
          name: x.exercise?.name ?? 'Exercise',
          thumb: x.exercise?.thumbnailUrl ?? '',
          sets: sets.map((s, i) => ({ id: s._id, label: labels[i], text: setText(s), pr: s.isPr ?? false })),
        };
      }),
    };
  },

  summary: async ([date], store) => {
    const { y, m, d } = ymd(date);
    const midnightUtc = Date.UTC(y, m - 1, d + 1);
    const weekEnd = midnightUtc - offsetAt(zone, midnightUtc) * 60000;
    type S = { totalWorkouts: number; streakWeeks: number; weeks: { start: number; workouts: number; volumeKg: number }[] };
    const s = await tool<S>(store, 'get_training_summary', { weekEnd, weeks: 6 });
    const most = Math.max(1, ...s.weeks.map((w) => w.volumeKg));
    const n = s.weeks.length;
    return {
      total: s.totalWorkouts,
      streak: s.streakWeeks,
      weeks: [...s.weeks].reverse().map((w, i) => ({
        label: i === 0 ? 'Last 7 days' : `Week of ${whenLabel(w.start).slice(4)}`,
        workouts: w.workouts,
        volume: `${thousands(w.volumeKg)} kg`,
        fraction: w.volumeKg / most,
      })).slice(0, n),
    };
  },

  // --- Signing in ---

  startPairing: async ([device], store) => {
    try {
      const r = await post<{ code?: string; secret?: string; url?: string; error?: string }>('/app/pair/start', { device });
      if (r.status !== 200 || !r.body?.code || !r.body.secret || !r.body.url) {
        return { ok: false, error: r.body?.error ?? 'Couldn’t start signing in. Try again.', code: '', url: '' };
      }
      store.set(PAIR, r.body.secret);
      return { ok: true, error: '', code: r.body.code, url: r.body.url };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: 'Can’t reach Lift. Check your connection and try again.', code: '', url: '' };
    }
  },

  pollPairing: async (_args, store) => {
    const secret = store.get(PAIR);
    if (!secret) return { status: 'expired', error: '' };
    try {
      const r = await post<{ status?: string; token?: string }>('/app/pair/poll', { secret });
      if (r.body?.status === 'approved' && r.body.token) {
        store.set(TOKEN, r.body.token);
        store.forget(PAIR);
        return { status: 'approved', error: '' };
      }
      if (r.body?.status === 'expired') {
        store.forget(PAIR);
        return { status: 'expired', error: '' };
      }
      return { status: 'pending', error: '' };
    } catch (e) {
      if (isBake(e)) throw e;
      return { status: 'pending', error: '' }; // a dropped poll: the next one asks again
    }
  },

  signInWithToken: async ([token], store) => {
    if (!/^lift_[A-Za-z0-9_-]{20,}$/.test(token)) return refusal('That isn’t a Lift access token. They start with lift_.');
    try {
      await tool(store, 'get_profile', {}, token);
    } catch (e) {
      if (isBake(e)) throw e;
      return refusal((e as LiftError).reason === 'signed-out' ? 'Lift didn’t accept that token. Check it in Settings → AI access.' : (e as Error).message);
    }
    store.set(TOKEN, token);
    return ok;
  },

  signOutDevice: async (_args, store) => {
    const token = tokenOf(store);
    if (token) {
      // Revoke this device's own token, so a lost phone holds nothing that works.
      try {
        type T = { _id: string; prefix: string };
        const listed = await tool<T[] | { tokens: T[] }>(store, 'list_api_tokens');
        const tokens = Array.isArray(listed) ? listed : listed.tokens ?? [];
        const mine = tokens.find((t) => t.prefix === token.slice(0, 10));
        if (mine) await tool(store, 'revoke_api_token', { tokenId: mine._id });
      } catch (e) {
        if (isBake(e)) throw e;
      }
    }
    store.forget(TOKEN);
    store.forget(PAIR);
    return ok;
  },

  // --- The day ---

  setBlockStatus: ([date, key, status], store) => write(store, 'update_block', { date, key, status }),

  // --- Training ---

  startWorkout: async ([dayId], store) => {
    try {
      const r = await tool<string | { workoutId?: string; _id?: string }>(store, 'start_workout', dayId ? { programDayId: dayId } : {});
      const id = typeof r === 'string' ? r : r?.workoutId ?? r?._id ?? '';
      return { ok: true, error: '', id };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: (e as Error).message, id: '' };
    }
  },

  updateSet: async ([setId, field, text], store) => {
    const n = number(text);
    if (n === 'bad') return refusal(field === 'weight' ? 'Weight must be a number of kilograms.' : 'Reps must be a whole number.');
    if (field === 'reps' && n !== null && !Number.isInteger(n)) return refusal('Reps must be a whole number.');
    return write(store, 'update_set', field === 'weight' ? { setId, weightKg: n } : { setId, reps: n });
  },

  completeSet: async ([setId, weight, reps], store) => {
    const w = number(weight), r = number(reps);
    if (w === 'bad' || r === 'bad') return refusal('Enter the weight and reps as numbers.');
    return write(store, 'complete_set', { setId, ...(w !== null ? { weightKg: w } : {}), ...(r !== null ? { reps: Math.round(r) } : {}) });
  },
  uncompleteSet: ([setId], store) => write(store, 'uncomplete_set', { setId }),
  addSetTo: ([workoutExerciseId], store) => write(store, 'add_set', { workoutExerciseId }),
  deleteSet: ([setId], store) => write(store, 'remove_set', { setId }),
  finishWorkout: ([workoutId], store) => write(store, 'finish_workout', { workoutId }),
};

export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
