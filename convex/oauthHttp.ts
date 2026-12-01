import { internal } from './_generated/api';
import { httpAction } from './_generated/server';
import { randomUrlSafe, sha256Hex } from './lib/crypto';
import {
  ACCESS_TTL_MS,
  authorizationServerMetadata,
  cleanText,
  protectedResourceMetadata,
  redirectUriProblem,
  s256,
  verifierOk,
} from './lib/oauth';
import { parseScope } from './lib/scopes';

export const OAUTH_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version',
};

const send = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...OAUTH_CORS, ...extra },
  });

const noStore = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };
const oauthError = (error: string, description: string, status = 400, extra: Record<string, string> = {}) =>
  send({ error, error_description: description }, status, { ...noStore, ...extra });

export const preflight = httpAction(async () => new Response(null, { status: 204, headers: OAUTH_CORS }));

export const protectedResource = httpAction(async () =>
  send(protectedResourceMetadata(), 200, { 'Cache-Control': 'public, max-age=300' }),
);

export const authorizationServer = httpAction(async () =>
  send(authorizationServerMetadata(), 200, { 'Cache-Control': 'public, max-age=300' }),
);

export const openaiChallenge = httpAction(async () => {
  const token = process.env.OPENAI_APPS_CHALLENGE;
  return token
    ? new Response(token, { headers: { 'Content-Type': 'text/plain' } })
    : new Response('Not found', { status: 404 });
});

