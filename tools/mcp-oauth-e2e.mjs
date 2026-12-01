// End-to-end check of Lift's MCP OAuth against a running deployment, the way ChatGPT, Claude and MCP
// Inspector connect: the official MCP SDK client discovers the server from its 401, registers itself,
// sends a headless browser (signed in as a test person) through the real consent screen with PKCE,
// then calls tools, refreshes, and revokes. Screenshots of the consent screen go to .verify/.
//
//   npm i --no-save @modelcontextprotocol/sdk
//   E2E_PASSWORD=… node tools/mcp-oauth-e2e.mjs http://localhost:3393 [--email review@lift.ankithans.com]
//
// The base URL is the web app (it serves /mcp, /oauth/* and /.well-known/*). Never point it at
// production without Ankit's go-ahead: it signs in and writes one body-weight entry.
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';

const base = (process.argv[2] ?? '').replace(/\/+$/, '');
const emailAt = process.argv.indexOf('--email');
const email = emailAt > 0 ? process.argv[emailAt + 1] : 'review@lift.ankithans.com';
const password = process.env.E2E_PASSWORD ?? '';
if (!base || !password) {
  console.error('usage: E2E_PASSWORD=… node tools/mcp-oauth-e2e.mjs <web base URL> [--email …]');
  process.exit(1);
}
const steps = [];
const ok = (name, detail = '') => {
  steps.push(name);
  console.log(`ok ${steps.length} - ${name}${detail ? `: ${detail}` : ''}`);
};
const must = (cond, what) => {
  if (!cond) throw new Error(`failed: ${what}`);
};
mkdirSync('.verify', { recursive: true });

const unauth = await fetch(`${base}/mcp`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: '{}',
});
const challenge = unauth.headers.get('www-authenticate') ?? '';
must(unauth.status === 401 && challenge.includes('resource_metadata='), '401 with resource_metadata');
ok('unauthenticated /mcp answers 401 with a resource_metadata challenge');

const callback = await new Promise((resolve) => {
  let deliver;
  const code = new Promise((r) => (deliver = r));
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    res.end('You can close this window.');
    deliver(Object.fromEntries(url.searchParams));
  }).listen(0, '127.0.0.1', () => resolve({ port: server.address().port, code, server }));
});
const redirectUrl = `http://127.0.0.1:${callback.port}/callback`;

const browser = await chromium.launch();
const shots = {};
let page;
for (const scheme of ['dark', 'light']) {
  const context = await browser.newContext({
    colorScheme: scheme,
    viewport: { width: 430, height: 932 },
    deviceScaleFactor: 2,
  });
  shots[scheme] = await context.newPage();
}
page = shots.dark;
await page.goto(`${base}/signin`);
await page.getByRole('button', { name: 'Continue with email' }).click();
await page.getByPlaceholder('Email').fill(email);
await page.getByPlaceholder('Password').fill(password);
await page.locator('form button[type="submit"]').click();
await page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 30000 });
const session = await page.context().storageState();
await shots.light.context().addCookies(session.cookies);
await shots.light.goto(base);
await shots.light.evaluate(
  (origins) => {
    for (const o of origins) for (const { name, value } of o.localStorage) localStorage.setItem(name, value);
  },
  session.origins.filter((o) => o.origin === base),
);
ok('signed in to the web app', email);

