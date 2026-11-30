import { ConvexError, v } from 'convex/values';
import { defineAction, defineMutation, defineQuery } from '../lib/commands';
import { config } from '../music/api';
import { provider } from '../music/model';
import { musicConnectUrl } from '../music';
import { disconnectMusic, musicConnectionsOf } from '../musicStore';
import { controlArgs, spotifyControl, spotifyDevices, spotifyLibrary, spotifyPlayback, spotifyQueue } from '../spotify';
import { youtubeLibrary } from '../youtube';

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

/** Run a provider call and turn its terse error codes into sentences. */
async function explained<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const data = e instanceof ConvexError ? e.data : null;
    const code = typeof data === 'string' ? data : typeof data?.code === 'string' ? (data.code as string) : null;
    if (code) throw new ConvexError(MESSAGES[code] ?? `Music service error: ${code}`);
    throw e;
  }
}

export const getMusicConnections = defineQuery({
  name: 'get_music_connections',
  description:
    'Which music services the user has linked to Lift (spotify, youtube), whether each needs reconnecting, and whether Spotify has Premium (needed for playback control). YouTube is read-only: its music plays inside the Lift app, not through these tools.',
  args: {},
  run: async (ctx, { userId }) => await musicConnectionsOf(ctx, userId),
});

export const connectMusic = defineAction({
  name: 'connect_music',
  description:
    'Link Spotify or YouTube to Lift. Returns a URL the USER must open in their browser to approve access; it expires in 10 minutes. Nothing is linked until they approve.',
  args: { provider },
  run: async (ctx, { userId }, args) =>
    explained(async () => ({
      url: await musicConnectUrl(ctx, userId, {
        provider: args.provider,
        returnTo: `${new URL(config(args.provider).appUrl).origin}/`,
      }),
      note: `Open this link to approve ${args.provider === 'spotify' ? 'Spotify' : 'YouTube'} access.`,
    })),
  summarize: (a) => `Created a ${a.provider} connect link`,
});

export const disconnectMusicTool = defineMutation({
  name: 'disconnect_music',
  description: 'Unlink Spotify or YouTube from Lift. Only when the user asks; they can reconnect with connect_music.',
  args: { provider },
  audit: true,
  run: async (ctx, { userId }, args) => {
    await disconnectMusic(ctx, userId, args.provider);
    return null;
  },
  summarize: (a) => `Disconnected ${a.provider}`,
});

export const browseMusic = defineAction({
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
  run: async (ctx, { userId }, a) =>
    explained(async () => {
      const page = { collection: a.collection, playlistId: a.playlistId, cursor: a.cursor };
      if (a.provider === 'spotify') return await spotifyLibrary(ctx, page, userId);
      if (a.collection === 'top' || a.collection === 'recent')
        throw new ConvexError('YouTube has no top or recent list; use liked, playlists or playlist.');
      return await youtubeLibrary(ctx, { ...page, collection: a.collection }, userId);
    }),
});

export const getSpotifyPlayback = defineAction({
  name: 'get_spotify_playback',
  description: "What Spotify is playing now: track, device, progress, and whether it's playing.",
  args: {},
  readOnly: true,
  run: async (ctx, { userId }) => explained(() => spotifyPlayback(ctx, userId)),
});

export const listSpotifyDevices = defineAction({
  name: 'list_spotify_devices',
  description: "The user's available Spotify devices (phone, computer, speakers) with ids for control_spotify.",
  args: {},
  readOnly: true,
  run: async (ctx, { userId }) => explained(() => spotifyDevices(ctx, userId)),
});

export const getSpotifyQueue = defineAction({
  name: 'get_spotify_queue',
  description: "The next tracks in the user's Spotify queue (up to 50).",
  args: {},
  readOnly: true,
  run: async (ctx, { userId }) => explained(() => spotifyQueue(ctx, userId)),
});

export const controlSpotify = defineAction({
  name: 'control_spotify',
  description:
    'Control Spotify playback (needs Premium and an active device). `command`: play, pause, next, previous, or transfer (move playback to `deviceId`). For play, optionally pass `contextUri` (spotify:playlist:… or spotify:album:…) or `uris` (up to 50 spotify:track:…), not both; without either it resumes. `deviceId` (from list_spotify_devices) targets a device.',
  args: controlArgs.fields,
  run: async (ctx, { userId }, a) => explained(() => spotifyControl(ctx, a, userId)),
  summarize: (a) => `Spotify: ${a.command}`,
});
