import { v, type Infer } from 'convex/values';
import type { ActionCtx } from '../_generated/server';
import { internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import { collection, musicItem, type LibraryPage, type MusicItem } from './model';
import { arr, num, obj, owner, problem, providerRequest, ProviderError, safeError, str, token } from './api';

export function spotifyItem(raw: unknown, playlist = false): MusicItem | null {
  const r = obj(raw),
    id = str(r.id);
  if (!id || r.is_local === true || !str(r.name)) return null;
  const image = str(obj(arr(playlist ? r.images : obj(r.album).images)[0]).url) || undefined;
  return {
    id,
    title: str(r.name),
    subtitle: playlist
      ? str(obj(r.owner).display_name) || 'Playlist'
      : arr(r.artists)
          .map((x) => str(obj(x).name))
          .filter(Boolean)
          .join(', '),
    image,
    url: `https://open.spotify.com/${playlist ? 'playlist' : 'track'}/${id}`,
    uri: `spotify:${playlist ? 'playlist' : 'track'}:${id}`,
    kind: playlist ? 'playlist' : 'track',
  };
}

export const spotifyLibraryArgs = v.object({
  collection,
  playlistId: v.optional(v.string()),
  cursor: v.optional(v.string()),
});
export async function spotifyLibrary(
  ctx: ActionCtx,
  a: Infer<typeof spotifyLibraryArgs>,
  userId: Id<'users'>,
): Promise<LibraryPage> {
  const c = await owner(ctx, 'spotify', userId);
  const offset = a.cursor === undefined ? 0 : Number(a.cursor);
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 100_000 ||
    (a.playlistId && !/^[a-zA-Z0-9]{22}$/.test(a.playlistId))
  )
    return problem('INVALID_REQUEST');
  if (a.collection === 'playlist' && !a.playlistId) return problem('INVALID_REQUEST');
  const key = `spotify:${a.collection}:${a.playlistId ?? ''}:${offset}`;
  const cached = await ctx.runQuery(internal.musicStore.cache, { connectionId: c._id, key, now: Date.now() });
  if (cached) return cached;
  const path = {
    liked: '/me/tracks',
    top: '/me/top/tracks',
    recent: '/me/player/recently-played',
    playlists: '/me/playlists',
    playlist: `/playlists/${a.playlistId}/items`,
  }[a.collection];
  try {
    const r = obj(
      await providerRequest(ctx, c, `${path}?limit=50${a.collection === 'recent' ? '' : `&offset=${offset}`}`),
    );
    const items = arr(r.items)
      .map((raw) => {
        const entry = obj(raw);
        return spotifyItem(
          a.collection === 'liked' || a.collection === 'recent'
            ? entry.track
            : a.collection === 'playlist'
              ? (entry.item ?? entry.track)
              : raw,
          a.collection === 'playlists',
        );
      })
      .filter((x): x is MusicItem => x !== null);
    const page = { items, ...(r.next && a.collection !== 'recent' ? { next: String(offset + 50) } : {}) };
    await ctx.runMutation(internal.musicStore.putCache, { connectionId: c._id, key, page });
    return page;
  } catch (e) {
    return safeError(e);
  }
}

export const device = v.object({
  id: v.string(),
  name: v.string(),
  active: v.boolean(),
  restricted: v.boolean(),
  type: v.string(),
});
export async function spotifyDevices(ctx: ActionCtx, userId: Id<'users'>): Promise<Infer<typeof device>[]> {
  const c = await owner(ctx, 'spotify', userId);
  try {
    return arr(obj(await providerRequest(ctx, c, '/me/player/devices')).devices)
      .map(obj)
      .filter((d) => typeof d.id === 'string')
      .slice(0, 50)
      .map((d) => ({
        id: str(d.id),
        name: str(d.name),
        active: d.is_active === true,
        restricted: d.is_restricted === true,
        type: str(d.type),
      }));
  } catch (e) {
    return safeError(e);
  }
}

