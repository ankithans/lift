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
import { api } from './api.gen.ts';

export { api };

// The deployment's socket origin, which is also the `net.websocket` grant. Production unless a build
// sets LIFT_CONVEX: wss://giddy-goldfish-291.convex.cloud (dev, to try writes safely) or the tests'
// stand-in, ws://127.0.0.1:3210 (tools/standin.ts).
export const CONVEX = import.meta.env.LIFT_CONVEX ?? 'wss://ardent-butterfly-982.convex.cloud';
export const cx = convex(CONVEX, { getFunctionName, convexToJson, jsonToConvex });

export type Reply = Result<'accountSignOut'>;
export const ok: Reply = { ok: true, error: '' };
export const refusal = (error: string): Reply => ({ ok: false, error });

/** Why a call failed, as `failure(x).code` reads it: offline, refused (Convex said no) or server. */
export class LiftError extends Error {
  constructor(readonly code: 'offline' | 'refused' | 'server', message: string) { super(message); }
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
    if (e.message.startsWith('Not connected to Convex')) return new LiftError('offline', 'Can’t reach Lift. Check your connection and try again.');
    if (e.again !== undefined) return new LiftError('offline', 'The connection dropped before Lift answered. Try again.');
  }
  return new LiftError('server', 'Lift had a problem. Try again.');
}

type Query = FunctionReference<'query'>;
type Mutation = FunctionReference<'mutation'>;
type Action = FunctionReference<'action'>;

/**
 * A live query's answer at `rev`, mapped to the resource's shape in the same turn. A failure
 * fails the resource, which keeps showing its last answer.
 */
export function read<Q extends Query, T>(rev: number, ref: Q, args: FunctionArgs<Q>, shape: (value: FunctionReturnType<Q>) => T): T | Promise<T> {
  try {
    const answer = cx.query(rev, ref, args, shape);
    return answer instanceof Promise ? answer.catch((e) => { throw isBake(e) ? e : explain(e); }) : answer;
  } catch (e) {
    throw isBake(e) ? e : explain(e);
  }
}

/** A mutation's result, or a LiftError. */
export async function mutate<M extends Mutation>(ref: M, args: FunctionArgs<M>): Promise<FunctionReturnType<M>> {
  try {
    return await cx.mutation(ref, args);
  } catch (e) {
    throw isBake(e) ? e : explain(e);
  }
}

