// Protocol: OAuth 2.1 for MCP, https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization
import { MINUTE, RateLimiter } from '@convex-dev/rate-limiter';
import { v } from 'convex/values';
import { components, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { action, internalMutation, internalQuery, type MutationCtx } from './_generated/server';
import {
  ACCESS_TTL_MS,
  CODE_TTL_MS,
  METADATA_TTL_MS,
  REFRESH_REUSE_GRACE_MS,
  REFRESH_TTL_MS,
  REQUEST_TTL_MS,
  audienceFor,
  challengeOk,
  cleanText,
  clientRedirect,
  isLoopback,
  isMetadataClientId,
  knownApp,
  metadataClientIdProblem,
  redirectMatches,
  redirectUriProblem,
} from './lib/oauth';
import { fail } from './lib/util';
import { describeScopes, grantable, isScope, parseScope, scopeAllows, sortScopes, type Scope } from './lib/scopes';

const limits = new RateLimiter(components.rateLimiter, {
  oauthRegister: { kind: 'token bucket', rate: 60, period: MINUTE, capacity: 20, shards: 4 },
  oauthAuthorize: { kind: 'token bucket', rate: 300, period: MINUTE, capacity: 100, shards: 4 },
  oauthToken: { kind: 'token bucket', rate: 60, period: MINUTE, capacity: 30 },
  oauthTokenAll: { kind: 'token bucket', rate: 1200, period: MINUTE, capacity: 400, shards: 8 },
});

const authMethod = v.union(v.literal('none'), v.literal('client_secret_post'), v.literal('client_secret_basic'));
type AuthMethod = typeof authMethod.type;

export const getClient = internalQuery({
  args: { clientId: v.string() },
  handler: async (ctx, { clientId }) =>
    await ctx.db
      .query('oauthClients')
      .withIndex('by_clientId', (q) => q.eq('clientId', clientId))
      .unique(),
});

export const saveMetadataClient = internalMutation({
  args: {
    clientId: v.string(),
    name: v.string(),
    redirectUris: v.array(v.string()),
    clientUri: v.optional(v.string()),
    logoUri: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = {
      ...args,
      kind: 'metadata' as const,
      authMethod: 'none' as const,
      fetchedAt: Date.now(),
    };
    const existing = await ctx.db
      .query('oauthClients')
      .withIndex('by_clientId', (q) => q.eq('clientId', args.clientId))
      .unique();
    if (existing) await ctx.db.replace(existing._id, row);
    else await ctx.db.insert('oauthClients', row);
    return null;
  },
});

export const register = internalMutation({
  args: {
    clientId: v.string(),
    name: v.string(),
    redirectUris: v.array(v.string()),
    clientUri: v.optional(v.string()),
    logoUri: v.optional(v.string()),
    authMethod,
    secretHash: v.optional(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const limited = await limits.limit(ctx, 'oauthRegister');
    if (!limited.ok) return false;
    await ctx.db.insert('oauthClients', { ...args, kind: 'registered' });
    return true;
  },
});

const MAX_METADATA_BYTES = 16 * 1024;

async function fetchClientMetadata(
  clientId: string,
): Promise<
  | { ok: true; name: string; redirectUris: string[]; clientUri?: string; logoUri?: string }
  | { ok: false; message: string }
> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 5000);
  try {
    const res = await fetch(clientId, {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: abort.signal,
    });
    if (!res.ok) return { ok: false, message: `The app's details at ${clientId} answered ${res.status}.` };
    const text = await res.text();
    if (text.length > MAX_METADATA_BYTES) return { ok: false, message: "The app's details are too large." };
    let doc: unknown;
    try {
      doc = JSON.parse(text);
    } catch {
      return { ok: false, message: "The app's details are not valid JSON." };
    }
    if (typeof doc !== 'object' || doc === null) return { ok: false, message: "The app's details are not an object." };
    const d = doc as Record<string, unknown>;
    if (d.client_id !== clientId) return { ok: false, message: "The app's details name a different client_id." };
    const uris = Array.isArray(d.redirect_uris)
      ? d.redirect_uris.filter((u): u is string => typeof u === 'string')
      : [];
    if (uris.length === 0 || uris.length > 20)
      return { ok: false, message: "The app's details list no redirect URIs." };
    const bad = uris.map(redirectUriProblem).find(Boolean);
    if (bad) return { ok: false, message: `The app's redirect URI ${bad}.` };
    const name = cleanText(d.client_name, 60) || new URL(clientId).hostname;
    const https = (u: unknown) => (typeof u === 'string' && /^https:\/\//.test(u) ? u.slice(0, 500) : undefined);
    return { ok: true, name, redirectUris: uris, clientUri: https(d.client_uri), logoUri: https(d.logo_uri) };
  } catch {
    return { ok: false, message: `Lift couldn't read the app's details at ${clientId}.` };
  } finally {
    clearTimeout(timer);
  }
}

const consent = v.object({
  kind: v.literal('consent'),
  requestId: v.id('oauthRequests'),
  client: v.object({
    name: v.string(),
    verifiedAs: v.union(v.null(), v.string()),
    redirectHost: v.string(),
    loopback: v.boolean(),
    clientUri: v.union(v.null(), v.string()),
    logoUri: v.union(v.null(), v.string()),
  }),
  scopes: v.array(
    v.object({
      module: v.string(),
      area: v.string(),
      read: v.string(),
      write: v.union(v.null(), v.string()),
      scopes: v.array(v.string()),
    }),
  ),
});

const prepared = v.union(
  consent,
  v.object({ kind: v.literal('error'), title: v.string(), message: v.string() }),
  v.object({ kind: v.literal('redirect'), url: v.string() }),
);

const optional = v.optional(v.string());

export const prepare = action({
  args: {
    client_id: optional,
    redirect_uri: optional,
    response_type: optional,
    code_challenge: optional,
    code_challenge_method: optional,
    scope: optional,
    state: optional,
    resource: optional,
  },
  returns: prepared,
  handler: async (ctx, a): Promise<typeof prepared.type> => {
    const clientId = (a.client_id ?? '').trim();
    if (!clientId) return { kind: 'error', title: 'This link is incomplete', message: 'It names no app (client_id).' };

    let client: Pick<Doc<'oauthClients'>, 'name' | 'redirectUris' | 'clientUri' | 'logoUri'> | null =
      await ctx.runQuery(internal.oauth.getClient, { clientId });
    if (isMetadataClientId(clientId)) {
      const problem = metadataClientIdProblem(clientId);
      if (problem) return { kind: 'error', title: "Lift can't verify this app", message: `${problem}.` };
      const stale = !client || Date.now() - ((client as Doc<'oauthClients'>).fetchedAt ?? 0) > METADATA_TTL_MS;
      if (stale) {
        const fetched = await fetchClientMetadata(clientId);
        if (!fetched.ok) return { kind: 'error', title: "Lift can't verify this app", message: fetched.message };
        const { ok: _ok, ...fields } = fetched;
        await ctx.runMutation(internal.oauth.saveMetadataClient, { clientId, ...fields });
        client = fields;
      }
    }
    if (!client) {
      return {
        kind: 'error',
        title: 'Lift doesn’t know this app',
        message: 'Its registration may have expired. Go back to the app and connect Lift again.',
      };
    }

    const redirectUri = a.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined) ?? '';
    if (!redirectUri || !redirectMatches(client.redirectUris, redirectUri)) {
      return {
        kind: 'error',
        title: 'This link doesn’t match the app',
        message: 'The address it would send you back to isn’t one the app registered, so Lift stopped here.',
      };
    }
    const back = (error: string, description: string) => ({
      kind: 'redirect' as const,
      url: clientRedirect(redirectUri, { error, error_description: description, state: a.state }),
    });
    if (a.response_type !== 'code') return back('unsupported_response_type', 'Only response_type=code is supported.');
    if (a.code_challenge_method !== 'S256' || !challengeOk(a.code_challenge ?? '')) {
      return back('invalid_request', 'PKCE is required: send code_challenge with code_challenge_method=S256.');
    }
    const resource = audienceFor(a.resource);
    if (!resource) return back('invalid_target', 'resource must be this server’s MCP endpoint.');
    const scopes = grantable(parseScope(a.scope));

    const requestId = await ctx.runMutation(internal.oauth.insertRequest, {
      clientId,
      redirectUri,
      state: a.state?.slice(0, 1000),
      codeChallenge: a.code_challenge!,
      scopes,
      resource,
    });
    if (!requestId) return back('temporarily_unavailable', 'Too many sign-in attempts. Try again in a minute.');
    const url = new URL(redirectUri);
    return {
      kind: 'consent',
      requestId,
      client: {
        name: client.name,
        verifiedAs: knownApp(redirectUri),
        redirectHost: url.host,
        loopback: isLoopback(url),
        clientUri: client.clientUri ?? null,
        logoUri: client.logoUri ?? null,
      },
      scopes: describeScopes(scopes),
    };
  },
});

