/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api } from './_generated/api';
import { sha256Hex } from './lib/crypto';
import { s256 } from './lib/oauth';
import { DEFAULT_SCOPES, grantable } from './lib/scopes';
import { TOOLS } from './tools/registry';
import { DIRECTORY_TOOLS } from './tools/annotations';

const modules = import.meta.glob('./**/*.ts');
const SITE = 'https://lift.test';
const RESOURCE = `${SITE}/mcp`;
const PAT = 'lift_personal-access-token-for-tests';
const CHATGPT = 'https://chatgpt.com/oauth/client.json';
const CHATGPT_REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';

beforeEach(() => vi.stubEnv('SITE_URL', SITE));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

type Json = Record<string, unknown>;

async function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { name: 'Ankit', email: 'ankit@example.com' });
    await ctx.db.insert('profiles', { userId: id, unit: 'kg', weekStartsOn: 1, defaultRestSec: 120, onboardedAt: 1 });
    await ctx.db.insert('apiTokens', {
      userId: id,
      name: 'Claude Code',
      tokenHash: await sha256Hex(PAT),
      prefix: PAT.slice(0, 10),
      scopes: ['all'],
    });
    return id;
  });
  const user = t.withIdentity({ subject: `${userId}|session` });

  const form = (path: string, params: Record<string, string>, headers: Record<string, string> = {}) =>
    t.fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams(params).toString(),
    });

  const register = async (meta: Json) => {
    const res = await t.fetch('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(meta),
    });
    return { status: res.status, body: (await res.json()) as Json };
  };

  const authorize = (clientId: string, redirectUri: string, challenge: string, extra: Record<string, string> = {}) =>
    t.action(api.oauth.prepare, {
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'st4te',
      resource: RESOURCE,
      ...extra,
    });

  const codeFor = async (clientId: string, redirectUri: string, extra: Record<string, string> = {}) => {
    const verifier = 'v'.repeat(20) + crypto.randomUUID().replace(/-/g, '');
    const prepared = await authorize(clientId, redirectUri, await s256(verifier), extra);
    if (prepared.kind !== 'consent') throw new Error(JSON.stringify(prepared));
    const scopes = prepared.scopes.flatMap((s) => s.scopes);
    const { redirectUrl } = await user.action(api.connections.approve, { requestId: prepared.requestId, scopes });
    const back = new URL(redirectUrl);
    return { verifier, code: back.searchParams.get('code')!, back, prepared };
  };

  const exchange = async (params: Record<string, string>, headers: Record<string, string> = {}) => {
    const res = await form('/oauth/token', params, headers);
    return { status: res.status, body: (await res.json()) as Json, headers: res.headers };
  };

  const connect = async (extra: Record<string, string> = {}) => {
    const reg = await register({
      client_name: 'MCP Inspector',
      redirect_uris: ['http://localhost:6274/oauth/callback'],
      token_endpoint_auth_method: 'none',
    });
    const clientId = reg.body.client_id as string;
    const { code, verifier } = await codeFor(clientId, 'http://localhost:6274/oauth/callback', extra);
    const tokens = await exchange({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: clientId,
      redirect_uri: 'http://localhost:6274/oauth/callback',
      resource: RESOURCE,
    });
    expect(tokens.status).toBe(200);
    return {
      clientId,
      access: tokens.body.access_token as string,
      refresh: tokens.body.refresh_token as string,
      tokens,
    };
  };

  const rpc = async (token: string | null, method: string, params?: Json) => {
    const res = await t.fetch('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }),
    });
    return { status: res.status, auth: res.headers.get('WWW-Authenticate'), body: (await res.json()) as Json };
  };
  const tools = async (token: string) =>
    ((await rpc(token, 'tools/list')).body.result as Json).tools as {
      name: string;
      title: string;
      annotations: Json;
    }[];

  return { t, userId, user, form, register, authorize, codeFor, exchange, connect, rpc, tools };
}

