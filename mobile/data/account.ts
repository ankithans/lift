// Who is signed in on this device, and the session behind it.
//
// Signing in pairs the device with the web (convex/pairing.ts): the person approves its code at
// lift.ankithans.com/pair, and the device signs in with Convex Auth's `device` provider. That opens
// an ordinary session, as a browser's sign-in does: a JWT that lives an hour, renewed with a refresh
// token that rotates on every use. Natively the refresh token is in the Keychain (iOS) or the
// Keystore-backed secret store (Android); on the web it is never stored, since the web's secret store
// is readable by any script on the page, so a web session ends when the page does.
//
// Also the brief of a workout in progress, for the bar every tab shows.
import type { Result, Sources, Storage, Store } from '../app.contract.d.ts';
import {
  act,
  api,
  cx,
  dial,
  explain,
  holdSession,
  isBake,
  LiftError,
  mutate,
  ok,
  openSession,
  read,
  refusal,
  renewingSession,
  replyOf,
  setZone,
  currentZone,
  offsetAt,
} from './core.ts';
import { eraseAnswers, forgetAnswers, loadAnswers, saveAnswers } from './answers.ts';
import { forgetMusic } from './music.ts';
import { forgetPlan } from './plan.ts';
import { GIVE_UP_MS } from './start.ts';
import { currentExercise, forgetOutbox, isAgreed, sendSetsAs, setsToForget, UNREADABLE } from './workout.ts';
import { closeWidgets, forgetWidgets, openWidgets } from './widgets.ts';

export const SESSION = 'lift.session';
export const PAIR = 'lift.pairing';
export const SMS_OWNER = 'lift.sms.owner';

type Tokens = { token: string; refreshToken: string } | null | undefined;

// The web keeps nothing across a reload (see above); a native host's secret store is synchronous.
const web = () => typeof exactHost === 'function' && exactHost() === 'web';
let webRefresh: string | null = null;
let generation = 0;
let signIns = 0;
let turn = 0;
let heldFor = -1;
const NOBODY = null;
let person: string | typeof NOBODY | undefined;
const stored = (store: Store) => (web() ? webRefresh : safeGet(store, SESSION));
function keep(store: Store, refreshToken: string | null) {
  if (!refreshToken) {
    generation++;
    store.forget(SMS_OWNER);
  }
  if (web()) webRefresh = refreshToken;
  else if (refreshToken) store.set(SESSION, refreshToken);
  else store.forget(SESSION);
}
function safeGet(store: Store, name: string) {
  try {
    return store.get(name);
  } catch {
    return null;
  }
}

const sessionOf = (store: Store) => (web() ? '' : (stored(store)?.split('|')[1] ?? ''));

/** Protocol: Convex Auth's `sub` is `<user>|<session>`. */
function userOf(token: string): string | null {
  try {
    const claims: unknown = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof claims === 'object' && claims && 'sub' in claims && typeof claims.sub === 'string')
      return claims.sub.split('|')[0];
  } catch {
    console.log('account: the session does not say whose it is, so waiting sets are not sent');
  }
  return null;
}

/** Use a session's tokens: the JWT for the socket, the refresh token kept for next time. */
export const signedInGeneration = () => generation;
export function thisSignIn(): () => boolean {
  const asked = turn;
  return () => asked === turn;
}
export function begin(store: Store, tokens: Tokens): boolean {
  if (tokens) {
    signIns++;
    turn++;
    forgetShown();
    if (safeGet(store, SMS_OWNER) !== userOf(tokens.token)) store.forget(SMS_OWNER);
  }
  return use(store, tokens);
}
function use(store: Store, tokens: Tokens): boolean {
  if (!tokens) return false;
  keep(store, tokens.refreshToken);
  cx.setAuth(tokens.token);
  const user = userOf(tokens.token);
  person = user ?? undefined;
  sendSetsAs(user);
  openSession();
  openWidgets();
  return true;
}

type SessionReply = Result<'accountResume'>;

