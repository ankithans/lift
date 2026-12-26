// The shared core of Lift's data modules: Convex's client (Exact's @exact/convex) over one socket,
// this device's session, the person's time zone, and the formatting every screen uses. Each area's
// module (data/<area>.ts) answers its screens' sources with these; app.ts merges them.
//
// Reads are live queries: `read(rev, api.x.y, args, shape)`, where `rev` is the root's `live.rev`,
// so a change anywhere (this device, the web, an agent) shows on every screen in one commit, with
// no polling and no refresh after a write. Writes are `write(api.x.y, args)`: a shaped reply.
import { convex, ConvexFailure } from '@exact/convex';
import { getFunctionName } from 'convex/server';
import { convexToJson, jsonToConvex } from 'convex/values';
import type { FunctionArgs, FunctionReference, FunctionReturnType } from 'convex/server';
import type { Result } from '../app.contract.d.ts';
import {
  answerKey,
  answersFor,
  dropAnswer,
  forgetSeen,
  keepAnswer,
  keepSeen,
  keptAnswer,
  lastSeen,
  seenKey,
  seenPairKey,
} from './answers.ts';
import { api } from './api.gen.ts';
import { hoursMinutes } from './widget-timeline.ts';

export { api };

// The deployment's socket origin, which is also the `net.websocket` grant. The local stand-in
// (server.ts) unless a build names another: production is never reached by accident.
// Production: LIFT_CONVEX=wss://ardent-butterfly-982.convex.cloud; dev: wss://giddy-goldfish-291.convex.cloud.
export const CONVEX = import.meta.env.LIFT_CONVEX ?? 'ws://127.0.0.1:3210';
const IDLE_TIMEOUT_MS = 30000;
export const cx = convex(CONVEX, { getFunctionName, convexToJson, jsonToConvex }, { idleTimeoutMs: IDLE_TIMEOUT_MS });

export type Reply = Result<'accountSetZone'>;
export const ok: Reply = { ok: true, error: '' };
export const refusal = (error: string): Reply => ({ ok: false, error });

/** Why a call failed, as `failure(x).code` reads it: offline, refused (Convex said no) or server. */
export class LiftError extends Error {
  constructor(
    readonly code: 'offline' | 'refused' | 'server',
    message: string,
  ) {
    super(message);
  }
}
/** The build bakes sources ahead of time and its calls throw `bake`: always rethrow those. */
export const isBake = (e: unknown) => (e as { code?: string } | null)?.code === 'bake';

/** A failure in words a person can act on, and whether the call surely did not run. */
export function explain(e: unknown): LiftError {
  if (e instanceof LiftError) return e;
  if (e instanceof ConvexFailure) {
    const data = e.data as unknown;
    if (typeof data === 'string') return new LiftError('refused', data);
    if (data && typeof data === 'object' && typeof (data as { message?: unknown }).message === 'string') {
      return new LiftError('refused', (data as { message: string }).message);
    }
    if (e.message.startsWith('Not connected to Convex')) return new LiftError('offline', OFFLINE);
    if (e.again !== undefined)
      return new LiftError('offline', 'The connection dropped before Lift answered. Try again.');
  }
  return new LiftError('server', 'Lift had a problem. Try again.');
}

type Query = FunctionReference<'query'>;
type Mutation = FunctionReference<'mutation'>;
type Action = FunctionReference<'action'>;

const OFFLINE = 'Can’t reach Lift. Check your connection and try again.';
type Waiter = { open: () => void; shut: (why: LiftError) => void };
let held = false;
let renewing = false;
let waiters: Waiter[] = [];

function release(each: (w: Waiter) => void) {
  const now = waiters;
  waiters = [];
  now.forEach(each);
}

export function holdSession() {
  held = true;
}
export function renewingSession(now: boolean) {
  renewing = now;
  if (!now && held) release((w) => w.shut(new LiftError('offline', OFFLINE)));
}
export function openSession() {
  held = false;
  release((w) => w.open());
}

const sessionOpens = () => new Promise<void>((open, shut) => waiters.push({ open, shut }));
const OPENS_SESSION = 'auth:signIn';
async function connects(rev: number): Promise<void> {
  try {
    await cx.query(rev, api.profile.me, {});
  } catch (e) {
    throw isBake(e) ? e : explain(e);
  }
}
async function onceOpen<T>(rev: number, ask: () => T | Promise<T>): Promise<T> {
  await connects(rev);
  if (held) await sessionOpens();
  return await ask();
}
export function refuseWhileOpening() {
  if (held) throw new LiftError('offline', OFFLINE);
}
async function admitted(name: string): Promise<void> {
  if (!held || name === OPENS_SESSION) return;
  if (!renewing) await connects(0);
  if (held) await sessionOpens();
}

