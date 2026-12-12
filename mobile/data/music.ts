// Music's data: Spotify and YouTube, through Lift's music commands (convex/music.ts and
// convex/spotify.ts, over convex/core/music.ts). This is the web's useSpotify.ts and providers.ts: Spotify plays on a
// Spotify Connect device this module picks and wakes (this phone first, then the last one used);
// YouTube plays in the screen's own embedded player, so it has no source here beyond browsing.
//
// Which services are linked is a live query. Everything Spotify answers (playback, devices, the
// queue, a library page) is an action, asked when the view asks: the view polls playback only
// while it shows music, so nothing here takes `rev`.
import type { FunctionReturnType } from 'convex/server';
import type { Result, Sources } from '../app.contract.d.ts';
import { act, api, isBake, LiftError, mutate, read } from './core.ts';

type Item = Result<'musicBrowse'>['items'][number];
type Device = Result<'musicDevices'>['devices'][number];
type Act = Result<'musicAct'>;
type RawItem = FunctionReturnType<typeof api.spotify.queue>[number];
type RawPage = FunctionReturnType<typeof api.music.browse>;
type Provider = 'spotify' | 'youtube';
type Collection = 'playlist' | 'recent' | 'liked' | 'top' | 'playlists';
type Command = 'play' | 'pause' | 'next' | 'previous';

const item = (r: RawItem): Item => ({
  id: r.id,
  title: r.title,
  subtitle: r.subtitle,
  image: r.image ?? '',
  url: r.url,
  uri: r.uri ?? '',
  kind: r.kind,
});
const noItem: Item = { id: '', title: '', subtitle: '', image: '', url: '', uri: '', kind: 'track' };
const providerOf = (p: string): Provider => (p === 'youtube' ? 'youtube' : 'spotify');
const COLLECTIONS: readonly Collection[] = ['playlist', 'recent', 'liked', 'top', 'playlists'];
const COMMANDS: readonly Command[] = ['play', 'pause', 'next', 'previous'];
const NO_DEVICE = 'No Spotify device available. Open Spotify on this phone once, then tap Retry.';
const CHOSEN_OFFLINE = 'That device is unavailable. Open Spotify there or choose another playback device.';

/**
 * The backend's music errors (convex/core/music.ts spells its codes out), as the web words them
 * (providers.ts `musicError`). `noDevice` marks Spotify having nowhere to play.
 */