describe('discovery', () => {
  test('protected resource metadata names the MCP server and its authorization server, at both well-known paths', async () => {
    const { t } = await setup();
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const res = await t.fetch(path);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        resource: RESOURCE,
        authorization_servers: [SITE],
        scopes_supported: DEFAULT_SCOPES,
        bearer_methods_supported: ['header'],
      });
    }
  });

  test('authorization server metadata: S256 only, CIMD, DCR, RFC 9207 iss, public clients', async () => {
    const { t } = await setup();
    const meta = (await (await t.fetch('/.well-known/oauth-authorization-server')).json()) as Json;
    expect(meta).toMatchObject({
      issuer: SITE,
      authorization_endpoint: `${SITE}/oauth/authorize`,
      token_endpoint: `${SITE}/oauth/token`,
      registration_endpoint: `${SITE}/oauth/register`,
      revocation_endpoint: `${SITE}/oauth/revoke`,
      code_challenge_methods_supported: ['S256'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      grant_types_supported: ['authorization_code', 'refresh_token'],
    });
    expect(meta.token_endpoint_auth_methods_supported).toContain('none');
  });

  test('/mcp without a token answers 401 with where to authorize and what to ask for', async () => {
    const { rpc } = await setup();
    const res = await rpc(null, 'tools/list');
    expect(res.status).toBe(401);
    expect(res.auth).toContain(`resource_metadata="${SITE}/.well-known/oauth-protected-resource/mcp"`);
    expect(res.auth).toContain(`scope="${DEFAULT_SCOPES.join(' ')}"`);
    expect(res.auth).not.toContain('error=');
  });

  test('a token Lift never issued is invalid_token', async () => {
    const { rpc } = await setup();
    for (const token of ['lift_at_made-up', 'lift_nope', 'ghp_github-token']) {
      const res = await rpc(token, 'tools/list');
      expect(res.status).toBe(401);
      expect(res.auth).toContain('error="invalid_token"');
    }
  });
});

describe('dynamic client registration', () => {
  test('registers a public client; a confidential one gets a secret it must use', async () => {
    const { register, exchange, codeFor } = await setup();
    const pub = await register({
      client_name: 'Claude',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      token_endpoint_auth_method: 'none',
    });
    expect(pub.status).toBe(201);
    expect(pub.body).toMatchObject({ client_name: 'Claude', token_endpoint_auth_method: 'none' });
    expect(pub.body.client_secret).toBeUndefined();

    const conf = await register({ client_name: 'Server app', redirect_uris: ['https://app.example.com/cb'] });
    expect(conf.body.token_endpoint_auth_method).toBe('client_secret_basic');
    expect(conf.body.client_secret).toMatch(/^lcs_/);
    const clientId = conf.body.client_id as string;
    const { code, verifier } = await codeFor(clientId, 'https://app.example.com/cb');
    const params = {
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: 'https://app.example.com/cb',
    };
    expect((await exchange({ ...params, client_id: clientId })).body.error).toBe('invalid_client');
    const basic = `Basic ${btoa(`${clientId}:${conf.body.client_secret as string}`)}`;
    expect((await exchange(params, { Authorization: basic })).status).toBe(200);
  });

  test('refuses redirect URIs that are not https or loopback, and unsupported grants', async () => {
    const { register } = await setup();
    expect((await register({ redirect_uris: ['http://evil.example.com/cb'] })).body.error).toBe('invalid_redirect_uri');
    expect((await register({ redirect_uris: ['javascript:alert(1)'] })).body.error).toBe('invalid_redirect_uri');
    expect((await register({ redirect_uris: [] })).body.error).toBe('invalid_redirect_uri');
    expect(
      (await register({ redirect_uris: ['https://a.example/cb'], grant_types: ['client_credentials'] })).body.error,
    ).toBe('invalid_client_metadata');
  });
});

