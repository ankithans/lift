/** Google OAuth + Calendar API plumbing for calendar sync. */
import { env } from '../_generated/server';
import { fail } from '../lib/util';

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
export const SCOPES = `openid email ${CALENDAR_SCOPE}`;
export const API = 'https://www.googleapis.com/calendar/v3';

/**
 * Lift's Google OAuth client (the same one used for sign-in and YouTube). The
 * redirect reuses the already-registered YouTube callback unless GCAL_REDIRECT_URI
 * is set; that route hands calendar states over to the calendar handler.
 */
export function googleConfig() {
  const clientId = env.GCAL_CLIENT_ID ?? env.YOUTUBE_CLIENT_ID;
  const secret = env.GCAL_CLIENT_SECRET ?? env.YOUTUBE_CLIENT_SECRET;
  const appUrl = env.GCAL_APP_URL ?? env.YOUTUBE_APP_URL;
  const redirect = env.GCAL_REDIRECT_URI ?? env.YOUTUBE_REDIRECT_URI ?? `${env.CONVEX_SITE_URL}/youtube/callback`;
  if (!clientId || !secret || !appUrl) fail('Google Calendar is not configured on the server.');
  return { clientId, secret, appUrl, redirect };
}

export class GoogleError extends Error {
  constructor(
    public status: number,
    public reason: string,
  ) {
    super(`Google responded ${status}${reason ? ` (${reason})` : ''}`);
  }
}

const obj = (x: unknown): Record<string, unknown> =>
  x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {};
const str = (x: unknown) => (typeof x === 'string' ? x : '');

export async function googleFetch(url: string, init: RequestInit = {}): Promise<unknown> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) {
    let reason = '';
    try {
      const body = obj(await r.json());
      const error = body.error;
      if (typeof error === 'string') reason = error;
      else {
        const e = obj(error);
        reason = str(obj((e.errors as unknown[] | undefined)?.[0]).reason) || str(e.status) || str(e.message);
      }
    } catch {
      /* no body */
    }
    throw new GoogleError(r.status, reason.slice(0, 80));
  }
  return r.status === 204 ? null : await r.json();
}

export function parseTokens(raw: unknown) {
  const r = obj(raw);
  const accessToken = str(r.access_token);
  const expiresIn = typeof r.expires_in === 'number' ? r.expires_in : 0;
  if (!accessToken || expiresIn <= 0) fail('Google sent back no usable access. Reconnect Google Calendar.');
  return {
    accessToken,
    refreshToken: str(r.refresh_token) || undefined,
    expiresAt: Date.now() + expiresIn * 1000,
    scope: str(r.scope),
    idToken: str(r.id_token),
  };
}

/** Email claim of an ID token received straight from Google's token endpoint (TLS), so not re-verified. */
export function emailFromIdToken(idToken: string) {
  try {
    const part = idToken.split('.')[1];
    const json = JSON.parse(
      atob(
        part
          .replace(/-/g, '+')
          .replace(/_/g, '/')
          .padEnd(Math.ceil(part.length / 4) * 4, '='),
      ),
    );
    return typeof json.email === 'string' ? json.email : undefined;
  } catch {
    return undefined;
  }
}

export async function exchangeCode(code: string) {
  const cfg = googleConfig();
  return parseTokens(
    await googleFetch('https://oauth2.googleapis.com/token', {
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
  );
}

export async function refreshAccess(refreshToken: string) {
  const cfg = googleConfig();
  return parseTokens(
    await googleFetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: cfg.clientId,
        client_secret: cfg.secret,
      }).toString(),
    }),
  );
}

/** Human-readable sync error for the app. */
export function describeError(e: unknown) {
  if (e instanceof GoogleError) {
    if (e.reason === 'accessNotConfigured' || e.reason === 'SERVICE_DISABLED')
      return 'The Google Calendar API is not enabled for Lift’s Google Cloud project yet. Enable it in Google Cloud Console (APIs & Services → Library → Google Calendar API), then tap Sync now.';
    if (e.status === 401 || e.reason === 'invalid_grant') return 'Google access expired. Reconnect Google Calendar.';
    if (e.status === 403 && /insufficient/i.test(e.reason))
      return 'Calendar permission was not granted. Reconnect and allow access to calendar events.';
    if (e.status === 429 || e.reason === 'rateLimitExceeded' || e.reason === 'userRateLimitExceeded')
      return 'Google is rate limiting Lift. It will retry shortly.';
    return `Google Calendar error ${e.status}${e.reason ? ` (${e.reason})` : ''}.`;
  }
  return e instanceof Error && e.message.includes('not configured')
    ? 'Google Calendar is not configured on the server.'
    : 'Could not reach Google Calendar. It will retry shortly.';
}
