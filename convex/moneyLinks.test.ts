/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, expect, test, vi } from 'vitest';
import rateLimiter from '@convex-dev/rate-limiter/test';
import schema from './schema';
import { api, internal } from './_generated/api';
import { s256 } from './lib/oauth';
import type { Provider } from './money/linkAuth';

const modules = import.meta.glob('./**/*.ts');
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
async function setup(provider: Provider = 'fold') {
  vi.useFakeTimers();
  vi.stubEnv('LIFT_VAULT_KEY', btoa('z'.repeat(32)));
  vi.stubEnv('CONVEX_SITE_URL', 'https://example.convex.site');
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  const [a, b] = await t.run(async (ctx) =>
    Promise.all(['alice', 'bob'].map((name) => ctx.db.insert('users', { name }))),
  );
  const owner = t.withIdentity({ subject: a + '|a' });
  const other = t.withIdentity({ subject: b + '|b' });
  let audience = '';
  let verifier = '';
  let auth = '';
  const requests: string[] = [];
  vi.stubGlobal('fetch', async (url: string, opts: RequestInit) => {
    requests.push(url);
    if (url.endsWith('/register')) return Response.json({ client_id: 'lift', client_secret: 'secret' });
    if (url.endsWith('/token')) {
      audience = new URLSearchParams(String(opts.body)).get('resource') ?? '';
      verifier = new URLSearchParams(String(opts.body)).get('code_verifier') ?? '';
      auth = new Headers(opts.headers).get('authorization') ?? '';
      return Response.json({ access_token: 'provider-session', expires_in: 60 });
    }
    const { id, method } = JSON.parse(String(opts.body));
    if (method === 'notifications/initialized') return new Response(null, { status: 202 });
    const result =
      method === 'initialize'
        ? { protocolVersion: '2025-06-18', capabilities: { tools: {} } }
        : method === 'tools/list'
          ? { tools: [{ name: 'get_total_balance', inputSchema: { type: 'object' } }] }
          : { structuredContent: { total_balance: 321 } };
    return Response.json({ jsonrpc: '2.0', id, result });
  });
  const begin = async () => {
    const url = new URL((await owner.action(api.moneyLinks.connect, { provider })).url);
    const state = url.searchParams.get('state');
    return { url, cb: `/money/connect/${provider}?state=${state}&code=sent-once` };
  };
  const raw = () => t.run((ctx) => ctx.db.query('moneyLinks').first());
  return {
    t,
    owner,
    other,
    begin,
    raw,
    requests,
    audience: () => audience,
    verifier: () => verifier,
    auth: () => auth,
  };
}
test.each(['fold', 'groww', 'kite'] as const)(
  '%s uses a one-time provider-bound PKCE session and hides credentials',
  async (provider) => {
    const { t, owner, other, begin, raw, requests, audience, verifier, auth } = await setup(provider);
    const { url, cb } = await begin();
    expect(url.searchParams.get('redirect_uri')).toBe('https://example.convex.site/money/connect/' + provider);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.has('client_secret')).toBe(false);
    expect((await raw())?.pending).toMatch(/^enc1:/);
    expect((await t.fetch(cb.replace('/' + provider + '?', provider === 'fold' ? '/kite?' : '/fold?'))).status).toBe(
      400,
    );
    const response = await t.fetch(cb);
    expect(response.status).toBe(200);
    const resource = {
      fold: 'https://mcp.fold.money',
      groww: 'https://mcp.groww.in/',
      kite: 'https://mcp.kite.trade/mcp',
    }[provider];
    expect(url.searchParams.get('resource')).toBe(resource);
    expect(audience()).toBe(resource);
    const code = (await response.text()).match(/\d{8}/)?.[0] ?? '';
    expect(code).toHaveLength(8);
    expect((await other.mutation(api.moneyLinks.confirm, { provider, code })).ok).toBe(false);
    expect((await owner.query(api.moneyLinks.status, {}))[0]).toMatchObject({ connected: false, confirming: true });
    expect((await owner.action(api.moneyLinks.snapshot, { provider })).rows).toEqual([]);
    expect((await owner.mutation(api.moneyLinks.confirm, { provider, code })).ok).toBe(true);
    expect((await owner.mutation(api.moneyLinks.confirm, { provider, code })).ok).toBe(false);
    expect(await s256(verifier())).toBe(url.searchParams.get('code_challenge'));
    expect(auth()).toBe(provider === 'groww' ? 'Basic ' + btoa('lift:secret') : '');
    expect((await t.fetch(cb)).status).toBe(400);
    expect(requests).toHaveLength(2);
    const stored = await raw();
    expect(stored?.accessToken).toMatch(/^enc1:/);
    expect(stored?.pending).toBeUndefined();
    expect(JSON.stringify(stored)).not.toContain('provider-session');
    expect(await owner.query(api.moneyLinks.status, {})).toEqual([
      { provider, connected: true, pending: false, confirming: false, expired: false },
    ]);
    expect(await other.query(api.moneyLinks.status, {})).toEqual([]);
    await other.mutation(api.moneyLinks.disconnect, { provider });
    expect((await other.action(api.moneyLinks.snapshot, { provider })).rows).toEqual([]);
    expect(requests).toHaveLength(2);
    if (provider === 'fold')
      expect((await owner.action(api.moneyLinks.snapshot, { provider })).rows).toEqual([
        { label: 'Total balance', value: '₹321' },
      ]);
    await owner.mutation(api.moneyLinks.disconnect, { provider });
    expect(await raw()).toBeNull();
    expect((await owner.action(api.moneyLinks.snapshot, { provider })).rows).toEqual([]);
  },
);
test('a cancelled, rejected or superseded browser cannot restore access', async () => {
  const { t, owner, begin, raw, requests } = await setup();
  const first = await begin();
  const second = await begin();
  expect((await t.fetch(first.cb)).status).toBe(400);
  expect((await t.fetch(second.cb + '&error=access_denied')).status).toBe(400);
  expect(await raw()).toBeNull();
  const third = await begin();
  await owner.mutation(api.moneyLinks.disconnect, { provider: 'fold' });
  expect((await t.fetch(third.cb)).status).toBe(400);
  expect(requests.every((x) => x.endsWith('register'))).toBe(true);
});
test('expiry removes credentials, including on a delayed cleanup job', async () => {
  const { t, owner, begin, raw } = await setup();
  const { cb } = await begin();
  const code = (await (await t.fetch(cb)).text()).match(/\d{8}/)?.[0] ?? '';
  await owner.mutation(api.moneyLinks.confirm, { provider: 'fold', code });
  const session = await raw();
  if (!session) throw new Error('Missing session');
  await t.mutation(internal.moneyLinks.expire, { id: session._id });
  expect(await raw()).not.toBeNull();
  vi.setSystemTime(session.expiresAt + 1);
  expect((await owner.action(api.moneyLinks.snapshot, { provider: 'fold' })).error).toMatch(/ended/);
  expect((await raw())?.accessToken).toBeUndefined();
  expect((await owner.query(api.moneyLinks.status, {}))[0]).toMatchObject({
    connected: false,
    pending: false,
    expired: true,
  });
  await begin();
  expect((await raw())?.expired).toBeUndefined();
});

test('an approval on another device is unusable without proof, even after repeated guesses', async () => {
  const { t, owner, begin, raw } = await setup();
  const { cb } = await begin();
  const code = (await (await t.fetch(cb)).text()).match(/\d{8}/)?.[0] ?? '';
  const guess = code === '00000000' ? '11111111' : '00000000';
  for (let i = 0; i < 5; i++)
    expect((await owner.mutation(api.moneyLinks.confirm, { provider: 'fold', code: guess })).ok).toBe(false);
  expect(await raw()).toBeNull();
  expect((await owner.mutation(api.moneyLinks.confirm, { provider: 'fold', code })).ok).toBe(false);
});
