// Workout's data: the workout in progress (get_active_workout), shaped for screens/workout.contract,
// and every write the live screen makes. The web's src/lib/workout.ts (suggestions, labels,
// supersets, where the keypad goes next) is ported here, so the view only lays it out.
//
// Set writes (update_set, complete_set, uncomplete_set) go through an outbox, as the web's
// src/lib/outbox.ts does: each is recorded before it is sent and leaves only when Lift answers,
// sent one at a time in the order they were made. Without a connection they wait (the screen
// keeps showing them and says it is offline) and go out on the next read. The outbox is kept in a
// file when the app grants it (`fs.read`/`fs.write app:/data/workout-outbox.json`), so a relaunch
// replays it; without the grant it lives as long as the app does.
import type { Result, Sources, Storage, Store } from '../app.contract.d.ts';
import { isBake, LiftError, MONTHS, localDay, pad2, legacyTool } from './core.ts';

type View = Result<'workoutActive'>;
type Ex = View['blocks'][number]['items'][number];
type SetV = Ex['sets'][number];
type Reply = Result<'workoutLogSet'>;
type Done = Result<'workoutEdit'>;
type Info = Result<'workoutInfo'>;

// --- The server's workout (convex/core/workouts.ts loadWorkout) --------------------------------

type Tracking = 'weight_reps' | 'weighted_bodyweight' | 'reps' | 'duration' | string;
type RawSet = {
  _id: string; done: boolean; kind?: string; isPr?: boolean; doneAt?: number; order: number;
  weightKg?: number | null; reps?: number | null; rir?: number | null; durationSec?: number | null;
};
type Prev = { weightKg?: number | null; reps?: number | null; rir?: number | null; durationSec?: number | null };
type RawEx = {
  _id: string; exerciseId: string; order: number; group?: string | null; notes?: string | null;
  restSec: number; repLow?: number | null; repHigh?: number | null;
  exercise: { _id: string; name: string; slug?: string; thumbnailUrl?: string | null; tracking: Tracking; equipment?: string[] };
  sets: RawSet[]; previous: Prev[];
  best: { e1rmKg: number | null; weightKg: number | null; reps: number | null } | null;
};
type RawWorkout = {
  _id: string; title: string; startedAt: number; notes?: string | null;
  restEndsAt?: number | null; restTotalSec?: number | null; exercises: RawEx[];
};

// --- Units and formatting (the web's src/lib/format.ts) -----------------------------------------

const LB_PER_KG = 2.20462262185;
const isLb = (unit: string) => unit === 'lb';
function toDisplay(kg: number | null | undefined, unit: string): number | null {
  if (kg === null || kg === undefined) return null;
  return isLb(unit) ? Math.round(kg * LB_PER_KG * 2) / 2 : Math.round(kg * 100) / 100;
}
const fromDisplay = (v: number, unit: string) => (isLb(unit) ? Math.round((v / LB_PER_KG) * 1000) / 1000 : v);
const fmtNum = (n: number | null | undefined) =>
  n === null || n === undefined || Number.isNaN(n) ? '—' : Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
const fmtWeight = (kg: number | null | undefined, unit: string) => { const v = toDisplay(kg, unit); return v === null ? '—' : fmtNum(v); };
function fmtClock(sec: number) {
  const s = Math.max(0, Math.ceil(sec)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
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
  return Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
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
      for (const m of members.slice(idx - start + 1)) { const hit = undoneAt(m, k); if (hit) return hit; }
      for (const m of members) { const hit = undoneAt(m, k + 1); if (hit) return hit; }
      return null;
    }
  }
  const j = we.sets.findIndex((s, i) => i > setIndex && !s.done);
  return j >= 0 ? { we, index: j } : null;
}
const tabsFor = (t: Tracking) => (t === 'reps' ? ['reps', 'rir'] : t === 'duration' ? ['duration'] : ['weight', 'reps', 'rir']);
/** Plate-sized steps: bigger jumps for barbells and machines in lb. */
function stepFor(we: RawEx, unit: string) {
  if (!isLb(unit)) return 2.5;
  const eq = (we.exercise.equipment ?? []).join(' ').toLowerCase();
  return /barbell|smith|machine|leg press|hack/.test(eq) ? 5 : 2.5;
}

// --- Shaping it for the screen ---------------------------------------------------------------------

