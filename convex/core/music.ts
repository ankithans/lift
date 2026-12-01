import { ConvexError, v } from 'convex/values';
import { internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import type { ActionCtx } from '../_generated/server';
import { access } from '../lib/access';
import { defineAction, defineMutation, defineQuery } from '../lib/commands';

const SPOTIFY_WORDS = {
  play: 'played music on Spotify',
  pause: 'paused Spotify',
  next: 'skipped to the next song on Spotify',
  previous: 'went back a song on Spotify',
  transfer: 'moved Spotify to another device',
} as const;
import { oauthState } from '../lib/crypto';
import { config, problem, SPOTIFY_SCOPES, YOUTUBE_SCOPE } from '../music/api';
import { provider, type Provider, libraryPage, musicItem } from '../music/model';
import {
  sdkTokenResult,
  spotifyControl,
  spotifyControlArgs,
  spotifyDevices,
  spotifyLibrary,
  spotifyPlayback,
  spotifyQueue,
  spotifySdkToken,
} from '../music/spotify';
import { youtubeLibrary } from '../music/youtube';
import { disconnectMusic, musicConnectionsOf } from '../musicStore';

/** Provider error codes, spelled out for an agent. */
const MESSAGES: Record<string, string> = {
  SIGN_IN: 'Not signed in.',
  RECONNECT: "That music service isn't connected (or its access expired). Use connect_music to link it.",
  PREMIUM: 'Spotify playback control needs Spotify Premium.',
  RATE_LIMITED: 'Too many music requests right now. Try again in a minute.',
  INVALID_REQUEST: 'Invalid request (check ids, URIs and arguments).',
  NOT_CONFIGURED: "This music service isn't set up on the server.",
  NO_DEVICE:
    'No active Spotify device. Open Spotify on a phone, computer or speaker, or pass a deviceId from list_spotify_devices.',
  UNAVAILABLE: 'Spotify refused that (it may not be allowed on this device or account).',
  NETWORK: "Couldn't reach the music service. Try again shortly.",
  REFRESH_BUSY: 'The music service is refreshing access. Try again in a few seconds.',
  INVALID_RETURN: 'Invalid return address.',
};

/** Run a provider call and say its terse error code in a sentence, keeping the code for the app. */
async function explained<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const data = e instanceof ConvexError ? e.data : null;
    const code = typeof data === 'string' ? data : typeof data?.code === 'string' ? (data.code as string) : null;
    if (!code || !/^[A-Z_]+$/.test(code)) throw e;
    const reason = typeof data?.reason === 'string' ? { reason: data.reason as string } : {};
    throw new ConvexError({ code, message: MESSAGES[code] ?? `Music service error: ${code}`, ...reason });
  }
}

/** Start a Spotify / YouTube OAuth flow for `userId`; returns the URL the user opens. */
async function musicConnectUrl(
  ctx: ActionCtx,
  userId: Id<'users'>,
  args: { provider: Provider; returnTo: string },
): Promise<string> {
  const cfg = config(args.provider);
  const app = new URL(cfg.appUrl),
    target = new URL(args.returnTo);
  if (app.origin !== target.origin || !['/', '/workout', '/settings'].includes(target.pathname))
    return problem('INVALID_RETURN');
  const { state, stateHash } = await oauthState();
  await ctx.runMutation(internal.musicStore.saveState, {
    userId,
    provider: args.provider,
    stateHash,
    returnTo: `${app.origin}${target.pathname}`,
  });
  const url = new URL(
    args.provider === 'spotify'
      ? 'https://accounts.spotify.com/authorize'
      : 'https://accounts.google.com/o/oauth2/v2/auth',
  );
  url.search = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirect,
    response_type: 'code',
    state,
    scope: args.provider === 'spotify' ? SPOTIFY_SCOPES : YOUTUBE_SCOPE,
    ...(args.provider === 'youtube'
      ? { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false' }
      : {}),
  }).toString();
  return url.toString();
}

export const getMusicConnections = defineQuery(access('music', 'read'), {
  name: 'get_music_connections',
  description:
    'Which music services the user has linked to Lift (spotify, youtube), whether each needs reconnecting, and whether Spotify has Premium (needed for playback control). YouTube is read-only: its music plays inside the Lift app, not through these tools.',
  args: {},
  returns: v.array(
    v.object({
      provider,
      status: v.union(v.literal('connected'), v.literal('reconnect')),
      premium: v.optional(v.boolean()),
    }),
  ),
  run: async (ctx, { userId }) => await musicConnectionsOf(ctx, userId),
});