describe('authorization code + PKCE', () => {
  test('a Client ID Metadata Document client (ChatGPT): verified on consent, iss on the redirect, tokens work', async () => {
    const { codeFor, exchange, tools, rpc, t, userId } = await setup();
    const fetcher = vi.fn(async (url: string) => {
      expect(url).toBe(CHATGPT);
      return new Response(
        JSON.stringify({ client_id: CHATGPT, client_name: 'ChatGPT', redirect_uris: [CHATGPT_REDIRECT] }),
      );
    });
    vi.stubGlobal('fetch', fetcher);
    const { code, verifier, back, prepared } = await codeFor(CHATGPT, CHATGPT_REDIRECT);
    expect(prepared.kind === 'consent' && prepared.client).toMatchObject({
      name: 'ChatGPT',
      verifiedAs: 'ChatGPT',
      redirectHost: 'chatgpt.com',
      loopback: false,
    });
    expect(back.origin + back.pathname).toBe(CHATGPT_REDIRECT);
    expect(back.searchParams.get('state')).toBe('st4te');
    expect(back.searchParams.get('iss')).toBe(SITE);

    const res = await exchange({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: CHATGPT,
      redirect_uri: CHATGPT_REDIRECT,
      resource: RESOURCE,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.body).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: DEFAULT_SCOPES.join(' ') });
    expect(res.body.access_token).toMatch(/^lift_at_/);
    expect(res.body.refresh_token).toMatch(/^lift_rt_/);

    const listed = await tools(res.body.access_token as string);
    expect(listed.length).toBeGreaterThanOrEqual(25);
    expect(listed.length).toBeLessThanOrEqual(35);
    expect(listed.every((x) => DIRECTORY_TOOLS.has(x.name) && x.title && x.title !== x.name)).toBe(true);
    expect(listed.map((x) => x.name)).not.toContain('revoke_api_token');
    expect(listed.find((x) => x.name === 'get_week')!.annotations).toMatchObject({
      readOnlyHint: true,
      openWorldHint: false,
    });
    expect(listed.find((x) => x.name === 'log_workout')!.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
    expect(listed.find((x) => x.name === 'finish_workout')!.annotations.destructiveHint).toBe(true);

    const call = await rpc(res.body.access_token as string, 'tools/call', {
      name: 'log_body_metric',
      arguments: { kind: 'weight', value: 81.5 },
    });
    expect((call.body.result as Json).isError).toBe(false);
    const activity = await t.run((ctx) => ctx.db.query('activity').collect());
    expect(activity.find((a) => a.command === 'log_body_metric')).toMatchObject({
      userId,
      actor: 'agent',
      actorName: 'ChatGPT',
    });
    const stored = JSON.stringify(await t.run((ctx) => ctx.db.query('oauthTokens').collect()));
    expect(stored).not.toContain(res.body.access_token as string);
    expect(stored).not.toContain(code);
  });

  test("a client's metadata document must name itself", async () => {
    const { authorize } = await setup();
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(JSON.stringify({ client_id: 'https://evil.example/c.json', redirect_uris: [CHATGPT_REDIRECT] })),
    );
    expect(await authorize(CHATGPT, CHATGPT_REDIRECT, 'x'.repeat(43))).toMatchObject({ kind: 'error' });
    expect(await authorize('https://127.0.0.1/client.json', CHATGPT_REDIRECT, 'x'.repeat(43))).toMatchObject({
      kind: 'error',
    });
  });

  test('a redirect URI the client never registered is stopped on Lift’s page, never redirected', async () => {
    const { register, authorize } = await setup();
    const reg = await register({
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      token_endpoint_auth_method: 'none',
    });
    const res = await authorize(reg.body.client_id as string, 'https://evil.example/steal', 'x'.repeat(43));
    expect(res.kind).toBe('error');
    expect(await authorize('lc_unknown', 'https://claude.ai/api/mcp/auth_callback', 'x'.repeat(43))).toMatchObject({
      kind: 'error',
    });
  });

  test('a loopback redirect matches on any port (Claude Code, Inspector)', async () => {
    const { register, authorize } = await setup();
    const reg = await register({ redirect_uris: ['http://localhost/callback'], token_endpoint_auth_method: 'none' });
    expect(
      (await authorize(reg.body.client_id as string, 'http://localhost:53127/callback', 'x'.repeat(43))).kind,
    ).toBe('consent');
    expect((await authorize(reg.body.client_id as string, 'http://localhost:53127/other', 'x'.repeat(43))).kind).toBe(
      'error',
    );
  });

  test('without PKCE S256, or for another resource, the client gets an OAuth error back', async () => {
    const { register, authorize } = await setup();
    const reg = await register({
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      token_endpoint_auth_method: 'none',
    });
    const id = reg.body.client_id as string;
    const cb = 'https://claude.ai/api/mcp/auth_callback';
    const errorOf = (r: Awaited<ReturnType<typeof authorize>>) =>
      r.kind === 'redirect' ? Object.fromEntries(new URL(r.url).searchParams) : r;
    expect(errorOf(await authorize(id, cb, ''))).toMatchObject({ error: 'invalid_request', state: 'st4te', iss: SITE });
    expect(errorOf(await authorize(id, cb, 'x'.repeat(43), { code_challenge_method: 'plain' }))).toMatchObject({
      error: 'invalid_request',
    });
    expect(errorOf(await authorize(id, cb, 'x'.repeat(43), { response_type: 'token' }))).toMatchObject({
      error: 'unsupported_response_type',
    });
    expect(errorOf(await authorize(id, cb, 'x'.repeat(43), { resource: 'https://other.example/mcp' }))).toMatchObject({
      error: 'invalid_target',
    });
  });

  test('the token endpoint refuses a wrong verifier, a reused code, JSON bodies and a foreign resource', async () => {
    const { register, codeFor, exchange, form, rpc } = await setup();
    const reg = await register({
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      token_endpoint_auth_method: 'none',
    });
    const clientId = reg.body.client_id as string;
    const cb = 'https://claude.ai/api/mcp/auth_callback';

    const first = await codeFor(clientId, cb);
    const base = { grant_type: 'authorization_code', code: first.code, client_id: clientId, redirect_uri: cb };
    expect((await exchange({ ...base, code_verifier: 'w'.repeat(43) })).body.error).toBe('invalid_grant');
    expect((await exchange({ ...base, code_verifier: '' })).body.error).toBe('invalid_grant');
    expect(
      (await exchange({ ...base, code_verifier: first.verifier, resource: 'https://evil.example/mcp' })).body.error,
    ).toBe('invalid_target');
    expect(
      (await exchange({ ...base, code_verifier: first.verifier, redirect_uri: 'https://claude.ai/other' })).body.error,
    ).toBe('invalid_grant');
    const ok = await exchange({ ...base, code_verifier: first.verifier });
    expect(ok.status).toBe(200);
    expect((await exchange({ ...base, code_verifier: first.verifier })).body.error).toBe('invalid_grant');
    expect((await rpc(ok.body.access_token as string, 'tools/list')).status).toBe(401);

    const json = await form('/oauth/token', {}, { 'Content-Type': 'application/json' });
    expect(json.status).toBe(415);
    expect((await exchange({ grant_type: 'password', client_id: clientId })).body.error).toBe('unsupported_grant_type');
  });
});

