import { createLocalJWKSet, importPKCS8, jwtVerify, SignJWT, type JSONWebKeySet, type JWTPayload } from 'jose';
import { fail } from '../lib/util';

export type IdProvider = 'apple' | 'google';

const ISSUERS: Record<IdProvider, string[]> = {
  apple: ['https://appleid.apple.com'],
  google: ['https://accounts.google.com', 'accounts.google.com'],
};
const KEYS_URL: Record<IdProvider, string> = {
  apple: 'https://appleid.apple.com/auth/keys',
  google: 'https://www.googleapis.com/oauth2/v3/certs',
};
export const APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token';
export const APPLE_REVOKE_URL = 'https://appleid.apple.com/auth/revoke';

const listed = (...values: (string | undefined)[]) =>
  values
    .flatMap((s) => (s ?? '').split(','))
    .map((s) => s.trim())
    .filter(Boolean);

export function audiences(provider: IdProvider): string[] {
  const env = process.env;
  return provider === 'apple'
    ? listed(env.APPLE_BUNDLE_ID || 'com.ankithans.lift', env.APPLE_SERVICES_ID)
    : listed(env.AUTH_GOOGLE_ID, env.GOOGLE_IOS_CLIENT_ID, env.GOOGLE_ANDROID_CLIENT_ID);
}

const cache = new Map<IdProvider, { at: number; keys: JSONWebKeySet }>();
async function keysOf(provider: IdProvider, refresh = false): Promise<JSONWebKeySet> {
  const kept = cache.get(provider);
  if (kept && !refresh && Date.now() - kept.at < 3_600_000) return kept.keys;
  const response = await fetch(KEYS_URL[provider]);
  if (!response.ok) fail(`${provider === 'apple' ? 'Apple' : 'Google'} is not answering. Try again in a minute.`);
  const keys = (await response.json()) as JSONWebKeySet;
  cache.set(provider, { at: Date.now(), keys });
  return keys;
}

export type Identity = {
  provider: IdProvider;
  sub: string;
  email?: string;
  emailVerified: boolean;
  privateEmail: boolean;
  audience: string;
  name?: string;
};

const truthy = (v: unknown) => v === true || v === 'true';

export async function verifyIdToken(provider: IdProvider, token: string, nonce: string): Promise<Identity> {
  const accepted = audiences(provider);
  if (!accepted.length)
    fail(`Sign in with ${provider === 'apple' ? 'Apple' : 'Google'} is not set up on this server yet.`);
  const check = async (keys: JSONWebKeySet) =>
    (
      await jwtVerify(token, createLocalJWKSet(keys), {
        issuer: ISSUERS[provider],
        audience: accepted,
        clockTolerance: 60,
      })
    ).payload;
  let claims: JWTPayload;
  try {
    claims = await check(await keysOf(provider));
  } catch (e) {
    if ((e as { code?: string }).code !== 'ERR_JWKS_NO_MATCHING_KEY') return refuse();
    try {
      claims = await check(await keysOf(provider, true));
    } catch {
      return refuse();
    }
  }
  if (typeof claims.sub !== 'string' || !claims.sub) return refuse();
  if (claims.nonce !== nonce) return refuse();
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : undefined;
  const audience = Array.isArray(claims.aud) ? claims.aud[0] : (claims.aud ?? '');
  const name =
    provider === 'google' && typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim() : undefined;
  return {
    provider,
    sub: claims.sub,
    email,
    emailVerified: !!email && truthy(claims.email_verified),
    privateEmail: truthy(claims.is_private_email) || !!email?.endsWith('@privaterelay.appleid.com'),
    audience,
    ...(name ? { name } : {}),
  };
}

function refuse(): never {
  fail('That sign-in could not be checked. Try again.');
}

export const appleKeyConfigured = () =>
  !!(process.env.APPLE_TEAM_ID && process.env.APPLE_KEY_ID && process.env.APPLE_PRIVATE_KEY);

async function appleClientSecret(clientId: string): Promise<string> {
  const pem = (process.env.APPLE_PRIVATE_KEY ?? '').replace(/\\n/g, '\n');
  const key = await importPKCS8(pem, 'ES256');
  return await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: process.env.APPLE_KEY_ID })
    .setIssuer(process.env.APPLE_TEAM_ID ?? '')
    .setSubject(clientId)
    .setAudience('https://appleid.apple.com')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(key);
}

export async function appleRefreshToken(code: string, clientId: string): Promise<string | null> {
  if (!appleKeyConfigured() || !code) return null;
  const response = await fetch(APPLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: await appleClientSecret(clientId),
      code,
      grant_type: 'authorization_code',
    }),
  });
  if (!response.ok) {
    console.warn(`apple: the authorization code was refused (${response.status}); revocation will use none`);
    return null;
  }
  const body = (await response.json()) as { refresh_token?: string };
  return body.refresh_token ?? null;
}

export async function revokeApple(refreshToken: string, clientId: string): Promise<boolean> {
  if (!appleKeyConfigured()) {
    console.warn('apple: APPLE_TEAM_ID/APPLE_KEY_ID/APPLE_PRIVATE_KEY are not set; the grant was not revoked');
    return false;
  }
  const response = await fetch(APPLE_REVOKE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: await appleClientSecret(clientId),
      token: refreshToken,
      token_type_hint: 'refresh_token',
    }),
  });
  return response.ok;
}
