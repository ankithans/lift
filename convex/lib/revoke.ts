import { v, type Infer } from 'convex/values';
import { API as WHOOP_API, TOKEN as WHOOP_TOKEN, parseTokens, request, WhoopError } from '../whoop/api';

export const grant = v.object({
  provider: v.union(v.literal('whoop'), v.literal('google_calendar'), v.literal('youtube'), v.literal('spotify')),
  accessToken: v.string(),
  refreshToken: v.string(),
  expiresAt: v.number(),
});
export type Grant = Infer<typeof grant>;

export const revocation = v.object({
  provider: v.union(grant.fields.provider, v.literal('apple')),
  outcome: v.union(v.literal('revoked'), v.literal('already_gone'), v.literal('failed'), v.literal('manual')),
  manageAt: v.string(),
});
export type Revocation = Infer<typeof revocation>;

export const MANAGE_AT: Record<Revocation['provider'], string> = {
  apple: 'https://account.apple.com/account/manage',
  whoop: 'https://app.whoop.com/settings/integrations',
  google_calendar: 'https://myaccount.google.com/connections',
  youtube: 'https://myaccount.google.com/connections',
  spotify: 'https://www.spotify.com/account/apps/',
};

async function revokeGoogle(g: Grant): Promise<Revocation['outcome']> {
  const token = g.refreshToken || g.accessToken;
  if (!token) return 'already_gone';
  const res = await fetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.ok) return 'revoked';
  return res.status === 400 ? 'already_gone' : 'failed';
}

async function whoopAccess(g: Grant) {
  const clientId = process.env.WHOOP_CLIENT_ID;
  const secret = process.env.WHOOP_CLIENT_SECRET;
  if (g.expiresAt > Date.now() + 60_000 || !g.refreshToken || !clientId || !secret) return g.accessToken;
  const t = parseTokens(
    await request(WHOOP_TOKEN, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: g.refreshToken,
        client_id: clientId,
        client_secret: secret,
        scope: 'offline',
      }),
    }),
  );
  return t.accessToken;
}

async function revokeWhoop(g: Grant): Promise<Revocation['outcome']> {
  if (!g.accessToken && !g.refreshToken) return 'already_gone';
  try {
    await request(`${WHOOP_API}/user/access`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${await whoopAccess(g)}` },
    });
    return 'revoked';
  } catch (e) {
    return e instanceof WhoopError && (e.status === 401 || e.status === 404) ? 'already_gone' : 'failed';
  }
}

// Vendor: Spotify has no endpoint for an app to revoke its grant; the person removes Lift at MANAGE_AT.spotify.
export async function revokeGrant(g: Grant): Promise<Revocation> {
  const manageAt = MANAGE_AT[g.provider];
  if (g.provider === 'spotify') return { provider: g.provider, outcome: 'manual', manageAt };
  try {
    const outcome = g.provider === 'whoop' ? await revokeWhoop(g) : await revokeGoogle(g);
    return { provider: g.provider, outcome, manageAt };
  } catch (e) {
    console.warn(`Revoking ${g.provider} failed: ${e instanceof Error ? e.name : 'unknown'}`);
    return { provider: g.provider, outcome: 'failed', manageAt };
  }
}