function present(w: RawWorkout | null, unit: string, queued: number, offline: boolean): View {
  if (!w) {
    return { has: false, id: '', title: '', startedAt: 0, notes: '', restEndsAt: 0, restTotal: 0, queued, offline, unit, volume: '', prCount: 0, count: 0, blocks: [] };
  }
  const exercises = w.exercises.map((x) => ({ ...x, sets: [...x.sets].sort((a, b) => a.order - b.order) }));
  const work: RawWorkout = { ...w, exercises };
  let volume = 0, prCount = 0;
  const blocks = toBlocks(exercises).map((b) => ({
    key: b.items[0].we._id,
    superset: b.group !== null,
    rounds: Math.max(...b.items.map((i) => i.we.sets.length)),
    label: b.items.map((i) => i.we.exercise.name).join(' and '),
    items: b.items.map(({ we, letter }): Ex => {
      const t = we.exercise.tracking;
      const position = exercises.indexOf(we);
      const prev = exercises[position - 1], next = exercises[position + 1];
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
        const wv = value(s.weightKg, sug.weightKg, true), rv = value(s.reps, sug.reps, false), dv = value(s.durationSec, sug.durationSec, false);
        const p = previousFor(we, i);
        let before = '';
        for (let j = i - 1; j >= 0; j--) if (we.sets[j].kind !== 'warmup') { before = we.sets[j]._id; break; }
        // Where the keypad goes once this set is logged (computed as if it were done).
        const patched = { ...we, sets: we.sets.map((x) => (x._id === s._id ? { ...x, done: true } : x)) };
        const w2 = { ...work, exercises: exercises.map((x) => (x._id === we._id ? patched : x)) };
        const nt = nextTarget(w2, patched, i);
        let nextField = '';
        if (nt) {
          const nset = nt.we.sets[nt.index];
          const loadSuggested = suggestFor(nt.we, nt.index).weightKg;
          nextField = nt.we.exercise.tracking === 'weighted_bodyweight' && !loadSuggested && nset.weightKg == null ? 'reps' : tabsFor(nt.we.exercise.tracking)[0];
        }
        const what = t === 'duration'
          ? (sug.durationSec ? `${sug.durationSec}s` : '')
          : sug.weightKg ? `${fmtWeight(sug.weightKg, unit)} × ${sug.reps ?? '?'}` : sug.reps ? `${sug.reps} reps` : '';
        const loaded = Boolean(s.weightKg && s.reps);
        return {
          id: s._id,
          label: setLabel(s, workingIndex(we, i), letter),
          kind: s.kind ?? 'working',
          done: s.done,
          pr: Boolean(s.isPr),
          weight: wv.text, weightSug: wv.sug,
          reps: rv.text, repsSug: rv.sug,
          rir: s.rir != null ? String(s.rir) : '',
          dur: dv.text, durSug: dv.sug,
          prevW: p?.weightKg != null ? fmtNum(toDisplay(p.weightKg, unit)) : '',
          prev: p ? fmtSet(p, t, unit) : '—',
          before,
          nextId: nt ? nt.we.sets[nt.index]._id : '',
          nextWe: nt ? nt.we._id : '',
          nextField,
          upNext: `${we.exercise.name}${what ? ` · ${what}` : ''}`,
          fold: t === 'duration' ? `${fmtNum(s.durationSec)}s` : s.weightKg ? `${fmtWeight(s.weightKg, unit)}×${s.reps ?? '—'}` : `${s.reps ?? '—'}`,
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
        best: best && (best.weightKg || best.reps) ? (t === 'reps' || !best.weightKg ? `${best.reps} reps` : `${t === 'weighted_bodyweight' ? '+' : ''}${fmtWeight(best.weightKg, unit)}×${best.reps ?? '—'}`) : '',
        bestSet: best ? fmtSet({ weightKg: best.weightKg, reps: best.reps }, t, unit) : '',
        bestE1rm: best?.e1rmKg ? `≈ ${fmtWeight(best.e1rmKg, unit)} ${unit}` : '',
        weightLabel: t === 'weighted_bodyweight' ? `+${unit}` : unit,
        step: stepFor(we, unit),
        softLimit: toDisplay(softKg, unit) ?? 300,
        hardLimit: toDisplay(1000, unit) ?? 1000,
        grouped,
        nextName: next ? next.exercise.name : '',
        fold: we.sets.filter((s) => s.kind !== 'warmup').map((s) => (t === 'duration' ? `${fmtNum(s.durationSec)}s` : s.weightKg ? `${fmtWeight(s.weightKg, unit)}×${s.reps ?? '—'}` : `${s.reps ?? '—'}`)).join(' · '),
        prs: we.sets.filter((s) => s.isPr).length,
        sets,
      };
    }),
  }));
  return {
    has: true,
    id: w._id,
    title: w.title,
    startedAt: w.startedAt,
    notes: w.notes ?? '',
    restEndsAt: w.restEndsAt ?? 0,
    restTotal: w.restTotalSec ?? 0,
    queued,
    offline,
    unit,
    volume: volume > 0 ? fmtVolume(volume, unit) : '',
    prCount,
    count: exercises.length,
    blocks,
  };
}

