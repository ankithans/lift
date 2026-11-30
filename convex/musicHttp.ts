import { httpAction, type ActionCtx } from './_generated/server';
import { calendarCallback, isCalendarCallback } from './calendarHttp';
import { internal } from './_generated/api';
import { sha256Hex } from './lib/crypto';
import { config, num, obj, parseTokens, ProviderError, request, SPOTIFY_SCOPES, YOUTUBE_SCOPE } from './music/api';
import type { Provider } from './music/model';
import type { Doc } from './_generated/dataModel';
import { fail } from './lib/util';

/** OAuth callback logic for a music provider (exported so the shared Google route can hand over to it). */
export function musicCallbackHandler(provider: Provider) {
  return async (ctx: ActionCtx, req: Request): Promise<Response> => {
    const url = new URL(req.url),
      rawState = url.searchParams.get('state');
    if (!rawState || rawState.length > 128) return new Response('Invalid music connection state.', { status: 400 });
    const state: Doc<'musicStates'> | null = await ctx.runMutation(internal.musicStore.consumeState, {
      provider,
      stateHash: await sha256Hex(rawState),
    });
    if (!state)
      return new Response('This connection link expired or was already used. Return to Lift and connect again.', {
        status: 400,
      });
    const destination = new URL(state.returnTo);
    let outcome = 'error';
    try {
      const code = url.searchParams.get('code');
      if (url.searchParams.has('error')) outcome = 'cancelled';
      else if (code && code.length < 4096) {
        const cfg = config(provider);
        if (!(await ctx.runMutation(internal.musicStore.budget, { provider })))
          fail('Too many music requests right now. Try again in a minute.');
        const t = parseTokens(
          await request(cfg.tokenUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              grant_type: 'authorization_code',
              code,
              redirect_uri: cfg.redirect,
              client_id: cfg.clientId,
              client_secret: cfg.secret,
            }).toString(),
          }),
          true,
        );
        if (!t) fail('The music service sent back no usable access. Connect again.');
        const scopes = t.scope.split(' ');
        const required = provider === 'spotify' ? SPOTIFY_SCOPES.split(' ') : [YOUTUBE_SCOPE];
        // Google sometimes omits scope in token responses; Spotify returns granted scopes.
        if (t.scope && required.some((s) => !scopes.includes(s)))
          fail('Not every permission Lift needs was granted. Connect again and allow them all.');
        let premium: boolean | undefined;
        if (provider === 'spotify') {
          if (!(await ctx.runMutation(internal.musicStore.budget, { provider })))
            fail('Too many music requests right now. Try again in a minute.');
          const profile = obj(
            await request('https://api.spotify.com/v1/me', { headers: { Authorization: `Bearer ${t.accessToken}` } }),
          );
          if (typeof profile.product === 'string') premium = profile.product === 'premium';
        }
        await ctx.runMutation(internal.musicStore.install, {
          stateId: state._id,
          userId: state.userId,
          provider,
          ...t,
          refreshToken: t.refreshToken!,
          premium,
        });
        outcome = 'connected';
      }
    } catch (e) {
      destination.searchParams.set(
        'music_reason',
        e instanceof ProviderError ? String(num(e.status)) : 'connection_failed',
      );
    }
    destination.searchParams.set('music', outcome);
    destination.searchParams.set('source', provider);
    return new Response(null, {
      status: 303,
      headers: { Location: destination.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
    });
  };
}
export const spotifyCallback = httpAction(musicCallbackHandler('spotify'));
const youtube = musicCallbackHandler('youtube');
/** Google's registered redirect is shared: calendar connections and YouTube both land here. */
export const youtubeCallback = httpAction(async (ctx, req) =>
  (await isCalendarCallback(ctx, req)) ? calendarCallback(ctx, req) : youtube(ctx, req),
);
export const gcalCallback = httpAction(calendarCallback);