export const insertRequest = internalMutation({
  args: {
    clientId: v.string(),
    redirectUri: v.string(),
    state: v.optional(v.string()),
    codeChallenge: v.string(),
    scopes: v.array(v.string()),
    resource: v.string(),
  },
  returns: v.union(v.null(), v.id('oauthRequests')),
  handler: async (ctx, args) => {
    const limited = await limits.limit(ctx, 'oauthAuthorize');
    if (!limited.ok) return null;
    return await ctx.db.insert('oauthRequests', { ...args, createdAt: Date.now() });
  },
});

async function liveRequest(ctx: MutationCtx, requestId: Id<'oauthRequests'>) {
  const request = await ctx.db.get(requestId);
  if (!request || Date.now() - request.createdAt > REQUEST_TTL_MS) {
    fail('This request has expired. Go back to the app and connect Lift again.');
  }
  return request;
}

export const issueCode = internalMutation({
  args: { userId: v.id('users'), requestId: v.id('oauthRequests'), scopes: v.array(v.string()), codeHash: v.string() },
  returns: v.object({ redirectUri: v.string(), state: v.optional(v.string()), clientName: v.string() }),
  handler: async (ctx, { userId, requestId, scopes, codeHash }) => {
    const request = await liveRequest(ctx, requestId);
    const chosen = scopes.filter(isScope).filter((s) => scopeAllows(request.scopes, s));
    if (chosen.length === 0) fail('Choose at least one thing this app may do.');
    const granted = sortScopes([...new Set<Scope>(chosen)]);
    const client = await ctx.db
      .query('oauthClients')
      .withIndex('by_clientId', (q) => q.eq('clientId', request.clientId))
      .unique();
    const clientName = knownApp(request.redirectUri) ?? client?.name ?? 'An app';
    const existing = (
      await ctx.db
        .query('oauthGrants')
        .withIndex('by_userId_and_clientId', (q) => q.eq('userId', userId).eq('clientId', request.clientId))
        .take(20)
    ).find((g) => !g.revokedAt && g.resource === request.resource);
    const grantId = existing
      ? (await ctx.db.patch(existing._id, { scopes: granted, clientName }), existing._id)
      : await ctx.db.insert('oauthGrants', {
          userId,
          clientId: request.clientId,
          clientName,
          scopes: granted,
          resource: request.resource,
        });
    await ctx.db.insert('oauthTokens', {
      tokenHash: codeHash,
      kind: 'code',
      grantId,
      userId,
      clientId: request.clientId,
      scopes: granted,
      resource: request.resource,
      expiresAt: Date.now() + CODE_TTL_MS,
      redirectUri: request.redirectUri,
      codeChallenge: request.codeChallenge,
    });
    await ctx.db.delete(requestId);
    await ctx.db.insert('activity', {
      userId,
      actor: 'user',
      command: 'connect_app',
      summary: `Connected ${clientName} (${granted.join(' ')})`,
      at: Date.now(),
    });
    return { redirectUri: request.redirectUri, state: request.state, clientName };
  },
});