describe('tokens: audience, expiry, refresh, revocation', () => {
  test('a token issued for another resource is refused at /mcp', async () => {
    const { connect, rpc, t } = await setup();
    const { access } = await connect();
    await t.run(async (ctx) => {
      const row = (await ctx.db.query('oauthTokens').collect()).find((r) => r.kind === 'access')!;
      await ctx.db.patch(row._id, { resource: 'https://other.example/mcp' });
    });
    const res = await rpc(access, 'tools/list');
    expect(res.status).toBe(401);
    expect(res.auth).toContain('error="invalid_token"');
  });

  test('an access token lasts an hour', async () => {
    const { connect, rpc } = await setup();
    const { access } = await connect();
    expect((await rpc(access, 'tools/list')).status).toBe(200);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 61 * 60_000);
    expect((await rpc(access, 'tools/list')).status).toBe(401);
  });

  test('refresh rotates; a quick retry of the old token is refused, a late replay ends the grant', async () => {
    const { connect, exchange, rpc, t } = await setup();
    const { clientId, refresh } = await connect();
    const next = await exchange({
      grant_type: 'refresh_token',
      refresh_token: refresh,
      client_id: clientId,
      resource: RESOURCE,
    });
    expect(next.status).toBe(200);
    expect(next.body.refresh_token).not.toBe(refresh);
    expect(
      (await exchange({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId })).body.error,
    ).toBe('invalid_grant');
    expect((await rpc(next.body.access_token as string, 'tools/list')).status).toBe(200);

    const narrow = await exchange({
      grant_type: 'refresh_token',
      refresh_token: next.body.refresh_token as string,
      client_id: clientId,
      scope: 'training:read',
    });
    expect(narrow.body.scope).toBe('training:read');
    expect(
      (
        await exchange({
          grant_type: 'refresh_token',
          refresh_token: narrow.body.refresh_token as string,
          client_id: clientId,
          scope: 'screen:write',
        })
      ).body.error,
    ).toBe('invalid_scope');

    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('oauthTokens').collect())
        if (row.usedAt) await ctx.db.patch(row._id, { usedAt: row.usedAt - 10 * 60_000 });
    });
    expect(
      (await exchange({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId })).body.error,
    ).toBe('invalid_grant');
    expect((await rpc(narrow.body.access_token as string, 'tools/list')).status).toBe(401);
  });

  test('revocation: an access token alone, or a refresh token and its whole grant', async () => {
    const { connect, form, rpc, exchange } = await setup();
    const a = await connect();
    expect((await form('/oauth/revoke', { token: a.access, client_id: a.clientId })).status).toBe(200);
    expect((await rpc(a.access, 'tools/list')).status).toBe(401);
    const again = await exchange({ grant_type: 'refresh_token', refresh_token: a.refresh, client_id: a.clientId });
    expect(again.status).toBe(200);
    expect((await form('/oauth/revoke', { token: a.refresh, client_id: a.clientId })).status).toBe(200);
    expect((await rpc(again.body.access_token as string, 'tools/list')).status).toBe(401);
    expect((await form('/oauth/revoke', { token: 'nothing' })).status).toBe(200);
  });

  test('disconnecting in Settings ends the app at once, and only the owner can', async () => {
    const { connect, rpc, user, t } = await setup();
    const { access } = await connect();
    const apps = await user.query(api.connections.list, {});
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({ name: 'MCP Inspector', scopes: DEFAULT_SCOPES });
    expect(apps[0].access.map((a) => a.area)).toEqual(['Training', 'Day planner', 'Health', 'Profile']);
    const stranger = await t.run((ctx) => ctx.db.insert('users', {}));
    await expect(
      t.withIdentity({ subject: `${stranger}|s` }).mutation(api.connections.disconnect, { grantId: apps[0]._id }),
    ).rejects.toThrow();
    await user.mutation(api.connections.disconnect, { grantId: apps[0]._id });
    expect((await rpc(access, 'tools/list')).status).toBe(401);
    expect(await user.query(api.connections.list, {})).toEqual([]);
  });
});

