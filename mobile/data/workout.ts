// Workout's data: the workout in progress (api.workouts.active, live), shaped for
// screens/workout.contract, and every write the live screen makes. The web's src/lib/workout.ts
// (suggestions, labels, supersets, where the keypad goes next) is ported here, so the view only lays
// it out.
//
// Set writes (updateSet, completeSet, uncompleteSet) go through an outbox, as the web's
// src/lib/outbox.ts does: each is recorded before it is sent and leaves once Lift has answered, sent
// one at a time in the order they were made, and only in a session of the person who made it. The
// outbox is kept in app:/data/workout-outbox.json, whoever signs in next, until its owner signs out,
// so a relaunch sends what a lost connection held back. What it holds is applied to the live answer,
// so the screen shows it while it waits.
//
// What a failed send does, by LiftError code: `offline` (not sent, or the connection ended before
// Lift answered) keeps the op for when the connection returns; `server` keeps it too, and the screen
// sends again with a backoff and says it is waiting; `refused` (the set was deleted, a value Lift
// will not take) drops it and the reply says why. Resending is safe: each op sets values, so one that
// ran before its answer was lost writes the same thing again.
//
// An op is never dropped for its age. One that no longer fits what Lift has (its workout or set is gone, its
// exercise was swapped, or a set of an ended workout has other values) stays on the phone as `unsent`.
import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import type { Result, Sources, Storage } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import {
  api,
  askLift,
  explain,
  heardFromLift,
  isBake,
  LiftError,
  mutate,
  read,
  refuseWhileOpening,
  MONTHS,
  localDay,
  pad2,
} from './core.ts';

type View = Result<'workoutActive'>;
type Ex = View['blocks'][number]['items'][number];
type SetV = Ex['sets'][number];
type Reply = Result<'workoutLogSet'>;
type Done = Result<'workoutEdit'>;
type Info = Result<'workoutInfo'>;
type Sending = Pick<View, 'queued' | 'offline' | 'waiting' | 'unread' | 'unsent' | 'untold'>;

// --- The server's workout (convex/core/workouts.ts loadWorkout), loosened where the outbox writes null

type Tracking = 'weight_reps' | 'weighted_bodyweight' | 'reps' | 'duration' | string;
type RawSet = {
  _id: string;
  done: boolean;
  kind?: string;
  isPr?: boolean;
  doneAt?: number;
  order: number;
  weightKg?: number | null;
  reps?: number | null;
  rir?: number | null;
  durationSec?: number | null;
};
type Prev = { weightKg?: number | null; reps?: number | null; rir?: number | null; durationSec?: number | null };
type RawEx = {
  _id: string;
  exerciseId: string;
  order: number;
  group?: string | null;
  notes?: string | null;
  restSec: number;
  repLow?: number | null;
  repHigh?: number | null;
  exercise: {
    _id: string;
    name: string;
    slug?: string;
    thumbnailUrl?: string | null;
    tracking: Tracking;
    equipment?: string[];
  };
  sets: RawSet[];
  previous: Prev[];
  best: { e1rmKg: number | null; weightKg: number | null; reps: number | null } | null;
};
type RawWorkout = {
  _id: string;
  title: string;
  startedAt: number;
  notes?: string | null;
  restEndsAt?: number | null;
  restTotalSec?: number | null;
  exercises: RawEx[];
};

// --- Units and formatting (the web's src/lib/format.ts) -----------------------------------------

const LB_PER_KG = 2.20462262185;
const isLb = (unit: string) => unit === 'lb';
export function toDisplay(kg: number | null | undefined, unit: string): number | null {
  if (kg === null || kg === undefined) return null;
  return isLb(unit) ? Math.round(kg * LB_PER_KG * 2) / 2 : Math.round(kg * 100) / 100;
}
const fromDisplay = (v: number, unit: string) => (isLb(unit) ? Math.round((v / LB_PER_KG) * 1000) / 1000 : v);
const fmtNum = (n: number | null | undefined) =>
  n === null || n === undefined || Number.isNaN(n)
    ? '—'
    : Number.isInteger(n)
      ? String(n)
      : String(Math.round(n * 100) / 100);