export const playbackState = v.object({
  playing: v.boolean(),
  item: v.optional(musicItem),
  device: v.optional(v.string()),
  deviceId: v.optional(v.string()),
  progressMs: v.number(),
  durationMs: v.number(),
  restricted: v.boolean(),
});
export async function spotifyPlayback(ctx: ActionCtx, userId: Id<'users'>): Promise<Infer<typeof playbackState>> {
  const c = await owner(ctx, 'spotify', userId);
  try {
    const r = obj(await providerRequest(ctx, c, '/me/player'));
    return {
      playing: r.is_playing === true,
      item: spotifyItem(r.item) ?? undefined,
      device: str(obj(r.device).name) || undefined,
      deviceId: str(obj(r.device).id) || undefined,
      progressMs: num(r.progress_ms),
      durationMs: num(obj(r.item).duration_ms),
      restricted: obj(r.device).is_restricted === true,
    };
  } catch (e) {
    return safeError(e);
  }
}

export async function spotifyQueue(ctx: ActionCtx, userId: Id<'users'>): Promise<MusicItem[]> {
  const c = await owner(ctx, 'spotify', userId);
  try {
    return arr(obj(await providerRequest(ctx, c, '/me/player/queue')).queue)
      .slice(0, 50)
      .map((x) => spotifyItem(x))
      .filter((x): x is MusicItem => x !== null);
  } catch (e) {
    return safeError(e);
  }
}

export const spotifyControlArgs = v.object({
  command: v.union(
    v.literal('play'),
    v.literal('pause'),
    v.literal('next'),
    v.literal('previous'),
    v.literal('transfer'),
  ),
  deviceId: v.optional(v.string()),
  contextUri: v.optional(v.string()),
  uris: v.optional(v.array(v.string())),
});
export async function spotifyControl(
  ctx: ActionCtx,
  a: Infer<typeof spotifyControlArgs>,
  userId: Id<'users'>,
): Promise<null> {
  const c = await owner(ctx, 'spotify', userId);
  if (c.premium === false) return problem('PREMIUM');
  if (a.deviceId && (a.deviceId.length > 256 || !/^[\w-]+$/.test(a.deviceId))) return problem('INVALID_REQUEST');
  if (a.contextUri && !/^spotify:(playlist|album):[a-zA-Z0-9]{22}$/.test(a.contextUri))
    return problem('INVALID_REQUEST');
  if (
    a.uris &&
    (!a.uris.length || a.uris.length > 50 || a.uris.some((u) => !/^spotify:track:[a-zA-Z0-9]{22}$/.test(u)))
  )
    return problem('INVALID_REQUEST');
  if ((a.contextUri && a.uris) || (a.command === 'transfer' && !a.deviceId)) return problem('INVALID_REQUEST');
  const path = a.command === 'transfer' ? '/me/player' : `/me/player/${a.command}`;
  const body =
    a.command === 'transfer'
      ? { device_ids: [a.deviceId], play: false }
      : a.command === 'play'
        ? { ...(a.contextUri ? { context_uri: a.contextUri } : {}), ...(a.uris ? { uris: a.uris } : {}) }
        : undefined;
  try {
    await providerRequest(
      ctx,
      c,
      path + (a.deviceId && a.command !== 'transfer' ? `?device_id=${encodeURIComponent(a.deviceId)}` : ''),
      {
        method: a.command === 'next' || a.command === 'previous' ? 'POST' : 'PUT',
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
    );
    await ctx.runMutation(internal.musicStore.mark, { connectionId: c._id, premium: true });
    return null;
  } catch (e) {
    if (
      e instanceof ProviderError &&
      e.status === 403 &&
      (e.reason === 'PREMIUM_REQUIRED' || e.reason === 'premium_required')
    ) {
      await ctx.runMutation(internal.musicStore.mark, { connectionId: c._id, premium: false });
      return problem('PREMIUM');
    }
    return safeError(e);
  }
}

export const sdkTokenResult = v.object({ accessToken: v.string(), expiresAt: v.number() });
export async function spotifySdkToken(ctx: ActionCtx, userId: Id<'users'>): Promise<Infer<typeof sdkTokenResult>> {
  const c = await owner(ctx, 'spotify', userId);
  if (c.premium === false) return problem('PREMIUM');
  const accessToken = await token(ctx, c);
  const current = await ctx.runQuery(internal.musicStore.getConnection, { connectionId: c._id });
  if (!current || current.status !== 'connected') return problem('RECONNECT');
  return { accessToken, expiresAt: current.expiresAt };
}
