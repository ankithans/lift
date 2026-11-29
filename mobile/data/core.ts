// The shared core of Lift's data modules: calling Lift's MCP tools with this device's token,
// the person's time zone, and the formatting every screen uses. Each domain module
// (data/<domain>.ts) answers its screens' sources with these; app.ts merges them.
import type { Result, Store } from '../app.contract.d.ts';

// The Convex deployment's HTTP origin (its `.convex.site`), where /mcp and /app/pair live.
// Production unless a build sets LIFT_SITE (e.g. the dev deployment, to test writes safely).
export const SITE = import.meta.env.LIFT_SITE ?? 'https://ardent-butterfly-982.convex.site';
export const TOKEN = 'lift.token';
export const PAIR = 'lift.pairing';

export type Reply = Result<'signInWithToken'>;
export const ok: Reply = { ok: true, error: '' };
export const refusal = (error: string): Reply => ({ ok: false, error });

/** What a failed resource shows as `failure(x).code`: signed-out, offline, server, refused. */
export class LiftError extends Error {
  constructor(readonly reason: string, message: string) { super(message); }
}
/** The build bakes sources ahead of time and its fetches throw `bake`: always rethrow those. */
export const isBake = (e: unknown) => (e as { code?: string } | null)?.code === 'bake';

export function tokenOf(store: Store): string | null {
  try { return store.get(TOKEN); } catch { return null; }
}

let rpc = 0;
/**
 * Call one of Lift's MCP tools (convex/tools/registry.ts; the web app's own commands) and
 * answer its JSON result. Throws LiftError: a resource fails (keeping its last answer), a
 * mutation should catch it and reply `{ok: false, error}` (use `write`).
 */
export async function tool<T>(store: Store, name: string, args: Record<string, unknown> = {}, token = tokenOf(store)): Promise<T> {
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
export async function write(store: Store, name: string, args: Record<string, unknown>): Promise<Reply> {
  try {
    await tool(store, name, args);
    return ok;
  } catch (e) {
    if (isBake(e)) throw e;
    return refusal((e as Error).message || 'That didn’t save. Try again.');
  }
}

/** A write that also answers the tool's result (e.g. a created id). */
export async function writeWith<T>(store: Store, name: string, args: Record<string, unknown>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    return { ok: true, value: await tool<T>(store, name, args) };
  } catch (e) {
    if (isBake(e)) throw e;
    return { ok: false, error: (e as Error).message || 'That didn’t save. Try again.' };
  }
}

export async function post<T>(path: string, body: unknown): Promise<{ status: number; body: T | null }> {
  const res = await fetch(`${SITE}${path}`, {
    method: 'POST',
    exactTimeout: 15000,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as T | null };
}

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
/** Epoch ms of local midnight starting `date`. */
export function midnightOf(date: string) {
  const { y, m, d } = ymd(date);
  const guess = Date.UTC(y, m - 1, d);
  return guess - offsetAt(zone, guess) * 60000;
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