const fmtWeight = (kg: number | null | undefined, unit: string) => {
  const v = toDisplay(kg, unit);
  return v === null ? '—' : fmtNum(v);
};
function fmtClock(sec: number) {
  const s = Math.max(0, Math.ceil(sec)),
    h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60),
    r = s % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(r)}` : `${m}:${pad2(r)}`;
}
function fmtReps(low?: number | null, high?: number | null) {
  if (!low && !high) return '';
  if (low && high && low !== high) return `${low}–${high}`;
  return String(high || low);
}
function fmtVolume(kg: number, unit: string) {
  const v = toDisplay(kg, unit) ?? 0;
  if (v >= 10000) return `${(v / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return Math.round(v)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
/** "+10 × 8" for added load on bodyweight moves, "BW × 8" without load, "60 × 8" otherwise. */
function fmtSet(set: Prev, tracking: Tracking, unit: string, sep = ' × ') {
  if (tracking === 'duration' || (set.durationSec && !set.reps)) return `${fmtNum(set.durationSec ?? null)}s`;
  const reps = set.reps ?? '—';
  if (tracking === 'reps') return `${reps} reps`;
  if (!set.weightKg) return `BW${sep}${reps}`;
  return `${tracking === 'weighted_bodyweight' ? '+' : ''}${fmtWeight(set.weightKg, unit)}${sep}${reps}`;
}
const e1rm = (w?: number | null, r?: number | null) => (w && r ? (r === 1 ? w : w * (1 + Math.min(r, 30) / 30)) : 0);

// --- The web's src/lib/workout.ts ----------------------------------------------------------------

const workingIndex = (we: RawEx, index: number) => we.sets.slice(0, index).filter((s) => s.kind !== 'warmup').length;
function setLabel(set: RawSet, index: number, letter: string) {
  if (set.kind === 'warmup') return 'W';
  if (set.kind === 'drop') return 'D';
  if (set.kind === 'failure') return 'F';
  return `${index + 1}${letter}`;
}
function previousFor(we: RawEx, index: number): Prev | null {
  if (we.sets[index]?.kind === 'warmup') return null;
  return we.previous[workingIndex(we, index)] ?? null;
}
/** What to prefill: last session's matching set, unless today already deviated from it (carry today's). */
function suggestFor(we: RawEx, index: number) {
  const empty = { weightKg: null as number | null, reps: null as number | null, durationSec: null as number | null };
  if (we.sets[index]?.kind === 'warmup') return empty;
  const prevAt = (i: number) => we.previous[workingIndex(we, i)] ?? we.previous[we.previous.length - 1] ?? null;
  const prev = prevAt(index);
  let weightKg = prev?.weightKg ?? null;
  let reps = prev?.reps ?? null;
  const durationSec = prev?.durationSec ?? null;
  for (let j = index - 1; j >= 0; j--) {
    const s = we.sets[j];
    if (s.kind === 'warmup') continue;
    if (s.weightKg == null && s.reps == null) continue;
    const pj = prevAt(j);
    if (s.weightKg != null && s.weightKg !== (pj?.weightKg ?? undefined)) weightKg = s.weightKg;
    if (reps === null && s.reps != null) reps = s.reps;
    if (weightKg === null && s.weightKg != null) weightKg = s.weightKg;
    break;
  }
  return { weightKg, reps, durationSec };
}
/** Consecutive exercises sharing a group form one superset block, lettered A, B, … */
function toBlocks(exercises: RawEx[]) {
  const blocks: { group: string | null; items: { we: RawEx; letter: string }[] }[] = [];
  for (const we of exercises) {
    const last = blocks[blocks.length - 1];
    if (we.group && last && last.group === we.group) last.items.push({ we, letter: '' });
    else blocks.push({ group: we.group ?? null, items: [{ we, letter: '' }] });
  }
  for (const b of blocks) {
    if (b.items.length > 1) b.items.forEach((it, i) => (it.letter = String.fromCharCode(65 + i)));
    else b.group = null;
  }
  return blocks;
}
/** No rest between the exercises of a superset round; the round's last one rests. */
function restAfter(w: RawWorkout, we: RawEx) {
  const next = w.exercises[w.exercises.findIndex((x) => x._id === we._id) + 1];
  if (we.group && next && next.group === we.group) return 0;
  return we.restSec;
}
/** Where the keypad goes after logging: the next exercise of a superset round, else this one's next set. */
function nextTarget(w: RawWorkout, we: RawEx, setIndex: number): { we: RawEx; index: number } | null {
  const idx = w.exercises.findIndex((x) => x._id === we._id);
  const undoneAt = (x: RawEx, k: number) => {
    const i = x.sets.findIndex((s, j) => !s.done && s.kind !== 'warmup' && workingIndex(x, j) === k);
    return i >= 0 ? { we: x, index: i } : null;
  };
  if (we.group) {
    let start = idx;
    while (start > 0 && w.exercises[start - 1].group === we.group) start--;
    let end = idx;
    while (end < w.exercises.length - 1 && w.exercises[end + 1].group === we.group) end++;
    const members = w.exercises.slice(start, end + 1);
    if (members.length > 1) {
      const k = workingIndex(we, setIndex);
      for (const m of members.slice(idx - start + 1)) {
        const hit = undoneAt(m, k);
        if (hit) return hit;
      }
      for (const m of members) {
        const hit = undoneAt(m, k + 1);
        if (hit) return hit;
      }
      return null;
    }
  }
  const j = we.sets.findIndex((s, i) => i > setIndex && !s.done);
  return j >= 0 ? { we, index: j } : null;
}
export function currentExercise(raw: RawWorkout): RawEx | undefined {
  const w = applyOutbox(raw);
  let last: { we: RawEx; index: number; at: number } | null = null;
  for (const we of w.exercises)
    for (const [index, s] of we.sets.entries())
      if (s.done && (s.doneAt ?? 0) > (last?.at ?? 0)) last = { we, index, at: s.doneAt ?? 0 };
  const next = last ? nextTarget(w, last.we, last.index) : null;
  return next?.we ?? w.exercises.find((x) => x.sets.some((set) => !set.done)) ?? w.exercises.at(-1);
}
const tabsFor = (t: Tracking) =>
  t === 'reps' ? ['reps', 'rir'] : t === 'duration' ? ['duration'] : ['weight', 'reps', 'rir'];
/** Plate-sized steps: bigger jumps for barbells and machines in lb. */
function stepFor(we: RawEx, unit: string) {
  if (!isLb(unit)) return 2.5;
  const eq = (we.exercise.equipment ?? []).join(' ').toLowerCase();
  return /barbell|smith|machine|leg press|hack/.test(eq) ? 5 : 2.5;
}

// --- Shaping it for the screen ---------------------------------------------------------------------

function present(w: RawWorkout | null, unit: string, sending: Sending): View {
  if (!w) {
    return {
      has: false,
      id: '',
      title: '',
      startedAt: 0,
      notes: '',
      restEndsAt: 0,
      restTotal: 0,
      lastAt: 0,
      lastSetId: '',
      ...sending,
      unit,
      volume: '',
      prCount: 0,
      count: 0,
      blocks: [],
    };
  }
  const exercises = w.exercises.map((x) => ({ ...x, sets: [...x.sets].sort((a, b) => a.order - b.order) }));
  const work: RawWorkout = { ...w, exercises };
  let volume = 0,
    prCount = 0;
  const blocks = toBlocks(exercises).map((b) => ({
    key: b.items[0].we._id,
    superset: b.group !== null,
    rounds: Math.max(...b.items.map((i) => i.we.sets.length)),
    label: b.items.map((i) => i.we.exercise.name).join(' and '),
    items: b.items.map(({ we, letter }): Ex => {
      const t = we.exercise.tracking;
      const position = exercises.indexOf(we);
      const prev = exercises[position - 1],
        next = exercises[position + 1];
      const grouped = Boolean(we.group && (prev?.group === we.group || next?.group === we.group));
      const ref = Math.max(we.best?.weightKg ?? 0, ...we.previous.map((p) => p.weightKg ?? 0));
      const softKg = ref > 0 ? Math.max(ref * 2.5, ref + 40) : 300;
      const sets = we.sets.map((s, i): SetV => {
        if (s.done && s.kind !== 'warmup') volume += (s.weightKg ?? 0) * (s.reps ?? 0);
        if (s.isPr) prCount++;
        const sug = suggestFor(we, i);
        const value = (v: number | null | undefined, sv: number | null, weight: boolean) => {
          if (v != null) return { text: weight ? fmtNum(toDisplay(v, unit)) : String(v), sug: false };
          if (s.done || sv === null) return { text: '', sug: false };
          return { text: weight ? fmtNum(toDisplay(sv, unit)) : String(sv), sug: true };
        };
        const wv = value(s.weightKg, sug.weightKg, true),
          rv = value(s.reps, sug.reps, false),
          dv = value(s.durationSec, sug.durationSec, false);
        const p = previousFor(we, i);
        let before = '';
        for (let j = i - 1; j >= 0; j--)
          if (we.sets[j].kind !== 'warmup') {
            before = we.sets[j]._id;
            break;
          }
        // Where the keypad goes once this set is logged (computed as if it were done).
        const patched = { ...we, sets: we.sets.map((x) => (x._id === s._id ? { ...x, done: true } : x)) };
        const w2 = { ...work, exercises: exercises.map((x) => (x._id === we._id ? patched : x)) };
        const nt = nextTarget(w2, patched, i);
        let nextField = '';
        if (nt) {
          const nset = nt.we.sets[nt.index];
          const loadSuggested = suggestFor(nt.we, nt.index).weightKg;
          nextField =
            nt.we.exercise.tracking === 'weighted_bodyweight' && !loadSuggested && nset.weightKg == null
              ? 'reps'
              : tabsFor(nt.we.exercise.tracking)[0];
        }
        const what =
          t === 'duration'
            ? sug.durationSec
              ? `${sug.durationSec}s`
              : ''
            : sug.weightKg
              ? `${fmtWeight(sug.weightKg, unit)} × ${sug.reps ?? '?'}`
              : sug.reps
                ? `${sug.reps} reps`
                : '';
        const loaded = Boolean(s.weightKg && s.reps);
        return {
          id: s._id,
          label: setLabel(s, workingIndex(we, i), letter),
          kind: s.kind ?? 'working',
          done: s.done,
          pr: Boolean(s.isPr),
          weight: wv.text,
          weightSug: wv.sug,
          reps: rv.text,
          repsSug: rv.sug,
          rir: s.rir != null ? String(s.rir) : '',
          dur: dv.text,
          durSug: dv.sug,
          prevW: p?.weightKg != null ? fmtNum(toDisplay(p.weightKg, unit)) : '',
          prev: p ? fmtSet(p, t, unit) : '—',
          before,
          nextId: nt ? nt.we.sets[nt.index]._id : '',
          nextWe: nt ? nt.we._id : '',
          nextField,
          upNext: `${we.exercise.name}${what ? ` · ${what}` : ''}`,
          fold:
            t === 'duration'
              ? `${fmtNum(s.durationSec)}s`
              : s.weightKg
                ? `${fmtWeight(s.weightKg, unit)}×${s.reps ?? '—'}`
                : `${s.reps ?? '—'}`,
          setText: fmtSet(s, t, unit),
          prLoaded: loaded,
          e1rm: loaded ? `≈ ${fmtWeight(e1rm(s.weightKg, s.reps), unit)} ${unit}` : '',
        };
      });
      const best = we.best;
      return {
        id: we._id,
        exerciseId: we.exercise._id,
        slug: we.exercise.slug ?? '',
        name: we.exercise.name,
        thumb: we.exercise.thumbnailUrl ?? '',
        tracking: t,
        letter,
        position,
        isLast: position === exercises.length - 1,
        notes: we.notes ?? '',
        restSec: we.restSec,
        restText: we.restSec ? fmtClock(we.restSec) : 'Off',
        restAfter: restAfter(work, we),
        repsTarget: fmtReps(we.repLow, we.repHigh),
        repLow: we.repLow ?? 0,
        repHigh: we.repHigh ?? we.repLow ?? 0,
        best:
          best && (best.weightKg || best.reps)
            ? t === 'reps' || !best.weightKg
              ? `${best.reps} reps`
              : `${t === 'weighted_bodyweight' ? '+' : ''}${fmtWeight(best.weightKg, unit)}×${best.reps ?? '—'}`
            : '',
        bestSet: best ? fmtSet({ weightKg: best.weightKg, reps: best.reps }, t, unit) : '',
        bestE1rm: best?.e1rmKg ? `≈ ${fmtWeight(best.e1rmKg, unit)} ${unit}` : '',
        weightLabel: t === 'weighted_bodyweight' ? `+${unit}` : unit,
        step: stepFor(we, unit),
        softLimit: toDisplay(softKg, unit) ?? 300,
        hardLimit: toDisplay(1000, unit) ?? 1000,
        grouped,
        nextName: next ? next.exercise.name : '',
        fold: we.sets
          .filter((s) => s.kind !== 'warmup')
          .map((s) =>
            t === 'duration'
              ? `${fmtNum(s.durationSec)}s`
              : s.weightKg
                ? `${fmtWeight(s.weightKg, unit)}×${s.reps ?? '—'}`
                : `${s.reps ?? '—'}`,
          )
          .join(' · '),
        prs: we.sets.filter((s) => s.isPr).length,
        sets,
      };
    }),
  }));
  const lastDone = exercises
    .flatMap((x) => x.sets)
    .reduce<RawSet | null>((a, s) => (s.done && (s.doneAt ?? 0) > (a?.doneAt ?? 0) ? s : a), null);
  return {
    has: true,
    id: w._id,
    title: w.title,
    startedAt: w.startedAt,
    notes: w.notes ?? '',
    restEndsAt: w.restEndsAt ?? 0,
    restTotal: w.restTotalSec ?? 0,
    lastAt: lastDone?.doneAt ?? w.startedAt,
    lastSetId: lastDone?._id ?? '',
    ...sending,
    unit,
    volume: volume > 0 ? fmtVolume(volume, unit) : '',
    prCount,
    count: exercises.length,
    blocks,
  };
}

// --- The outbox -------------------------------------------------------------------------------------

type SetArgs = {
  updateSet: FunctionArgs<typeof api.workouts.updateSet>;
  completeSet: FunctionArgs<typeof api.workouts.completeSet>;
  uncompleteSet: FunctionArgs<typeof api.workouts.uncompleteSet>;
};
type Call = { [N in keyof SetArgs]: { name: N; args: SetArgs[N] } }[keyof SetArgs];
type SetIs = Pick<RawSet, 'done' | 'doneAt' | (typeof FIELDS)[number]>;
/** `at`: when it was made (the view's clock); `workoutId` and `base`: the workout and its set shown then. */
type Op = Call & {
  id: number;
  user: string;
  workoutId: string;
  at: number;
  exercise?: string;
  exerciseId?: string;
  workout?: string;
  base?: SetIs;
  unsent?: true;
};
type Outcome = { state: 'sent'; isPr: boolean } | { state: 'waiting' } | { state: 'refused'; error: string };

const OUTBOX = 'app:/data/workout-outbox.json';
const UNSAVED = 'This phone couldn’t save that change, so it wasn’t kept. Free up some space and try again.';
const FINISHING = 'This workout is being finished, so that set wasn’t logged. You can add it in History.';
const UNREAD = 'This phone couldn’t open the sets it still has to send, so nothing was changed. Try again in a moment.';
const SESSION_OVER = 'Not signed in';
const setId = (id: string) => id as Id<'sets'>;
const workoutIdOf = (id: string) => id as Id<'workouts'>;
const KEPT = 'A set may no longer fit its workout, so Lift didn’t save the change. It’s kept here as not sent.';
let loading: Promise<void> = Promise.resolve();
let reading = false;
let loaded = false;
let fileBehind = false;
let screenMissesOps = false;
let outbox: Op[] = [];
const waitingOf = (user: string) => outbox.filter((o) => o.user === user && !o.unsent);
/** Why the oldest op still waits: it reached no server, or the server failed. */
const stuck = new Map<string, 'offline' | 'server'>();
let opSeq = 0;
let replySeq = 0;
/** The ops a send is waiting on, and what became of them. Any other refusal is told by the next refusal or flush. */
const awaited = new Set<number>();
const outcomes = new Map<number, Outcome>();
let untold: { user: string; why: string }[] = [];
/** The workout the workout screen last showed: the one a new op belongs to. */
let shownId = '';
let finishingId = '';
let exerciseOf = new Map<string, { row: string; exercise: string; exerciseId: string; is: RawSet }>();
let signedIn: string | null = null;
const ANYONE = '';
/** Who signed out, and has not signed in since: a set they were still logging is not kept. */
const left = new Set<string>();

const isOp = (o: unknown): o is Op => {
  const op = o as Partial<Op> | null;
  return (
    !!op &&
    typeof op.id === 'number' &&
    typeof op.user === 'string' &&
    typeof op.at === 'number' &&
    (op.name === 'updateSet' || op.name === 'completeSet' || op.name === 'uncompleteSet') &&
    typeof op.args?.setId === 'string'
  );
};

const isMissing = (e: unknown) => typeof e === 'object' && e !== null && 'code' in e && e.code === 'ENOENT';

function loadOutbox(storage: Storage): Promise<void> {
  if (loaded || reading) return loading;
  reading = true;
  loading = (async () => {
    let kept: unknown = [];
    try {
      const bytes = await storage.fs.readFile(OUTBOX);
      try {
        kept = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        console.log('workout: the kept sets are not JSON');
      }
    } catch (e) {
      if (isBake(e)) throw e;
      if (!isMissing(e)) {
        console.log(`workout: the kept sets were not read: ${String(e)}`);
        reading = false;
        screenMissesOps = true;
        return;
      }
    }
    reading = false;
    outbox = Array.isArray(kept) ? kept.filter(isOp) : [];
    opSeq = Math.max(opSeq, ...outbox.map((o) => o.id));
    loaded = true;
  })();
  return loading;
}
/** Work done one at a time, each in its own source's async turn: a send from a plain `.then` callback is refused. */
function line() {
  let last: Promise<void> = Promise.resolve();
  return async <T>(work: () => Promise<T>): Promise<T> => {
    const before = last;
    let release = () => {};
    last = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await before;
      return await work();
    } finally {
      release();
    }
  };
}
const sendInTurn = line();
const writeInTurn = line();

async function saved(storage: Storage, ops: Op[]): Promise<boolean> {
  try {
    await storage.fs.atomicWriteFile(OUTBOX, new TextEncoder().encode(JSON.stringify(ops)));
    return true;
  } catch (e) {
    if (isBake(e)) throw e;
    return false;
  }
}
const writesSettled = () => writeInTurn(async () => {});
let unsaved = 0;
const add = (storage: Storage, op: Op) =>
  writeInTurn(async () => {
    if (left.has(op.user) || left.has(ANYONE)) return false;
    const added = { ...op, base: baseOf(op) };
    if (!(await saved(storage, [...outbox, added]))) {
      unsaved++;
      return false;
    }
    outbox = [...outbox, added];
    fileBehind = false;
    return true;
  });
const change = (storage: Storage, to: (ops: Op[]) => Op[]) =>
  writeInTurn(async () => {
    if (!loaded) return false;
    outbox = to(outbox);
    fileBehind = !(await saved(storage, outbox));
    return !fileBehind;
  });
const drop = (storage: Storage, gone: (o: Op) => boolean) => change(storage, (ops) => ops.filter((o) => !gone(o)));

export const UNREADABLE = -1;
const ofPerson = (user: string | null) => (o: { user: string }) => user === null || o.user === user;
async function countOf(storage: Storage, user: string | null): Promise<number> {
  await loadOutbox(storage);
  return loaded ? bySet(outbox.filter(ofPerson(user))).length : UNREADABLE;
}
export const setsToForget = (storage: Storage, user: string | null) => writeInTurn(() => countOf(storage, user));
export const isAgreed = (sets: number, agreed: number) =>
  sets === UNREADABLE ? agreed === UNREADABLE : sets <= Math.max(agreed, 0);

/** Signing out deletes this person's sets, or everyone's (null), if they are no more than the `agreed`; else false. */
export const forgetOutbox = (storage: Storage, user: string | null, agreed: number) => {
  const askedIn = signIns;
  return writeInTurn(async () => {
    const sets = await countOf(storage, user);
    const theirs = ofPerson(user);
    const signedInSince = askedIn !== signIns;
    const isBack = user === null ? signedInSince : (signedInAt.get(user) ?? 0) > askedIn;
    if (!isBack) left.add(user ?? ANYONE);
    if (!signedInSince) shownId = '';
    untold = untold.filter((u) => !theirs(u));
    if (sets === UNREADABLE || !isAgreed(sets, agreed)) return false;
    outbox = outbox.filter((o) => !theirs(o));
    fileBehind = !(await saved(storage, outbox));
    return !fileBehind;
  });
};

let signIns = 0;
const signedInAt = new Map<string, number>();
export function sendSetsAs(user: string | null) {
  signedIn = user;
  if (user === null) return;
  signedInAt.set(user, ++signIns);
  left.delete(user);
  left.delete(ANYONE);
}

const inSessionOf = (user: string) => () => {
  if (user !== signedIn) throw new LiftError('server', SESSION_OVER);
};
function sendOp(op: Op): Promise<unknown> {
  refuseWhileOpening();
  const theirSession = inSessionOf(op.user);
  switch (op.name) {
    case 'updateSet':
      return mutate(api.workouts.updateSet, op.args, theirSession);
    case 'completeSet':
      return mutate(api.workouts.completeSet, op.args, theirSession);
    case 'uncompleteSet':
      return mutate(api.workouts.uncompleteSet, op.args, theirSession);
  }
}
const DELETED = 'That set was deleted, so the change to it wasn’t saved.';
const isGone = (message: string) => /not found/i.test(message);
const refusedWords = (message: string) => (isGone(message) ? DELETED : message || 'That set didn’t save.');

function tell({ id, user }: Op, why: string) {
  if (awaited.has(id)) outcomes.set(id, { state: 'refused', error: why });
  else if (why !== KEPT) untold.push({ user, why });
}

type There = { ended: boolean; sets: Map<string, { exerciseId: string; is: RawSet }> };
async function askWorkout(workoutId: string, user: string): Promise<There> {
  try {
    const w = await askLift(api.workouts.get, { workoutId: workoutIdOf(workoutId) }).finally(inSessionOf(user));
    const names = new Map(w.exercises.flatMap((x) => x.sets.map((is) => [is._id, x.exercise.name] as const)));
    outbox = outbox.map((o) =>
      o.workoutId === workoutId ? { ...o, workout: w.title, exercise: o.exercise ?? names.get(o.args.setId) } : o,
    );
    const sets = w.exercises.flatMap((x) => x.sets.map((is) => [is._id, { exerciseId: x.exerciseId, is }] as const));
    return { ended: w.status !== 'active', sets: new Map(sets) };
  } catch (e) {
    if (isBake(e)) throw e;
    const { code, message } = explain(e);
    throw new LiftError(code === 'refused' && !isGone(message) ? 'server' : code, message);
  }
}
const moved = (op: Op, exerciseId: string) => op.exerciseId !== undefined && op.exerciseId !== exerciseId;
const sameSet = (op: Op) => (o: Op) =>
  o.user === op.user && o.args.setId === op.args.setId && !(o.exerciseId && moved(op, o.exerciseId));

function together(ops: Op[]): { undone: boolean; values: Prev & { kind?: string } } {
  const undone = ops.filter((o) => o.name !== 'updateSet').at(-1)?.name === 'uncompleteSet';
  return { undone, values: Object.assign({}, ...ops.map((o) => o.args)) };
}
const FIELDS = ['weightKg', 'reps', 'rir', 'durationSec', 'kind'] as const;
const LIFT_KEEPS = { weightKg: 1000, reps: 1, rir: 1, durationSec: 10, kind: 1 };
const differsIn = (a: Partial<SetIs>, b: Partial<SetIs>) => (f: (typeof FIELDS)[number]) => {
  const kept = (v: unknown) => (typeof v === 'number' ? Math.round(v * LIFT_KEEPS[f]) : (v ?? null));
  return f in a && kept(a[f]) !== kept(b[f]);
};
const differs = (a: Partial<SetIs>, b: Partial<SetIs>) => FIELDS.some(differsIn(a, b));
function changes(ops: Op[], s: RawSet): boolean {
  const { undone, values } = together(ops);
  return undone || differs(values, s);
}
const OUR_TICK_AT_LIFTS_TIME = undefined;
type InLift = { tappedAt?: number; doneAt?: number };
const withTickSent = <T extends { doneAt?: number }>(is: T, tick: InLift): T =>
  is.doneAt === tick.tappedAt ? { ...is, doneAt: tick.doneAt } : is;
const isAsShown = ({ base }: Op, s: RawSet) => base !== undefined && base.done === s.done && !differs(base, s);
function overwrites(ops: Op[], s: RawSet): boolean {
  const { base } = ops[0];
  const { values } = together(ops);
  return !!base && FIELDS.some((f) => s[f] != null && differsIn(base, s)(f) && differsIn(values, s)(f));
}
function baseOf(op: Op): SetIs | undefined {
  const shown = exerciseOf.get(op.args.setId);
  if (!shown) return undefined;
  const { done, doneAt, weightKg, reps, rir, durationSec, kind } = withWaiting(shown.is, shown.exerciseId);
  return {
    done,
    doneAt,
    weightKg: weightKg ?? null,
    reps: reps ?? null,
    rir: rir ?? null,
    durationSec: durationSec ?? null,
    kind,
  };
}

const hasNumbers = ({ name, args }: Op) =>
  name !== 'uncompleteSet' && [args.weightKg, args.reps, args.durationSec].some((v) => v != null);

/** Send what waits, oldest first, one at a time, until one cannot be sent now. */
const drain = (storage: Storage, user: string) =>
  sendInTurn(async () => {
    const cleared = new Set<number>();
    let first = true;
    let op: Op | undefined;
    while ((op = waitingOf(user).find((o) => cleared.has(o.id)) ?? waitingOf(user)[0])) {
      const { id, workoutId } = op;
      const tapped = first && awaited.has(id) && workoutId === shownId && heardFromLift();
      first = false;
      let decided = [op];
      let keep = false;
      let has = false;
      let tickSent: InLift = {};
      let theirs: RawSet | undefined;
      try {
        const there = tapped || !workoutId ? undefined : await askWorkout(workoutId, user);
        const now = there?.sets.get(op.args.setId);
        if (now && moved(op, now.exerciseId)) keep = true;
        else if (there && now && (op.base || !cleared.has(id))) {
          const itsOps = waitingOf(user).filter(sameSet(op));
          const next = itsOps.map((o) => isAsShown(o, now.is)).lastIndexOf(true);
          const ended = there.ended && !cleared.has(id);
          const { base } = itsOps[0];
          const itsTick = !!base?.done && (base.doneAt ?? now.is.doneAt) === now.is.doneAt;
          const unsure = !itsTick && together(itsOps).undone;
          has = now.is.done && !changes(itsOps, now.is);
          keep = !has && (now.is.done ? ended || next < 0 || unsure : next < 0 && overwrites(itsOps, now.is));
          if (has || keep) decided = itsOps;
          else if (next > 0) {
            has = true;
            decided = itsOps.slice(0, next);
            if (itsTick) tickSent = { tappedAt: itsOps[next].base?.doneAt, doneAt: now.is.doneAt };
          } else for (const o of itsOps) cleared.add(o.id);
          if (has) theirs = now.is;
        }
        if (!keep) {
          const value = has ? null : await sendOp(op);
          if (!has && op.name === 'completeSet') tickSent = { tappedAt: op.at, doneAt: OUR_TICK_AT_LIFTS_TIME };
          const shown = exerciseOf.get(op.args.setId);
          if (shown) {
            const is = theirs ?? withTickSent(decided.reduce(withOp, shown.is), tickSent);
            exerciseOf.set(op.args.setId, { ...shown, is });
          }
          for (const o of decided)
            if (awaited.has(o.id))
              outcomes.set(o.id, { state: 'sent', isPr: Boolean((value as { isPr?: boolean } | null)?.isPr) });
        }
        stuck.delete(user);
      } catch (e) {
        if (isBake(e)) throw e;
        const failure = explain(e);
        if (failure.code !== 'refused' || failure.message === SESSION_OVER) {
          stuck.set(user, failure.code === 'offline' ? 'offline' : 'server');
          return;
        }
        const why = refusedWords(failure.message);
        const partKept = outbox.filter((o) => o.unsent).some(sameSet(op));
        keep = isGone(failure.message) && (partKept || hasNumbers(op));
        if (!keep) tell(op, why);
      }
      const ids = new Set(decided.map((o) => o.id));
      if (keep) {
        for (const o of decided) tell(o, KEPT);
        await change(storage, (ops) => ops.map((o) => (ids.has(o.id) ? { ...o, unsent: true } : o)));
      } else {
        const itsNext = sameSet(op);
        await change(storage, (ops) =>
          ops
            .filter((o) => !ids.has(o.id))
            .map((o) => (o.base && itsNext(o) ? { ...o, base: withTickSent(o.base, tickSent) } : o)),
        );
      }
    }
    stuck.delete(user);
  });
async function drainQuietly(storage: Storage, user: string) {
  try {
    await drain(storage, user);
    if (fileBehind) await drop(storage, () => false);
  } catch (e) {
    if (isBake(e)) throw e;
  }
}

async function send(storage: Storage, user: string, at: number, call: Call, name?: string): Promise<Outcome> {
  const workoutId = shownId;
  const missed = screenMissesOps;
  await loadOutbox(storage);
  if (!loaded || missed) return { state: 'refused', error: UNREAD };
  const { exerciseId, exercise } = exerciseOf.get(call.args.setId) ?? { exercise: name };
  const op: Op = { ...call, id: ++opSeq, user, workoutId, at, exercise, exerciseId };
  awaited.add(op.id);
  if (!(await add(storage, op))) {
    awaited.delete(op.id);
    return { state: 'refused', error: UNSAVED };
  }
  await drainQuietly(storage, user);
  awaited.delete(op.id);
  const waits = outbox.some((o) => o.id === op.id);
  const out = outcomes.get(op.id) ?? (waits ? { state: 'waiting' } : { state: 'refused', error: DELETED });
  outcomes.delete(op.id);
  return out;
}

/** Refusals of ops no send was waiting on (sent after a reconnect), for the next refusal or flush to tell. */
function takeUntold(user: string): string {
  const told = [...new Set(untold.filter((u) => u.user === user).map((u) => u.why))].join(' ');
  untold = untold.filter((u) => u.user !== user);
  return told;
}

function nameWaiting(w: RawWorkout) {
  exerciseOf = new Map(
    w.exercises.flatMap((x) =>
      x.sets.map((s) => [s._id, { row: x._id, exercise: x.exercise.name, exerciseId: x.exerciseId, is: s }] as const),
    ),
  );
  outbox = outbox.map((o) => {
    const is = exerciseOf.get(o.args.setId);
    if (!is) return o;
    const { exercise, exerciseId } = o.exerciseId ? o : is;
    return { ...o, exercise, exerciseId, workout: w.title };
  });
}

function withOp(s: RawSet, op: Op): RawSet {
  const v: Partial<RawSet> = {};
  for (const [k, val] of Object.entries(op.args))
    if (k !== 'setId' && val !== undefined) (v as Record<string, unknown>)[k] = val;
  if (op.name === 'completeSet') return { ...s, ...v, done: true, doneAt: op.at };
  if (op.name === 'uncompleteSet') return { ...s, done: false, isPr: false, doneAt: undefined };
  return { ...s, ...v };
}
const withWaiting = (s: RawSet, exerciseId: string): RawSet =>
  outbox.filter((o) => !o.unsent && o.args.setId === s._id && !moved(o, exerciseId)).reduce(withOp, s);
/** The waiting ops applied to Lift's answer, so the screen shows them until Lift has them. */
function applyOutbox(w: RawWorkout): RawWorkout {
  if (!outbox.length) return w;
  return {
    ...w,
    exercises: w.exercises.map((x) => ({ ...x, sets: x.sets.map((s) => withWaiting(s, x.exerciseId)) })),
  };
}

function bySet(all: Op[]): Op[][] {
  const sets: Op[][] = [];
  for (const o of all) {
    const set = sets.find((ops) => ops.every(sameSet(o)));
    if (set) set.push(o);
    else sets.push([o]);
  }
  return sets;
}
const cardsOf = (user: string): Map<string, Op[]> =>
  new Map(bySet(outbox.filter((o) => o.unsent && o.user === user)).map((ops) => [String(ops[0].id), ops]));
function unsentOf(user: string, unit: string): View['unsent'] {
  return [...cardsOf(user)].map(([id, ops]) => {
    const last = ops[ops.length - 1];
    const { undone, values: is } = together(ops);
    const tracking = is.weightKg ? 'weight_reps' : is.durationSec && !is.reps ? 'duration' : 'reps';
    const { minutes } = localDay(last.at);
    return {
      id,
      name: ops.find((o) => o.exercise)?.exercise ?? 'Exercise unknown',
      text: undone ? 'Not done' : fmtSet(is, tracking, unit, ` ${unit} × `),
      when: `${dayMonth(last.at)}, ${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}${last.workout ? ` · ${last.workout}` : ''}`,
    };
  });
}

function sending(user: string, unit: string): Sending {
  const theirs = waitingOf(user).length;
  const unsettled = !loaded || fileBehind;
  const queued = unsettled ? Math.max(theirs, 1) : theirs;
  const why = theirs > 0 ? stuck.get(user) : undefined;
  const unsent = unsentOf(user, unit);
  return {
    unread: !loaded,
    queued,
    offline: why === 'offline',
    waiting: unsettled || why === 'server',
    unsent,
    untold: untold.some((u) => u.user === user),
  };
}

// --- Values typed on the keypad ------------------------------------------------------------------

/** Text typed for a field, in the person's unit, as Lift stores it (kg); null for empty. */
function toServer(field: string, text: string, tracking: string, unit: string): number | null {
  if (text === '' || text === '.') return null;
  const n = Number.parseFloat(text);
  if (!Number.isFinite(n)) return null;
  if (field === 'weight') {
    // 0 kg on a loaded lift means "not entered", not an empty bar.
    if (n === 0 && tracking === 'weight_reps') return null;
    return fromDisplay(n, unit);
  }
  return n;
}
const argKey = (f: string) =>
  f === 'weight' ? 'weightKg' : f === 'reps' ? 'reps' : f === 'rir' ? 'rir' : 'durationSec';
const KINDS = ['working', 'warmup', 'drop', 'failure'] as const;

function reply(user: string, out: Outcome, id: string, name: string): Reply {
  const seq = ++replySeq;
  if (out.state === 'refused') {
    const told = takeUntold(user);
    return {
      ok: false,
      error: told ? `${out.error} ${told}` : out.error,
      isPr: false,
      setId: id,
      seq,
      queued: false,
      name,
    };
  }
  return {
    ok: true,
    error: '',
    isPr: out.state === 'sent' && out.isPr,
    setId: id,
    seq,
    queued: out.state === 'waiting',
    name,
  };
}
const failed = (id: string, error: string): Reply => ({
  ok: false,
  error,
  isPr: false,
  setId: id,
  seq: ++replySeq,
  queued: false,
  name: '',
});
const done = (message: string, id = ''): Done => ({ ok: true, error: '', message, id });
const notDone = (error: string): Done => ({ ok: false, error, message: '', id: '' });

/** A write's outcome as the screen's reply: ok, or Lift's reason. */
async function edit(pending: Promise<unknown>, message: string): Promise<Done> {
  try {
    const v = await pending;
    return done(message, typeof v === 'string' ? v : '');
  } catch (e) {
    if (isBake(e)) throw e;
    return notDone(explain(e).message);
  }
}

// --- The exercise's sheet (the web's ExerciseDetail, as the workout opens it) ---------------------

type RawInfo = FunctionReturnType<typeof api.library.get>;
const youtubeId = (url: string | null | undefined) =>
  url?.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/)?.[1] ?? null;