describe('scopes', () => {
  test('a read-only grant sees only reads; calling a write asks for more (403 insufficient_scope)', async () => {
    const { register, authorize, user, exchange, rpc, tools } = await setup();
    const reg = await register({
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      token_endpoint_auth_method: 'none',
    });
    const clientId = reg.body.client_id as string;
    const verifier = 'r'.repeat(50);
    const prepared = await authorize(clientId, 'https://claude.ai/api/mcp/auth_callback', await s256(verifier));
    if (prepared.kind !== 'consent') throw new Error('no consent');
    const { redirectUrl } = await user.action(api.connections.approve, {
      requestId: prepared.requestId,
      scopes: ['training:read', 'plan:read'],
    });
    const code = new URL(redirectUrl).searchParams.get('code')!;
    const res = await exchange({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: clientId,
    });
    expect(res.body.scope).toBe('training:read plan:read');
    const token = res.body.access_token as string;
    const listed = await tools(token);
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.every((x) => x.annotations.readOnlyHint === true)).toBe(true);
    expect(listed.map((x) => x.name)).not.toContain('get_whoop');

    const denied = await rpc(token, 'tools/call', { name: 'log_workout', arguments: {} });
    expect(denied.status).toBe(403);
    expect(denied.auth).toContain('error="insufficient_scope"');
    expect(denied.auth).toContain('training:write');
    const hidden = await rpc(token, 'tools/call', { name: 'revoke_api_token', arguments: { tokenId: 'x' } });
    expect((hidden.body.error as Json).message).toBe('Unknown tool: revoke_api_token');
  });

  test('consent can only narrow what was asked; sensitive modules are never writable through OAuth', async () => {
    expect(grantable(['money:write', 'money:read', 'inbox:write', 'training:read'])).toEqual([
      'training:read',
      'money:read',
    ]);
    expect(grantable(['offline_access', 'openid'])).toEqual(DEFAULT_SCOPES);
    const { authorize, register, user } = await setup();
    const reg = await register({
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      token_endpoint_auth_method: 'none',
    });
    const prepared = await authorize(
      reg.body.client_id as string,
      'https://claude.ai/api/mcp/auth_callback',
      'x'.repeat(43),
      { scope: 'training:read' },
    );
    if (prepared.kind !== 'consent') throw new Error('no consent');
    await expect(
      user.action(api.connections.approve, { requestId: prepared.requestId, scopes: ['training:write'] }),
    ).rejects.toThrow('Choose at least one thing');
  });

  test('declining sends access_denied back with state and iss', async () => {
    const { register, authorize, user } = await setup();
    const reg = await register({
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      token_endpoint_auth_method: 'none',
    });
    const prepared = await authorize(
      reg.body.client_id as string,
      'https://claude.ai/api/mcp/auth_callback',
      'x'.repeat(43),
    );
    if (prepared.kind !== 'consent') throw new Error('no consent');
    const { redirectUrl } = await user.mutation(api.connections.deny, { requestId: prepared.requestId });
    expect(Object.fromEntries(new URL(redirectUrl).searchParams)).toEqual({
      error: 'access_denied',
      error_description: 'The person declined.',
      state: 'st4te',
      iss: SITE,
    });
    await expect(user.mutation(api.connections.deny, { requestId: prepared.requestId })).rejects.toThrow('expired');
  });
});