// --- The outbox -------------------------------------------------------------------------------------

type OpName = 'update_set' | 'complete_set' | 'uncomplete_set';
type Op = { id: number; name: OpName; args: Record<string, unknown>; at: number };
type Outcome = { state: 'sent'; value: unknown } | { state: 'waiting' } | { state: 'refused'; error: string };

const OUTBOX = 'app:/data/workout-outbox.json';
let outbox: Op[] = [];
let loaded = false;
let opSeq = 0;
let replySeq = 0;
const outcomes = new Map<number, Outcome>();
let chain: Promise<void> = Promise.resolve();
/** The last workout Lift answered, to show (with the outbox applied) while there is no connection. */
let last: RawWorkout | null = null;

async function loadOutbox(storage: Storage) {
  if (loaded) return;
  loaded = true;
  try {
    const kept = JSON.parse(new TextDecoder().decode(await storage.fs.readFile(OUTBOX))) as Op[];
    // Three days old is stale (a finished or deleted workout): drop it, as the web does.
    if (Array.isArray(kept)) outbox = kept.concat(outbox);
    opSeq = Math.max(opSeq, ...outbox.map((o) => o.id));
  } catch (e) {
    if (isBake(e)) throw e; // no file yet, or no grant: the outbox is this run's only
  }
}
async function saveOutbox(storage: Storage) {
  try {
    await storage.fs.atomicWriteFile(OUTBOX, new TextEncoder().encode(JSON.stringify(outbox.slice(-200))));
  } catch (e) {
    if (isBake(e)) throw e;
  }
}

/** Signing out: nothing this person queued is kept for the next one. */
export async function forgetOutbox(storage: Storage) {
  outbox = [];
  last = null;
  outcomes.clear();
  loaded = true;
  await saveOutbox(storage);
}

/** Send what waits, oldest first, one at a time. Stops at the first op the network refuses. */
function drain(store: Store, storage: Storage): Promise<void> {
  const run = async () => {
    while (outbox.length) {
      const op = outbox[0];
      try {
        const value = await legacyTool(store, op.name, op.args);
        outcomes.set(op.id, { state: 'sent', value });
      } catch (e) {
        if (isBake(e)) throw e;
        const reason = (e as LiftError).code;
        if (reason === 'offline') break; // wait for the connection
        // Refused (a deleted set, a finished workout): don't retry it.
        outcomes.set(op.id, { state: 'refused', error: (e as Error).message || 'That didn’t save.' });
      }
      outbox = outbox.filter((o) => o.id !== op.id);
      await saveOutbox(storage);
    }
  };
  const next = chain.then(run, run);
  chain = next.catch(() => undefined);
  return next;
}

async function send(store: Store, storage: Storage, name: OpName, args: Record<string, unknown>): Promise<Outcome> {
  await loadOutbox(storage);
  // `at` is the op's order only: a data module may not read the clock.
  const op: Op = { id: ++opSeq, name, args, at: 0 };
  outbox.push(op);
  await saveOutbox(storage);
  try {
    await drain(store, storage);
  } catch (e) {
    if (isBake(e)) throw e;
  }
  const out = outcomes.get(op.id) ?? { state: 'waiting' as const };
  outcomes.delete(op.id);
  return out;
}

