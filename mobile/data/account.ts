// Who is signed in on this device, and signing in: pairing with the web (convex/pairing.ts) or a
// pasted API token. Also the brief of a workout in progress, for the dock every tab shows.
import type { Result, Sources } from '../app.contract.d.ts';
import { isBake, LiftError, ok, PAIR, post, refusal, setZone, currentZone, offsetAt, tokenOf, tool, TOKEN } from './core.ts';

type ProfileT = {
  name?: string | null; email?: string | null; image?: string | null;
  activeWorkout?: { _id: string } | null;
  profile?: { timezone?: string; unit?: string; displayName?: string; defaultRestSec?: number; weekStartsOn?: number; activeProgramId?: string | null; onboardedAt?: number | null } | null;
};

export const sources: Pick<Sources, 'account' | 'activeBrief' | 'startPairing' | 'pollPairing' | 'signInWithToken' | 'signOutDevice'> = {
  // `hour` (the view's clock in hours) re-reads the zone's offset as it changes (DST, travel).
  account: async ([, hour], store) => {
    const at = hour * 3600000;
    const out = (me: ProfileT | null): Result<'account'> => ({
      signedIn: me !== null,
      name: me?.profile?.displayName || me?.name || '',
      firstName: (me?.profile?.displayName || me?.name || '').split(' ')[0] ?? '',
      email: me?.email ?? '',
      image: me?.image ?? '',
      timezone: currentZone(),
      offset: offsetAt(currentZone(), at),
      unit: me?.profile?.unit ?? 'kg',
      restSec: me?.profile?.defaultRestSec ?? 120,
      weekStartsOn: me?.profile?.weekStartsOn ?? 1,
      onboarded: !!(me?.profile?.activeProgramId || me?.profile?.onboardedAt),
      activeId: me?.activeWorkout?._id ?? '',
    });
    let me: ProfileT;
    try {
      me = await tool<ProfileT>(store, 'get_profile');
    } catch (e) {
      if (isBake(e)) throw e;
      if ((e as LiftError).reason === 'signed-out') return out(null);
      throw e; // offline: keep showing who was signed in
    }
    setZone(me.profile?.timezone ?? currentZone(), at);
    return out(me);
  },

  activeBrief: async (_args, store) => {
    type W = { _id: string; title: string; startedAt: number; exercises: { sets: { done: boolean }[] }[] } | null;
    const w = await tool<W>(store, 'get_active_workout');
    if (!w) return { has: false, id: '', title: '', startedAt: 0, doneSets: 0, totalSets: 0 };
    const sets = w.exercises.flatMap((x) => x.sets);
    return { has: true, id: w._id, title: w.title, startedAt: w.startedAt, doneSets: sets.filter((s) => s.done).length, totalSets: sets.length };
  },

  startPairing: async ([device], store) => {
    try {
      const r = await post<{ code?: string; secret?: string; url?: string; error?: string }>('/app/pair/start', { device });
      if (r.status !== 200 || !r.body?.code || !r.body.secret || !r.body.url) {
        return { ok: false, error: r.body?.error ?? (r.status === 404 ? 'Signing in with a code isn’t available yet. Paste a token from Settings → AI access instead.' : 'Couldn’t start signing in. Try again.'), code: '', url: '' };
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
};