const isAnswerOf = <Q extends Query>(_ref: Q, value: unknown): value is FunctionReturnType<Q> => value !== undefined;
function fromPhone<Q extends Query, T>(
  ref: Q,
  key: string,
  shape: (value: FunctionReturnType<Q>) => T,
): { answer: T } | null {
  const kept = keptAnswer(key);
  if (!kept || !isAnswerOf(ref, kept.value)) return null;
  try {
    return { answer: shape(kept.value) };
  } catch (e) {
    if (isBake(e)) throw e;
    dropAnswer(key);
    return null;
  }
}

/** Vendor: Exact's client drops a query no screen has asked for in two `rev`s, with its answer still on the way. */
const asking = new Set<() => unknown>();
let askedAt = 0;
function keepAsking(rev: number) {
  if (rev <= askedAt) return;
  askedAt = rev;
  void Promise.allSettled([...asking].map((ask) => ask()));
}
async function untilAnswered<Q extends Query>(ref: Q, args: FunctionArgs<Q>): Promise<FunctionReturnType<Q>> {
  const ask = async () => await cx.query(0, ref, args);
  asking.add(ask);
  try {
    return await ask();
  } finally {
    asking.delete(ask);
  }
}

/**
 * A live query's answer at `rev`, mapped to the resource's shape in the same turn. Until Lift answers, what
 * this phone last heard stands in for it. A failure fails the resource, which keeps showing its last answer.
 */
export function read<Q extends Query, T>(
  rev: number,
  ref: Q,
  args: FunctionArgs<Q>,
  shape: (value: FunctionReturnType<Q>) => T,
): T | Promise<T> {
  const key = answerKey(getFunctionName(ref), args);
  const phone = () => fromPhone(ref, key, shape);
  const seen = seenKey(getFunctionName(ref), args);
  const lastShown = () => {
    const last = lastSeen(seen);
    return last && isAnswerOf(ref, last.value) ? { answer: shape(last.value) } : null;
  };
  if (held) {
    const kept = phone();
    return kept ? kept.answer : onceOpen(rev, () => read(rev, ref, args, shape));
  }
  const failed = (e: unknown) => {
    const why = isBake(e) ? e : explain(e);
    const kept = why instanceof LiftError && why.code === 'offline' ? phone() : null;
    if (kept) return kept.answer;
    throw why;
  };
  try {
    const asked = answersFor();
    const answer = cx.query(rev, ref, args, (value) => {
      keepAnswer(key, value, asked);
      keepSeen(seen, value, asked);
      return shape(value);
    });
    keepAsking(rev);
    if (!(answer instanceof Promise)) return answer;
    const kept = phone() ?? lastShown();
    if (!kept) return answer.catch(failed);
    answer.catch((e) => console.log(`${key || seen} still shows this phone's copy: ${String(e)}`));
    return kept.answer;
  } catch (e) {
    return failed(e);
  }
}

async function pairOnceAnswered<T>(answers: unknown[], again: () => T | Promise<T>): Promise<T> {
  await Promise.all(answers);
  return await again();
}

type Asked<Q extends Query> = { ref: Q; args: FunctionArgs<Q> };

// Protocol: a Transition brings every query to one timestamp, so two answers already here are never from two moments.
export function readPair<A extends Query, B extends Query, T>(
  rev: number,
  a: Asked<A>,
  b: Asked<B>,
  shape: (a: FunctionReturnType<A>, b: FunctionReturnType<B>) => T,
): T | Promise<T> {
  const first = read(rev, a.ref, a.args, (value) => ({ value }));
  const second = read(rev, b.ref, b.args, (value) => ({ value }));
  const seen = seenPairKey(getFunctionName(a.ref), a.args, b.args);
  if (first instanceof Promise || second instanceof Promise) {
    const answer = pairOnceAnswered([first, second], () => readPair(rev, a, b, shape));
    const last = lastSeen(seen)?.value as [FunctionReturnType<A>, FunctionReturnType<B>] | undefined;
    if (!last || held) return answer;
    answer.catch((e) => console.log(`${seen} still shows this phone's copy: ${String(e)}`));
    return shape(...last);
  }
  keepSeen(seen, [first.value, second.value], answersFor());
  return shape(first.value, second.value);
}