/** A queued op applied to the last answer, so the screen keeps it while offline. */
function applyOutbox(w: RawWorkout): RawWorkout {
  if (!outbox.length) return w;
  const patch = (s: RawSet): RawSet => {
    let out = s;
    for (const op of outbox) {
      if (op.args.setId !== s._id) continue;
      const { setId: _, kind, ...values } = op.args as Record<string, number | null | string | undefined>;
      const v: Partial<RawSet> = {};
      for (const [k, val] of Object.entries(values)) if (val !== undefined) (v as Record<string, unknown>)[k] = val;
      if (op.name === 'complete_set') out = { ...out, ...v, done: true };
      else if (op.name === 'uncomplete_set') out = { ...out, done: false, isPr: false };
      else out = { ...out, ...v, ...(typeof kind === 'string' ? { kind } : {}) };
    }
    return out;
  };
  return { ...w, exercises: w.exercises.map((x) => ({ ...x, sets: x.sets.map(patch) })) };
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
const argKey = (f: string) => (f === 'weight' ? 'weightKg' : f === 'reps' ? 'reps' : f === 'rir' ? 'rir' : 'durationSec');

function reply(out: Outcome, setId: string, name: string): Reply {
  const seq = ++replySeq;
  if (out.state === 'refused') return { ok: false, error: out.error, isPr: false, setId, seq, queued: false, name };
  if (out.state === 'waiting') return { ok: true, error: '', isPr: false, setId, seq, queued: true, name };
  const v = out.value as { isPr?: boolean } | null;
  return { ok: true, error: '', isPr: Boolean(v && typeof v === 'object' && v.isPr), setId, seq, queued: false, name };
}

async function edit(store: Store, name: string, args: Record<string, unknown>, message: string): Promise<Done> {
  try {
    const v = await legacyTool<unknown>(store, name, args);
    return { ok: true, error: '', message, id: typeof v === 'string' ? v : '' };
  } catch (e) {
    if (isBake(e)) throw e;
    return { ok: false, error: (e as Error).message || 'That didn’t save. Try again.', message: '', id: '' };
  }
}

// --- The exercise's sheet (the web's ExerciseDetail, as the workout opens it) ---------------------

type RawInfo = {
  name: string; tracking: Tracking; videoUrl?: string | null; thumbnailUrl?: string | null;
  steps: string[]; cues: string[]; muscles: { group: string; name: string; role: string }[];
  sessions: { workoutId: string; title: string; at: number; sets: { weightKg: number | null; reps: number | null; durationSec: number | null; isPr: boolean }[] }[];
};
const youtubeId = (url: string | null | undefined) => url?.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/)?.[1] ?? null;
const dayMonth = (ms: number) => { const { d, m } = localDay(ms); return `${d} ${MONTHS[m - 1]}`; };