export const connectMusic = defineAction(access('music', 'write'), {
  name: 'connect_music',
  description:
    'Link Spotify or YouTube to Lift. Returns a URL the USER must open in their browser to approve access; it expires in 10 minutes. Nothing is linked until they approve. `returnTo` is the Lift page to come back to (its home, workout or settings; default home).',
  args: { provider, returnTo: v.optional(v.string()) },
  returns: v.object({ url: v.string(), note: v.string() }),
  run: async (ctx, { userId }, args) =>
    explained(async () => ({
      url: await musicConnectUrl(ctx, userId, {
        provider: args.provider,
        returnTo: args.returnTo ?? `${new URL(config(args.provider).appUrl).origin}/`,
      }),
      note: `Open this link to approve ${args.provider === 'spotify' ? 'Spotify' : 'YouTube'} access.`,
    })),
  summarize: (a) => `made a link to connect ${a.provider === 'spotify' ? 'Spotify' : 'YouTube'}`,
});

export const disconnectMusicTool = defineMutation(access('music', 'write'), {
  name: 'disconnect_music',
  description: 'Unlink Spotify or YouTube from Lift. Only when the user asks; they can reconnect with connect_music.',
  args: { provider },
  audit: true,
  returns: v.null(),
  run: async (ctx, { userId }, args) => {
    await disconnectMusic(ctx, userId, args.provider);
    return null;
  },
  irreversible: 'Connect it again from Settings.',
  summarize: (a) => `disconnected ${a.provider === 'spotify' ? 'Spotify' : 'YouTube'}`,
});

export const browseMusic = defineAction(access('music', 'read'), {
  name: 'browse_music',
  description:
    "Browse the user's music library, 50 items per page. Spotify collections: liked, top, recent, playlists, playlist. YouTube collections: liked, playlists, playlist. `playlist` needs `playlistId` (the id of an item from `playlists`). Pass `next` from the previous page as `cursor`. Spotify items carry a `uri` usable with control_spotify.",
  args: {
    provider,
    collection: v.union(
      v.literal('liked'),
      v.literal('top'),
      v.literal('recent'),
      v.literal('playlists'),
      v.literal('playlist'),
    ),
    playlistId: v.optional(v.string()),
    cursor: v.optional(v.string()),
  },
  readOnly: true,
  returns: libraryPage,
  run: async (ctx, { userId }, a) =>
    explained(async () => {
      const page = { collection: a.collection, playlistId: a.playlistId, cursor: a.cursor };
      if (a.provider === 'spotify') return await spotifyLibrary(ctx, page, userId);
      if (a.collection === 'top' || a.collection === 'recent')
        throw new ConvexError('YouTube has no top or recent list; use liked, playlists or playlist.');
      return await youtubeLibrary(ctx, { ...page, collection: a.collection }, userId);
    }),
});

export const getSpotifyPlayback = defineAction(access('music', 'read'), {
  name: 'get_spotify_playback',
  description: "What Spotify is playing now: track, device, progress, and whether it's playing.",
  args: {},
  readOnly: true,
  returns: v.object({
    item: v.optional(musicItem),
    device: v.optional(v.string()),
    deviceId: v.optional(v.string()),
    playing: v.boolean(),
    progressMs: v.number(),
    durationMs: v.number(),
    restricted: v.boolean(),
  }),
  run: async (ctx, { userId }) => explained(() => spotifyPlayback(ctx, userId)),
});

export const listSpotifyDevices = defineAction(access('music', 'read'), {
  name: 'list_spotify_devices',
  description: "The user's available Spotify devices (phone, computer, speakers) with ids for control_spotify.",
  args: {},
  readOnly: true,
  returns: v.array(
    v.object({ id: v.string(), type: v.string(), name: v.string(), active: v.boolean(), restricted: v.boolean() }),
  ),
  run: async (ctx, { userId }) => explained(() => spotifyDevices(ctx, userId)),
});

export const getSpotifyQueue = defineAction(access('music', 'read'), {
  name: 'get_spotify_queue',
  description: "The next tracks in the user's Spotify queue (up to 50).",
  args: {},
  readOnly: true,
  returns: v.array(musicItem),
  run: async (ctx, { userId }) => explained(() => spotifyQueue(ctx, userId)),
});

export const controlSpotify = defineAction(access('music', 'write'), {
  name: 'control_spotify',
  description:
    'Control Spotify playback (needs Premium and an active device). `command`: play, pause, next, previous, or transfer (move playback to `deviceId`). For play, optionally pass `contextUri` (spotify:playlist:… or spotify:album:…) or `uris` (up to 50 spotify:track:…), not both; without either it resumes. `deviceId` (from list_spotify_devices) targets a device.',
  args: spotifyControlArgs.fields,
  returns: v.null(),
  run: async (ctx, { userId }, a) => explained(() => spotifyControl(ctx, a, userId)),
  summarize: (a) => SPOTIFY_WORDS[a.command],
});

export const getSpotifySdkToken = defineAction(access('music', 'none'), {
  name: 'get_spotify_sdk_token',
  description: "A short-lived Spotify access token for the app's in-browser player. Never for agents.",
  args: {},
  returns: sdkTokenResult,
  readOnly: true,
  run: async (ctx, { userId }) => explained(() => spotifySdkToken(ctx, userId)),
});