async function clearAnswers(storage: Storage): Promise<boolean> {
  if (web()) return true;
  try {
    await eraseAnswers(storage);
    return true;
  } catch (e) {
    if (isBake(e)) throw e;
    console.log(`account: the kept answers were not cleared: ${String(e)}`);
    return false;
  }
}

function forgetShown() {
  forgetAnswers();
  forgetMusic();
  forgetPlan();
}

function forgetPerson(storage: Storage): Promise<boolean> {
  turn++;
  cx.setAuth(undefined);
  sendSetsAs(null);
  openSession();
  closeWidgets();
  forgetShown();
  return clearAnswers(storage);
}

const leaveAsIs = (store: Store) => (stored(store) === null ? session(false) : session(true, STILL_OPENING));

async function sessionOver(store: Store, storage: Storage, error = ''): Promise<SessionReply> {
  const askedIn = signIns;
  await forgetPerson(storage);
  return askedIn === signIns ? session(false, error) : leaveAsIs(store);
}

function settledSince(askedIn: number, asked: number): SignOutReply | null {
  const signedInSince = askedIn !== signIns;
  if (signedInSince) return { ...ok, ended: false, sets: 0 };
  const alreadyOver = asked !== generation && person === NOBODY;
  return alreadyOver ? { ...ok, ended: true, sets: 0 } : null;
}

const NOT_COUNTED =
  'This phone couldn’t check for sets to send to Lift, so nothing was signed out and nothing was deleted. Try again.';
const NOT_ASKED =
  'Lift isn’t answering, so nothing was signed out and nothing was deleted. Check your connection and try again.';
const UNCONFIRMED = 'Lift didn’t answer in time. It may still sign this phone out, but nothing was deleted. Try again.';
type Attempt = { gaveUp: boolean; ending: boolean; ifSilent: string };
const stillHere = ({ ifSilent }: Attempt): SignOutReply => ({ ...refusal(ifSilent), ended: false, sets: 0 });

function unlessSilent(signOut: (attempt: Attempt) => Promise<SignOutReply>): Promise<SignOutReply> {
  const attempt = { gaveUp: false, ending: false, ifSilent: NOT_COUNTED };
  const silence = new Promise<SignOutReply>((answer) => {
    setTimeout(() => {
      if (attempt.ending) return;
      attempt.gaveUp = true;
      answer(stillHere(attempt));
    }, GIVE_UP_MS);
  });
  return Promise.race([signOut(attempt), silence]);
}

async function endHere(store: Store, storage: Storage, agreed: number): Promise<SignOutReply> {
  const erased = forgetPerson(storage);
  keep(store, null);
  store.forget(PAIR);
  const cleared = forgetWidgets(storage);
  const leaving = person;
  person = NOBODY;
  const setsErased = leaving === NOBODY || (await forgetOutbox(storage, leaving ?? null, agreed));
  try {
    await cleared;
  } catch (e) {
    if (isBake(e)) throw e;
    console.log(`account: the widgets' snapshot was not cleared: ${String(e)}`);
    return { ...refusal(WIDGETS_KEPT), ended: true, sets: 0 };
  }
  if (!(await erased)) return { ...refusal(ANSWERS_KEPT), ended: true, sets: 0 };
  if (!setsErased) return { ...refusal(SETS_KEPT), ended: true, sets: 0 };
  return { ...ok, ended: true, sets: 0 };
}
type SignOutReply = Result<'accountSignOut'>;
const setsLeft = async (storage: Storage) => (person === NOBODY ? 0 : await setsToForget(storage, person ?? null));
function setsLeftNote(sets: number): string {
  if (sets === UNREADABLE)
    return 'This phone can’t tell if it still has sets to send to Lift. Signing out may delete them.';
  if (sets === 0) return '';
  return sets === 1
    ? '1 set hasn’t been sent to Lift. Signing out deletes it from this phone.'
    : `${sets} sets haven’t been sent to Lift. Signing out deletes them from this phone.`;
}
const STILL_OPENING = 'Lift is still opening your account. Give it a moment.';
export const WIDGETS_KEPT =
  'Signed out, but this phone’s widgets still show your day: Lift clears them as soon as it can write to this phone.';
