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
import type { Result, Sources, Store } from '../app.contract.d.ts';
import {
  act,
  api,
  cx,
  explain,
  isBake,
  mutate,
  ok,
  read,
  refusal,
  replyOf,
  setZone,
  currentZone,
  offsetAt,
} from './core.ts';
import { forgetMusic } from './music.ts';
import { forgetOutbox } from './workout.ts';
import { closeWidgets, forgetWidgets, openWidgets } from './widgets.ts';

export const SESSION = 'lift.session';
export const PAIR = 'lift.pairing';

type Tokens = { token: string; refreshToken: string } | null | undefined;

// The web keeps nothing across a reload (see above); a native host's secret store is synchronous.
const web = () => typeof exactHost === 'function' && exactHost() === 'web';
let webRefresh: string | null = null;
let generation = 0;
const stored = (store: Store) => (web() ? webRefresh : safeGet(store, SESSION));
function keep(store: Store, refreshToken: string | null) {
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

/** Use a session's tokens: the JWT for the socket, the refresh token kept for next time. */
export const signedInGeneration = () => generation;
export function begin(store: Store, tokens: Tokens): boolean {
  if (!tokens) return false;
  keep(store, tokens.refreshToken);
  cx.setAuth(tokens.token);
  openWidgets();
  return true;
}

type SessionReply = Result<'accountResume'>;

async function endHere(store: Store, storage: Parameters<Sources['accountSignOut']>[2]): Promise<SignOutReply> {
  generation++;
  cx.setAuth(undefined);
  keep(store, null);
  store.forget(PAIR);
  forgetMusic();
  const cleared = forgetWidgets(storage);
  await forgetOutbox(storage);
  try {
    await cleared;
  } catch (e) {
    if (isBake(e)) throw e;
    console.log(`account: the widgets' snapshot was not cleared: ${String(e)}`);
    return { ...refusal(WIDGETS_KEPT), ended: true };
  }
  return { ...ok, ended: true };
}
type SignOutReply = Result<'accountSignOut'>;
export const WIDGETS_KEPT =
  'Signed out, but this phone’s widgets still show your day: Lift clears them as soon as it can write to this phone.';
const session = (signedIn: boolean, error = ''): SessionReply => ({ signedIn, error });

export const sources: Pick<
  Sources,
  | 'live'
  | 'accountSetZone'
  | 'accountStored'
  | 'accountResume'
  | 'accountPairStart'
  | 'accountPairStatus'
  | 'accountPairFinish'
  | 'accountSignOut'
  | 'accountDelete'
  | 'accountMethods'
  | 'account'
  | 'activeBrief'
> = {
  // The socket: one, at the root. Its `rev` rises whenever a query's answer may have changed.
  live: () => cx.live(),

  accountSetZone: async ([zone]) => replyOf(mutate(api.profile.update, { timezone: zone })),

  // Whether this device holds a session, before anything is asked of Lift: offline, the app opens
  // signed in on what it last knew rather than at the sign-in screen.
  accountStored: (_args, store) => ({ has: stored(store) !== null }),

  // Renew the session: at launch, every ten minutes, and when Convex refuses an expired JWT. The
  // refresh token rotates, so the new one replaces the old before anything else can use it.
  accountResume: async (_args, store) => {
    const refreshToken = stored(store);
    if (!refreshToken) return session(false);
    const asked = generation;
    try {
      const { tokens } = await act(api.auth.signIn, { refreshToken });
      if (asked !== generation) return session(false);
      if (begin(store, tokens)) return session(true);
      keep(store, null); // the session ended: signed out on the web, or expired
      cx.setAuth(undefined);
      closeWidgets();
      forgetMusic();
      return session(false, 'You were signed out. Sign in again.');
    } catch (e) {
      if (isBake(e)) throw e;
      if (asked !== generation) return session(false);
      // Offline or a hiccup: still signed in, try again later.
      return session(true, explain(e).message);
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
    if (!secret) return session(false, 'That code expired. Tap Sign in for a new one.');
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
    if (!begin(store, tokens)) return session(false, 'That code expired. Tap Sign in for a new one.');
    try {
      await mutate(api.profile.ensure, {});
    } catch (e) {
      if (isBake(e)) throw e;
    }
    return session(asked === generation);
  },

  // End the session on Lift too, so a lost phone holds nothing that works; offline, `localOnly` ends it
  // here alone. `ended`: this phone's session is over; ok only once the widgets' snapshot is cleared on disk.
  accountSignOut: async ([localOnly], store, storage): Promise<SignOutReply> => {
    if (!localOnly) {
      try {
        await act(api.auth.signOut, {});
      } catch (e) {
        if (isBake(e)) throw e;
        return {
          ...refusal(`${explain(e).message} Until Lift hears from this phone, its session stays open.`),
          ended: false,
        };
      }
    }
    return await endHere(store, storage);
  },

  accountDelete: async ([confirm], store, storage): Promise<SignOutReply> => {
    try {
      await act(api.account.remove, { confirm });
    } catch (e) {
      if (isBake(e)) throw e;
      return { ...refusal(explain(e).message), ended: false };
    }
    return await endHere(store, storage);
  },

  accountMethods: ([rev]) =>
    read(rev, api.account.signInMethods, {}, (m) => ({
      email: m.email ?? '',
      password: m.password,
      apple: m.apple,
      google: m.google,
    })),

  // `hour` (the view's clock in hours) re-reads the zone's offset as it changes (DST, travel).
  account: ([rev, hour]) => {
    const at = hour * 3600000;
    return read(rev, api.profile.me, {}, (me) => {
      setZone(me?.profile?.timezone ?? currentZone(), at);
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

  activeBrief: ([rev]) =>
    read(rev, api.workouts.active, {}, (w) => {
      if (!w) return { has: false, id: '', title: '', startedAt: 0, doneSets: 0, totalSets: 0 };
      const sets = w.exercises.flatMap((x) => x.sets);
      return {
        has: true,
        id: w._id,
        title: w.title,
        startedAt: w.startedAt,
        doneSets: sets.filter((s) => s.done).length,
        totalSets: sets.length,
      };
    }),
};