describe('personal access tokens keep working unchanged', () => {
  test('a token from Settings sees every tool and runs them, with no OAuth involved', async () => {
    const { rpc, tools } = await setup();
    const listed = await tools(PAT);
    expect(listed.map((x) => x.name).sort()).toEqual(TOOLS.map((x) => x.name).sort());
    expect(listed.map((x) => x.name)).toContain('revoke_api_token');
    const init = await rpc(PAT, 'initialize', { protocolVersion: '2025-06-18' });
    expect((init.body.result as Json).protocolVersion).toBe('2025-06-18');
    const profile = await rpc(PAT, 'tools/call', { name: 'get_profile', arguments: {} });
    expect((profile.body.result as Json).isError).toBe(false);
  });

  test("a token's scopes (when it has them) limit it the same way", async () => {
    const { rpc, t, userId } = await setup();
    const scoped = 'lift_scoped-token-for-tests';
    await t.run(async (ctx) =>
      ctx.db.insert('apiTokens', {
        userId,
        name: 'Reader',
        tokenHash: await sha256Hex(scoped),
        prefix: 'lift_scope',
        scopes: ['training:*'],
      }),
    );
    const list = (await rpc(scoped, 'tools/list')).body.result as { tools: { name: string }[] };
    expect(list.tools.map((x) => x.name)).toContain('log_workout');
    expect(list.tools.map((x) => x.name)).not.toContain('get_day_plan');
    const refused = await rpc(scoped, 'tools/call', { name: 'add_block', arguments: {} });
    expect(refused.status).toBe(200);
    expect(refused.body.result).toMatchObject({ isError: true });
    expect(JSON.stringify(refused.body.result)).toContain('plan:write');
  });
});