export async function denyRequest(ctx: MutationCtx, requestId: Id<'oauthRequests'>) {
  const request = await liveRequest(ctx, requestId);
  await ctx.db.delete(requestId);
  return clientRedirect(request.redirectUri, {
    error: 'access_denied',
    error_description: 'The person declined.',
    state: request.state,
  });
}

type TokenError = { ok: false; status: number; error: string; description: string };
type TokenOk = { ok: true; scopes: string[] };
const tokenResult = v.union(
  v.object({ ok: v.literal(true), scopes: v.array(v.string()) }),
  v.object({ ok: v.literal(false), status: v.number(), error: v.string(), description: v.string() }),
);

const tokenError = (error: string, description: string, status = 400): TokenError => ({
  ok: false,
  status,
  error,
  description,
});

async function authenticateClient(
  ctx: MutationCtx,
  clientId: string,
  secretHash: string | undefined,
  method: AuthMethod | undefined,
): Promise<TokenError | null> {
  const perClient = await limits.limit(ctx, 'oauthToken', { key: clientId.slice(0, 200) });
  const all = await limits.limit(ctx, 'oauthTokenAll');
  if (!perClient.ok || !all.ok) return tokenError('slow_down', 'Too many requests. Try again in a minute.', 429);
  const client = await ctx.db
    .query('oauthClients')
    .withIndex('by_clientId', (q) => q.eq('clientId', clientId))
    .unique();
  if (!client) return tokenError('invalid_client', 'Unknown client.', 401);
  if (client.authMethod !== 'none') {
    if (!secretHash || secretHash !== client.secretHash)
      return tokenError('invalid_client', 'Wrong client secret.', 401);
  } else if (method && method !== 'none') {
    return tokenError('invalid_client', 'This client registered without a secret.', 401);
  }
  return null;
}