const dayMonth = (ms: number) => {
  const { d, m } = localDay(ms);
  return `${d} ${MONTHS[m - 1]}`;
};

function presentInfo(data: RawInfo, unit: string): Info {
  const muscles = data.muscles.filter(
    (m, i, all) => !(m.name.startsWith('All ') && all.some((o, j) => j !== i && o.group === m.group)),
  );
  const primary = muscles.filter((m) => m.role === 'primary');
  const secondary = muscles.filter((m) => m.role === 'secondary' && !primary.some((p) => p.name === m.name));
  const steps = data.steps.map((s) => s.trim()).filter(Boolean);
  const anyLoad = data.sessions.some((s) => s.sets.some((x) => (x.weightKg ?? 0) > 0));
  const loadedM = data.tracking === 'weight_reps' || (data.tracking === 'weighted_bodyweight' && anyLoad);
  type S = RawInfo['sessions'][number]['sets'][number];
  const score = (x: S | null) =>
    !x
      ? -1
      : data.tracking === 'duration'
        ? (x.durationSec ?? 0)
        : loadedM
          ? (x.weightKg ?? 0) * 1000 + (x.reps ?? 0)
          : (x.reps ?? 0);
  const value = (x: S | null) =>
    !x
      ? 0
      : data.tracking === 'duration'
        ? (x.durationSec ?? 0)
        : loadedM
          ? (toDisplay(x.weightKg, unit) ?? 0)
          : (x.reps ?? 0);
  const perSession = [...data.sessions]
    .reverse()
    .map((s) => ({ at: s.at, top: s.sets.reduce<S | null>((b, x) => (score(x) > score(b) ? x : b), null) }));
  const points = perSession.filter((p) => p.top).map((p) => ({ x: p.at, y: value(p.top) }));
  const bestIdx = perSession.reduce((bi, p, i) => (value(p.top) > value(perSession[bi]?.top ?? null) ? i : bi), 0);
  const best = perSession[bestIdx];
  // The chart: a 320 × 120 box, the line and the area under it.
  let line = '',
    area = '',
    dots: { x: number; y: number }[] = [];
  if (points.length >= 2) {
    const xs = points.map((p) => p.x),
      ys = points.map((p) => p.y);
    const x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      y0 = Math.min(...ys),
      y1 = Math.max(...ys);
    const W = 320,
      H = 120,
      pad = 8;
    dots = points.map((p) => ({
      x: Math.round((pad + ((p.x - x0) / (x1 - x0 || 1)) * (W - 2 * pad)) * 10) / 10,
      y: Math.round((H - pad - ((p.y - y0) / (y1 - y0 || 1)) * (H - 2 * pad)) * 10) / 10,
    }));
    line = dots.map((d, i) => `${i ? 'L' : 'M'}${d.x} ${d.y}`).join(' ');
    area = `${line} L${dots[dots.length - 1].x} ${H} L${dots[0].x} ${H} Z`;
  }
  const yt = youtubeId(data.videoUrl);
  return {
    name: data.name,
    video: yt ? `https://www.youtube.com/watch?v=${yt}` : '',
    poster: yt ? `https://i.ytimg.com/vi/${yt}/hqdefault.jpg` : '',
    steps,
    cue: data.cues[0] ?? '',
    primary: primary.map((m) => m.name).join(', '),
    secondary: secondary.map((m) => m.name).join(', '),
    metricName: data.tracking === 'duration' ? 'Longest hold' : loadedM ? 'Heaviest set' : 'Most reps',
    bestText: best?.top ? fmtSet(best.top, data.tracking, unit) : '',
    bestDate: best?.top ? dayMonth(best.at) : '',
    metricUnit: data.tracking === 'duration' ? 's' : loadedM ? unit : 'reps',
    line,
    area,
    dots: dots.map((d, i) => ({ key: `${i}`, x: d.x, y: d.y })),
    chartFrom: points.length >= 2 ? dayMonth(points[0].x) : '',
    chartTo: points.length >= 2 ? dayMonth(points[points.length - 1].x) : '',
    sessions: data.sessions.map((s) => ({
      id: s.workoutId,
      date: dayMonth(s.at),
      title: s.title,
      sets: s.sets.map((x, i) => ({ key: `${i}`, text: fmtSet(x, data.tracking, unit), pr: x.isPr })),
    })),
  };
}