export const ANSWERS_KEPT =
  'Signed out, but this phone couldn’t erase its copy of your day: Lift erases it as soon as it can write to this phone.';
export const SETS_KEPT =
  'Signed out, but this phone couldn’t erase the sets it hadn’t sent yet. If you sign in here again, they may be sent.';
const session = (signedIn: boolean, error = ''): SessionReply => ({ signedIn, error });

export const sources: Pick<
  Sources,
  | 'live'
  | 'accountSetZone'
  | 'accountStored'
  | 'accountSaved'
  | 'accountKeep'
  | 'accountResume'
  | 'accountPairStart'
  | 'accountPairStatus'
  | 'accountPairFinish'
  | 'accountSignOut'
  | 'accountSetsLeft'
  | 'accountGone'
  | 'account'
  | 'activeBrief'
  | 'accountMarks'
> = {
  // The socket: one, at the root. Its `rev` rises whenever a query's answer may have changed.
  live: () => dial(),

  accountSetZone: async ([zone]) => replyOf(mutate(api.profile.update, { timezone: zone })),

  // Whether this device holds a session, before anything is asked of Lift: offline, the app opens
  // signed in on what it last knew rather than at the sign-in screen.
  accountStored: ([_signin, renewals], store) => {
    const has = stored(store) !== null;
    if (has && renewals !== heldFor) holdSession();
    heldFor = renewals;
    return { has };
  },

  accountSaved: async (_args, store, storage) => {
    if (web()) return { loaded: false };
    try {
      return { loaded: await loadAnswers(storage, sessionOf(store)) };
    } catch (e) {
      if (isBake(e)) throw e;
      console.log(`account: no kept answers to open with: ${String(e)}`);
      return { loaded: false };
    }
  },

  accountKeep: async (_args, store, storage) => {
    if (web()) return { saved: false };
    try {
      return { saved: await saveAnswers(storage, sessionOf(store)) };
    } catch (e) {
      if (isBake(e)) throw e;
      console.log(`account: the answers were not kept: ${String(e)}`);
      return { saved: false };
    }
  },

  // Renew the session: at launch, every ten minutes, and when Convex refuses an expired JWT. The
  // refresh token rotates, so the new one replaces the old before anything else can use it.
  accountResume: async (_args, store, storage) => {
    const refreshToken = stored(store);
    if (!refreshToken) return await sessionOver(store, storage);
    const asked = generation;
    const askedIn = signIns;
    const overtaken = () => asked !== generation || askedIn !== signIns;
    renewingSession(true);
    try {
      const { tokens } = await act(api.auth.signIn, { refreshToken });
      if (overtaken()) return leaveAsIs(store);
      if (use(store, tokens)) return session(true);
      keep(store, null); // the session ended: signed out on the web, or expired
      return await sessionOver(store, storage, 'You were signed out. Sign in again.');
    } catch (e) {
      if (isBake(e)) throw e;
      if (overtaken()) return leaveAsIs(store);
      // Offline or a hiccup: still signed in, try again later.
      return session(true, explain(e).message);
    } finally {
      renewingSession(false);
    }
  },

  accountPairStart: async ([device], store) => {
    try {
      const r = await act(api.pairing.start, { device });
      store.set(PAIR, r.secret);
      return { ok: true, error: '', code: r.code, url: r.url };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: explain(e).message, code: '', url: '' };
    }
  },

  // Live: `approved` the moment the person approves on the web.
  accountPairStatus: ([rev], store) => {
    const secret = safeGet(store, PAIR);
    if (!secret) return { status: 'expired' };
    return read(rev, api.pairing.status, { secret }, (status) => ({ status }));
  },

  accountPairFinish: async (_args, store) => {
    const secret = safeGet(store, PAIR);
    if (!secret) return session(false, 'That code expired. Sign in with your browser for a new one.');
    const asked = generation;
    let tokens: Tokens;
    try {
      tokens = (await act(api.auth.signIn, { provider: 'device', params: { secret } })).tokens;
    } catch (e) {
      if (isBake(e)) throw e;
      return session(false, explain(e).message);
    }
    store.forget(PAIR);
    if (asked !== generation) return session(false);
    if (!begin(store, tokens)) return session(false, 'That code expired. Sign in with your browser for a new one.');
    try {
      await mutate(api.profile.ensure, {});
    } catch (e) {
      if (isBake(e)) throw e;
    }
    return session(asked === generation);
  },

  // End the session on Lift too, so a lost phone holds nothing that works; offline, `localOnly` ends it
  // here alone. `ended`: this phone's session is over; ok only once the widgets' snapshot is cleared on disk.
  accountSignOut: ([localOnly, agreed], store, storage): Promise<SignOutReply> =>
    unlessSilent(async (attempt) => {
      const askedIn = signIns;
      const asked = generation;
      const sets = await setsLeft(storage);
      const settledWhileCounting = settledSince(askedIn, asked);
      if (settledWhileCounting) return settledWhileCounting;
      if (!isAgreed(sets, agreed)) return { ...refusal(setsLeftNote(sets)), ended: false, sets };
      if (!localOnly) {
        attempt.ifSilent = NOT_ASKED;
        let failed = '';
        try {
          await act(api.auth.signOut, {}, () => {
            if (attempt.gaveUp || settledSince(askedIn, asked)) throw new LiftError('offline', NOT_ASKED);
            attempt.ifSilent = UNCONFIRMED;
          });
        } catch (e) {
          if (isBake(e)) throw e;
          failed = `${explain(e).message} Until Lift hears from this phone, its session stays open.`;
        }
        const settled = settledSince(askedIn, asked);
        if (settled) return settled;
        if (failed && asked === generation) return { ...refusal(failed), ended: false, sets: 0 };
      }
      if (attempt.gaveUp) return stillHere(attempt);
      attempt.ending = true;
      return await endHere(store, storage, agreed);
    }),

  accountSetsLeft: async (_args, _store, storage) => {
    const sets = await setsLeft(storage);
    return { sets, note: setsLeftNote(sets) };
  },

  accountGone: (_args, store, storage) => endHere(store, storage, Infinity),

  // `hour` (the view's clock in hours) re-reads the zone's offset as it changes (DST, travel).
  account: ([rev, hour]) => {
    const at = hour * 3600000;
    return read(rev, api.profile.me, {}, (me) => {
      setZone(me?.profile?.timezone ?? currentZone(), at);
      if (person === undefined) person = me?.userId;
      const name = me?.profile?.displayName || me?.name || '';
      return {
        signedIn: me !== null,
        userId: me?.userId ?? '',
        name,
        firstName: name.split(' ')[0] ?? '',
        email: me?.email ?? '',
        image: me?.image ?? '',
        timezone: currentZone(),
        profileZone: me?.profile?.timezone ?? '',
        offset: offsetAt(currentZone(), at),
        unit: me?.profile?.unit ?? 'kg',
        restSec: me?.profile?.defaultRestSec ?? 120,
        weekStartsOn: me?.profile?.weekStartsOn ?? 1,
        onboarded: !!(me?.profile?.activeProgramId || me?.profile?.onboardedAt),
        activeId: me?.activeWorkout?._id ?? '',
      };
    });
  },

  accountMarks: ([rev]) => read(rev, api.activity.marks, {}, (marks) => marks.map(({ id, by }) => ({ id, by }))),

  activeBrief: ([rev]) =>
    read(rev, api.workouts.active, {}, (w) => {
      if (!w)
        return { has: false, id: '', title: '', startedAt: 0, doneSets: 0, totalSets: 0, exercise: '', thumb: '' };
      const sets = w.exercises.flatMap((x) => x.sets);
      const now = currentExercise(w);
      return {
        has: true,
        id: w._id,
        title: w.title,
        startedAt: w.startedAt,
        doneSets: sets.filter((s) => s.done).length,
        totalSets: sets.length,
        exercise: now?.exercise.name ?? '',
        thumb: now?.exercise.thumbnailUrl ?? '',
      };
    }),
};