let dials = 0;
let heardOn = -1;
let asks = 0;
export function dial() {
  dials++;
  return cx.live();
}
export const heardFromLift = () => heardOn === dials;

/** Until a new connection answers, the client gives the last one's answers: a query never asked before goes first. */
export async function askLift<Q extends Query>(ref: Q, args: FunctionArgs<Q>): Promise<FunctionReturnType<Q>> {
  refuseWhileOpening();
  const on = dials;
  try {
    if (!heardFromLift())
      await untilAnswered(api.workouts.list, { paginationOpts: { numItems: 1, cursor: null, id: ++asks } });
    const answer = await untilAnswered(ref, args);
    heardOn = on;
    return answer;
  } catch (e) {
    throw isBake(e) ? e : explain(e);
  }
}

/** A mutation's result, or a LiftError. `allowed` may throw one, in the same turn as the send. */
export async function mutate<M extends Mutation>(
  ref: M,
  args: FunctionArgs<M>,
  allowed = () => {},
): Promise<FunctionReturnType<M>> {
  const name = getFunctionName(ref);
  await admitted(name);
  try {
    allowed();
    forgetSeen(name);
    return await cx.mutation(ref, args);
  } catch (e) {
    throw isBake(e) ? e : explain(e);
  } finally {
    forgetSeen(name);
  }
}

/** An action's result (a call to Spotify, WHOOP, Google), or a LiftError. */
export async function download(url: string, path: string, ms: number): Promise<void> {
  const r = await fetch(url, { exactBodyTo: path, signal: AbortSignal.timeout(ms) } as RequestInit);
  if (!r.ok) throw new LiftError('server', `${url} answered ${r.status}`);
}

export async function act<A extends Action>(
  ref: A,
  args: FunctionArgs<A>,
  allowed = () => {},
): Promise<FunctionReturnType<A>> {
  const name = getFunctionName(ref);
  await admitted(name);
  try {
    allowed();
    forgetSeen(name);
    return await cx.action(ref, args);
  } catch (e) {
    throw isBake(e) ? e : explain(e);
  } finally {
    forgetSeen(name);
  }
}

export type SessionTokens = { token: string; refreshToken: string };
export type SignInAnswer = { tokens: SessionTokens | null; error: string; offline: boolean };

export async function authSignIn(provider: string, params: Record<string, string>): Promise<SignInAnswer> {
  try {
    const answer = await cx.action(api.auth.signIn, { provider, params });
    return { tokens: answer.tokens ?? null, error: '', offline: false };
  } catch (e) {
    if (isBake(e)) throw e;
    const why = explain(e);
    const raw = e instanceof Error ? e.message : String(e);
    return { tokens: null, error: why.code === 'server' ? raw : why.message, offline: why.code === 'offline' };
  }
}

/** A reply from a mutation's or an action's outcome: ok, or the reason in words (a sheet keeps what was typed). */
export async function replyOf(pending: Promise<unknown>): Promise<Reply> {
  try {
    await pending;
    return ok;
  } catch (e) {
    if (isBake(e)) throw e;
    return refusal(explain(e).message);
  }
}

/** A mutation as a shaped reply. */
export const write = <M extends Mutation>(ref: M, args: FunctionArgs<M>) => replyOf(mutate(ref, args));

// --- Time, in the person's own time zone (their Lift profile's, as the web app uses) ----------
// The data module may not read the clock: every source that needs "now" takes it as an argument
// from the view (its `now`, epoch ms). The zone is learnt from the profile (account source).

let zone = 'Asia/Calcutta';
let zoneOffset = 330;
export const currentZone = () => zone;
export function setZone(tz: string, atMs: number) {
  zone = tz || zone;
  zoneOffset = offsetAt(zone, atMs);
}