async function issuePair(
  ctx: MutationCtx,
  base: Pick<Doc<'oauthTokens'>, 'grantId' | 'userId' | 'clientId' | 'scopes' | 'resource'>,
  accessHash: string,
  refreshHash: string,
) {
  const now = Date.now();
  const { grantId, userId, clientId, scopes, resource } = base;
  const fields = { grantId, userId, clientId, scopes, resource };
  await ctx.db.insert('oauthTokens', {
    ...fields,
    tokenHash: accessHash,
    kind: 'access',
    expiresAt: now + ACCESS_TTL_MS,
  });
  await ctx.db.insert('oauthTokens', {
    ...fields,
    tokenHash: refreshHash,
    kind: 'refresh',
    expiresAt: now + REFRESH_TTL_MS,
  });
  await ctx.db.patch(grantId, { lastUsedAt: now });
}

async function liveGrant(ctx: MutationCtx, grantId: Id<'oauthGrants'>) {
  const grant = await ctx.db.get(grantId);
  return grant && !grant.revokedAt ? grant : null;
}

const endGrant = async (ctx: MutationCtx, grantId: Id<'oauthGrants'>) => {
  const grant = await ctx.db.get(grantId);
  if (grant && !grant.revokedAt) await ctx.db.patch(grantId, { revokedAt: Date.now() });
};

const credentials = {
  clientId: v.string(),
  clientSecretHash: v.optional(v.string()),
  authMethod: v.optional(authMethod),
  resource: v.optional(v.string()),
  accessHash: v.string(),
  refreshHash: v.string(),
};

export const redeemCode = internalMutation({
  args: { ...credentials, codeHash: v.string(), redirectUri: v.optional(v.string()), challenge: v.string() },
  returns: tokenResult,
  handler: async (ctx, a): Promise<TokenError | TokenOk> => {
    const denied = await authenticateClient(ctx, a.clientId, a.clientSecretHash, a.authMethod);
    if (denied) return denied;
    const code = await ctx.db
      .query('oauthTokens')
      .withIndex('by_tokenHash', (q) => q.eq('tokenHash', a.codeHash))
      .unique();
    const invalid = tokenError('invalid_grant', 'The code is invalid, expired or already used.');
    if (!code || code.kind !== 'code' || code.clientId !== a.clientId) return invalid;
    // Protocol: OAuth 2.1 §4.1.3, a code redeemed twice ends every token it gave.
    if (code.usedAt) {
      await endGrant(ctx, code.grantId);
      return invalid;
    }
    if (code.expiresAt < Date.now()) return invalid;
    if (a.redirectUri !== undefined && a.redirectUri !== code.redirectUri) {
      return tokenError('invalid_grant', 'redirect_uri differs from the authorization request.');
    }
    if (a.challenge !== code.codeChallenge)
      return tokenError('invalid_grant', 'The PKCE code_verifier does not match.');
    if (a.resource !== undefined && audienceFor(a.resource) !== code.resource) {
      return tokenError('invalid_target', 'resource differs from the authorization request.');
    }
    if (!(await liveGrant(ctx, code.grantId))) return invalid;
    await ctx.db.patch(code._id, { usedAt: Date.now() });
    await issuePair(ctx, code, a.accessHash, a.refreshHash);
    return { ok: true, scopes: code.scopes };
  },
});