function said(e: unknown): { error: string; noDevice: boolean } {
  if (isBake(e)) throw e;
  if (e instanceof ConnectionChanged) return { error: 'Your music connection changed. Try again.', noDevice: false };
  const text = e instanceof Error ? e.message : '';
  if (e instanceof LiftError && e.code === 'offline')
    return { error: 'Could not reach your music. Check your connection and try again.', noDevice: false };
  const rules: [RegExp, string][] = [
    [/No active Spotify device/i, NO_DEVICE],
    [/isn't connected|access expired/i, 'Your music access expired or was revoked. Reconnect in Settings.'],
    [/Premium/i, 'Spotify Premium is needed for playback here. You can still browse and open favourites in Spotify.'],
    [/Too many music requests/i, 'Music is taking a short break. Try again in a minute.'],
    [/refreshing access/i, 'Your music connection is refreshing. Try again shortly.'],
    [/isn't set up on the server/i, 'This music connection is not configured yet.'],
    [
      /Spotify refused that/i,
      'The provider cannot play this here. Check your device, subscription or open it in the music app.',
    ],
    [/Invalid return address/i, 'This Lift address is not registered for music connections.'],
  ];
  for (const [rule, message] of rules)
    if (rule.test(text)) return { error: message, noDevice: /No active Spotify device/i.test(text) };
  return { error: 'Could not reach your music. Check your connection and try again.', noDevice: false };
}

// --- Spotify Connect: which device plays (providers.ts `preferredDevice`) --------------------

let lastDevice = '';
let lastDeviceName = '';

/** This phone first (by its platform), then the last device used, the active one, any. Never a restricted one. */
function preferred(devices: Device[], platform: string, last: string): Device | undefined {
  const available = devices.filter((d) => !d.restricted);
  const phone = platform === 'ios' ? /iphone|ipad/i : platform === 'android' ? /android|pixel|galaxy|phone/i : null;
  return (
    (phone
      ? (available.find((d) => phone.test(d.name)) ?? available.find((d) => d.type === 'Smartphone'))
      : undefined) ??
    available.find((d) => d.id === last) ??
    available.find((d) => d.active) ??
    available[0]
  );
}
const devicesOf = async (): Promise<Device[]> =>
  (await act(api.spotify.devices, {})).map((d) => ({
    id: d.id,
    name: d.name,
    type: d.type,
    active: d.active,
    restricted: d.restricted,
  }));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// --- Library pages, kept so Load more asks only for the next one ------------------------------

const pages = new Map<string, RawPage>();
const generation = { spotify: 0, youtube: 0 };
const connected = new Set<Provider>();
const cacheKey = (provider: string, collection: string, playlistId: string, cursor: string) =>
  `${provider}:${collection}:${playlistId}:${cursor}`;

// The socket can belong to a different account by the time an action resolves. Check
// before returning private data, repopulating a cache or sending a follow-up command.
class ConnectionChanged extends Error {}
function guard(provider: Provider) {
  const asked = generation[provider];
  return () => {
    if (asked !== generation[provider]) throw new ConnectionChanged();
  };
}

function forgetProvider(provider: Provider) {
  generation[provider]++;
  connected.delete(provider);
  for (const key of pages.keys()) if (key.startsWith(`${provider}:`)) pages.delete(key);
  if (provider === 'spotify') {
    lastDevice = '';
    lastDeviceName = '';
  }
}

export function forgetMusic() {
  forgetProvider('spotify');
  forgetProvider('youtube');
}

export const sources: Pick<
  Sources,
  | 'musicLinks'
  | 'musicBrowse'
  | 'musicPlayback'
  | 'musicDevices'
  | 'musicAct'
  | 'musicChoose'
  | 'musicConnect'
  | 'musicDisconnect'
> = {
  // Which services are linked, whether each needs reconnecting, and Spotify Premium. Live.
  musicLinks: ([rev]) =>
    read(rev, api.music.connections, {}, (list) => {
      const link = (provider: Provider) => {
        const c = list.find((x) => x.provider === provider);
        if (c?.status === 'connected') connected.add(provider);
        else if (connected.has(provider)) forgetProvider(provider);
        return { provider, status: c ? c.status : 'none', premium: c?.premium !== false };
      };
      return { loaded: true, spotify: link('spotify'), youtube: link('youtube') };
    }),

  // A collection's first `count` pages. `queue` is Spotify's up-next list (YouTube's is the screen's
  // own). `asked` re-asks it (the view's clock when it polls the queue, else 0).
  musicBrowse: async ([providerName, collection, playlistId, count]) => {
    const out = (items: Item[], next: boolean, notice: string, error: string) => ({
      loaded: true,
      items,
      next,
      notice,
      error,
    });
    const provider = providerOf(providerName);
    const asked = generation[provider];
    const items: Item[] = [];
    try {
      if (collection === 'queue') {
        const queue = provider === 'spotify' ? await act(api.spotify.queue, {}) : [];
        if (asked !== generation[provider]) return out([], false, '', '');
        return out(queue.map(item), false, '', '');
      }
      const kind = COLLECTIONS.find((c) => c === collection) ?? 'liked';
      let cursor = '',
        notice = '',
        more = false;
      for (let i = 0; i < Math.max(1, count); i++) {
        const key = cacheKey(provider, kind, playlistId, cursor);
        // The first page is asked again on every visit (the backend caches it); later ones are kept.
        let page = i > 0 ? pages.get(key) : undefined;
        if (!page) {
          page = await act(api.music.browse, {
            provider,
            collection: kind,
            ...(playlistId ? { playlistId } : {}),
            ...(cursor ? { cursor } : {}),
          });
          if (asked !== generation[provider]) return out([], false, '', '');
          if (i > 0) pages.set(key, page);
        }
        items.push(...page.items.map(item));
        notice ||= page.notice ?? '';
        more = !!page.next;
        if (!page.next) break;
        cursor = page.next;
      }
      return out(items.slice(-1000), more, notice, '');
    } catch (e) {
      return out(asked === generation[provider] ? items.slice(-1000) : [], false, '', said(e).error);
    }
  },

  // What Spotify plays now. `at` is when the view asked (its clock), so it can run the progress on.
  musicPlayback: async ([at]) => {
    const check = guard('spotify');
    try {
      const p = await act(api.spotify.playback, {});
      check();
      if (p.deviceId) {
        lastDevice = p.deviceId;
        lastDeviceName = p.device ?? '';
      }
      return {
        ok: true,
        at,
        playing: p.playing,
        has: !!p.item,
        item: p.item ? item(p.item) : noItem,
        device: p.device ?? '',
        deviceId: p.deviceId ?? '',
        progressMs: p.progressMs,
        durationMs: p.durationMs,
        restricted: p.restricted,
        error: '',
        noDevice: false,
      };
    } catch (e) {
      const why = said(e);
      return {
        ok: false,
        at,
        playing: false,
        has: false,
        item: noItem,
        device: '',
        deviceId: '',
        progressMs: 0,
        durationMs: 0,
        restricted: false,
        ...why,
      };
    }
  },

  musicDevices: async () => {
    const check = guard('spotify');
    try {
      const devices = await devicesOf();
      check();
      return { ok: true, devices, error: '' };
    } catch (e) {
      return { ok: false, devices: [], error: said(e).error };
    }
  },

  /**
   * One transport command (useSpotify.ts `act`). Play finds a device first: the one chosen in
   * the sheet, else this phone, the last used, the active one; it moves playback there (and lets
   * Spotify settle, as its endpoints don't order) before playing `uris` or `contextUri`, or
   * resuming. Pause, next and previous go to the device already playing.
   */
  musicAct: async ([commandName, uris, contextUri, platform, chosen, playingOn]): Promise<Act> => {
    const check = guard('spotify');
    const command = COMMANDS.find((c) => c === commandName);
    if (!command)
      return { ok: false, error: 'Lift can’t do that with Spotify.', noDevice: false, deviceId: '', device: '' };
    try {
      let id = playingOn;
      let name = playingOn === lastDevice ? lastDeviceName : '';
      if (command === 'play') {
        const devices = await devicesOf();
        check();
        const pick = chosen
          ? devices.find((d) => d.id === chosen && !d.restricted)
          : preferred(devices, platform, playingOn || lastDevice);
        if (!pick)
          return { ok: false, error: chosen ? CHOSEN_OFFLINE : NO_DEVICE, noDevice: true, deviceId: '', device: '' };
        name = pick.name;
        if (pick.id !== playingOn) {
          await act(api.spotify.control, { command: 'transfer', deviceId: pick.id });
          await wait(400);
        }
        id = pick.id;
      } else if (!id) {
        const p = await act(api.spotify.playback, {});
        check();
        id = p.deviceId ?? '';
        name = p.device ?? '';
        if (!id || p.restricted) return { ok: false, error: NO_DEVICE, noDevice: true, deviceId: '', device: '' };
      }
      check();
      await act(api.spotify.control, {
        command,
        deviceId: id,
        ...(command === 'play' && uris.length ? { uris: uris.slice(0, 50) } : {}),
        ...(command === 'play' && !uris.length && contextUri ? { contextUri } : {}),
      });
      check();
      lastDevice = id;
      lastDeviceName = name;
      return { ok: true, error: '', noDevice: false, deviceId: id, device: name };
    } catch (e) {
      return { ok: false, ...said(e), deviceId: '', device: '' };
    }
  },

  // Move playback to a device the person picked in the sheet.
  musicChoose: async ([deviceId, name]): Promise<Act> => {
    const check = guard('spotify');
    try {
      await act(api.spotify.control, { command: 'transfer', deviceId });
      check();
      lastDevice = deviceId;
      lastDeviceName = name;
      return { ok: true, error: '', noDevice: false, deviceId, device: name };
    } catch (e) {
      return { ok: false, ...said(e), deviceId: '', device: '' };
    }
  },

  // A link the person opens to approve access; it expires in ten minutes.
  musicConnect: async ([providerName]) => {
    const provider = providerOf(providerName);
    const check = guard(provider);
    try {
      const r = await act(api.music.connect, { provider });
      check();
      return { ok: true, error: '', url: r.url };
    } catch (e) {
      return { ok: false, error: said(e).error, url: '' };
    }
  },

  musicDisconnect: async ([providerName]) => {
    const provider = providerOf(providerName);
    try {
      await mutate(api.music.disconnect, { provider });
      forgetProvider(provider);
      return { ok: true, error: '' };
    } catch (e) {
      return { ok: false, error: said(e).error };
    }
  },
};