/** An action's result (a call to Spotify, WHOOP, Google), or a LiftError. */
export async function act<A extends Action>(ref: A, args: FunctionArgs<A>): Promise<FunctionReturnType<A>> {
  try {
    return await cx.action(ref, args);
  } catch (e) {
    throw isBake(e) ? e : explain(e);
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
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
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
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A YYYY-MM-DD key's parts and weekday (0 = Sunday). */
export function ymd(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}
/** The local calendar day of `ms`, in the person's zone. */
export function localDay(ms: number) {
  const t = new Date(ms + offsetAt(zone, ms) * 60000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), weekday: t.getUTCDay(), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}
export const dayKeyOf = (ms: number) => { const { y, m, d } = localDay(ms); return `${y}-${pad2(m)}-${pad2(d)}`; };
/** Epoch ms of local midnight starting `date`. The offset is read at the answer, not the guess, so a
 *  day that starts or ends daylight saving gets its own midnight. */
export function midnightOf(date: string) {
  const { y, m, d } = ymd(date);
  const utc = Date.UTC(y, m - 1, d);
  let at = utc - offsetAt(zone, utc) * 60000;
  for (let i = 0; i < 2; i++) {
    const next = utc - offsetAt(zone, at) * 60000;
    if (next === at) break;
    at = next;
  }
  return at;
}
/** `date` moved by `days`, as a key. */
export function addDays(date: string, days: number) {
  const { y, m, d } = ymd(date);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}
export const dayLabel = (date: string) => { const { m, d, weekday } = ymd(date); return `${WEEKDAYS_LONG[weekday]}, ${MONTHS_LONG[m - 1]} ${d}`; };
export const shortDay = (date: string) => { const { d, weekday } = ymd(date); return `${WEEKDAYS[weekday]} ${d}`; };
/** "Wed 25 Nov" for an instant. */
export function whenLabel(ms: number) {
  const { m, d, weekday } = localDay(ms);
  return `${WEEKDAYS[weekday]} ${d} ${MONTHS[m - 1]}`;
}

// --- Formatting (the web's src/lib/format.ts, src/components/plan/colors.ts) -------------------

export const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);
/** Minutes from midnight as 24-hour "07:30". */
export const hm = (min: number) => `${pad2(Math.floor(min / 60) % 24)}:${pad2(Math.round(min) % 60)}`;
/** Minutes from midnight as the planner's compact "7:30". */
export const clock = (min: number) => { const h = Math.floor(min / 60) % 24, m = Math.round(min % 60); return `${h}:${pad2(m)}`; };
/** A duration in minutes as "1h 30m". */
export const duration = (min: number) => { const h = Math.floor(min / 60), m = Math.round(min % 60); return !h ? `${m}m` : m ? `${h}h ${m}m` : `${h}h`; };
/** Seconds as "2:00". */
export const restText = (sec: number) => `${Math.floor(sec / 60)}:${pad2(Math.round(sec % 60))}`;
export const thousands = (n: number) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** A weight in kg as typed ("27.5"), or "" for none. */
export const kg = (n: number | null | undefined) => (n === null || n === undefined ? '' : `${Math.round(n * 100) / 100}`);
export const minutesText = (sec: number) => (sec >= 3600 ? `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min` : `${Math.round(sec / 60)} min`);
/** A planner area's colour token in app.forma (area.c1 … area.c11), by Google Calendar colour id. */
export const areaTint = (colorId: string | null | undefined) => `area.c${colorId && /^(?:[1-9]|1[01])$/.test(colorId) ? colorId : '8'}`;

/** Text typed into a number field: a number, null for empty, or 'bad'. */
export function parseNumber(text: string): number | null | 'bad' {
  const t = text.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n < 100000 ? n : 'bad';
}

// --- Migration bridge (delete with its last caller) -------------------------------------------
// The MCP tool names the data modules called, each mapped to the same command's Convex function.
// A module ported to `read`/`write` calls none of these.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const LEGACY: Record<string, ['q' | 'm' | 'a', any]> = {
  add_block: ['m', api.planner.addBlock],
  add_program_exercise: ['m', api.programs.addExercise],
  add_set: ['m', api.workouts.addSet],
  add_workout_exercise: ['m', api.workouts.addExercise],
  arrange_week: ['m', api.programs.arrangeWeek],
  browse_music: ['a', api.native.musicBrowse],
  check_in: ['m', api.planner.checkIn],
  clear_day_override: ['m', api.programs.clearOverride],
  close_day: ['m', api.planner.closeout],
  complete_set: ['m', api.workouts.completeSet],
  connect_google_calendar: ['a', api.native.calendarConnect],
  connect_music: ['a', api.native.musicConnect],
  connect_whoop: ['a', api.native.whoopConnect],
  control_screen: ['m', api.native.screenControl],
  control_spotify: ['a', api.native.spotifyControl],
  create_custom_exercise: ['m', api.library.create],
  create_program: ['m', api.programs.createEmpty],
  create_screen_link: ['a', api.native.screenLinkCreate],
  delete_body_metric: ['m', api.progress.deleteBodyMetric],
  delete_workout: ['m', api.workouts.remove],
  disconnect_google_calendar: ['m', api.calendar.disconnect],
  disconnect_music: ['m', api.native.musicDisconnect],
  disconnect_whoop: ['m', api.native.whoopDisconnect],
  extend_block: ['m', api.planner.extendBlock],
  get_active_workout: ['q', api.workouts.active],
  get_calendar_sync: ['q', api.calendar.status],
  get_day_plan: ['q', api.planner.day],
  get_exercise: ['q', api.library.get],
  get_muscle_volume: ['q', api.progress.muscles],
  get_music_connections: ['q', api.native.musicConnections],
  get_profile: ['q', api.profile.me],
  get_program: ['q', api.programs.active],
  get_program_day: ['q', api.programs.day],
  get_rhythm: ['q', api.planner.rhythm],
  get_screen_link: ['q', api.native.screenLink],
  get_spotify_playback: ['a', api.native.spotifyPlayback],
  get_spotify_queue: ['a', api.native.spotifyQueue],
  get_training_summary: ['q', api.progress.summary],
  get_week: ['q', api.programs.week],
  get_week_plan: ['q', api.planner.week],
  get_whoop: ['q', api.native.whoopSummary],
  get_whoop_for_workout: ['q', api.native.whoopForWorkout],
  get_workout: ['q', api.workouts.get],
  list_api_tokens: ['q', api.native.tokensList],
  list_body_metrics: ['q', api.progress.bodyMetrics],
  list_personal_records: ['q', api.progress.prs],
  list_program_templates: ['q', api.programs.templates],
  list_recent_exercises: ['q', api.library.recent],
  list_spotify_devices: ['a', api.native.spotifyDevices],
  list_workouts: ['q', api.workouts.list],
  log_body_metric: ['m', api.progress.logBodyMetric],
  move_program_exercise: ['m', api.programs.moveExercise],
  override_day: ['m', api.programs.overrideDay],
  remove_block: ['m', api.planner.removeBlock],
  remove_program_exercise: ['m', api.programs.removeExercise],
  remove_set: ['m', api.workouts.removeSet],
  remove_workout_exercise: ['m', api.workouts.removeExercise],
  rename_program: ['m', api.programs.rename],
  reset_day: ['m', api.planner.resetDay],
  restore_day: ['m', api.planner.restoreDay],
  revoke_api_token: ['m', api.native.tokensRevoke],
  revoke_screen_link: ['m', api.native.screenLinkRevoke],
  search_exercises: ['q', api.library.search],
  set_day_mode: ['m', api.planner.setDayMode],
  set_rhythm_block: ['m', api.planner.setRhythmBlock],
  shift_day: ['m', api.planner.shiftDay],
  start_program_from_template: ['m', api.programs.startFromTemplate],
  start_workout: ['m', api.workouts.start],
  swap_blocks: ['m', api.planner.swapBlocks],
  swap_program_exercise: ['m', api.programs.swapExercise],
  sync_calendar: ['m', api.calendar.syncNow],
  sync_whoop: ['m', api.native.whoopSync],
  update_block: ['m', api.planner.updateBlock],
  update_profile: ['m', api.profile.update],
  update_program_day: ['m', api.programs.updateDay],
  update_program_exercise: ['m', api.programs.updateExercise],
  update_set: ['m', api.workouts.updateSet],
  update_workout: ['m', api.workouts.update],
};
export async function legacyTool<T>(_store: unknown, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const [kind, ref] = LEGACY[name];
  try {
    if (kind === 'q') return (await cx.query(0, ref, args)) as T;
    return (await (kind === 'm' ? cx.mutation(ref, args) : cx.action(ref, args))) as T;
  } catch (e) {
    throw isBake(e) ? e : explain(e);
  }
}
export const legacyWrite = (_store: unknown, name: string, args: Record<string, unknown>) => replyOf(legacyTool(_store, name, args));
export async function legacyWriteWith<T>(_store: unknown, name: string, args: Record<string, unknown>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    return { ok: true, value: await legacyTool<T>(_store, name, args) };
  } catch (e) {
    if (isBake(e)) throw e;
    return { ok: false, error: explain(e).message };
  }
}
