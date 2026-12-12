import type { Infer } from 'convex/values';
import { env } from '../_generated/server';
import { s256 } from '../lib/oauth';
import { fail } from '../lib/util';
import type { linkProvider } from './model';

export type Provider = Infer<typeof linkProvider>;
const providers = {
  fold: {
    register: 'https://mcp.fold.money/oauth/register',
    authorize: 'https://mcp.fold.money/oauth/authorize',
    token: 'https://mcp.fold.money/oauth/token',
    resource: 'https://mcp.fold.money',
  },
  groww: {
    register: 'https://api.groww.in/oauth2/v1/register',
    authorize: 'https://groww.in/oauth/authorize',
    token: 'https://api.groww.in/oauth2/v1/token',
    resource: 'https://mcp.groww.in/',
  },
  kite: {
    register: 'https://mcp.kite.trade/register',
    authorize: 'https://mcp.kite.trade/authorize',
    token: 'https://mcp.kite.trade/token',
    resource: 'https://mcp.kite.trade/mcp',
  },
};
const redirect = (p: Provider) => `${env.CONVEX_SITE_URL}/money/connect/${p}`;
const unavailable = () => fail('The provider didn’t respond. Please try again in a few minutes.');

async function post(url: string, body: string, headers: Record<string, string>) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, { method: 'POST', redirect: 'error', headers, body, signal: controller.signal });
    if (!res.ok || Number(res.headers.get('content-length')) > 65536) return unavailable();
    const data: unknown = await res.json();
    if (!data || typeof data !== 'object') return unavailable();
    return data;
  } catch {
    return unavailable();
  } finally {
    clearTimeout(timeout);
  }
}
function checked(value: unknown) {
  return typeof value === 'string' && value.length > 0 && value.length <= 16384 && !/[\r\n]/.test(value)
    ? value
    : unavailable();
}
export async function register(provider: Provider, state: string, verifier: string) {
  const p = providers[provider];
  const reg = await post(
    p.register,
    JSON.stringify({
      client_name: 'Lift',
      redirect_uris: [redirect(provider)],
      grant_types: ['authorization_code'],
      response_types: ['code'],
      token_endpoint_auth_method: provider === 'groww' ? 'client_secret_basic' : 'none',
    }),
    { 'Content-Type': 'application/json' },
  );
  const clientId = checked('client_id' in reg && reg.client_id);
  const secret = provider === 'groww' ? checked('client_secret' in reg && reg.client_secret) : '';
  const url = new URL(p.authorize);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect(provider),
    state,
    code_challenge: await s256(verifier),
    code_challenge_method: 'S256',
    resource: p.resource,
    ...(provider === 'fold' ? { scope: 'mcp:read' } : {}),
  }).toString();
  return { url: url.toString(), pending: JSON.stringify({ clientId, secret, verifier }) };
}

export async function exchange(provider: Provider, pending: string, code: string) {
  const data: unknown = JSON.parse(pending);
  if (!data || typeof data !== 'object') return unavailable();
  const clientId = checked('clientId' in data && data.clientId);
  const verifier = checked('verifier' in data && data.verifier);
  const p = providers[provider];
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirect(provider),
    code_verifier: verifier,
    resource: p.resource,
  });
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (provider === 'groww') {
    const secret = checked('secret' in data && data.secret);
    headers.Authorization = `Basic ${btoa(encodeURIComponent(clientId) + ':' + encodeURIComponent(secret))}`;
  } else body.set('client_id', clientId);
  const token = await post(p.token, body.toString(), headers);
  if ('token_type' in token && checked(token.token_type).toLowerCase() !== 'bearer') return unavailable();
  if (provider === 'fold' && 'scope' in token && checked(token.scope).trim() !== 'mcp:read') return unavailable();
  const ttl = 'expires_in' in token ? Number(token.expires_in) : 3600;
  if (!Number.isFinite(ttl) || ttl <= 0) return unavailable();
  return {
    accessToken: checked('access_token' in token && token.access_token),
    expiresAt: Date.now() + Math.min(86400, ttl) * 1000,
  };
}