const store = {};
const provider = {
  get redirectUrl() {
    return redirectUrl;
  },
  get clientMetadata() {
    return {
      client_name: 'Lift e2e (MCP SDK)',
      redirect_uris: [redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  },
  state: () => 'e2e-state',
  clientInformation: () => store.client,
  saveClientInformation: (c) => (store.client = c),
  tokens: () => store.tokens,
  saveTokens: (t) => (store.tokens = t),
  saveCodeVerifier: (v) => (store.verifier = v),
  codeVerifier: () => store.verifier,
  redirectToAuthorization: async (url) => {
    store.authorizeUrl = url.toString();
    must(url.searchParams.get('code_challenge_method') === 'S256', 'S256 challenge');
    must(url.searchParams.get('resource') === `${base}/mcp`, 'resource parameter');
    for (const scheme of ['light', 'dark']) {
      const p = shots[scheme];
      await p.goto(store.authorizeUrl);
      await p.getByRole('button', { name: 'Allow' }).waitFor({ timeout: 30000 });
      await p.screenshot({ path: `.verify/oauth-consent-${scheme}.png`, fullPage: true });
    }
  },
};

const transport = () => new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { authProvider: provider });
let client = new Client({ name: 'lift-e2e', version: '1.0.0' });
const first = transport();
try {
  await client.connect(first);
  throw new Error('connected without signing in');
} catch (e) {
  must(e instanceof UnauthorizedError, `UnauthorizedError, got ${e}`);
}
must(store.client?.client_id, 'dynamic client registration');
ok('discovered the server, registered (DCR) and opened the consent screen', store.client.client_id);

ok('consent screen rendered (light and dark)', '.verify/oauth-consent-{light,dark}.png');

await page.getByRole('switch').first().click();
await page.getByRole('switch').first().click();
await page.getByRole('button', { name: 'Allow' }).click();
const answer = await callback.code;
must(answer.state === 'e2e-state', 'state returned');
must(answer.iss === base, `iss returned (${answer.iss})`);
must(answer.code, 'authorization code');
ok('allowed on the consent screen; redirected back with code, state and iss');

await first.finishAuth(answer.code);
must(store.tokens?.access_token?.startsWith('lift_at_'), 'access token');
must(store.tokens?.refresh_token, 'refresh token');
ok('exchanged the code with the PKCE verifier', `scope "${store.tokens.scope}", expires_in ${store.tokens.expires_in}`);

client = new Client({ name: 'lift-e2e', version: '1.0.0' });
await client.connect(transport());
const info = client.getServerVersion();
const { tools } = await client.listTools();
must(tools.length >= 25 && tools.length <= 35, `directory tool set (${tools.length})`);
must(
  tools.every((t) => t.title && t.annotations && typeof t.annotations.readOnlyHint === 'boolean'),
  'titles and hints',
);
ok('initialize + tools/list', `${info?.name} ${info?.version}, ${tools.length} tools`);

const profile = await client.callTool({ name: 'get_profile', arguments: {} });
must(!profile.isError, 'get_profile');
const week = await client.callTool({ name: 'get_week', arguments: {} });
must(!week.isError, 'get_week');
const logged = await client.callTool({ name: 'log_body_metric', arguments: { kind: 'weight', value: 77.9 } });
must(!logged.isError, `log_body_metric: ${JSON.stringify(logged.content)}`);
const activity = await client.callTool({ name: 'list_activity', arguments: {} });
must(JSON.stringify(activity.content).includes('Lift e2e (MCP SDK)'), 'write attributed to the app');
ok('tools/call: read, write, and the write is in the activity log under the app’s name');

const inspector = spawnSync(
  'npx',
  [
    '-y',
    '@modelcontextprotocol/inspector',
    '--cli',
    `${base}/mcp`,
    '--transport',
    'http',
    '--method',
    'tools/list',
    '--header',
    `Authorization: Bearer ${store.tokens.access_token}`,
  ],
  { encoding: 'utf8', timeout: 180000 },
);
const listed = (() => {
  try {
    return JSON.parse(inspector.stdout).tools.length;
  } catch {
    return 0;
  }
})();
must(
  inspector.status === 0 && listed === tools.length,
  `MCP Inspector CLI tools/list (${inspector.status}: ${inspector.stderr?.slice(0, 300)})`,
);
ok('MCP Inspector CLI lists the same tools with the OAuth token', `${listed} tools`);

const form = (path, params) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
const oldRefresh = store.tokens.refresh_token;
const refreshed = await (
  await form('/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: oldRefresh,
    client_id: store.client.client_id,
    resource: `${base}/mcp`,
  })
).json();
must(refreshed.access_token && refreshed.refresh_token !== oldRefresh, 'refresh rotates');
const replay = await (
  await form('/oauth/token', {
    grant_type: 'refresh_token',
    refresh_token: oldRefresh,
    client_id: store.client.client_id,
  })
).json();
must(replay.error === 'invalid_grant', 'old refresh token refused');
ok('refresh token rotates; the old one is refused');

await form('/oauth/revoke', { token: refreshed.refresh_token, client_id: store.client.client_id });
const after = await fetch(`${base}/mcp`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${refreshed.access_token}` },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
});
must(after.status === 401 && (after.headers.get('www-authenticate') ?? '').includes('invalid_token'), 'revoked');
ok('revoking the refresh token ends the connection (401 invalid_token)');

await browser.close();
callback.server.close();
console.log(`\n${steps.length} steps passed`);