function presentInfo(data: RawInfo, unit: string): Info {
  const muscles = data.muscles.filter((m, i, all) => !(m.name.startsWith('All ') && all.some((o, j) => j !== i && o.group === m.group)));
  const primary = muscles.filter((m) => m.role === 'primary');
  const secondary = muscles.filter((m) => m.role === 'secondary' && !primary.some((p) => p.name === m.name));
  const steps = data.steps.map((s) => s.trim()).filter(Boolean);
  const anyLoad = data.sessions.some((s) => s.sets.some((x) => (x.weightKg ?? 0) > 0));
  const loadedM = data.tracking === 'weight_reps' || (data.tracking === 'weighted_bodyweight' && anyLoad);
  type S = RawInfo['sessions'][number]['sets'][number];
  const score = (x: S | null) => (!x ? -1 : data.tracking === 'duration' ? (x.durationSec ?? 0) : loadedM ? (x.weightKg ?? 0) * 1000 + (x.reps ?? 0) : (x.reps ?? 0));
  const value = (x: S | null) => (!x ? 0 : data.tracking === 'duration' ? (x.durationSec ?? 0) : loadedM ? (toDisplay(x.weightKg, unit) ?? 0) : (x.reps ?? 0));
  const perSession = [...data.sessions].reverse().map((s) => ({ at: s.at, top: s.sets.reduce<S | null>((b, x) => (score(x) > score(b) ? x : b), null) }));
  const points = perSession.filter((p) => p.top).map((p) => ({ x: p.at, y: value(p.top) }));
  const bestIdx = perSession.reduce((bi, p, i) => (value(p.top) > value(perSession[bi]?.top ?? null) ? i : bi), 0);
  const best = perSession[bestIdx];
  // The chart: a 320 × 120 box, the line and the area under it.
  let line = '', area = '', dots: { x: number; y: number }[] = [];
  if (points.length >= 2) {
    const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const W = 320, H = 120, pad = 8;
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

export const sources: Pick<Sources,
  | 'workoutActive' | 'workoutLogSet' | 'workoutEditSet' | 'workoutUnlogSet' | 'workoutSetKind' | 'workoutAddSet' | 'workoutRemoveSet'
  | 'workoutEdit' | 'workoutRest' | 'workoutFinish' | 'workoutDiscard' | 'workoutInfo'> = {
  // The workout in progress. Sends what the outbox holds first, so the answer includes it.
  workoutActive: async ([unit], store, storage) => {
    await loadOutbox(storage);
    if (outbox.length) {
      try { await drain(store, storage); } catch (e) { if (isBake(e)) throw e; }
    }
    try {
      const w = await legacyTool<RawWorkout | null>(store, 'get_active_workout');
      last = w;
      return present(w ? applyOutbox(w) : null, unit, outbox.length, false);
    } catch (e) {
      if (isBake(e)) throw e;
      // No connection: the last answer, with what waits to be sent, marked offline.
      if ((e as LiftError).code === 'offline' && last) return present(applyOutbox(last), unit, outbox.length, true);
      throw e;
    }
  },

  workoutLogSet: async ([setId, weight, reps, rir, dur, tracking, unit, name], store, storage) => {
    const args: Record<string, unknown> = { setId };
    const fields = tabsFor(tracking);
    const texts: Record<string, string> = { weight, reps, rir, duration: dur };
    for (const f of fields) args[argKey(f)] = toServer(f, texts[f], tracking, unit);
    return reply(await send(store, storage, 'complete_set', args), setId, name);
  },

  workoutEditSet: async ([setId, field, text, tracking, unit], store, storage) =>
    reply(await send(store, storage, 'update_set', { setId, [argKey(field)]: toServer(field, text, tracking, unit) }), setId, ''),

  workoutUnlogSet: async ([setId], store, storage) => reply(await send(store, storage, 'uncomplete_set', { setId }), setId, ''),

  workoutSetKind: async ([setId, kind], store, storage) => reply(await send(store, storage, 'update_set', { setId, kind }), setId, ''),

  workoutAddSet: async ([weId], store, storage) => {
    try { await drain(store, storage); } catch (e) { if (isBake(e)) throw e; }
    const r = await edit(store, 'add_set', { workoutExerciseId: weId }, '');
    return { ok: r.ok, error: r.error, isPr: false, setId: '', seq: ++replySeq, queued: false, name: '' };
  },

  workoutRemoveSet: async ([setId], store, storage) => {
    // A removed set's waiting edits would only be refused: drop them.
    outbox = outbox.filter((o) => o.args.setId !== setId);
    await saveOutbox(storage);
    try { await drain(store, storage); } catch (e) { if (isBake(e)) throw e; }
    const r = await edit(store, 'remove_set', { setId }, '');
    return { ok: r.ok, error: r.error, isPr: false, setId, seq: ++replySeq, queued: false, name: '' };
  },

  // Everything else the screen changes: one tool and its arguments (as JSON), and the toast to show.
  workoutEdit: async ([name, argsJson, message], store) => {
    const allowed = ['add_workout_exercise', 'remove_workout_exercise', 'swap_workout_exercise', 'update_workout_exercise'];
    if (!allowed.includes(name)) return { ok: false, error: 'Not a workout change.', message: '', id: '' };
    return edit(store, name, JSON.parse(argsJson) as Record<string, unknown>, message);
  },

  workoutRest: async ([workoutId, addSec, skip], store) =>
    edit(store, 'set_rest_timer', skip ? { workoutId, skip: true } : { workoutId, addSec }, ''),

  workoutFinish: async ([workoutId, notes], store, storage) => {
    try { await drain(store, storage); } catch (e) { if (isBake(e)) throw e; }
    if (outbox.length) return { ok: false, error: 'Still saving sets. Finish once you’re back online.', message: '', id: '' };
    const r = await edit(store, 'finish_workout', notes ? { workoutId, notes } : { workoutId }, '');
    if (r.ok) last = null;
    return r.ok && !r.id ? { ...r, id: workoutId } : r;
  },

  workoutDiscard: async ([workoutId], store, storage) => {
    outbox = [];
    await saveOutbox(storage);
    const r = await edit(store, 'delete_workout', { workoutId }, '');
    if (r.ok) last = null;
    return r;
  },

  workoutInfo: async ([id, unit], store) => presentInfo(await legacyTool<RawInfo>(store, 'get_exercise', { id, historyLimit: 40 }), unit),
};
