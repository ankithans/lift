import type { ActionCtx } from './_generated/server';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { CALENDAR_SCOPE, emailFromIdToken, exchangeCode, GoogleError } from './calendar/google';
import { sha256Hex } from './lib/crypto';
import { fail } from './lib/util';

/** Is this OAuth callback for a calendar connection? (It shares Google's registered redirect with YouTube.) */
export async function isCalendarCallback(ctx: ActionCtx, req: Request) {
  const state = new URL(req.url).searchParams.get('state');
  if (!state || state.length > 128) return false;
  return await ctx.runQuery(internal.calendar.isState, { stateHash: await sha256Hex(state) });
}

export async function calendarCallback(ctx: ActionCtx, req: Request): Promise<Response> {
  const url = new URL(req.url);
  const rawState = url.searchParams.get('state');
  if (!rawState || rawState.length > 128) return new Response('Invalid calendar connection state.', { status: 400 });
  const state: Doc<'calendarStates'> | null = await ctx.runMutation(internal.calendar.consumeState, {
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
      const t = await exchangeCode(code);
      if (!t.refreshToken) fail('Google kept back the refresh token. Connect Google Calendar again.');
      if (
        t.scope &&
        !t.scope.split(' ').includes(CALENDAR_SCOPE) &&
        !t.scope.split(' ').includes('https://www.googleapis.com/auth/calendar')
      ) {
        outcome = 'scope';
        fail('Calendar permission was not granted.');
      }
      await ctx.runMutation(internal.calendar.install, {
        stateId: state._id,
        userId: state.userId,
        email: emailFromIdToken(t.idToken),
        accessToken: t.accessToken,
        refreshToken: t.refreshToken,
        expiresAt: t.expiresAt,
        scope: t.scope,
      });
      outcome = 'connected';
    }
  } catch (e) {
    if (outcome !== 'scope') outcome = 'error';
    if (e instanceof GoogleError) destination.searchParams.set('gcal_reason', String(e.status));
  }
  destination.searchParams.set('gcal', outcome);
  return new Response(null, {
    status: 303,
    headers: { Location: destination.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}