/** Minutes east of UTC in `tz` at `ms`. */
export function offsetAt(tz: string, ms: number): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    }).formatToParts(new Date(ms));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
    return Math.round((local - Math.floor(ms / 60000) * 60000) / 60000);
  } catch {
    return zoneOffset;
  }
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** A YYYY-MM-DD key's parts and weekday (0 = Sunday). */
export function ymd(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}
/** The local calendar day of `ms`, in the person's zone. */
export function localDay(ms: number) {
  const t = new Date(ms + offsetAt(zone, ms) * 60000);
  return {
    y: t.getUTCFullYear(),
    m: t.getUTCMonth() + 1,
    d: t.getUTCDate(),
    weekday: t.getUTCDay(),
    minutes: t.getUTCHours() * 60 + t.getUTCMinutes(),
  };
}
export const dayKeyOf = (ms: number) => {
  const { y, m, d } = localDay(ms);
  return `${y}-${pad2(m)}-${pad2(d)}`;
};
export const midnightOf = (date: string) => localTime(date, 0);
/** When the clocks read `minutes` past midnight of `date`, with the offset read at the answer. */
export function localTime(date: string, minutes: number) {
  const { y, m, d } = ymd(date);
  const wall = Date.UTC(y, m - 1, d) + minutes * 60000;
  const first = wall - offsetAt(zone, wall) * 60000;
  const second = wall - offsetAt(zone, first) * 60000;
  if (second === first) return first;
  const third = wall - offsetAt(zone, second) * 60000;
  return third === second ? second : Math.max(first, second);
}
export function offsetShifts(from: number, to: number) {
  const STEP = 6 * 3600000;
  const shifts = [{ at: from, offset: offsetAt(zone, from) }];
  for (let lo = from; lo < to; lo += STEP) {
    const before = shifts[shifts.length - 1].offset;
    let [a, b] = [lo, Math.min(lo + STEP, to)];
    if (offsetAt(zone, b) === before) continue;
    while (b - a > 60000) {
      const mid = a + Math.floor((b - a) / 120000) * 60000;
      if (offsetAt(zone, mid) === before) a = mid;
      else b = mid;
    }
    shifts.push({ at: b, offset: offsetAt(zone, b) });
  }
  return shifts;
}
/** `date` moved by `days`, as a key. */
export function addDays(date: string, days: number) {
  const { y, m, d } = ymd(date);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}
export const dayLabel = (date: string) => {
  const { m, d, weekday } = ymd(date);
  return `${WEEKDAYS_LONG[weekday]}, ${MONTHS_LONG[m - 1]} ${d}`;
};
export const shortDay = (date: string) => {
  const { d, weekday } = ymd(date);
  return `${WEEKDAYS[weekday]} ${d}`;
};
/** "Wed 25 Nov" for an instant. */
export function whenLabel(ms: number) {
  const { m, d, weekday } = localDay(ms);
  return `${WEEKDAYS[weekday]} ${d} ${MONTHS[m - 1]}`;
}

// --- Formatting (the web's src/lib/format.ts, src/components/plan/colors.ts) -------------------

export const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);
export { hoursMinutes };
/** Minutes from midnight as 24-hour "07:30". */
export const hm = (min: number) => {
  const { h, m } = hoursMinutes(min);
  return `${pad2(h % 24)}:${pad2(m)}`;
};
/** Minutes from midnight as the planner's compact "7:30". */
export const clock = (min: number) => {
  const { h, m } = hoursMinutes(min);
  return `${h % 24}:${pad2(m)}`;
};
/** A duration in minutes as "1h 30m". */
export const duration = (min: number) => {
  const { h, m } = hoursMinutes(min);
  return !h ? `${m}m` : m ? `${h}h ${m}m` : `${h}h`;
};
/** Seconds as "2:00". */
export const restText = (sec: number) => {
  const { h: min, m: s } = hoursMinutes(sec);
  return `${min}:${pad2(s)}`;
};
export const thousands = (n: number) =>
  Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** A weight in kg as typed ("27.5"), or "" for none. */
export const kg = (n: number | null | undefined) =>
  n === null || n === undefined ? '' : `${Math.round(n * 100) / 100}`;
export const minutesText = (sec: number) =>
  sec >= 3600 ? `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min` : `${Math.round(sec / 60)} min`;
/** A planner area's colour token in app.forma (area.c1 … area.c11), by Google Calendar colour id. */
export const areaTint = (colorId: string | null | undefined) =>
  `area.c${colorId && /^(?:[1-9]|1[01])$/.test(colorId) ? colorId : '8'}`;

/** Text typed into a number field: a number, null for empty, or 'bad'. */
export function parseNumber(text: string): number | null | 'bad' {
  const t = text.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n < 100000 ? n : 'bad';
}