// --- Sources -----------------------------------------------------------------------------------------

// The exercise changes the screen makes, by Convex function: the screen gives each one's arguments as JSON.
const EDITS = {
  addExercise: api.workouts.addExercise,
  removeExercise: api.workouts.removeExercise,
  swapExercise: api.workouts.swapExercise,
  updateExercise: api.workouts.updateExercise,
};
const isEdit = (name: string): name is keyof typeof EDITS => Object.hasOwn(EDITS, name);

/** The workout in progress, live, with what waits to be sent applied. Only the first ask waits, for the
 *  outbox's file. */
export function activeWorkout(
  [unit, user, , rev]: Parameters<Sources['workoutActive']>[0],
  storage: Storage,
  onScreen: (workoutId: string) => void = () => {},
): View | Promise<View> {
  const ask = () =>
    read(rev, api.workouts.active, {}, (w) => {
      onScreen(w?._id ?? '');
      if (w) nameWaiting(w);
      return present(w ? applyOutbox(w) : null, unit, sending(user, unit));
    });
  return loaded ? ask() : loadOutbox(storage).then(ask);
}

async function finish([workoutId, notes, user]: Parameters<Sources['workoutFinish']>[0], storage: Storage) {
  const unsavedBefore = unsaved;
  await loadOutbox(storage);
  if (!loaded) return notDone(UNREAD);
  await writesSettled();
  if (unsaved > unsavedBefore) return notDone(UNSAVED);
  await drainQuietly(storage, user);
  if (waitingOf(user).some((o) => o.workoutId === workoutId)) {
    return notDone(
      stuck.get(user) === 'server'
        ? 'Lift hasn’t saved every set yet. Try again in a moment.'
        : 'Still saving sets. Finish once you’re back online.',
    );
  }
  const id = workoutIdOf(workoutId);
  const args = notes ? { workoutId: id, notes } : { workoutId: id };
  const r = await edit(mutate(api.workouts.finish, args, inSessionOf(user)), '');
  return r.ok && !r.id ? { ...r, id: workoutId } : r;
}