export const refresh = internalMutation({
  args: { ...credentials, refreshTokenHash: v.string(), scope: v.optional(v.array(v.string())) },
  returns: tokenResult,
  handler: async (ctx, a): Promise<TokenError | TokenOk> => {
    const denied = await authenticateClient(ctx, a.clientId, a.clientSecretHash, a.authMethod);
    if (denied) return denied;
    const old = await ctx.db
      .query('oauthTokens')
      .withIndex('by_tokenHash', (q) => q.eq('tokenHash', a.refreshTokenHash))
      .unique();
    const invalid = tokenError('invalid_grant', 'The refresh token is invalid, expired or revoked.');
    if (!old || old.kind !== 'refresh' || old.clientId !== a.clientId) return invalid;
    if (old.usedAt) {
      if (Date.now() - old.usedAt > REFRESH_REUSE_GRACE_MS) await endGrant(ctx, old.grantId);
      return invalid;
    }
    if (old.expiresAt < Date.now() || !(await liveGrant(ctx, old.grantId))) return invalid;
    if (a.resource !== undefined && audienceFor(a.resource) !== old.resource) {
      return tokenError('invalid_target', 'resource differs from the original grant.');
    }
    let scopes = old.scopes;
    if (a.scope && a.scope.length) {
      const wanted = a.scope.filter(isScope);
      if (wanted.length === 0 || wanted.some((s) => !scopeAllows(old.scopes, s))) {
        return tokenError('invalid_scope', 'A refresh can only keep or narrow the scopes that were granted.');
      }
      scopes = sortScopes([...new Set(wanted)]);
    }
    await ctx.db.patch(old._id, { usedAt: Date.now() });
    await issuePair(ctx, { ...old, scopes }, a.accessHash, a.refreshHash);
    return { ok: true, scopes };
  },
});

export const revoke = internalMutation({
  args: { tokenHash: v.string(), clientId: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { tokenHash, clientId }) => {
    const token = await ctx.db
      .query('oauthTokens')
      .withIndex('by_tokenHash', (q) => q.eq('tokenHash', tokenHash))
      .unique();
    if (!token || (clientId !== undefined && token.clientId !== clientId)) return null;
    if (token.kind === 'access') await ctx.db.patch(token._id, { expiresAt: Math.min(token.expiresAt, Date.now()) });
    else await endGrant(ctx, token.grantId);
    return null;
  },
});

export const resolveAccess = internalQuery({
  args: { tokenHash: v.string(), now: v.number() },
  handler: async (ctx, { tokenHash, now }) => {
    const token = await ctx.db
      .query('oauthTokens')
      .withIndex('by_tokenHash', (q) => q.eq('tokenHash', tokenHash))
      .unique();
    if (!token || token.kind !== 'access' || token.expiresAt <= now) return null;
    const grant = await ctx.db.get(token.grantId);
    if (!grant || grant.revokedAt) return null;
    return {
      tokenId: token._id,
      grantId: grant._id,
      userId: token.userId,
      name: grant.clientName,
      scopes: token.scopes,
      resource: token.resource,
      lastUsedAt: grant.lastUsedAt ?? 0,
    };
  },
});

export const touchGrant = internalMutation({
  args: { grantId: v.id('oauthGrants') },
  returns: v.null(),
  handler: async (ctx, { grantId }) => {
    await ctx.db.patch(grantId, { lastUsedAt: Date.now() });
    return null;
  },
});

export const cleanup = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const expired = await ctx.db
      .query('oauthTokens')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', now - 24 * 60 * MINUTE))
      .take(500);
    for (const t of expired) await ctx.db.delete(t._id);
    const requests = await ctx.db
      .query('oauthRequests')
      .withIndex('by_creation_time', (q) => q.lt('_creationTime', now - REQUEST_TTL_MS))
      .take(500);
    for (const r of requests) await ctx.db.delete(r._id);
    if (expired.length === 500 || requests.length === 500) await ctx.scheduler.runAfter(0, internal.oauth.cleanup, {});
    return null;
  },
});