const isForm = (req: Request) =>
  (req.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/x-www-form-urlencoded');

function clientCredentials(req: Request, form: URLSearchParams) {
  const header = req.headers.get('Authorization') ?? '';
  if (header.startsWith('Basic ')) {
    try {
      const [id, secret] = atob(header.slice(6).trim()).split(':');
      return {
        clientId: decodeURIComponent(id ?? ''),
        secret: decodeURIComponent(secret ?? ''),
        method: 'client_secret_basic' as const,
      };
    } catch {
      return null;
    }
  }
  const clientId = form.get('client_id') ?? '';
  const secret = form.get('client_secret');
  return { clientId, secret: secret ?? '', method: secret ? ('client_secret_post' as const) : ('none' as const) };
}

export const register = httpAction(async (ctx, req) => {
  if (!(req.headers.get('Content-Type') ?? '').toLowerCase().includes('application/json')) {
    return oauthError('invalid_client_metadata', 'Send the client metadata as application/json.', 415);
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return oauthError('invalid_client_metadata', 'The body is not valid JSON.');
  }
  if (typeof body !== 'object' || body === null) return oauthError('invalid_client_metadata', 'Send a JSON object.');
  const d = body as Record<string, unknown>;
  const uris = Array.isArray(d.redirect_uris) ? d.redirect_uris : [];
  if (uris.length === 0 || uris.length > 20 || !uris.every((u) => typeof u === 'string')) {
    return oauthError('invalid_redirect_uri', 'redirect_uris must list 1 to 20 URIs.');
  }
  const bad = (uris as string[]).map(redirectUriProblem).find(Boolean);
  if (bad) return oauthError('invalid_redirect_uri', bad);
  const method = d.token_endpoint_auth_method ?? 'client_secret_basic';
  if (method !== 'none' && method !== 'client_secret_post' && method !== 'client_secret_basic') {
    return oauthError(
      'invalid_client_metadata',
      'token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.',
    );
  }
  const grantTypes = Array.isArray(d.grant_types) ? d.grant_types : ['authorization_code', 'refresh_token'];
  if (!grantTypes.every((g) => g === 'authorization_code' || g === 'refresh_token')) {
    return oauthError('invalid_client_metadata', 'grant_types may only be authorization_code and refresh_token.');
  }
  const responseTypes = Array.isArray(d.response_types) ? d.response_types : ['code'];
  if (!responseTypes.every((r) => r === 'code')) {
    return oauthError('invalid_client_metadata', 'response_types may only be code.');
  }
  const https = (u: unknown) => (typeof u === 'string' && /^https:\/\//.test(u) ? u.slice(0, 500) : undefined);
  const clientId = `lc_${randomUrlSafe(18)}`;
  const secret = method === 'none' ? undefined : `lcs_${randomUrlSafe(32)}`;
  const name = cleanText(d.client_name, 60) || 'Unnamed app';
  const fields = {
    clientId,
    name,
    redirectUris: uris as string[],
    clientUri: https(d.client_uri),
    logoUri: https(d.logo_uri),
    authMethod: method,
    secretHash: secret ? await sha256Hex(secret) : undefined,
  } as const;
  const saved: boolean = await ctx.runMutation(internal.oauth.register, fields);
  if (!saved)
    return oauthError('slow_down', 'Too many registrations. Try again in a minute.', 429, { 'Retry-After': '60' });
  return send(
    {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
      client_name: name,
      redirect_uris: uris,
      grant_types: grantTypes,
      response_types: ['code'],
      token_endpoint_auth_method: method,
      ...(fields.clientUri ? { client_uri: fields.clientUri } : {}),
      ...(fields.logoUri ? { logo_uri: fields.logoUri } : {}),
    },
    201,
    noStore,
  );
});

async function tokenPair() {
  const access = `lift_at_${randomUrlSafe(32)}`;
  const refresh = `lift_rt_${randomUrlSafe(32)}`;
  return { access, refresh, accessHash: await sha256Hex(access), refreshHash: await sha256Hex(refresh) };
}

export const token = httpAction(async (ctx, req) => {
  if (!isForm(req)) {
    return oauthError('invalid_request', 'Send the token request as application/x-www-form-urlencoded.', 415);
  }
  const form = new URLSearchParams(await req.text());
  const client = clientCredentials(req, form);
  if (!client || !client.clientId) return oauthError('invalid_client', 'client_id is required.', 401);
  const pair = await tokenPair();
  const common = {
    clientId: client.clientId,
    clientSecretHash: client.secret ? await sha256Hex(client.secret) : undefined,
    authMethod: client.method,
    resource: form.get('resource') ?? undefined,
    accessHash: pair.accessHash,
    refreshHash: pair.refreshHash,
  };
  const grantType = form.get('grant_type');
  let result: { ok: true; scopes: string[] } | { ok: false; status: number; error: string; description: string };
  if (grantType === 'authorization_code') {
    const code = form.get('code') ?? '';
    const verifier = form.get('code_verifier') ?? '';
    if (!code) return oauthError('invalid_request', 'code is required.');
    if (!verifierOk(verifier))
      return oauthError('invalid_grant', 'A PKCE code_verifier (43–128 characters) is required.');
    result = await ctx.runMutation(internal.oauth.redeemCode, {
      ...common,
      codeHash: await sha256Hex(code),
      redirectUri: form.get('redirect_uri') ?? undefined,
      challenge: await s256(verifier),
    });
  } else if (grantType === 'refresh_token') {
    const refreshToken = form.get('refresh_token') ?? '';
    if (!refreshToken) return oauthError('invalid_request', 'refresh_token is required.');
    const scope = parseScope(form.get('scope'));
    result = await ctx.runMutation(internal.oauth.refresh, {
      ...common,
      refreshTokenHash: await sha256Hex(refreshToken),
      scope: scope.length ? scope : undefined,
    });
  } else {
    return oauthError('unsupported_grant_type', 'grant_type must be authorization_code or refresh_token.');
  }
  if (!result.ok) {
    const extra: Record<string, string> = result.status === 401 ? { 'WWW-Authenticate': 'Basic realm="lift"' } : {};
    return oauthError(result.error, result.description, result.status, extra);
  }
  return send(
    {
      access_token: pair.access,
      token_type: 'Bearer',
      expires_in: ACCESS_TTL_MS / 1000,
      refresh_token: pair.refresh,
      scope: result.scopes.join(' '),
    },
    200,
    noStore,
  );
});

export const revoke = httpAction(async (ctx, req) => {
  if (!isForm(req))
    return oauthError('invalid_request', 'Send the revocation as application/x-www-form-urlencoded.', 415);
  const form = new URLSearchParams(await req.text());
  const given = form.get('token') ?? '';
  if (!given) return oauthError('invalid_request', 'token is required.');
  const client = clientCredentials(req, form);
  await ctx.runMutation(internal.oauth.revoke, {
    tokenHash: await sha256Hex(given),
    clientId: client?.clientId || undefined,
  });
  // Protocol: RFC 7009 §2.2, the same answer whether or not the token existed.
  return new Response(null, { status: 200, headers: { ...OAUTH_CORS, ...noStore } });
});