export const sources: Pick<
  Sources,
  | 'workoutActive'
  | 'workoutLogSet'
  | 'workoutEditSet'
  | 'workoutUnlogSet'
  | 'workoutSetKind'
  | 'workoutAddSet'
  | 'workoutRemoveSet'
  | 'workoutFlush'
  | 'workoutDropUnsent'
  | 'workoutEdit'
  | 'workoutRest'
  | 'workoutFinish'
  | 'workoutDiscard'
  | 'workoutInfo'
> = {
  workoutActive: (args, _store, storage) =>
    activeWorkout(args, storage, (workoutId) => {
      shownId = workoutId;
      if (loaded) screenMissesOps = false;
    }),

  workoutLogSet: async ([id, weight, reps, rir, dur, tracking, unit, name, user, now], _store, storage) => {
    if (finishingId && finishingId === shownId) return failed(id, FINISHING);
    const args: SetArgs['completeSet'] = { setId: setId(id) };
    const texts: Record<string, string> = { weight, reps, rir, duration: dur };
    for (const f of tabsFor(tracking)) args[argKey(f)] = toServer(f, texts[f], tracking, unit);
    return reply(user, await send(storage, user, now, { name: 'completeSet', args }, name), id, name);
  },

  workoutEditSet: async ([id, field, text, tracking, unit, user, now], _store, storage) => {
    const args: SetArgs['updateSet'] = { setId: setId(id) };
    args[argKey(field)] = toServer(field, text, tracking, unit);
    return reply(user, await send(storage, user, now, { name: 'updateSet', args }), id, '');
  },

  workoutUnlogSet: async ([id, user, now], _store, storage) =>
    reply(user, await send(storage, user, now, { name: 'uncompleteSet', args: { setId: setId(id) } }), id, ''),

  workoutSetKind: async ([id, kind, user, now], _store, storage) => {
    const k = KINDS.find((x) => x === kind);
    if (!k) return failed(id, 'Not a kind of set.');
    return reply(
      user,
      await send(storage, user, now, { name: 'updateSet', args: { setId: setId(id), kind: k } }),
      id,
      '',
    );
  },

  workoutAddSet: async ([weId, user], _store, storage) => {
    await loadOutbox(storage);
    await drainQuietly(storage, user);
    const r = await edit(mutate(api.workouts.addSet, { workoutExerciseId: weId as Id<'workoutExercises'> }), '');
    return r.ok ? reply(user, { state: 'sent', isPr: false }, '', '') : failed('', r.error);
  },

  workoutRemoveSet: async ([id, user], _store, storage) => {
    await loadOutbox(storage);
    await drainQuietly(storage, user);
    const r = await edit(mutate(api.workouts.removeSet, { setId: setId(id) }), '');
    if (!r.ok) return failed(id, r.error); // its waiting edits stay: the set is still there
    await drop(storage, (o) => !o.unsent && o.args.setId === id);
    return reply(user, { state: 'sent', isPr: false }, id, '');
  },

  // Sends what waits (the screen asks when the connection returns, and again with a backoff).
  workoutFlush: async ([user, told], _store, storage) => {
    await loadOutbox(storage);
    const notSent = () => outbox.filter((o) => o.unsent && o.user === user).length;
    const before = notSent();
    await drainQuietly(storage, user);
    const { queued, waiting, unsent } = sending(user, '');
    const kept = notSent() > before ? [KEPT] : [];
    return { queued, waiting, unsent: unsent.length, error: told ? [...kept, takeUntold(user)].join(' ').trim() : '' };
  },

  workoutDropUnsent: async ([id, user], _store, storage) => {
    const card = new Set(
      cardsOf(user)
        .get(id)
        ?.map((o) => o.id),
    );
    await drop(storage, (o) => card.has(o.id));
    return done('');
  },

  workoutEdit: async ([name, argsJson, message], _store, storage) => {
    if (!isEdit(name)) return notDone('Not a workout change.');
    const changesTheirSets = name === 'removeExercise' || name === 'swapExercise';
    if (changesTheirSets && (!loaded || screenMissesOps)) return notDone(UNREAD);
    const args = JSON.parse(argsJson);
    const make = () => edit(mutate(EDITS[name], args), message);
    if (!changesTheirSets) return make();
    const rows = exerciseOf;
    const theirs = (o: Op) => !o.unsent && rows.get(o.args.setId)?.row === args.workoutExerciseId;
    // No set is sent meanwhile. After a swap, its waiting sets are the new exercise's.
    return sendInTurn(async () => {
      const r = await make();
      if (r.ok && name === 'removeExercise') await drop(storage, (o) => theirs(o));
      if (r.ok && name === 'swapExercise')
        await change(storage, (ops) =>
          ops.map((o) => (theirs(o) ? { ...o, exercise: undefined, exerciseId: undefined } : o)),
        );
      return r;
    });
  },

  workoutRest: async ([workoutId, addSec, skip]) => {
    const id = workoutIdOf(workoutId);
    return edit(mutate(api.workouts.rest, skip ? { workoutId: id, skip: true } : { workoutId: id, addSec }), '');
  },

  workoutFinish: async (args, _store, storage) => {
    finishingId = args[0];
    try {
      return await finish(args, storage);
    } finally {
      finishingId = '';
    }
  },

  workoutDiscard: async ([workoutId, user], _store, storage) => {
    await loadOutbox(storage);
    const r = await edit(mutate(api.workouts.remove, { workoutId: workoutIdOf(workoutId) }), '');
    // Only a workout that is gone takes its waiting sets with it.
    if (r.ok) await drop(storage, (o) => o.user === user && o.workoutId === workoutId);
    return r;
  },

  workoutInfo: ([id, unit, rev]) =>
    read(rev, api.library.get, { id, historyLimit: 40 }, (data) => presentInfo(data, unit)),
};
